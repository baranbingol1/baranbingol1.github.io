/*
 * What the black hole of backdrop.js eats: the matter thrown to it, and the page.
 *
 * Every letter, rule and icon on the screen is a piece with a place of its own.
 * Near the hole pieces lean towards it, then come loose, swing round with the
 * gas of the disc, stretch, redden and go in. When the hole has had enough each
 * one flies back to exactly where it was.
 *
 * The page itself is never changed. A piece in flight is painted on the canvas
 * behind the page while the browser is asked not to paint the original: letters
 * through the CSS Custom Highlight API, so there are no extra elements, links
 * keep working and a screen reader notices nothing.
 */
(function () {
  "use strict";

  if (document.querySelector(".post-content")) return;

  var TAU = Math.PI * 2;
  // In units of the hole's radius: where pieces go in, where they come loose,
  // and where they start to feel it.
  var GONE = 2.75, LOOSE = 8, FELT = 14.5;
  var RULE = 16;
  var KEEP = ".theme-toggle,script,style,noscript,svg";

  var pieces = [], gas = [], mark = null, taken = false, homing = false, fonts = {}, undo = [], y0 = 0, x0 = 0;

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function ease(t) { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }

  // ------------------------------- the page ---------------------------------

  function supported() { return !!(window.Highlight && window.CSS && CSS.highlights); }

  // Inside a closed <details>, all but its summary is not there to be eaten.
  function folded(el) { var d = el.closest("details:not([open])"); return !!d && !el.closest("summary"); }
  function shown(r) { return r.width > 0 && r.height > 0 && r.bottom > -40 && r.top < innerHeight + 40 && r.right > -40 && r.left < innerWidth + 40; }

  function add(p, r) {
    p.x = r.left + r.width / 2;
    p.y = r.top + r.height / 2;
    p.w = r.width;
    p.h = r.height;
    p.state = "home";
    p.pace = 0.8 + 0.45 * Math.random();
    p.spin = (Math.random() - 0.5) * 7;
    pieces.push(p);
  }

  function letters() {
    if (!supported()) return;
    var walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) { return n.nodeValue.trim() && !n.parentElement.closest(KEEP) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT; }
    }), node, probe = document.createElement("canvas").getContext("2d");
    while ((node = walk.nextNode())) {
      var el = node.parentElement, all = document.createRange();
      all.selectNodeContents(node);
      if (folded(el) || !shown(all.getBoundingClientRect())) continue;
      var css = getComputedStyle(el), upper = css.textTransform === "uppercase", lang = (el.closest("[lang]") || document.documentElement).lang || "en";
      if (css.visibility === "hidden") continue;
      var font = [css.fontStyle, css.fontWeight, css.fontSize, css.fontFamily].join(" ");
      if (!fonts[font]) {
        probe.font = font;
        var m = probe.measureText("Hg"), up = m.fontBoundingBoxAscent, down = m.fontBoundingBoxDescent;
        // Where the baseline is, as a share of the height of a letter's box.
        fonts[font] = up ? up / (up + down) : 0.79;
      }
      for (var i = 0, s = node.nodeValue; i < s.length;) {
        var c = String.fromCodePoint(s.codePointAt(i)), from = i;
        i += c.length;
        if (!c.trim()) continue;
        var range = document.createRange();
        range.setStart(node, from);
        range.setEnd(node, i);
        var r = range.getBoundingClientRect();
        if (shown(r)) add({ kind: "letter", text: upper ? c.toLocaleUpperCase(lang) : c, font: font, base: fonts[font], colour: css.color, range: range }, r);
      }
    }
  }

  // Borders, cut into short lengths. The browser draws a border whole or not at
  // all, so all of one is taken over as soon as any of it moves.
  function rules() {
    document.querySelectorAll(".site-header,.site-footer,.page-content *").forEach(function (el) {
      if (el.closest(KEEP) || folded(el)) return;
      var css = getComputedStyle(el), r = el.getBoundingClientRect();
      ["Top", "Bottom"].forEach(function (side) {
        var thick = parseFloat(css["border" + side + "Width"]);
        if (!(thick > 0) || css["border" + side + "Style"] === "none" || !shown(r)) return;
        var line = { el: el, prop: "border" + side + "Color", hidden: false }, y = side === "Top" ? r.top : r.bottom - thick;
        for (var x = r.left; x < r.right - 0.5; x += RULE) {
          add({ kind: "rule", colour: css[line.prop], line: line }, { left: x, top: y, width: Math.min(RULE, r.right - x), height: thick });
        }
      });
    });
    var arrow = document.querySelector(".archive-toggle");
    if (!arrow) return;
    var box = arrow.getBoundingClientRect(), look = getComputedStyle(arrow, "::before");
    if (shown(box) && look.content !== "none") {
      var open = arrow.parentElement.open, size = parseFloat(look.width) || 5;
      add({ kind: "arrow", open: open, colour: look.borderRightColor || look.color }, { left: box.left, top: box.top + box.height / 2 - size / 2, width: size, height: size });
    }
  }

  function icons() {
    document.querySelectorAll(".site-footer svg,.page-content svg,.page-content img").forEach(function (el) {
      var r = el.getBoundingClientRect();
      if (folded(el) || !shown(r)) return;
      var p = { kind: "icon", el: el, img: el };
      if (el.tagName.toLowerCase() === "svg") {
        var copy = el.cloneNode(true), css = getComputedStyle(el), k = 3;
        copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
        copy.setAttribute("width", r.width * k);
        copy.setAttribute("height", r.height * k);
        copy.setAttribute("style", "color:" + css.color + ";fill:" + css.fill + ";stroke:" + css.stroke + ";stroke-width:" + css.strokeWidth);
        p.img = new Image();
        p.img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(copy));
      }
      add(p, r);
    });
  }

  // Notes where everything is. Done once, when a hole opens.
  function take() {
    reset();
    taken = true;
    x0 = scrollX;
    y0 = scrollY;
    letters();
    rules();
    icons();
    if (supported()) CSS.highlights.set("eaten", (mark = new Highlight()));
  }

  function hide(p) {
    if (p.hidden) return;
    p.hidden = true;
    if (p.range) mark.add(p.range);
    else if (p.line) {
      if (!p.line.hidden) {
        p.line.hidden = true;
        var line = p.line, was = line.el.style[line.prop];
        line.el.style[line.prop] = "transparent";
        undo.push((line.back = function () { line.el.style[line.prop] = was; line.hidden = false; }));
        pieces.forEach(function (o) { if (o.line === line) o.hidden = true; });
      }
    } else if (p.el) p.el.style.opacity = "0";
    else document.documentElement.classList.add("arrow-eaten");
  }
  function show(p) {
    if (!p.hidden) return;
    if (p.line) {
      // Only when every length of it is back in place.
      if (pieces.some(function (o) { return o.line === p.line && o.state !== "home"; })) return;
      p.line.back();
      undo = undo.filter(function (f) { return f !== p.line.back; });
      pieces.forEach(function (o) { if (o.line === p.line) o.hidden = false; });
      return;
    }
    p.hidden = false;
    if (p.range) mark.delete(p.range);
    else if (p.el) p.el.style.opacity = "";
    else document.documentElement.classList.remove("arrow-eaten");
  }

  // Everything back at once.
  function reset() {
    undo.forEach(function (f) { f(); });
    pieces.forEach(function (p) { if (p.kind === "icon") p.el.style.opacity = ""; });
    document.documentElement.classList.remove("arrow-eaten");
    if (supported()) CSS.highlights.delete("eaten");
    undo = [];
    pieces = [];
    gas = [];
    mark = null;
    taken = homing = false;
  }

  // --------------------------------- falling --------------------------------

  // Whatever falls goes round in the plane of the disc, which we see at a slant:
  // far out not at all, close in as flat as the disc itself. `f` is a place in
  // that plane, `r` from the hole and `a` round it.
  function flat(hole, r) { return hole.flat + (1 - hole.flat) * ease((r / hole.unit - 3) / 8); }
  function place(hole, f) {
    var x = f.r * Math.cos(f.a), y = f.r * Math.sin(f.a) * flat(hole, f.r), c = Math.cos(hole.roll), s = Math.sin(hole.roll);
    f.x = hole.x + c * x + s * y;
    f.y = hole.y - (c * y - s * x);
  }
  function enter(hole, f, x, y) {
    var dx = x - hole.x, dy = hole.y - y, c = Math.cos(hole.roll), s = Math.sin(hole.roll);
    var u = c * dx - s * dy, v = s * dx + c * dy, r = Math.hypot(u, v);
    for (var i = 0; i < 4; i++) r = Math.hypot(u, v / flat(hole, r));
    f.r = r;
    f.a = Math.atan2(v / flat(hole, r), u);
    f.k = 0;
    f.x = x;
    f.y = y;
  }
  // One step. Inner things go round faster than outer ones, as planets do, so
  // whatever has any size is drawn out into an arc.
  function fall(hole, f, dt, pace, rush) {
    var q = f.r / hole.unit;
    f.k = Math.min(1, f.k + dt * 1.7);
    var k = f.k * f.k * pace * hole.s;
    f.a += Math.min(8, 44 * Math.pow(Math.max(q, 1), -1.5)) * k * dt;
    f.r -= (hole.unit * (2 + 7 / q) * (1 + q * q / 160) + (rush || 0) * f.r) * k * dt;
    var x = f.x, y = f.y;
    place(hole, f);
    f.vx = (f.x - x) / dt;
    f.vy = (f.y - y) / dt;
    return f.r < GONE * hole.unit;
  }

  // A cloud of glowing gas at (x, y): `n` grains across `size` pixels.
  function pour(hole, x, y, n, size, colours, worth) {
    for (var i = 0; i < n; i++) {
      var a = Math.random() * TAU, d = size * Math.sqrt(-Math.log(1 - 0.98 * Math.random())) * 0.6, f = {};
      enter(hole, f, x + d * Math.cos(a), y + d * Math.sin(a));
      f.pace = 0.94 + 0.12 * Math.random();
      f.size = 0.55 + 1.15 * Math.random() * Math.random();
      f.colour = colours[(Math.random() * colours.length) | 0];
      f.worth = worth / n;
      f.trail = [];
      f.t = 0;
      gas.push(f);
    }
    if (gas.length > 900) gas.splice(0, gas.length - 900);
  }

  // Moves everything on; returns how much went in, in clicks' worth.
  function step(dt, hole, reach) {
    var ate = 0;
    gas = gas.filter(function (f) {
      f.t += dt;
      f.trail.unshift(f.x, f.y);
      if (f.trail.length > 18) f.trail.length = 18;
      if (!fall(hole, f, dt, f.pace * 1.15, 1.1)) return true;
      ate += f.worth;
      return false;
    });
    if (!taken) return ate;
    var sx = x0 - scrollX, sy = y0 - scrollY, loose = LOOSE * hole.unit * hole.s * reach, felt = FELT * hole.unit * hole.s * reach;
    pieces.forEach(function (p) {
      if (p.state === "gone") return;
      if (p.state === "fall") {
        if (fall(hole, p.f, dt, p.pace)) { p.state = "gone"; ate += p.kind === "letter" ? 0.03 : p.kind === "icon" ? 0.3 : 0.01; }
        return;
      }
      var hx = p.x + sx, hy = p.y + sy;
      if (p.state === "back") {
        p.t += dt;
        if (p.t >= p.time) { p.state = "home"; p.lean = 1e-3; p.lx = p.ly = 0; }
        return;
      }
      var dx = hole.x - hx, dy = hole.y - hy, d = Math.hypot(dx, dy) || 1;
      if (d < loose * p.pace && !homing) {
        hide(p);
        p.state = "fall";
        enter(hole, (p.f = {}), hx + (p.lx || 0), hy + (p.ly || 0));
        p.rot = 0;
      } else if (d < felt) {
        // Leaning, and trembling a little just before it goes.
        var pull = Math.min(1, (felt - d) / (felt - loose * 0.8));
        hide(p);
        p.lean = pull;
        var by = pull * pull * hole.unit * 0.62, shake = pull > 0.7 ? (pull - 0.7) * 2.2 : 0;
        p.lx = dx / d * by + (Math.random() - 0.5) * shake;
        p.ly = dy / d * by + (Math.random() - 0.5) * shake;
      } else if (p.lean) { p.lean = p.lx = p.ly = 0; show(p); }
    });
    return ate;
  }

  // The hole is closing: everything eaten sets off for home, nearest first.
  function home(hole) {
    homing = true;
    var far = Math.hypot(innerWidth, innerHeight);
    pieces.forEach(function (p) {
      if (p.state !== "gone" && p.state !== "fall") return;
      var d = Math.hypot(p.x - hole.x, p.y - hole.y) / far;
      p.fromR = p.state === "fall" ? p.f : null;
      p.state = "back";
      p.t = -0.1 - 0.75 * d - 0.25 * Math.random();
      p.time = 0.75 + 0.35 * Math.random();
    });
  }

  // --------------------------------- drawing --------------------------------

  function mixTo(p, t) {
    if (!p.rgb) p.rgb = (p.colour && p.colour.match(/[\d.]+/g) || [230, 230, 230]).slice(0, 3).map(Number);
    var hot = t < 0.5 ? [255, 214, 160] : [255, 150, 80], u = t < 0.5 ? t * 2 : 1;
    return "rgb(" + p.rgb.map(function (v, i) { return Math.round(v + (hot[i] - v) * u); }).join(",") + ")";
  }

  function paint(g, p, x, y, alpha, rot, along, stretch, scale, heat, dpr) {
    if (alpha < 0.01) return;
    g.globalAlpha = Math.min(1, alpha);
    var c = Math.cos(along), s = Math.sin(along), a = scale * stretch, b = scale / Math.sqrt(stretch);
    // Turn to the direction of flight, stretch along it, turn back, then spin.
    var m11 = c * c * a + s * s * b, m12 = c * s * (a - b), m22 = s * s * a + c * c * b, cr = Math.cos(rot), sr = Math.sin(rot);
    g.setTransform(dpr * (m11 * cr + m12 * sr), dpr * (m12 * cr + m22 * sr), dpr * (m12 * cr - m11 * sr), dpr * (m22 * cr - m12 * sr), x * dpr, y * dpr);
    if (p.kind === "icon") {
      if (p.img.complete && p.img.naturalWidth !== 0) g.drawImage(p.img, -p.w / 2, -p.h / 2, p.w, p.h);
    } else if (p.kind === "letter") {
      if (g.font !== p.font && p.font !== paint.font) { g.font = p.font; paint.font = p.font; }
      g.fillStyle = heat > 0 ? mixTo(p, heat) : p.colour;
      g.fillText(p.text, -p.w / 2, p.h * (p.base - 0.5));
    } else if (p.kind === "rule") {
      g.fillStyle = heat > 0 ? mixTo(p, heat) : p.colour;
      g.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
    } else {
      g.strokeStyle = p.colour;
      g.lineWidth = 1.4;
      g.beginPath();
      if (p.open) { g.moveTo(-p.w / 2, -p.w / 4); g.lineTo(0, p.w / 4); g.lineTo(p.w / 2, -p.w / 4); }
      else { g.moveTo(-p.w / 4, -p.w / 2); g.lineTo(p.w / 4, 0); g.lineTo(-p.w / 4, p.w / 2); }
      g.stroke();
    }
  }

  function draw(g, dpr, hole, glow) {
    if (!gas.length && !taken) return;
    var sx = x0 - scrollX, sy = y0 - scrollY;
    g.save();
    g.textBaseline = "alphabetic";
    paint.font = "";
    pieces.forEach(function (p) {
      if (p.state === "gone" || !p.hidden) return;
      var hx = p.x + sx, hy = p.y + sy;
      if (p.state === "home") return paint(g, p, hx + (p.lean ? p.lx : 0), hy + (p.lean ? p.ly : 0), 1, 0, 0, 1, 1, 0, dpr);
      if (p.state === "back") {
        var u = clamp(p.t / p.time, 0, 1), e = 1 - Math.pow(1 - u, 3), turn = (1 - e) * 1.9, dx = hx - hole.x, dy = hy - hole.y;
        if (p.t < 0) return;
        var c = Math.cos(turn), s = Math.sin(turn);
        return paint(g, p, hole.x + (dx * c - dy * s) * e, hole.y + (dx * s + dy * c) * e, ease(u * 2.5), (1 - e) * p.spin * 0.6, 0, 1, 0.3 + 0.7 * e, 0, dpr);
      }
      var f = p.f, q = f.r / hole.unit, near = clamp((8 - q) / 5, 0, 1) * f.k, speed = Math.hypot(f.vx || 0, f.vy || 0);
      paint(g, p, f.x, f.y, clamp((q - GONE) / 0.5, 0, 1), f.k * f.k * p.spin * clamp(1 - q / 14, 0, 1), Math.atan2(f.vy || 0, f.vx || 1),
        1 + near * near * Math.min(2.2, speed / 160), 1 - 0.45 * near, near, dpr);
    });
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.lineCap = "round";
    // Light adds up, so where the stream is dense it glows.
    g.globalCompositeOperation = "lighter";
    gas.forEach(function (f) {
      var q = f.r / hole.unit, a = ease(f.t / 0.2) * clamp((q - GONE) / 0.6, 0, 1), t = f.trail;
      g.strokeStyle = f.colour;
      // Two strokes: a faint long one and a brighter short one, tapering off.
      [[t.length, 0.5, 0.2], [8, 1, 0.3]].forEach(function (pass) {
        g.lineWidth = f.size * pass[1];
        g.globalAlpha = pass[2] * a;
        g.beginPath();
        g.moveTo(f.x, f.y);
        for (var i = 0; i < Math.min(pass[0], t.length); i += 2) g.lineTo(t[i], t[i + 1]);
        g.stroke();
      });
      glow(f.colour, f.x, f.y, f.size * 0.8, 0.8 * a);
      glow("#ffb870", f.x, f.y, f.size * 3.4, 0.1 * a);
    });
    g.restore();
  }

  function count(state) { return pieces.filter(function (p) { return p.state === state; }).length; }

  var css = document.createElement("style");
  css.textContent = "::highlight(eaten){color:transparent;-webkit-text-fill-color:transparent;text-decoration-color:transparent}html.arrow-eaten .archive-toggle::before{opacity:0!important}";
  document.head.appendChild(css);

  window.Feast = {
    take: take, reset: reset, pour: pour, step: step, home: home, draw: draw,
    // Whether anything is still on its way anywhere.
    busy: function () { return gas.length > 0 || pieces.some(function (p) { return p.state === "back" || p.state === "fall"; }); },
    // Whether any of an element is missing just now.
    eaten: function (el) {
      return pieces.some(function (p) { return p.state !== "home" && (p.range ? el.contains(p.range.startContainer) : p.el && el.contains(p.el)); });
    },
    // How much of what is on the screen has not been touched yet.
    left: function () { return count("home"); },
    info: function () { return { pieces: pieces.length, gas: gas.length, home: count("home"), falling: count("fall"), gone: count("gone"), back: count("back"), hidden: pieces.filter(function (p) { return p.hidden; }).length }; }
  };
})();
