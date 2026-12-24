/*
 * Ebru, Turkish paper marbling, for the light theme.
 *
 * Paint floats on thickened water. A drop spreads and pushes what is already
 * there aside without ever mixing with it; an awl pulled through drags the paint
 * along. Both are worked out exactly, as displacements that keep every colour's
 * area, and each patch of colour is an outline rather than pixels, so lines stay
 * sharp however long they are worked.
 *
 * On the home page, clicking empty space drops paint, holding feeds the drop and
 * dragging with a mouse pulls an awl through. The paint goes over the words and
 * paints them too: each pigment has a colour for letters that stays easy to read
 * on it. Left alone, the paint fades. On a post there is only the small piece at
 * the end, for finish.js.
 *
 * Not drawn with forced colours, more contrast, reduced transparency or in print;
 * with reduced motion clicks do nothing.
 */
(function () {
  "use strict";

  var root = document.documentElement;
  var post = !!document.querySelector(".post-content");

  var TAU = Math.PI * 2;
  // Traditional pigments, and the colour each gives to letters under it.
  var PIGMENTS = [
    { id: "black", hex: "#26221f", ink: "#f0c987" },
    { id: "indigo", hex: "#2b4470", ink: "#ffe2a8" },
    { id: "turquoise", hex: "#5a9f9b", ink: "#1d1420" },
    { id: "green", hex: "#3f5f41", ink: "#f8ecb4" },
    { id: "ochre", hex: "#cf9a3f", ink: "#1c2a55" },
    { id: "tan", hex: "#d6b98a", ink: "#7c1f16" },
    { id: "red", hex: "#b5432f", ink: "#fff3da" },
    { id: "crimson", hex: "#93213f", ink: "#ffdfc4" },
    { id: "white", hex: "#fbf8f0", ink: "#2b4470" },
    { id: "sand", hex: "#e6d3ad", ink: "#2b4470" }
  ];
  // The order clicks use them in.
  var TURNS = ["indigo", "ochre", "red", "green", "black", "tan"];
  // Longest edge of an outline, and how far a point may be off a straight line
  // before it is worth keeping, in CSS pixels.
  var EDGE = 5, FLAT = 0.05, MAX_POINTS = post ? 170000 : 60000;
  // How quickly a drop opens, how long untouched paint stays, how wide the awl is.
  var OPENING = 0.17, REST = 24, FADE = 2.5, AWL = 9;
  var BUSY = "a,button,input,textarea,select,summary,label,video,audio,canvas,img,pre,[role=button],[contenteditable]";

  var mqStill = matchMedia("(prefers-reduced-motion: reduce)");
  var mqOff = matchMedia("(forced-colors: active), (prefers-contrast: more), (prefers-reduced-transparency: reduce)");

  var canvas, g, w = 0, h = 0, dpr = 1, raf = 0, last = 0;
  var shapes = [], drops = [], tiles = {}, slack = 1, points = 0, dirty = true;
  var script = null;
  var idle = 0, fade = 1, slow = 0, turn = 0, pointer = { x: 0, y: 0 }, press = null;

  function light() { return root.getAttribute("data-theme") !== "dark"; }
  function still() { return mqStill.matches; }
  function off() { return post ? false : mqOff.matches || !light(); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function rnd(a, b) { return a + (b - a) * Math.random(); }
  function byId(id) { for (var i = 0; i < PIGMENTS.length; i++) if (PIGMENTS[i].id === id) return i; return 0; }

  // ------------------------------------------------------------------ paint

  function outline(c, x, y, r) {
    var n = 16, p = new Float32Array(64), a0 = Math.random() * TAU;
    for (var i = 0; i < n; i++) {
      p[i * 2] = x + Math.cos(a0 + i / n * TAU) * r;
      p[i * 2 + 1] = y + Math.sin(a0 + i / n * TAU) * r;
    }
    return { c: c, n: n, p: p, x0: x - r, y0: y - r, x1: x + r, y1: y + r };
  }

  // A drop of colour c that opens to radius r.
  function drop(c, x, y, r) {
    shapes.push(outline(c, x, y, 0.6));
    var d = { x: x, y: y, area: r * r, given: 0, t: 0 };
    drops.push(d);
    idle = 0;
    wake();
    return d;
  }

  // Everything already on the water moves out of the way of the opening drops:
  // a point at distance d goes to sqrt(d*d + area), which keeps all areas.
  var bx = new Float64Array(64), by = new Float64Array(64), ba = new Float64Array(64);
  function spread(dt) {
    var n = 0, i, k;
    for (i = 0; i < drops.length && n < 64; i++) {
      var d = drops[i];
      d.t += dt;
      var give = (d.area - d.given) * (1 - Math.exp(-dt / OPENING));
      if (d.area - d.given - give < Math.max(0.4, d.area * 0.004) && !d.fed) give = d.area - d.given;
      d.given += give;
      if (give <= 0) continue;
      bx[n] = d.x;
      by[n] = d.y;
      ba[n++] = give;
    }
    if (!n) { drops = drops.filter(function (d) { return d.area - d.given > 0 || d.fed; }); return; }
    // The drops push each other as well.
    for (i = 0; i < drops.length; i++) {
      var e = drops[i], ox = 0, oy = 0;
      for (k = 0; k < n; k++) {
        var ex = e.x - bx[k], ey = e.y - by[k], e2 = ex * ex + ey * ey;
        if (e2 < 4) continue;
        var f = Math.sqrt(1 + ba[k] / e2) - 1;
        ox += ex * f;
        oy += ey * f;
      }
      e.x += ox;
      e.y += oy;
    }
    for (var s = 0; s < shapes.length; s++) {
      var p = shapes[s].p, end = shapes[s].n * 2;
      for (i = 0; i < end; i += 2) {
        var x = p[i], y = p[i + 1], ux = 0, uy = 0;
        for (k = 0; k < n; k++) {
          var dx = x - bx[k], dy = y - by[k], q = ba[k] / (dx * dx + dy * dy + 1e-9);
          q = q > 0.03 ? Math.sqrt(1 + q) - 1 : q * 0.5;
          ux += dx * q;
          uy += dy * q;
        }
        p[i] = x + ux;
        p[i + 1] = y + uy;
      }
      tidy(shapes[s]);
    }
    drops = drops.filter(function (d) { return d.area - d.given > 0 || d.fed; });
    dirty = true;
  }

  // The tip of the awl at (x, y) moves by (mx, my) and drags the paint. The flow
  // has no sources or sinks, so areas are kept here too; the paint right at the
  // tip moves with it and the pull dies away over `soft` pixels.
  function pull(x, y, mx, my, soft) {
    var len = Math.hypot(mx, my);
    if (len < 0.01) return;
    var steps = Math.ceil(len / Math.min(3.5, soft * 0.4)), sx = mx / steps, sy = my / steps, reach = soft * 12, r2max = reach * reach;
    // The box it can touch.
    var X0 = x + Math.min(0, mx) - reach, X1 = x + Math.max(0, mx) + reach;
    var Y0 = y + Math.min(0, my) - reach, Y1 = y + Math.max(0, my) + reach;
    function move(p, end) {
      for (var i = 0; i < end; i += 2) {
        var px = p[i], py = p[i + 1];
        if (px < X0 || px > X1 || py < Y0 || py > Y1) continue;
        var cx = x, cy = y;
        for (var k = 0; k < steps; k++) {
          var qx = px - cx, qy = py - cy, r2 = qx * qx + qy * qy;
          cx += sx;
          cy += sy;
          if (r2 >= r2max) continue;
          var r = Math.sqrt(r2), win = 1 - r2 / r2max, fall = 1 / (1 + r / soft), f = win * win * fall;
          px += sx * f;
          py += sy * f;
          if (r > 1e-4) {
            var df = (-4 * r / r2max * win * fall - win * win * fall * fall / soft) / r * (sx * qy - sy * qx);
            px += df * qy;
            py -= df * qx;
          }
        }
        p[i] = px;
        p[i + 1] = py;
      }
    }
    var one = [0, 0];
    drops.forEach(function (d) { one[0] = d.x; one[1] = d.y; move(one, 2); d.x = one[0]; d.y = one[1]; });
    for (var s = 0; s < shapes.length; s++) {
      var t = shapes[s];
      if (t.x1 < X0 || t.x0 > X1 || t.y1 < Y0 || t.y0 > Y1) continue;
      move(t.p, t.n * 2);
      tidy(t);
    }
    dirty = true;
    idle = 0;
  }

  // Keeps an outline's points close enough together to bend smoothly, and drops
  // the ones that say nothing.
  var spare = new Float32Array(1 << 16);
  function tidy(s) {
    var p = s.p, n = s.n, m = 0, x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    var flat = FLAT * slack, edge = EDGE * Math.sqrt(slack);
    if (spare.length < n * 8 + 16) spare = new Float32Array(n * 12 + 16);
    var kx = p[n * 2 - 2], ky = p[n * 2 - 1];
    for (var i = 0; i < n; i++) {
      var x = p[i * 2], y = p[i * 2 + 1], j = i + 1 < n ? i + 1 : 0, nx = p[j * 2], ny = p[j * 2 + 1];
      // Off the screen it matters less.
      var out = x < -60 || y < -60 || x > w + 60 || y > h + 60, far = out ? 6 : 1;
      var ax = nx - kx, ay = ny - ky, al = Math.sqrt(ax * ax + ay * ay);
      if (n - (i - m) > 12 && al < edge * far && al > 0.2 && Math.abs((x - kx) * ay - (y - ky) * ax) < flat * far * al &&
          (x - kx) * ax + (y - ky) * ay > 0 && (nx - x) * ax + (ny - y) * ay > 0) continue;
      spare[m * 2] = x;
      spare[m * 2 + 1] = y;
      m++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      var dx = nx - x, dy = ny - y, l = Math.sqrt(dx * dx + dy * dy);
      if (l > edge * far) {
        // Halfway along the curve through the neighbours, if they are evenly
        // spaced enough to say where that is.
        var q = j + 1 < n ? j + 1 : 0, hx = (x + nx) / 2, hy = (y + ny) / 2;
        var bxx = x - kx, byy = y - ky, cxx = p[q * 2] - nx, cyy = p[q * 2 + 1] - ny;
        var bl = Math.sqrt(bxx * bxx + byy * byy), cl = Math.sqrt(cxx * cxx + cyy * cyy);
        if (l < 60 && bl > l * 0.3 && cl > l * 0.3 && bl < l * 3 && cl < l * 3 && bxx * dx + byy * dy > 0.5 * bl * l && cxx * dx + cyy * dy > 0.5 * cl * l) {
          hx += (bxx / bl - cxx / cl) * l / 8;
          hy += (byy / bl - cyy / cl) * l / 8;
        }
        spare[m * 2] = hx;
        spare[m * 2 + 1] = hy;
        m++;
        kx = hx;
        ky = hy;
      } else {
        kx = x;
        ky = y;
      }
    }
    if (s.p.length < m * 2) s.p = new Float32Array(m * 3);
    s.p.set(spare.subarray(0, m * 2));
    s.n = m;
    s.path = null;
    s.x0 = x0;
    s.y0 = y0;
    s.x1 = x1;
    s.y1 = y1;
  }

  // Paint pushed well off the tray is gone; and if there is far too much of it,
  // outlines are kept a little more loosely.
  function sweepUp() {
    var far = 160;
    shapes = shapes.filter(function (s) { return s.n > 2 && s.x1 > -far && s.y1 > -far && s.x0 < w + far && s.y0 < h + far; });
    points = 0;
    shapes.forEach(function (s) { points += s.n; });
    slack = points > MAX_POINTS ? Math.min(12, slack * 1.25) : Math.max(1, slack * 0.98);
  }

  // ---------------------------------------------------------------- drawing

  // Ground pigment is never quite even: each colour is a small tile of grain.
  function tile(c) {
    if (!tiles[c]) {
      var v = parseInt(PIGMENTS[c].hex.slice(1), 16), n = post ? 256 : 128;
      var t = document.createElement("canvas");
      t.width = t.height = n;
      var x = t.getContext("2d"), img = x.createImageData(n, n), a = img.data;
      var seed = c * 977 + 13;
      function r() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
      // Soft clouds that wrap round, plus fine specks.
      var waves = [];
      for (var k = 0; k < 9; k++) waves.push([Math.round(r() * 8 - 4), Math.round(r() * 8 - 4), r() * TAU]);
      for (var j = 0; j < n; j++) for (var i = 0; i < n; i++) {
        var cloud = 0;
        for (k = 0; k < 9; k++) cloud += Math.sin((waves[k][0] * i + waves[k][1] * j) / n * TAU + waves[k][2]);
        var lum = (cloud * 1.3 + (r() - 0.5) * 13 + (r() > 0.996 ? 16 : 0)), q = (j * n + i) * 4;
        a[q] = (v >> 16) + lum;
        a[q + 1] = ((v >> 8) & 255) + lum;
        a[q + 2] = (v & 255) + lum;
        a[q + 3] = 255;
      }
      x.putImageData(img, 0, 0);
      tiles[c] = t;
    }
    return tiles[c];
  }

  function paint(ctx, scale, layer) {
    var fills = [];
    for (var s = 0; s < shapes.length; s++) {
      var t = shapes[s], p = t.p, end = t.n * 2;
      if (t.x1 < 0 || t.y1 < 0 || t.x0 > w || t.y0 > h) continue;
      if (!fills[t.c]) {
        fills[t.c] = ctx.createPattern(layer == null ? tile(t.c) : layerTiles(t.c)[layer], "repeat");
        if (fills[t.c].setTransform) fills[t.c].setTransform(new DOMMatrix([1 / scale, 0, 0, 1 / scale, 0, 0]));
      }
      ctx.fillStyle = fills[t.c];
      // Kept until it next moves: it is filled three times over the page.
      if (!t.path) {
        t.path = new Path2D();
        t.path.moveTo(p[0], p[1]);
        for (var i = 2; i < end; i += 2) t.path.lineTo(p[i], p[i + 1]);
      }
      ctx.fill(t.path);
    }
  }

  // Over the page, paint has to do two things at once: cover the paper with its own
  // colour and turn the dark letters into another. Three layers with different
  // blend modes, exclusion then multiply then screen, can together turn any pair
  // of colours (paper, letter) into any other pair, edges of letters included.
  var LAYERS = ["exclusion", "multiply", "screen"], layers = [], PAPER = [252, 251, 249], LETTER = [23, 22, 26];
  function solve(paint, letter, i) {
    var a = (paint - letter) / (PAPER[i] - LETTER[i]), b = (paint - a * PAPER[i]) / 255, c;
    // Not every pair can be had: then the paint is right and the letter near it.
    if (b > 1) { b = 1; a = (paint - 255) / PAPER[i]; }
    b = clamp(b, 0, 1);
    c = clamp(a + b, 0, 1);
    var k = Math.max(0, b + c - 1), u = k < 1 ? (b - k) / (1 - k) : 0, v = k < 1 ? (c - k) / (1 - k) : 0, m = u + v;
    return [m > 0 ? u / m : 0, m, k];
  }
  function layerTiles(c) {
    if (tiles["l" + c]) return tiles["l" + c];
    var n = 128, src = tile(c), data = src.getContext("2d").getImageData(0, 0, n, n).data;
    var letter = parseInt((PIGMENTS[c].ink || "#17161a").slice(1), 16), L = [letter >> 16, (letter >> 8) & 255, letter & 255];
    var out = LAYERS.map(function () { var t = document.createElement("canvas"); t.width = t.height = n; return t; });
    var ctxs = out.map(function (t) { return t.getContext("2d"); }), imgs = ctxs.map(function (x) { return x.createImageData(n, n); }), memo = {};
    for (var q = 0; q < data.length; q += 4) for (var i = 0; i < 3; i++) {
      var key = i * 256 + data[q + i], ans = memo[key] || (memo[key] = solve(data[q + i], L[i], i));
      for (var z = 0; z < 3; z++) { imgs[z].data[q + i] = Math.round(ans[z] * 255); imgs[z].data[q + 3] = 255; }
    }
    ctxs.forEach(function (x, z) { x.putImageData(imgs[z], 0, 0); });
    return (tiles["l" + c] = out);
  }
  function drawOnPage() {
    layers.forEach(function (l, z) {
      l.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      l.ctx.clearRect(0, 0, w, h);
      l.canvas.style.display = shapes.length ? "block" : "none";
      if (shapes.length) paint(l.ctx, dpr, z);
    });
  }

  // Small grey print would be lost in the paint, so words with paint on them are
  // first made as dark as the titles.
  var words = null, under = 0;
  function darken() {
    under = 0;
    if (!words) words = Array.prototype.slice.call(document.querySelectorAll(".site-footer p,.site-footer a,.page-content h2,.page-content p,.post-meta,.archive-toggle"));
    words.forEach(function (n) {
      var r = fade === 1 && shapes.length ? n.getBoundingClientRect() : null;
      n.classList.toggle("in-paint", !!r && shapes.some(function (s) { return s.x1 > r.left && s.x0 < r.right && s.y1 > r.top && s.y0 < r.bottom; }));
    });
  }

  function draw() {
    dirty = false;
    if (!post && (!shapes.length || ++under > 12)) darken();
    if (!post) return drawOnPage();
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    paint(g, dpr);
  }

  // ------------------------------------------------------------------- loop

  function busy() { return drops.length || press || script || (shapes.length && !post && fade < 1) || dirty; }

  function frame(now) {
    raf = 0;
    var dt = last ? Math.min(0.04, (now - last) / 1000) : 1 / 60;
    last = now;
    if (off()) return hush();
    if (press) follow(dt);
    if (script) runScript(dt);
    if (drops.length) spread(dt);
    if (!post && shapes.length) {
      idle += dt;
      fade = idle > REST ? 1 - (idle - REST) / FADE : 1;
      if (fade <= 0) { shapes = []; drops = []; fade = 1; dirty = true; }
      see(fade);
    }
    if (dirty) { sweepUp(); draw(); }
    // Too much for this machine at full sharpness: a little less of it.
    slow = slow * 0.9 + (dt > 0.026 ? 0.1 : 0);
    if (!post && slow > 0.7 && dpr > 1) { slow = 0; dpr = Math.max(1, dpr - 0.5); size(); draw(); }
    if (busy()) raf = requestAnimationFrame(frame);
    else {
      last = 0;
      if (!post) darken();
      // Nothing moves until the paint is due to fade.
      if (!post && shapes.length) { clearTimeout(frame.later); frame.later = setTimeout(function () { idle = Math.max(idle, REST + 0.01); fade = 0.999; darken(); wake(); }, Math.max(0, REST - idle) * 1000); }
    }
  }
  function see(a) { layers.forEach(function (l) { if (l.a !== a) l.canvas.style.opacity = l.a = a; }); }
  function wake() {
    clearTimeout(frame.later);
    if (!raf && !document.hidden) { last = 0; raf = requestAnimationFrame(frame); }
  }
  function hush() {
    shapes = [];
    drops = [];
    script = press = null;
    draw();
  }

  // ------------------------------------------------------- the end of a post
  // Small pieces played out step by step with the same tools.

  function runScript(dt) {
    var step = script.steps[script.at];
    if (!step) { if (!drops.length) script = null; return; }
    if (!script.state) script.state = step.start ? step.start() : {};
    if (step.run(script.state, dt) === false) return;
    script.at++;
    script.state = null;
  }
  // Works it through at once, for readers who prefer no motion.
  function finishNow() {
    for (var k = 0; k < 6000 && (script || drops.length); k++) {
      if (script) runScript(1 / 40);
      if (drops.length) spread(1 / 40);
      if (k % 30 === 0) sweepUp();
    }
    dirty = true;
  }

  function wait(t) { return { run: function (s, dt) { s.t = (s.t || 0) + dt; return s.t >= t; } }; }
  // Lets the paint finish opening.
  function calm() { return { run: function () { return !drops.length; } }; }
  function put(c, x, y, r) {
    return { run: function (s, dt) {
      if (!s.t) drop(byId(c), x, y, r);
      s.t = (s.t || 0) + dt;
      return s.t > 0.09;
    } };
  }
  // Pulls the awl along a line through `pts`, `speed` pixels a second.
  function awl(pts, speed, soft) {
    var lens = [0];
    for (var i = 1; i < pts.length; i++) lens.push(lens[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    var total = lens[lens.length - 1];
    function at(d) {
      d = clamp(d, 0, total);
      for (var k = 1; k < lens.length - 1 && lens[k] < d; k++);
      var u = (d - lens[k - 1]) / (lens[k] - lens[k - 1] || 1);
      return [pts[k - 1][0] + (pts[k][0] - pts[k - 1][0]) * u, pts[k - 1][1] + (pts[k][1] - pts[k - 1][1]) * u];
    }
    return { run: function (s, dt) {
      s.d = s.d || 0;
      var from = at(s.d), goal = Math.min(total, s.d + speed * dt);
      while (s.d < goal - 1e-6) {
        s.d = Math.min(goal, s.d + 6);
        var to = at(s.d);
        pull(from[0], from[1], to[0] - from[0], to[1] - from[1], soft);
        from = to;
      }
      return s.d >= total - 1e-6;
    } };
  }
  // One hatip motif, or a flower, on bare paper; `which` picks it.
  var DARK = { black: "ochre", turquoise: "indigo", crimson: "red", red: "white", green: "turquoise", white: "ochre" };
  function motif(which) {
    var pale = !light(), cx = w / 2, cy = h / 2, R = Math.min(w, h) * 0.2, soft = R * 0.16;
    function c(name) { return pale ? DARK[name] || name : name; }
    function nest(list) { return list.map(function (n, k) { return put(c(n), cx, cy, R * [1, 0.86, 0.66, 0.4][k]); }).reduce(function (all, step) { return all.concat(step, wait(0.22)); }, []); }
    function at(pts) { return pts.map(function (q) { return [cx + q[0] * R, cy + q[1] * R]; }); }
    if (which === 0) return nest(["black", "turquoise", "red"]).concat(calm(), wait(0.15), awl(at([[0, -2.2], [0, 2.3]]), R * 6, soft));
    if (which === 1) return nest(["black", "crimson", "red", "white"]).concat(calm(), wait(0.15), [[0, -1], [0, 1], [1, 0], [-1, 0]].map(function (d) {
      return awl(at([[d[0] * 2.2, d[1] * 2.2], [d[0] * 0.34, d[1] * 0.34]]), R * 8, soft);
    }));
    // Six pulls out from the middle, then six in between them: a star flower.
    return nest(["black", "green", "ochre", "red"]).concat(calm(), wait(0.15), [0, 1, 2, 3, 4, 5].map(function (i) {
      var a = i / 6 * TAU - TAU / 4;
      return awl(at([[Math.cos(a) * 0.5, Math.sin(a) * 0.5], [Math.cos(a) * 2.2, Math.sin(a) * 2.2]]), R * 11, soft);
    }), [0, 1, 2, 3, 4, 5].map(function (i) {
      var a = (i + 0.5) / 6 * TAU - TAU / 4;
      return awl(at([[Math.cos(a) * 2.1, Math.sin(a) * 2.1], [Math.cos(a) * 0.55, Math.sin(a) * 0.55]]), R * 11, soft);
    }));
  }
  // With `quiet` it is simply there, finished.
  function embed(target, which, quiet) {
    canvas = target;
    g = canvas.getContext("2d");
    w = canvas.clientWidth;
    h = canvas.clientHeight;
    dpr = Math.min(2.5, window.devicePixelRatio || 1);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    shapes = [];
    drops = [];
    tiles = {};
    dirty = true;
    script = { steps: motif(which), at: 0, state: null };
    if (quiet || still()) finishNow();
    wake();
  }
  if (post) {
    window.Ebru = { embed: embed, info: function () { return { shapes: shapes.length, playing: !!script, moving: !!raf }; } };
    return;
  }

  // --------------------------------------------------------------- the page

  function down(x, y, kind) {
    idle = 0;
    fade = 1;
    see(1);
    pointer.x = x;
    pointer.y = y;
    press = { kind: kind, x: x, y: y, t: 0, fed: null };
    if (kind === "drop") {
      press.fed = drop(byId(TURNS[turn++ % TURNS.length]), x, y, rnd(26, 46));
      press.fed.fed = true;
    }
    wake();
  }
  function up() {
    if (!press) return;
    if (press.fed) press.fed.fed = false;
    press = null;
    wake();
  }
  function follow(dt) {
    var p = press;
    p.t += dt;
    // A drop keeps opening for as long as it is held.
    if (p.kind === "drop") { if (p.t > 0.28) p.fed.area += dt * 2800; return; }
    // The awl follows the pointer a little behind, which smooths the line the way
    // thick water does.
    var k = 1 - Math.exp(-dt / 0.035), mx = (pointer.x - p.x) * k, my = (pointer.y - p.y) * k;
    if (Math.hypot(mx, my) < 0.05) return;
    pull(p.x, p.y, mx, my, AWL);
    p.x += mx;
    p.y += my;
  }

  // Whether a point is on an element's own words, not just in its box.
  function onWords(n, x, y) {
    return Array.prototype.some.call(n.childNodes, function (c) {
      if (c.nodeType !== 3 || !c.textContent.trim()) return false;
      var range = document.createRange();
      range.selectNodeContents(c);
      return Array.prototype.some.call(range.getClientRects(), function (q) { return x > q.left - 5 && x < q.right + 5 && y > q.top - 3 && y < q.bottom + 3; });
    });
  }
  // The space beside a title belongs to its link, but not in the middle of a
  // painting: then it takes paint like any other.
  function beside(e) { return shapes.length && idle < 5 && e.target.matches && e.target.matches("a.post-link,summary") && !onWords(e.target, e.clientX, e.clientY); }
  function vacant(e) { return beside(e) || (!(e.target.closest && e.target.closest(BUSY)) && !onWords(e.target, e.clientX, e.clientY)); }
  function able() { return !off() && !still(); }

  function listen() {
    var start = null, kept = false, passive = { passive: true };
    function forget() { if (start) clearTimeout(start.timer); start = null; up(); }
    document.body.addEventListener("pointerdown", function (e) {
      kept = false;
      if (!able() || !e.isPrimary || e.button !== 0 || !vacant(e)) return;
      forget();
      kept = true;
      var s = start = { x: e.clientX, y: e.clientY, at: Date.now(), mouse: e.pointerType === "mouse", timer: 0 };
      if (s.mouse) s.timer = setTimeout(function () { if (start === s && !press) down(s.x, s.y, "drop"); }, 190);
    }, passive);
    document.body.addEventListener("pointermove", function (e) {
      if (!start) return;
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      if (press || Math.hypot(e.clientX - start.x, e.clientY - start.y) < 7) return;
      // A finger that moves is scrolling.
      if (!start.mouse) return forget();
      clearTimeout(start.timer);
      down(start.x, start.y, "awl");
      pointer.x = e.clientX;
      pointer.y = e.clientY;
    }, passive);
    addEventListener("pointerup", function () {
      if (start && !press && Date.now() - start.at < 600) down(start.x, start.y, "drop");
      forget();
    }, passive);
    addEventListener("pointercancel", forget, passive);
    addEventListener("blur", forget);
    // What took paint does not also follow a link.
    document.addEventListener("click", function (e) {
      if (kept && e.detail && e.target.closest && e.target.closest("a,summary")) e.preventDefault();
    }, true);
    // Drawing on empty space should not select the text beside it.
    document.body.addEventListener("mousedown", function (e) {
      if (!able() || !vacant(e)) return;
      e.preventDefault();
      if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
    });
    addEventListener("resize", function () { resize(false); }, passive);
    document.addEventListener("visibilitychange", function () { if (!document.hidden) wake(); });
    new MutationObserver(settings).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    [mqStill, mqOff].forEach(function (mq) { if (mq.addEventListener) mq.addEventListener("change", settings); });
  }

  function settings() {
    if (off()) hush();
    dirty = true;
    wake();
  }

  function resize(force) {
    var nw = document.documentElement.clientWidth, nh = innerHeight;
    // Phone toolbars change the height while scrolling: only ever make room.
    if (!force && nw === w && nh <= h) return;
    h = nw === w ? Math.max(h, nh) : nh + 90;
    w = nw;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    size();
    draw();
    wake();
  }
  function size() {
    layers.forEach(function (l) {
      l.canvas.width = Math.round(w * dpr);
      l.canvas.height = Math.round(h * dpr);
      l.canvas.style.width = w + "px";
      l.canvas.style.height = h + "px";
    });
  }

  function start() {
    var style = document.createElement("style");
    style.textContent = ".ebru{position:fixed;left:0;top:0;z-index:45;pointer-events:none;display:none}.page-content *,.site-footer *{transition:color .3s}html[data-theme=light] .in-paint,html[data-theme=light] .in-paint a:not(:hover),html[data-theme=light] a.in-paint:not(:hover){color:#17161a}@media print{.ebru{display:none!important}}";
    document.head.appendChild(style);
    layers = LAYERS.map(function (mode) {
      var c = document.createElement("canvas");
      c.className = "ebru";
      c.style.mixBlendMode = mode;
      c.setAttribute("aria-hidden", "true");
      document.body.appendChild(c);
      return { canvas: c, ctx: c.getContext("2d"), a: 1 };
    });
    resize(true);
    listen();
  }

  window.Ebru = {
    info: function () { return { shapes: shapes.length, points: points, drops: drops.length, moving: !!raf, fade: fade }; }
  };

  start();
})();
