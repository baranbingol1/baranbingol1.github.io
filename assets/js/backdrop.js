/*
 * The night sky behind the home page, in the dark theme: a few quiet stars that
 * drift slowly, and now and then a meteor. (The light theme has ebru.js; posts
 * have nothing behind them.)
 *
 * Clicking or tapping empty space gathers the stars nearby into a small galaxy,
 * with a finer dust that stays invisible until something moves it, for about three
 * seconds. Each click spins the other way. Clicking a galaxy again feeds it: it
 * grows. Two that spin the same way circle each other and join; two that spin
 * opposite ways sail off together. One can catch a passing meteor.
 *
 * Fed enough, a galaxy collapses into a black hole (hole.js). That grows with
 * everything it is given and starts on the page itself (feast.js); left alone it
 * closes, and all it ate goes back. Moving the pointer does nothing.
 *
 * It never takes pointer events and follows the reader's settings:
 *   forced colours, more contrast, reduced transparency, print -> not drawn
 *   reduced motion or data saver -> a still sky, clicks do nothing
 */
(function () {
  "use strict";

  if (document.querySelector(".post-content")) return;

  var TAU = Math.PI * 2;
  var REST_AFTER = 8;
  var STEP = 1 / 60;
  // Per square CSS pixel: stars you can see at rest, and dust you cannot.
  var STARS = 0.00017, DUST = 0.0042;
  // Whirlpool strength and core size, how long one lasts and how long it fades.
  var CORE = 46, GAMMA = 240 * 4 * Math.PI * CORE, LIFE = 2.8, FADE = 1.3;
  // Distances at which its pull on the stars, and on other whirlpools, ends.
  var REACH = 380, REACH_WHIRL = 1200;
  // How far in it draws the sky before letting go, and how freely two move each other.
  var GATHER = 0.3, DRIFT = 0.42;
  var HOLD_AFTER = 170;
  // How heavy a galaxy can get, in clicks, before it gives way to a black hole.
  var FULL = 8;
  // The drift, in CSS pixels a second for the nearest stars, and which way.
  var SKY_SPEED = 6, SKY_WAY = [0.96, 0.28];
  // Seconds between meteors, at least and at most.
  var METEOR_GAP = [6, 14];
  // Meteor light, head to tail: most burn white into a warm yellow, some green
  // (magnesium and oxygen), a few orange (sodium).
  var METEOR = {
    white: ["#fffef8", "#fff1cf", "#ffcf96"],
    green: ["#f4fff6", "#b8f2c8", "#79d39b"],
    orange: ["#fffaf0", "#ffd29a", "#ff9a5c"]
  };
  // Two that spin the same way and are nearer than MERGE join. A meteor within
  // CATCH of one can be taken into orbit, and within HOLE_REACH of a hole.
  var MERGE = 230, CATCH = 230, HOLE_REACH = 420;
  // How long a black hole stays after its last meal, how long it takes to close,
  // and the weight, in clicks, at which it has had enough.
  var HUNGRY = 5.5, CLOSE = 2.4, SATED = 40;
  // Starlight by surface temperature, hottest first, as a screen can show it:
  // blue-white, white, yellow-white, pale orange, orange. Most stars are in the
  // middle. A galaxy's crowded middle is old, warm light; its arms have pink
  // knots where hydrogen glows.
  var TEMPS = ["#b4c6ff", "#e6ebff", "#fff4e6", "#ffdcb4", "#ffc08e"];
  var BULGE = "#ffe4b8", PINK = "#ff9db4";
  // Anything that already does something when clicked keeps the click to itself.
  var BUSY = "a,button,input,textarea,select,summary,label,video,audio,canvas,img,pre,[role=button],[contenteditable],.section-rail";

  var root = document.documentElement;
  var mqStill = matchMedia("(prefers-reduced-motion: reduce)");
  var mqOff = matchMedia("(forced-colors: active), (prefers-contrast: more), (prefers-reduced-transparency: reduce)");
  var saveData = !!(navigator.connection && navigator.connection.saveData);

  var canvas, g, dpr = 1, w = 0, h = 0;
  var col = { left: 0, right: 0, narrow: true };
  var motes = [], whirls = [], sparks = [], meteors = [], nextMeteor = 0;
  var flashes = [], hole = null, lastHole = -99;
  var time = 0, last = 0, idle = 0, raf = 0, amp = 0, ticks = 0, share = 0.4, calm = 1;
  var stirred = false, spin = -1, held = null, pouring = null;
  var applied = "";
  var theme = {}, sprites = {}, flow = { x: 0, y: 0, spin: 0 };

  function still() { return mqStill.matches || saveData; }
  function off() { return mqOff.matches; }
  function sky() { return theme.dark && !still() && !off(); }
  // Something is moving that needs full frame rate.
  function lively() {
    return busy() || meteors.length || flashes.length;
  }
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

  // The sky is a night sky, so it only shows in the dark theme. The light theme
  // has its own (ebru.js).
  function readTheme() {
    var dark = root.getAttribute("data-theme") === "dark", ramp = [];
    // Light for flashes and sparks, from hot blue-white through white to warm.
    for (var i = 0; i <= 8; i++) ramp.push(i < 4 ? mix(TEMPS[0], "#fff6ec", i / 4) : mix("#fff6ec", "#ffd9a0", (i - 4) / 4));
    // A moving star warms towards the bulge colour the nearer it is to a centre.
    // One way of spinning is a young blue galaxy, the other an old golden one.
    var lit = TEMPS.map(function (c) {
      return [mix(c, "#9dbcff", 0.55), c, mix(c, "#ffcf8a", 0.55)].map(function (d) {
        return [0, 1, 2, 3].map(function (q) { return mix(d, BULGE, q / 3 * 0.85); });
      });
    });
    theme = { dark: dark, temps: TEMPS, lit: lit, ramp: ramp };
    sprites = {};
  }
  function litColour(m) {
    return m.pink && m.tone < 0.45 ? PINK : theme.lit[m.temp][1 + Math.round(m.way)][Math.round(m.tone * 3)];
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
            hx: x, hy: y, x: x, y: y, vx: 0, vy: 0, e: 0, tone: 0, way: 0, dust: dust, trail: null, live: false, veil: 1,
            size: dust ? 0.5 + 0.55 * k * k : bright ? 1.45 + 0.45 * k : mid ? 1.05 + 0.3 * k : 0.65 + 0.3 * k,
            mag: dust ? 0 : bright ? 0.8 + 0.2 * k : mid ? 0.48 + 0.2 * k : 0.24 + 0.2 * k,
            speed: 0.5 + r() * 1.6, phase: r() * TAU,
            // Brighter stars read as nearer, so they drift faster.
            depth: dust ? 0 : (bright ? 1 : mid ? 0.7 : 0.45) * (0.85 + 0.3 * r()),
            temp: hue < 0.08 ? 0 : hue < 0.28 ? 1 : hue < 0.68 ? 2 : hue < 0.9 ? 3 : 4,
            pink: dust && Math.random() < 0.05,
            // Its place in the queue for being lit: see `share`.
            rank: dust ? Math.random() : 0
          });
        }
      }
    }
    scatter(STARS, false);
    scatter(DUST, true);
  }

  // -------------------------------- galaxies --------------------------------
  // Each is a vortex, as in fluid dynamics. Their currents add up, so two close
  // together make a jet or a shear between them, and carry each other along. While
  // it spins one draws the sky in and then lets it out again by the same amount,
  // so no hole or clump is left behind.

  // The current at a point, leaving out the galaxy `skip` if one is given. With
  // `dyed`, also which way it is turning there and how near a centre it is.
  function flowAt(px, py, skip, dyed) {
    var ux = 0, uy = 0, core = 0, turned = 0, total = 0, arm = 0;
    for (var i = 0; i < whirls.length; i++) {
      var v = whirls[i];
      if (v === skip) continue;
      var far = skip ? REACH_WHIRL : v.reach;
      var dx = px - v.x, dy = py - v.y, d2 = dx * dx + dy * dy, t = 1 - d2 / (far * far);
      if (t <= 0) continue;
      // No faster than a turn and a half a second, or tails turn into corners.
      var k = clamp(v.g / (TAU * (d2 + v.core * v.core)), -9, 9) * v.s * t * t;
      var pull = skip ? 0 : v.pull * t * t;
      ux += -dy * k - dx * pull;
      uy += dx * k - dy * pull;
      if (dyed) {
        var d = Math.sqrt(d2), part = Math.abs(k) * d;
        total += part;
        turned += k > 0 ? part : -part;
        core = Math.max(core, (1 - d / (2.6 * v.core)) * v.s);
        // Two arms, as in most spirals: not things but places where it is
        // brighter, trailing the spin. The stars pass through them.
        var wave = 0.5 + 0.5 * Math.cos(2 * (Math.atan2(dy, dx) + v.way * (2.1 * Math.log(d / v.core + 0.35) - v.turn)));
        arm += part * (0.16 + 0.84 * wave * wave + 0.9 * Math.max(0, 1 - d / (0.9 * v.core)));
      }
    }
    if (hole && !skip) {
      // The stars nearby go round with the gas; the rest of the sky stays, and is
      // seen bent round the hole.
      var hx = px - hole.x, hy = py - hole.y, hd = Math.sqrt(hx * hx + hy * hy) || 1, near = 1 - hd / (hole.unit * 13);
      if (near > 0) {
        var f = near * near * hole.s * (1 - hole.closing);
        ux += (hy * 420 - hx * 150) / hd * f;
        uy += (-hx * 420 - hy * 150) / hd * f;
      }
    }
    flow.x = ux;
    flow.y = uy;
    if (dyed) {
      flow.core = core;
      flow.way = total ? turned / total : 0;
      flow.arm = total ? Math.min(1, arm / total) : 1;
    }
  }

  // Heavier is wider as well as faster: `m` is how many clicks went into it.
  function shape(v) {
    var wide = Math.sqrt(Math.min(v.m, FULL * 1.2));
    v.core = CORE * (0.72 + 0.28 * wide);
    v.reach = REACH * (0.82 + 0.18 * wide);
    // A big one turns more slowly, though its stars still move faster.
    v.g = v.way * GAMMA * Math.pow(v.core / CORE, 2) * Math.pow(wide, 0.3);
  }
  // How far from its centre a click still counts as being on it.
  function girth(v) { return 60 + 32 * Math.sqrt(v.want); }

  function newWhirl(x, y, way, m) {
    // Starts as almost nothing and winds itself up to its weight.
    var v = { x: x, y: y, way: way, m: 0.35 * (m || 1), want: m || 1, t: 0, s: 0, c: 0, turn: Math.random() * TAU, pull: 0, bloom: 0, shove: [0, 0] };
    shape(v);
    whirls.push(v);
    // Too many: the oldest starts to fade.
    if (whirls.length > 6) whirls[0].t = Math.max(whirls[0].t, LIFE - FADE);
    stirred = true;
    poke();
    return v;
  }
  function feed(v, much, x, y) {
    v.want += much;
    v.bloom = 1;
    v.t = Math.min(v.t, LIFE * 0.22);
    // It is nudged towards where it was fed from.
    if (x != null) { v.shove[0] += (x - v.x) * 1.6; v.shove[1] += (y - v.y) * 1.6; }
    // Ready the black hole in good time: its first use takes a moment.
    if (v.want >= 3 && window.BlackHole) window.BlackHole.warm();
    stirred = true;
    poke();
  }

  function moveWhirls(dt) {
    whirls.forEach(function (v) {
      v.t += dt;
      if (v === held) {
        // Grows while the button is down.
        v.t = Math.min(v.t, LIFE * 0.4);
        v.want += 2.4 * dt;
        if (v.want > 3 && window.BlackHole) window.BlackHole.warm();
      }
      v.m += (v.want - v.m) * Math.min(1, dt * 4.5);
      shape(v);
      var on = v.into ? 1 : ease(v.t / 0.25) * ease((LIFE - v.t) / FADE);
      v.s += (on - v.s) * Math.min(1, dt * 14);
      // Drawn in slowly, let out again as it fades: what goes in comes out.
      var c = v.c + (GATHER * on - v.c) * Math.min(1, dt * 2.2);
      v.pull = (c - v.c) / dt / (1 - c);
      v.c = c;
      v.bloom = Math.max(0, v.bloom - dt * 2);
      v.turn += 1.5 * dt * v.s;
      v.x += v.shove[0] * dt;
      v.y += v.shove[1] * dt;
      v.shove[0] *= 1 - 4 * dt;
      v.shove[1] *= 1 - 4 * dt;
    });
    whirls = whirls.filter(function (v) { return v.t < LIFE && !(v.into && v.m < 0.06); });
    var moves = whirls.map(function (v) {
      flowAt(v.x, v.y, v);
      var k = v === held ? 0 : DRIFT * dt;
      return [flow.x * k, flow.y * k];
    });
    // Spinning the same way they already circle each other; gravity does the
    // rest, and the lighter one pours into the heavier. Spinning opposite ways
    // they push each other along side by side, and are left to it.
    for (var i = 0; i < whirls.length; i++) {
      for (var j = i + 1; j < whirls.length; j++) {
        var a = whirls[i], b = whirls[j], dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
        var near = MERGE * (0.8 + 0.1 * (a.m + b.m));
        if (a.way !== b.way || d > near || a.s < 0.3 || b.s < 0.3) continue;
        var pull = (26 + 120 * (1 - d / near)) * dt, share = b.m / (a.m + b.m);
        moves[i][0] += dx / d * pull * share;
        moves[i][1] += dy / d * pull * share;
        moves[j][0] -= dx / d * pull * (1 - share);
        moves[j][1] -= dy / d * pull * (1 - share);
        // Neither fades while they are at it.
        if (a.together == null) a.together = b.together = 0;
        a.together = b.together = a.together + dt / 2;
        if (a.together < 5) { a.t = Math.min(a.t, LIFE * 0.45); b.t = Math.min(b.t, LIFE * 0.45); }
        if (d > 0.9 * Math.max(a.core, b.core) || a.into || b.into) continue;
        var big = a.m >= b.m && b !== held ? a : b, small = big === a ? b : a;
        small.into = big;
        big.want += small.want;
        small.want = 0;
        big.together = null;
        big.t = Math.min(big.t, LIFE * 0.2);
        big.bloom = 1;
      }
    }
    whirls.forEach(function (v, i) {
      v.x += moves[i][0];
      v.y += moves[i][1];
      if (v.into) { v.x += (v.into.x - v.x) * Math.min(1, dt * 7); v.y += (v.into.y - v.y) * Math.min(1, dt * 7); }
    });
    var ripe = whirls.filter(function (v) { return v.want >= FULL; })[0];
    if (!ripe) return;
    if (!hole && time - lastHole > 1.5) collapse(ripe);
    else if (!hole) ripe.want = Math.min(ripe.want, FULL);
  }

  function moveSparks(dt) {
    sparks = sparks.filter(function (s) {
      s.t += dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vx *= 0.94;
      s.vy = s.vy * 0.94 + 3;
      return s.t < s.life;
    });
  }

  // ------------------------------ drift, meteors ----------------------------

  // Past one edge, back in at the other, just out of sight.
  function wrap(v, size) { return v > size + 10 ? v - size - 20 : v < -10 ? v + size + 20 : v; }

  function drift(dt) {
    for (var i = 0; i < motes.length; i++) {
      var m = motes[i];
      if (m.dust) continue;
      var d = SKY_SPEED * m.depth * dt, dx = SKY_WAY[0] * d, dy = SKY_WAY[1] * d;
      var x = m.x + dx, y = m.y + dy;
      m.x = wrap(x, w);
      m.y = wrap(y, h);
      m.hx = wrap(m.hx + dx, w);
      m.hy = wrap(m.hy + dy, h);
      if (m.live) {
        // A star that wrapped would leave its tail on the far side: start anew.
        if (m.x !== x || m.y !== y) m.trail = restingTrail(m.x, m.y);
        else for (var k = 0; k < 20; k += 2) { m.trail[k] += dx; m.trail[k + 1] += dy; }
      }
    }
  }

  // A thin streak falling at a slant. On a wide screen it keeps to the margins
  // and leans away from the text; on a narrow one it is fainter. `o` can fix
  // where it starts, which way it goes, how bright and what colour.
  function launchMeteor(o) {
    o = o || {};
    var tilt = (16 + Math.random() * 22) * Math.PI / 180, lean, x, y = h * (0.04 + 0.4 * Math.random()), strength = 1;
    var room = Math.min(col.left, w - col.right);
    if (!col.narrow && room >= 110) {
      var left = Math.random() < 0.5;
      lean = left ? -1 : 1;
      x = left ? col.left * (0.35 + 0.6 * Math.random()) : col.right + (w - col.right) * (0.05 + 0.6 * Math.random());
    } else {
      lean = Math.random() < 0.5 ? -1 : 1;
      x = w * (0.15 + 0.7 * Math.random());
      strength = 0.6;
    }
    var dx = lean * Math.sin(tilt), dy = Math.cos(tilt);
    if (o.x != null) { x = o.x; y = o.y; dx = o.dx; dy = o.dy; }
    if (o.strength != null) strength = o.strength;
    var pick = Math.random(), kind = pick < 0.62 ? "white" : pick < 0.85 ? "green" : "orange";
    var life = 0.7 + 0.35 * Math.random(), len = Math.min(h * 0.45, 170 + 150 * Math.random());
    // Starts fast and slows as it burns, covering `len` in all.
    var speed = 1.7 * len / life;
    meteors.push({
      x: x, y: y, vx: dx * speed, vy: dy * speed, v0: speed, born: time, life: life,
      trail: [x, y], strength: strength, kind: kind, caught: false, gone: false, heat: 0, near: 1e9,
      // Some flare briefly near the end, as real ones often do.
      flare: Math.random() < 0.3 ? 0.55 + 0.25 * Math.random() : 0
    });
  }

  function flash(x, y, tone, size) { flashes.push({ x: x, y: y, t: 0, tone: tone, size: size }); }

  function moveMeteors(dt) {
    flashes = flashes.filter(function (f) { return (f.t += dt) < 0.7; });
    meteors.forEach(function (m) {
      var n = Math.max(1, Math.ceil(dt * 120)), step = dt / n;
      for (var k = 0; k < n && !m.gone; k++) {
        var u = clamp((time - m.born) / m.life, 0, 1), ax = 0, ay = 0, pull = 0;
        for (var i = 0; i < whirls.length; i++) {
          var v = whirls[i], rx = m.x - v.x, ry = m.y - v.y, d = Math.hypot(rx, ry) || 1;
          if (v.s < 0.3 || d > CATCH) continue;
          m.near = Math.min(m.near, d);
          if (d < 14) {
            // Taken: the centre brightens in the meteor's own colour and turns
            // a little faster. A few last sparks.
            var hue = METEOR[m.kind][1];
            m.gone = true;
            feed(v, 0.7);
            flash(v.x, v.y, hue, 0.7);
            for (var q = 0; q < 7; q++) {
              var a = Math.random() * TAU, sp = 40 + 50 * Math.random();
              sparks.push({ x: v.x, y: v.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, t: 0, life: 0.25 + 0.3 * Math.random(), colour: hue });
            }
            stirred = true;
            break;
          }
          var f = (1 - d / CATCH) * v.s, turn = v.g > 0 ? 1 : -1;
          pull = Math.max(pull, f);
          ax += -rx / d * 2400 * f - ry / d * turn * 1300 * f;
          ay += -ry / d * 2400 * f + rx / d * turn * 1300 * f;
        }
        if (hole && !m.gone) {
          var bx = m.x - hole.x, by = m.y - hole.y, bd = Math.hypot(bx, by) || 1;
          if (bd < 3 * hole.unit) {
            m.gone = true;
            give(1.2);
          } else if (bd < HOLE_REACH + 6 * hole.unit) {
            var bf = (1 - bd / (HOLE_REACH + 6 * hole.unit)) * hole.s;
            pull = Math.max(pull, bf);
            ax += -bx / bd * 4200 * bf + by / bd * 1600 * bf;
            ay += -by / bd * 4200 * bf - bx / bd * 1600 * bf;
          }
        }
        if (m.gone) break;
        if (pull > 0.05 && !m.caught) {
          m.caught = true;
          m.life = Math.min(time - m.born + 1.5, 2.4);
        }
        if (m.caught) {
          // Held in orbit it heats and reddens as it goes round.
          m.heat = Math.min(1, m.heat + step * 0.7);
          var damp = 1 - 1.2 * step * pull;
          m.vx = m.vx * damp + ax * step;
          m.vy = m.vy * damp + ay * step;
        } else {
          var speed = Math.hypot(m.vx, m.vy) || 1, want = m.v0 * Math.pow(1 - u, 0.7);
          m.vx *= want / speed;
          m.vy *= want / speed;
        }
        m.x += m.vx * step;
        m.y += m.vy * step;
      }
      m.trail.unshift(m.x, m.y);
      // A caught one leaves the longer trail, so its curve can be seen.
      if (m.trail.length > (m.caught ? 64 : 36)) m.trail.length = m.caught ? 64 : 36;
    });
    meteors = meteors.filter(function (m) { return !m.gone && time - m.born < m.life; });
    if (!sky()) return;
    if (!nextMeteor) nextMeteor = time + 2.5 + 3 * Math.random();
    if (time >= nextMeteor && !hole) {
      launchMeteor();
      nextMeteor = time + METEOR_GAP[0] + (METEOR_GAP[1] - METEOR_GAP[0]) * Math.random();
    }
  }

  // --------------------------------- physics --------------------------------

  // ------------------------------- black hole --------------------------------

  // A galaxy that has been fed too much gives way.
  function collapse(v) {
    var B = window.BlackHole;
    if (off() || still() || !theme.dark || hole || !B || !B.possible()) { v.want = Math.min(v.want, FULL * 0.9); return; }
    if (!B.ready()) return;
    openHole(v.x, v.y);
    whirls.forEach(function (o) {
      if (o !== v) throwIn(o.x, o.y, o.m);
      o.t = Math.max(o.t, LIFE - (o === v ? 0.9 : 0.4));
    });
  }
  function openHole(x, y) {
    var look = window.BlackHole.look;
    // Its smallest and largest radius: at the largest its disc fills the screen.
    var size = Math.sqrt(w * h), least = clamp(size / 125, 6.5, 10.5);
    hole = {
      x: x, y: y, vx: 0, vy: 0, t: 0, s: 0, closing: 0, shut: 0, hungry: 0, m: 1, want: 1, flare: 0, glut: 0, roar: 1,
      unit: least, least: least, most: clamp(size / 17, 26, 84),
      roll: look.roll, flat: Math.max(0.3, Math.sin(look.tilt) * 1.15), fill: 0, drain: 0
    };
    if (window.Feast) window.Feast.take();
    root.classList.add("has-hole");
    held = null;
    stirred = true;
    poke();
  }
  // Something went in, worth `m` clicks.
  function give(m) {
    if (!hole || hole.shut) return;
    hole.want += m;
    hole.glut = Math.min(1.4, hole.glut + 0.5 * m);
    // The odd letter is not a meal.
    hole.hungry = Math.max(0, hole.hungry - 3 * m);
  }
  // A cloud of gas thrown to the hole from (x, y). It is torn into a stream on
  // the way, which is what feeds it, and it is pulled a little towards the meal.
  function throwIn(x, y, m) {
    if (!hole || hole.shut || !window.Feast) return;
    var dx = x - hole.x, dy = y - hole.y, d = Math.hypot(dx, dy) || 1, least = 7.5 * hole.unit;
    if (d < 1) { dx = 1; dy = 0; }
    // On the hole itself there is no way in to be seen: start it at the side.
    if (d < least) { x = hole.x + dx / d * least; y = hole.y + dy / d * least; }
    window.Feast.pour(hole, x, y, Math.round(34 + 12 * Math.min(3, m)), 12 + 0.55 * hole.unit, ["#ffffff", "#ffe9c9", "#ffd39a", "#cfdcff"], m);
    flash(x, y, "#ffe9c9", 0.55);
    hole.vx += dx / d * Math.min(d, 320) * 0.16;
    hole.vy += dy / d * Math.min(d, 320) * 0.16;
    hole.hungry = 0;
    poke();
  }

  function moveHole(dt) {
    if (!hole) return;
    var t = (hole.t += dt), F = window.Feast;
    var ate = F ? F.step(dt, hole, hole.roar) : 0;
    if (ate) give(ate);
    if (!hole.shut) {
      hole.hungry += dt;
      // Grown as far as it goes, it takes whatever is left on the screen.
      if (hole.want > SATED) hole.roar += dt * 0.9;
      // It waits for the last of it to land, but not for ever: more may be coming.
      var done = hole.want > SATED && (!F || ((!F.left() || hole.roar > 5) && (!F.busy() || hole.roar > 7)));
      if (hole.hungry > HUNGRY || done) {
        hole.shut = t;
        if (F) F.home(hole);
      }
    }
    hole.closing = hole.shut ? ease((t - hole.shut) / CLOSE) : 0;
    hole.s = ease(t / 0.9) * (1 - ease((hole.closing - 0.72) / 0.28));
    hole.fill = ease((t - 0.35) / 1.8);
    hole.drain = ease(hole.closing / 0.8);
    // It swells as things go in, and glows for a moment.
    hole.m += (hole.want - hole.m) * Math.min(1, dt * 2.6);
    hole.unit = (hole.least + (hole.most - hole.least) * (1 - Math.exp(-(hole.m - 1) / 17))) * (1 - 0.75 * hole.closing);
    hole.glut *= Math.exp(-dt * 1.8);
    hole.flare += (Math.min(1, hole.glut) - hole.flare) * Math.min(1, dt * 7);
    hole.x = clamp(hole.x + hole.vx * dt, 0, w);
    hole.y = clamp(hole.y + hole.vy * dt, 0, h);
    hole.vx *= 1 - 1.6 * dt;
    hole.vy *= 1 - 1.6 * dt;
    // Kept open a moment longer if the last of what it ate is still under way.
    if (!hole.shut || t - hole.shut < CLOSE || (F && F.busy())) return;
    hole = null;
    root.classList.remove("has-hole");
    if (F) F.reset();
    lastHole = time;
  }

  function step() {
    var dt = STEP;
    time += dt;
    ticks++;
    if (pouring && hole && ticks % 9 === 0) throwIn(pouring.x, pouring.y, 0.45);
    moveHole(dt);
    moveWhirls(dt);
    moveSparks(dt);
    stirred = false;
    // The dust that may be lit is limited, however many galaxies share it, and it
    // fades while they still turn: what is left is the stars there were.
    var total = 0;
    calm = 0;
    whirls.forEach(function (v) {
      total += Math.min(v.m, 5) * v.s;
      calm = Math.max(calm, v === held || v.into ? 1 : ease((LIFE - 0.6 - v.t) / 0.9));
    });
    share = 0.75 / Math.pow(Math.max(1, total), 0.45);
    if (hole) calm *= 1 - hole.s;

    for (var i = 0; i < motes.length; i++) {
      var m = motes[i], vx = 0, vy = 0, light = 0, tone = -1;
      if (whirls.length || hole) {
        flowAt(m.x, m.y, null, true);
        vx = flow.x;
        vy = flow.y;
        var rush = Math.sqrt(vx * vx + vy * vy);
        if (rush > 2) {
          tone = clamp(flow.core, 0, 1);
          m.way += (flow.way - m.way) * 0.15;
          light = clamp((rush - 14) / 120, 0, 1);
          // The current is read half a step ahead, so that orbits stay round.
          if (rush > 30) {
            flowAt(m.x + vx * dt / 2, m.y + vy * dt / 2, null);
            vx = flow.x;
            vy = flow.y;
          }
        }
      }
      if (m.dust) light = m.rank < share ? light * calm * flow.arm : 0;

      if (light > 0 && !m.live) {
        m.live = true;
        m.trail = restingTrail(m.x, m.y);
      }
      m.vx = vx;
      m.vy = vy;
      m.x += vx * dt;
      m.y += vy * dt;

      // Over the edge of the hole. Dust goes home unseen; a star stays gone
      // until the hole is over, then fades back in where it lived.
      if (hole && hole.s > 0.3 && !hole.shut) {
        var ox = m.x - hole.x, oy = m.y - hole.y, edge = 2.6 * hole.unit;
        if (ox * ox + oy * oy < edge * edge) {
          m.x = m.hx;
          m.y = m.hy;
          m.live = false;
          m.e = 0;
          if (!m.dust) m.veil = -1e3;
          continue;
        }
      }

      if (m.live) {
        m.e += (light - m.e) * (light > m.e ? 0.25 : whirls.length ? 0.16 : 0.07);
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
          m.tone = 0;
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
        // Between clicks the stars ease back to where they were.
        if ((!m.live && !whirls.length && !hole) || (hole && hole.shut)) {
          var bx = m.hx - m.x, by = m.hy - m.y;
          if (Math.abs(bx) + Math.abs(by) > w / 2) { m.x = m.hx; m.y = m.hy; m.veil = 0; }
          else { var back = Math.min(1, dt * (hole ? 3.2 : 1)); m.x += bx * back; m.y += by * back; }
        }
        if (m.veil < -100 && (!hole || hole.shut)) m.veil = -1.5 * Math.random();
        if (m.veil < 1 && m.veil > -100) {
          m.veil = Math.min(1, m.veil + dt);
          stirred = true;
        }
      }
    }
  }

  function drawMeteor(m) {
    var u = clamp((time - m.born) / m.life, 0, 1), t = m.trail;
    var ink = METEOR[m.kind], colour = ink[0];
    var a = m.strength * Math.pow(Math.sin(Math.PI * Math.max(u, 0.04)), 0.7) * (theme.dark ? 0.95 : 0.7);
    // Caught, it stays bright while it circles and fades as it falls in.
    if (m.caught) a = Math.max(a, 0.6 * m.strength) * clamp(m.near / 45, 0.35, 1);
    var burst = m.flare ? Math.exp(-Math.pow((u - m.flare) / 0.06, 2)) : 0;
    g.lineCap = "round";
    var n = t.length / 2 - 1;
    for (var k = 0; k < n; k++) {
      var part = 1 - k / n;
      var hue = part > 0.5 ? mix(ink[1], ink[0], (part - 0.5) * 2) : mix(ink[2], ink[1], part * 2);
      g.strokeStyle = m.heat && theme.dark ? mix(hue, "#ffa868", m.heat * 0.55) : hue;
      g.globalAlpha = Math.min(1, a * Math.pow(part, 1.3) * (1 + burst));
      g.lineWidth = 0.3 + 1.1 * part;
      g.beginPath();
      g.moveTo(t[k * 2], t[k * 2 + 1]);
      g.lineTo(t[k * 2 + 2], t[k * 2 + 3]);
      g.stroke();
    }
    glow(colour, m.x, m.y, 1.5 + 1.2 * burst, a);
    glow(ink[1], m.x, m.y, 5 + 6 * burst, (0.22 + 0.3 * burst) * a);
  }

  function drawHole() {
    window.BlackHole.draw(g, canvas, dpr, {
      x: hole.x, y: hole.y, unit: hole.unit, time: hole.t,
      mass: hole.s, fill: hole.fill, drain: hole.drain, flare: hole.flare
    });
  }

  function busy() {
    return stirred || whirls.length || sparks.length || hole;
  }

  // --------------------------------- drawing --------------------------------

  // Each moving point drags a tail along the curve it has just flown. Tails are
  // stroked together by colour and brightness, which keeps thousands cheap.
  function drawTails(long) {
    var groups = {};
    for (var i = 0; i < motes.length; i++) {
      var m = motes[i];
      if (!m.live || m.e < 0.1 || m.vx * m.vx + m.vy * m.vy < 625) continue;
      var key = m.temp * 24 + (1 + Math.round(m.way)) * 8 + Math.round(m.tone * 3) * 2 + (m.e > 0.55 ? 1 : 0);
      (groups[key] || (groups[key] = [])).push(m);
    }
    g.lineCap = "round";
    g.lineJoin = "round";
    Object.keys(groups).forEach(function (key) {
      var list = groups[key], strong = key & 1, colour = theme.lit[(key / 24) | 0][(key >> 3) % 3][(key >> 1) & 3];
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

  function draw() {
    if (!g) return;
    g.clearRect(0, 0, w, h);
    if (off() || !theme.dark) return;
    drawTails(12);

    for (var i = 0; i < motes.length; i++) {
      var m = motes[i], lit = Math.min(1, m.e);
      if (m.dust && lit < 0.04) continue;
      if (!m.dust) {
        var base = m.mag * (1 + 0.32 * amp * Math.sin(time * m.speed + m.phase)) * quietAt(m.x) * Math.max(0, m.veil);
        glow(theme.temps[m.temp], m.x, m.y, m.size, base * (1 - lit));
      }
      if (lit < 0.04) continue;
      glow(litColour(m), m.x, m.y, m.size * (m.dust ? 0.7 + 0.6 * lit : 1 + 0.3 * lit),
        lit * Math.max(quietAt(m.x), 0.66));
    }

    meteors.forEach(drawMeteor);
    whirls.forEach(function (v) {
      // The bright middle: a point, a haze, and a swell each time it is fed.
      var size = Math.sqrt(v.m), hue = v.way > 0 ? "#ffe0ae" : "#dfe7ff", on = v.s * Math.min(1, v.m);
      glow("#fffaf2", v.x, v.y, 1.5 + 0.9 * size, 0.85 * on);
      glow(hue, v.x, v.y, 5 + 6 * size, 0.24 * on);
      glow(hue, v.x, v.y, 16 + 15 * size, 0.07 * on);
      if (v.bloom) glow(hue, v.x, v.y, (9 + 13 * (1 - v.bloom)) * (0.7 + 0.3 * size), 0.4 * v.bloom * on);
    });
    flashes.forEach(function (f) {
      var u = f.t / 0.7;
      glow(typeof f.tone === "string" ? f.tone : theme.ramp[f.tone], f.x, f.y, (6 + 26 * ease(u)) * f.size, 0.4 * (1 - u));
      glow(theme.ramp[4], f.x, f.y, 2 + 3 * (1 - u), 0.8 * (1 - u));
    });
    sparks.forEach(function (s) {
      var left = 1 - s.t / s.life;
      glow(s.colour || theme.ramp[s.tone], s.x, s.y, 0.5 + 1.1 * left, left);
    });
    if (hole && window.Feast) window.Feast.draw(g, dpr, hole, glow);
    // Last, because it bends the light of everything behind it.
    if (hole) drawHole();
    g.globalAlpha = 1;
  }

  // ---------------------------------- loop ----------------------------------

  function frame(now) {
    raf = 0;
    if (sync()) return;
    // 60 fps while something is happening or falling, 30 for the drift alone,
    // 24 for plain twinkling.
    var active = busy(), drifting = sky(), every = lively() ? 1 / 60 : drifting ? 1 / 30 : 1 / 24;
    var dt = last ? (now - last) / 1000 : every;
    if (dt >= every * 0.9) {
      last = now;
      dt = Math.min(dt, 0.05);
      if (hole) window.BlackHole.pace(dt);
      idle += dt;
      // The twinkle swells and dies away, so resting is never a sudden stop.
      amp += ((drifting ? 0.7 : idle < REST_AFTER - 1.6 ? 1 : 0) - amp) * Math.min(1, dt * 2.6);
      if (active) {
        for (var n = clamp(Math.round(dt / STEP), 1, 3); n > 0; n--) step();
      } else time += dt;
      if (drifting) drift(dt);
      moveMeteors(dt);
      draw();
    }
    if ((lively() || sky() || idle < REST_AFTER) && !document.hidden && !still() && !off()) raf = requestAnimationFrame(frame);
    else last = 0;
  }

  function poke() {
    idle = 0;
    if (!raf && !still() && !off() && !document.hidden) raf = requestAnimationFrame(frame);
  }

  // One click. On a galaxy it feeds it, on empty sky it starts one, spinning the
  // other way from the last. Once there is a black hole every click feeds that.
  function play(x, y) {
    sync();
    if (off() || still() || !theme.dark) return;
    if (hole) return throwIn(x, y, 1);
    var on = whirls.filter(function (v) { return !v.into && v.t < LIFE - 0.4 && Math.hypot(v.x - x, v.y - y) < girth(v); })
      .sort(function (a, b) { return Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y); })[0];
    if (on) feed(on, 1, x, y);
    else newWhirl(x, y, (spin = -spin));
  }

  function compose() {
    applied = "" + off() + still();
    if (raf) cancelAnimationFrame(raf);
    raf = last = amp = 0;
    whirls = [];
    sparks = [];
    meteors = [];
    nextMeteor = 0;
    flashes = [];
    hole = null;
    root.classList.remove("has-hole");
    pouring = null;
    if (window.Feast) window.Feast.reset();
    held = null;
    stirred = false;
    motes.forEach(function (m) {
      m.x = m.hx;
      m.y = m.hy;
      m.vx = m.vy = m.e = 0;
      m.tone = m.way = 0;
      m.live = false;
      m.veil = 1;
    });
    canvas.style.display = off() ? "none" : "";
    root.classList.toggle("has-backdrop", !off());
    draw();
    poke();
  }

  function scrolled() {
    if (!sync()) poke();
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
    return !(e.target.closest && e.target.closest(BUSY));
  }

  function hasText(el) {
    return Array.prototype.some.call(el.childNodes, function (n) { return n.nodeType === 3 && n.textContent.trim(); });
  }

  // Whether a point is on an element's words or picture, not just in its box.
  function onWords(el, x, y) {
    var range = document.createRange();
    range.selectNodeContents(el);
    return Array.prototype.some.call(range.getClientRects(), function (q) {
      return q.width < el.offsetWidth - 1 && x > q.left - 4 && x < q.right + 4 && y > q.top - 4 && y < q.bottom + 4;
    });
  }

  function listen() {
    var passive = { passive: true }, press = null;
    function release() {
      if (press) clearTimeout(press.timer);
      press = null;
      held = pouring = null;
    }
    document.body.addEventListener("pointerdown", function (e) {
      release();
      sync();
      if (!e.isPrimary || e.button !== 0 || off() || still() || !theme.dark || !empty(e)) return;
      var p = (press = { x: e.clientX, y: e.clientY, at: Date.now(), timer: 0 });
      if (e.pointerType === "mouse") {
        p.timer = setTimeout(function () {
          // Held down it keeps growing; with a black hole, gas keeps pouring.
          if (hole) pouring = p;
          else held = newWhirl(p.x, p.y, (spin = -spin));
          poke();
        }, HOLD_AFTER);
      }
    }, passive);
    addEventListener("pointerup", function () {
      if (press && !held && !pouring && Date.now() - press.at < 600) play(press.x, press.y);
      release();
    }, passive);
    // The space beside a title belongs to its link. In the middle of all this a
    // click there is one more for the sky, and so is one on words that have been
    // eaten. (The words themselves, and the keyboard, still follow the link.)
    document.addEventListener("click", function (e) {
      if (!(hole || whirls.length) || !e.detail || e.button || e.ctrlKey || e.metaKey || e.shiftKey) return;
      var link = e.target.closest && e.target.closest("a,summary");
      if (!link || (onWords(link, e.clientX, e.clientY) && !(hole && window.Feast && window.Feast.eaten(link)))) return;
      e.preventDefault();
      play(e.clientX, e.clientY);
    }, true);
    addEventListener("pointercancel", release, passive);
    addEventListener("blur", release);
    // Opening the archive moves the page about: note afresh where things are.
    document.addEventListener("toggle", function () { if (hole && !hole.shut && window.Feast) window.Feast.take(); }, true);
    document.body.addEventListener("pointermove", function (e) {
      if (press && hole && e.pointerType === "mouse") { press.x = e.clientX; press.y = e.clientY; return; }
      // Moving means a drag or a scroll: forget the press.
      if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 12) release();
    }, passive);
    // Clicking twice in quick succession is expected here; it should not select
    // whatever text is nearby. Double-clicking on text itself still selects it.
    document.body.addEventListener("mousedown", function (e) {
      if ((e.detail > 1 || hole) && theme.dark && !still() && empty(e) && (hole || !hasText(e.target))) e.preventDefault();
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
      // Under the pointer a title would be torn up in two colours.
      "html.has-hole .post-link:hover{color:var(--text)}" +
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
    new MutationObserver(function () { readTheme(); compose(); })
      .observe(root, { attributes: true, attributeFilter: ["data-theme"] });
  }

  // For looking at from the console.
  window.Backdrop = {
    info: function () {
      return {
        galaxies: whirls.map(function (v) { return +(v.m * v.way).toFixed(2); }), meteors: meteors.length,
        hole: hole ? { size: +hole.unit.toFixed(1), fed: +hole.want.toFixed(1), closing: !!hole.shut } : null,
        feast: window.Feast ? window.Feast.info() : null,
        dust: motes.filter(function (m) { return m.dust && m.e > 0.12; }).length, moving: !!raf
      };
    }
  };

  start();
})();
