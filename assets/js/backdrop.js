/*
 * Page backdrop: a sparse, quiet star field behind the content. Clicking or
 * tapping empty space stirs it: a whirlpool draws in the stars and a finer dust
 * that stays invisible until something moves it, turns them, lets them go and is
 * over in about three seconds. The two directions of spin have their own colour.
 * Holding the mouse button keeps one gathering. Clicking fast builds up a little.
 * Finishing a post sends two comets down the margins (see finish.js). Moving the
 * pointer does nothing. On a post, nothing is drawn behind the article.
 *
 * It never takes pointer events and follows the reader's settings:
 *   forced colours, more contrast, reduced transparency, print -> not drawn
 *   reduced motion or data saver -> a still sky, clicks do nothing
 *   otherwise it twinkles for a few seconds after a scroll or click, then rests
 */
(function () {
  "use strict";

  var TAU = Math.PI * 2;
  var REST_AFTER = 8;
  var STEP = 1 / 60;
  // Per square CSS pixel: stars you can see at rest, and dust you cannot.
  var STARS = 0.00017, DUST = 0.0026;
  // Whirlpool strength and core size, how long one lasts and how long it fades.
  var CORE = 46, GAMMA = 240 * 4 * Math.PI * CORE, LIFE = 2.8, FADE = 1.3;
  // Squared distances at which its pull on the stars, and on other whirlpools, ends.
  var REACH = 380 * 380, REACH_WHIRL = 1200 * 1200;
  // How far in it draws the sky before letting go, and how freely two move each other.
  var GATHER = 0.3, DRIFT = 0.25;
  var HOLD_AFTER = 170, WAKE = 85;
  // Fast clicking: each click adds one to the heat, COOL drains away each second,
  // and by FULL a click is at its strongest.
  var FULL = 9, COOL = 1.5;
  // The two spins: one blue, one gold, pale where they mix.
  var INK = { dark: ["#4da3ff", "#dcdde4", "#ffb83d"], light: ["#1c5cc4", "#6b6b6b", "#935a00"] };
  // Anything that already does something when clicked keeps the click to itself.
  var BUSY = "a,button,input,textarea,select,summary,label,video,audio,canvas,img,pre,[role=button],[contenteditable],.section-rail";

  var root = document.documentElement;
  var mqStill = matchMedia("(prefers-reduced-motion: reduce)");
  var mqOff = matchMedia("(forced-colors: active), (prefers-contrast: more), (prefers-reduced-transparency: reduce)");
  var saveData = !!(navigator.connection && navigator.connection.saveData);
  var article = document.querySelector(".post");
  var content = document.querySelector(".post-content");

  var canvas, g, dpr = 1, w = 0, h = 0;
  var col = { left: 0, right: 0, narrow: true };
  var motes = [], whirls = [], comets = [], sparks = [];
  var time = 0, last = 0, idle = 0, raf = 0, amp = 0, ticks = 0, repaint = 0;
  var stirred = false, spin = -1, held = null;
  var heat = 0, heatAt = 0, applied = "";
  var theme = {}, sprites = {}, flow = { x: 0, y: 0, spin: 0 };

  function still() { return mqStill.matches || saveData; }
  function off() { return mqOff.matches; }
  // Chrome can skip the change event for a setting that a script happens to read
  // just before it is reported, and this one reads them every frame. So compare
  // with what was last applied, and start over if it differs.
  function sync() {
    if ("" + off() + still() === applied) return false;
    compose();
    return true;
  }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function ease(t) { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }
  function rng(seed) {
    return function () {
      seed = (seed + 0x6d2b79f5) | 0;
      var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // --------------------------------- colour ---------------------------------

  function channels(hex) {
    var s = hex.slice(1);
    if (s.length === 3) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
    var n = parseInt(s, 16);
    return [n >> 16, (n >> 8) & 255, n & 255];
  }
  function mix(a, b, t) {
    var x = channels(a), y = channels(b);
    return "#" + [0, 1, 2].map(function (i) {
      return (256 + Math.round(x[i] + (y[i] - x[i]) * t)).toString(16).slice(1);
    }).join("");
  }
  function rgba(hex, a) {
    return "rgba(" + channels(hex).join(",") + "," + a + ")";
  }

  function readTheme() {
    var dark = root.getAttribute("data-theme") === "dark";
    var ink = getComputedStyle(root).getPropertyValue("--text").trim();
    var stops = INK[dark ? "dark" : "light"], ramp = [];
    // 0 is one spin, 8 the other.
    for (var i = 0; i <= 8; i++) ramp.push(i < 4 ? mix(stops[0], stops[1], i / 4) : mix(stops[1], stops[2], (i - 4) / 4));
    // Starlight is not one colour: a few run cool, a few warm.
    theme = { dark: dark, stars: dark ? [ink, "#b9ccff", "#ffd09a"] : [ink, ink, ink], ramp: ramp };
    sprites = {};
  }

  // A point of light is painted once as a soft gradient and then only scaled and
  // faded, so it stays smooth at any size and between pixels.
  function sprite(colour) {
    if (sprites[colour]) return sprites[colour];
    var c = document.createElement("canvas");
    c.width = c.height = 64;
    var x = c.getContext("2d");
    var fade = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    [[0, 1], [0.16, 0.96], [0.25, 0.55], [0.4, 0.13], [0.65, 0.035], [1, 0]].forEach(function (s) {
      fade.addColorStop(s[0], rgba(colour, s[1]));
    });
    x.fillStyle = fade;
    x.fillRect(0, 0, 64, 64);
    return (sprites[colour] = c);
  }
  function glow(colour, x, y, r, alpha) {
    if (alpha < 0.008 || r <= 0) return;
    g.globalAlpha = Math.min(1, alpha);
    g.drawImage(sprite(colour), x - r * 4, y - r * 4, r * 8, r * 8);
  }

  // --------------------------------- layout ---------------------------------

  function outside(x) { return Math.max(col.left - x, x - col.right, 0); }
  // How bright to be at x: the middle column stays quieter.
  function quietAt(x) { return col.narrow ? 0.62 : 0.42 + 0.58 * ease(outside(x) / 90); }

  // On a post, the article is kept completely clear. This is that rectangle as
  // it sits on screen right now, with the width of its soft edge.
  function zone() {
    if (!content) return null;
    var head = (article || content).getBoundingClientRect(), body = content.getBoundingClientRect();
    return { x0: body.left - 6, x1: body.right + 6, y0: head.top - 6, y1: body.bottom + 6, f: col.narrow ? 36 : 84 };
  }
  function inZone(z, x, y, pad) {
    return !!z && x > z.x0 - pad && x < z.x1 + pad && y > z.y0 - pad && y < z.y1 + pad;
  }

  // The last ten places a point has been, newest first.
  function restingTrail(x, y) {
    var t = new Array(20);
    for (var i = 0; i < 20; i += 2) {
      t[i] = x;
      t[i + 1] = y;
    }
    return t;
  }

  function layout() {
    var el = document.querySelector(".page-content .wrapper");
    var box = el && el.getBoundingClientRect();
    col.left = box ? box.left : w * 0.25;
    col.right = box ? box.right : w * 0.75;
    col.narrow = col.right - col.left > w * 0.85;

    var r = rng(141);
    motes = [];
    // One point per cell, anywhere in it: even without looking like a grid.
    function scatter(density, dust) {
      var cell = Math.sqrt(1 / density), cols = Math.ceil(w / cell), rows = Math.ceil(h / cell);
      for (var j = 0; j < rows; j++) {
        for (var i = 0; i < cols; i++) {
          var x = (i + r()) * cell, y = (j + r()) * cell;
          var rank = r(), k = r(), hue = r();
          // The last cells overhang the screen. A star that lives out there
          // would be fetched back forever and the sky would never rest.
          if (x > w || y > h) continue;
          var bright = rank > 0.92, mid = !bright && rank > 0.7;
          motes.push({
            hx: x, hy: y, x: x, y: y, vx: 0, vy: 0, e: 0, tone: 0.5, dust: dust, trail: null, live: false, veil: 1,
            size: dust ? 0.7 + 0.5 * k : bright ? 1.45 + 0.45 * k : mid ? 1.05 + 0.3 * k : 0.65 + 0.3 * k,
            mag: dust ? 0 : bright ? 0.8 + 0.2 * k : mid ? 0.48 + 0.2 * k : 0.24 + 0.2 * k,
            speed: 0.5 + r() * 1.6, phase: r() * TAU,
            hue: hue < 0.1 ? 1 : hue < 0.2 ? 2 : 0
          });
        }
      }
    }
    scatter(STARS, false);
    scatter(DUST, true);
  }

  // ------------------------------- whirlpools -------------------------------
  // Each is a vortex, as in fluid dynamics. Their currents add up, so two close
  // together make a jet or a shear between them, and each drifts a little in the
  // other's. While it spins a whirlpool draws the sky in and then lets it out
  // again by the same amount, so no hole or clump is left behind.

  // The current at a point, leaving out the whirlpool `skip` if one is given.
  // With `dyed`, also which way it is turning there.
  function flowAt(px, py, skip, dyed) {
    var ux = 0, uy = 0, turned = 0, total = 0, far = skip ? REACH_WHIRL : REACH;
    for (var i = 0; i < whirls.length; i++) {
      var v = whirls[i];
      if (v === skip) continue;
      var dx = px - v.x, dy = py - v.y, d2 = dx * dx + dy * dy, t = 1 - d2 / far;
      if (t <= 0) continue;
      var k = v.g * v.s / (TAU * (d2 + CORE * CORE)) * t * t;
      var pull = skip ? 0 : v.pull * t * t;
      ux += -dy * k - dx * pull;
      uy += dx * k - dy * pull;
      if (dyed) {
        var share = Math.abs(k) * Math.sqrt(d2);
        total += share;
        turned += v.g > 0 ? share : -share;
      }
    }
    flow.x = ux;
    flow.y = uy;
    if (dyed) flow.spin = total ? turned / total : 0;
  }

  // How heated things are from fast clicking, from 0 to 1.
  function warmth() {
    var now = performance.now() / 1000;
    heat = Math.max(0, heat - COOL * (now - heatAt));
    heatAt = now;
    return Math.min(1, heat / FULL);
  }

  function newWhirl(x, y, way, power) {
    var hot = warmth(), gamma = GAMMA * (power || 1);
    var v = whirls.filter(function (o) { return Math.hypot(o.x - x, o.y - y) < 60; }).pop();
    if (v) {
      // Clicking a whirlpool again winds it up, instead of cancelling it out.
      var cap = GAMMA * (2.2 + 0.4 * hot);
      v.g = clamp(v.g + v.way * gamma * 0.5, -cap, cap);
      v.t = Math.min(v.t, LIFE / 4);
    } else {
      v = { x: x, y: y, g: way * gamma, way: way, t: 0, s: 0, pull: 0 };
      whirls.push(v);
      while (whirls.length > 5 + Math.round(2 * hot)) whirls.shift();
    }
    stirred = true;
    poke();
    return v;
  }

  function moveWhirls(dt) {
    whirls.forEach(function (v) {
      v.t += dt;
      if (v === held) {
        // Grows while the button is down, and waits at the bottom of its breath.
        v.t = Math.min(v.t, LIFE / 2);
        v.g = clamp(v.g + v.way * GAMMA * 0.7 * dt, -2.2 * GAMMA, 2.2 * GAMMA);
      }
      v.s = ease(v.t / 0.25) * ease((LIFE - v.t) / FADE);
      var sin = Math.sin(Math.PI * v.t / LIFE);
      v.pull = GATHER * Math.PI / LIFE * Math.sin(TAU * v.t / LIFE) / (1 - GATHER * sin * sin);
    });
    whirls = whirls.filter(function (v) { return v.t < LIFE; });
    var moves = whirls.map(function (v) {
      flowAt(v.x, v.y, v);
      return v === held ? [0, 0] : [flow.x * DRIFT * dt, flow.y * DRIFT * dt];
    });
    whirls.forEach(function (v, i) {
      v.x += moves[i][0];
      v.y += moves[i][1];
    });
  }

  // ---------------------------------- comets --------------------------------

  // A curve that corkscrews, tightening as it goes.
  function path(c, u) {
    var a = 1 - u;
    var x = a * a * c.x0 + 2 * a * u * c.cx + u * u * c.x1, y = a * a * c.y0 + 2 * a * u * c.cy + u * u * c.y1;
    var dx = a * (c.cx - c.x0) + u * (c.x1 - c.cx), dy = a * (c.cy - c.y0) + u * (c.y1 - c.cy), len = Math.hypot(dx, dy) || 1;
    var swing = c.side * Math.sin(u * TAU * 2.5) * c.swing * a;
    return { x: x - dy / len * swing, y: y + dx / len * swing };
  }
  // Slow off the bar, fast into the ground.
  function along(t) { t = clamp(t, 0, 1); return Math.pow(t, 1.5); }

  function moveComets(dt) {
    comets.forEach(function (c) {
      var age = time - c.born;
      c.head = age < c.fly ? path(c, along(age / c.fly)) : null;
      if (c.head) {
        sparks.push({
          x: c.head.x, y: c.head.y, vx: (Math.random() - 0.5) * 150, vy: (Math.random() - 0.5) * 150,
          t: 0, life: 0.3 + Math.random() * 0.5, tone: c.tone
        });
      } else if (!c.landed) {
        c.landed = true;
        // Left is blue and turns one way, right is gold and turns the other.
        newWhirl(c.x1, c.y1, c.side, 1.3);
      }
    });
    comets = comets.filter(function (c) { return time - c.born < c.fly + 0.4; });
    sparks = sparks.filter(function (s) {
      s.t += dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vx *= 0.94;
      s.vy = s.vy * 0.94 + 3;
      return s.t < s.life;
    });
  }

  // --------------------------------- physics --------------------------------

  function step() {
    var dt = STEP;
    time += dt;
    ticks++;
    moveWhirls(dt);
    moveComets(dt);
    stirred = false;

    for (var i = 0; i < motes.length; i++) {
      var m = motes[i], vx = 0, vy = 0, light = 0, tone = -1;
      if (whirls.length) {
        flowAt(m.x, m.y, null, true);
        vx = flow.x;
        vy = flow.y;
        var rush = Math.sqrt(vx * vx + vy * vy);
        if (rush > 2) {
          tone = 0.5 + 0.5 * clamp(flow.spin * 1.5, -1, 1);
          light = clamp((rush - 14) / 120, 0, 1);
          // The current is read half a step ahead, so that orbits stay round.
          if (rush > 30) {
            flowAt(m.x + vx * dt / 2, m.y + vy * dt / 2, null);
            vx = flow.x;
            vy = flow.y;
          }
        }
      }
      for (var c = 0; c < comets.length; c++) {
        var head = comets[c].head;
        if (!head) continue;
        var dx = m.x - head.x, dy = m.y - head.y, d = Math.sqrt(dx * dx + dy * dy) || 1;
        if (d > WAKE) continue;
        var push = (1 - d / WAKE) * (1 - d / WAKE);
        vx += dx / d * push * 240;
        vy += dy / d * push * 240;
        light = Math.max(light, push * 2);
        tone = comets[c].tone / 8;
      }

      if (light > 0 && !m.live) {
        m.live = true;
        m.trail = restingTrail(m.x, m.y);
      }
      m.vx = vx;
      m.vy = vy;
      m.x += vx * dt;
      m.y += vy * dt;

      if (m.live) {
        m.e += (light - m.e) * (light > m.e ? 0.25 : 0.07);
        if (tone >= 0) m.tone += (tone - m.tone) * 0.12;
        if (ticks & 1) {
          var t = m.trail;
          for (var q = t.length - 1; q > 1; q--) t[q] = t[q - 2];
          t[0] = m.x;
          t[1] = m.y;
        }
        if (light === 0 && m.e < 0.02) {
          m.live = false;
          m.e = 0;
          m.tone = 0.5;
        } else stirred = true;
      }

      // Faded dust is invisible, so it can go home. Stars stay where they are,
      // unless the current took one off the screen: that one fades in afresh.
      if (m.dust) {
        if (!m.live) {
          m.x = m.hx;
          m.y = m.hy;
        }
      } else {
        if (m.x < -30 || m.x > w + 30 || m.y < -30 || m.y > h + 30) {
          m.x = m.hx;
          m.y = m.hy;
          m.live = false;
          m.e = m.veil = 0;
        }
        if (m.veil < 1) {
          m.veil = Math.min(1, m.veil + dt);
          stirred = true;
        }
      }
    }
  }

  function busy() {
    return stirred || whirls.length || comets.length || sparks.length;
  }

  // --------------------------------- drawing --------------------------------

  // Wipes the article clean, fading out over the soft edge around it.
  function wipe(z) {
    var f = z.f, x0 = z.x0, x1 = z.x1, y0 = Math.max(z.y0, -f), y1 = Math.min(z.y1, h + f);
    if (y1 + f <= 0 || y0 - f >= h) return;
    g.globalCompositeOperation = "destination-out";
    g.globalAlpha = 1;
    function soft(paint) {
      paint.addColorStop(0, "rgba(0,0,0,1)");
      paint.addColorStop(0.5, "rgba(0,0,0,0.6)");
      paint.addColorStop(1, "rgba(0,0,0,0)");
      return paint;
    }
    function fill(paint, x, y, width, height) {
      if (width <= 0 || height <= 0) return;
      g.fillStyle = paint;
      g.fillRect(x, y, width, height);
    }
    fill("#000", x0, y0, x1 - x0, y1 - y0);
    fill(soft(g.createLinearGradient(x0, 0, x0 - f, 0)), x0 - f, y0, f, y1 - y0);
    fill(soft(g.createLinearGradient(x1, 0, x1 + f, 0)), x1, y0, f, y1 - y0);
    fill(soft(g.createLinearGradient(0, y0, 0, y0 - f)), x0, y0 - f, x1 - x0, f);
    fill(soft(g.createLinearGradient(0, y1, 0, y1 + f)), x0, y1, x1 - x0, f);
    [[x0, y0, x0 - f, y0 - f], [x1, y0, x1, y0 - f], [x0, y1, x0 - f, y1], [x1, y1, x1, y1]].forEach(function (c) {
      fill(soft(g.createRadialGradient(c[0], c[1], 0, c[0], c[1], f)), c[2], c[3], f, f);
    });
    g.globalCompositeOperation = "source-over";
  }

  // Each moving point drags a tail along the curve it has just flown. Tails are
  // stroked together by colour and brightness, which keeps thousands cheap.
  function drawTails(long) {
    var groups = {};
    for (var i = 0; i < motes.length; i++) {
      var m = motes[i];
      if (!m.live || m.e < 0.1 || m.vx * m.vx + m.vy * m.vy < 625) continue;
      var key = Math.round(m.tone * 4) * 2 + (m.e > 0.55 ? 1 : 0);
      (groups[key] || (groups[key] = [])).push(m);
    }
    g.lineCap = "round";
    g.lineJoin = "round";
    Object.keys(groups).forEach(function (key) {
      var list = groups[key], strong = key % 2, colour = theme.ramp[(key >> 1) * 2];
      g.strokeStyle = colour;
      // Two passes, so the far end of a tail is fainter than the near end.
      [[4, strong ? 1.5 : 1, 0.2], [long, strong ? 0.9 : 0.6, 0.17]].forEach(function (pass) {
        g.beginPath();
        list.forEach(function (m) {
          var t = m.trail;
          g.moveTo(m.x, m.y);
          for (var k = 0; k < pass[0]; k += 2) g.lineTo(t[k], t[k + 1]);
        });
        g.lineWidth = pass[1];
        g.globalAlpha = pass[2] * (strong ? 1.6 : 1);
        g.stroke();
      });
    });
  }

  function drawComet(c) {
    var age = time - c.born, t = age / c.fly, colour = theme.ramp[c.tone];
    var tail = 44, before = path(c, along(t)), fade = 1 - ease((age - c.fly) / 0.35);
    g.strokeStyle = colour;
    g.lineCap = "round";
    for (var k = 1; k <= tail; k++) {
      var at = path(c, along(t - k * 0.011)), part = 1 - k / tail;
      g.lineWidth = 0.5 + 3.6 * part;
      g.globalAlpha = 0.95 * part * fade;
      g.beginPath();
      g.moveTo(before.x, before.y);
      g.lineTo(at.x, at.y);
      g.stroke();
      before = at;
    }
    if (c.head) {
      glow(theme.ramp[4], c.head.x, c.head.y, 3, 1);
      glow(colour, c.head.x, c.head.y, 7, 0.9);
      glow(colour, c.head.x, c.head.y, 20, 0.28);
    }
  }

  function draw() {
    if (!g) return;
    g.clearRect(0, 0, w, h);
    if (off()) return;
    var ink = theme.dark ? 1 : 0.8;
    drawTails(12);

    for (var i = 0; i < motes.length; i++) {
      var m = motes[i], lit = Math.min(1, m.e);
      if (m.dust && lit < 0.04) continue;
      if (!m.dust) {
        var base = m.mag * (1 + 0.32 * amp * Math.sin(time * m.speed + m.phase)) * quietAt(m.x) * ink * m.veil;
        glow(theme.stars[m.hue], m.x, m.y, m.size, base * (1 - lit));
      }
      if (lit < 0.04) continue;
      glow(theme.ramp[Math.round(m.tone * 8)], m.x, m.y, m.size * (m.dust ? 0.8 + 0.6 * lit : 1 + 0.45 * lit),
        lit * Math.max(quietAt(m.x), 0.66));
    }

    whirls.forEach(function (v) {
      var colour = theme.ramp[v.g > 0 ? 8 : 0], size = Math.abs(v.g) / GAMMA;
      glow(colour, v.x, v.y, 1.8 + size, 0.7 * v.s);
      glow(colour, v.x, v.y, 7 + 5 * size, 0.14 * v.s);
    });
    comets.forEach(drawComet);
    sparks.forEach(function (s) {
      var left = 1 - s.t / s.life;
      glow(theme.ramp[s.tone], s.x, s.y, 0.5 + 1.1 * left, left);
    });

    var clear = zone();
    if (clear) wipe(clear);
    g.globalAlpha = 1;
  }

  // ---------------------------------- loop ----------------------------------

  function frame(now) {
    raf = 0;
    if (sync()) return;
    // 60 fps while something is happening, 24 for plain twinkling.
    var active = busy(), every = active ? 1 / 60 : 1 / 24;
    var dt = last ? (now - last) / 1000 : every;
    if (dt >= every * 0.9) {
      last = now;
      dt = Math.min(dt, 0.05);
      idle += dt;
      // The twinkle swells and dies away, so resting is never a sudden stop.
      amp += ((idle < REST_AFTER - 1.6 ? 1 : 0) - amp) * Math.min(1, dt * 2.6);
      if (active) {
        for (var n = clamp(Math.round(dt / STEP), 1, 3); n > 0; n--) step();
      } else time += dt;
      draw();
    }
    if ((busy() || idle < REST_AFTER) && !document.hidden && !still() && !off()) raf = requestAnimationFrame(frame);
    else last = 0;
  }

  function poke() {
    idle = 0;
    if (!raf && !still() && !off() && !document.hidden) raf = requestAnimationFrame(frame);
  }

  // One click. Each spins the other way from the last, and fast clicking makes
  // them a little stronger.
  function play(x, y) {
    sync();
    if (off() || still()) return;
    warmth();
    heat += 1;
    newWhirl(x, y, (spin = -spin), 1 + 0.4 * Math.min(1, heat / FULL));
  }

  // Two comets leave the two ends of the progress bar and corkscrew down the
  // margins. Needs room beside the article.
  function finale() {
    sync();
    if (off() || still() || col.narrow || col.left < 150 || comets.length) return false;
    [-1, 1].forEach(function (side) {
      var x0 = side < 0 ? 8 : w - 8, x1 = side < 0 ? col.left / 2 : (col.right + w) / 2;
      var margin = side < 0 ? col.left : w - col.right;
      comets.push({
        born: time, fly: 1.2, side: side, tone: side < 0 ? 0 : 8, head: null, landed: false,
        x0: x0, y0: 3, cx: x1 + (x0 - x1) * 0.1, cy: h * 0.04, x1: x1, y1: h * 0.46,
        swing: Math.min(margin * 0.22, 64)
      });
    });
    stirred = true;
    poke();
    return true;
  }

  function compose() {
    applied = "" + off() + still();
    if (raf) cancelAnimationFrame(raf);
    raf = last = amp = heat = 0;
    whirls = [];
    comets = [];
    sparks = [];
    held = null;
    stirred = false;
    motes.forEach(function (m) {
      m.x = m.hx;
      m.y = m.hy;
      m.vx = m.vy = m.e = 0;
      m.tone = 0.5;
      m.live = false;
      m.veil = 1;
    });
    canvas.style.display = off() ? "none" : "";
    root.classList.toggle("has-backdrop", !off());
    draw();
    poke();
  }

  function scrolled() {
    if (sync()) return;
    // The clear zone moves with the page even when the stars are still.
    if (still() && content && !repaint) repaint = requestAnimationFrame(function () { repaint = 0; draw(); });
    else poke();
  }

  function resize(force) {
    var nw = canvas.clientWidth || innerWidth, nh = canvas.clientHeight || innerHeight;
    // Phone toolbars change the height while scrolling; that is not a relayout.
    if (!force && nw === w && Math.abs(nh - h) < 120) return;
    w = nw;
    h = nh;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    layout();
    compose();
  }

  // ---------------------------------- input ---------------------------------
  // A click or tap on empty space, not the start of a scroll or a selection. With
  // a mouse, keeping the button down grows the whirlpool until it is let go.

  function empty(e) {
    if (e.target.closest && e.target.closest(BUSY)) return false;
    var z = zone();
    return !inZone(z, e.clientX, e.clientY, z ? z.f * 0.3 : 0);
  }

  function hasText(el) {
    return Array.prototype.some.call(el.childNodes, function (n) { return n.nodeType === 3 && n.textContent.trim(); });
  }

  function listen() {
    var passive = { passive: true }, press = null;
    function release() {
      if (press) clearTimeout(press.timer);
      press = null;
      held = null;
    }
    document.body.addEventListener("pointerdown", function (e) {
      release();
      sync();
      if (!e.isPrimary || e.button !== 0 || off() || still() || !empty(e)) return;
      var p = (press = { x: e.clientX, y: e.clientY, at: Date.now(), timer: 0 });
      if (e.pointerType === "mouse") {
        p.timer = setTimeout(function () {
          held = newWhirl(p.x, p.y, (spin = -spin));
        }, HOLD_AFTER);
      }
    }, passive);
    addEventListener("pointerup", function () {
      if (press && !held && Date.now() - press.at < 600) play(press.x, press.y);
      release();
    }, passive);
    addEventListener("pointercancel", release, passive);
    addEventListener("blur", release);
    document.body.addEventListener("pointermove", function (e) {
      // Moving means a drag or a scroll: forget the press.
      if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 12) release();
    }, passive);
    // Clicking twice in quick succession is expected here; it should not select
    // whatever text is nearby. Double-clicking on text itself still selects it.
    document.body.addEventListener("mousedown", function (e) {
      if (e.detail > 1 && !still() && empty(e) && !hasText(e.target)) e.preventDefault();
    });
  }

  function start() {
    var style = document.createElement("style");
    style.textContent =
      "#backdrop{position:fixed;top:0;left:0;width:100%;height:100vh;height:100lvh;z-index:-1;pointer-events:none;animation:backdrop-in .9s ease both}" +
      "@keyframes backdrop-in{from{opacity:0}}" +
      "@media (prefers-reduced-motion:reduce){#backdrop{animation:none}}" +
      "html.has-backdrop .site-header,html.has-backdrop .site-footer{background:transparent}" +
      // Fast tapping should not zoom a phone in; pinching still does.
      "@media (prefers-reduced-motion:no-preference){html.has-backdrop body{touch-action:manipulation}}" +
      "@media print{#backdrop{display:none}}";
    document.head.appendChild(style);

    canvas = document.createElement("canvas");
    canvas.id = "backdrop";
    canvas.setAttribute("aria-hidden", "true");
    document.body.appendChild(canvas);
    g = canvas.getContext("2d");
    readTheme();
    resize(true);
    listen();

    var passive = { passive: true };
    addEventListener("scroll", scrolled, passive);
    addEventListener("resize", function () { resize(false); }, passive);
    // Images and fonts move the article about after the first paint.
    addEventListener("load", function () { draw(); poke(); });
    document.addEventListener("visibilitychange", function () { if (!document.hidden) poke(); });
    [mqStill, mqOff].forEach(function (mq) {
      if (mq.addEventListener) mq.addEventListener("change", sync);
    });
    new MutationObserver(function () { readTheme(); draw(); poke(); })
      .observe(root, { attributes: true, attributeFilter: ["data-theme"] });
  }

  // For finish.js, and for looking at from the console.
  window.Backdrop = {
    play: play,
    finale: finale,
    info: function () {
      return {
        motes: motes.length, events: whirls.length + comets.length,
        whirls: whirls.length, comets: comets.length,
        strength: whirls.map(function (v) { return +(v.g / GAMMA).toFixed(2); }),
        heat: +(warmth() * FULL).toFixed(1),
        settled: !stirred, moving: !!raf, still: still(), hidden: off()
      };
    }
  };

  start();
})();
