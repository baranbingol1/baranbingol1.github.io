/*
 * Reading progress: a gold bar, and one quiet thing, once, when the post is done.
 * The width itself is still set by the script in _layouts/post.html.
 * With reduced motion whatever stays on the page is simply there, finished.
 */
(function () {
  "use strict";

  var root = document.documentElement;
  var bar = document.querySelector(".reading-progress");
  var fill = document.querySelector(".reading-progress-fill");
  if (!bar || !fill) return;

  var mqQuiet = matchMedia("(prefers-reduced-motion: reduce), (forced-colors: active)");
  var GOLD = { light: ["#6b4c00", "#9a6c00", "#c28700"], dark: ["#8c6a26", "#d8ab52", "#ffe29c"] };

  var style = document.createElement("style");
  style.textContent =
    ".reading-progress{overflow:visible}" +
    ".reading-progress-fill{position:relative;transform-origin:top;" +
    "background:linear-gradient(90deg,var(--b1),var(--b2) 55%,var(--b3));background-size:100vw 100%}" +
    // The head glows harder over the last stretch, so the end is felt coming.
    ".reading-progress-fill::after{content:'';position:absolute;right:0;top:0;width:28px;height:3px;border-radius:0 3px 3px 0;" +
    "background:linear-gradient(90deg,transparent,var(--head));opacity:var(--head-on,0);" +
    "box-shadow:6px 0 calc(10px + var(--heat,0) * 16px) calc(1px + var(--heat,0) * 3px) var(--head)}" +
    ".reading-progress-fill::after{transition:opacity .9s}.reading-progress.is-done .reading-progress-fill::after{opacity:0}" +
    ".end-piece{display:block;margin:2.6em auto 0;pointer-events:none}.end-motif{width:132px;height:132px}" +
    ".end-hole{width:280px;max-width:100%;height:170px;margin-top:1.4em}" +
    "@media (forced-colors:active){.reading-progress-fill{background:Highlight}.reading-progress-fill::after{display:none}}" +
    "@media (forced-colors:active),print{.end-piece{display:none}}";
  document.head.appendChild(style);

  function colours() {
    return GOLD[root.getAttribute("data-theme") === "dark" ? "dark" : "light"];
  }
  function mix(a, b, t) {
    var x = parseInt(a.slice(1), 16), y = parseInt(b.slice(1), 16);
    function ch(s) { return Math.round(((x >> s) & 255) * (1 - t) + ((y >> s) & 255) * t); }
    return "rgb(" + ch(16) + "," + ch(8) + "," + ch(0) + ")";
  }
  function amount() { return (parseFloat(fill.style.width) || 0) / 100; }

  // Variables go on the track, not the fill: the fill's style is observed.
  function paint() {
    var c = colours(), p = amount();
    bar.style.setProperty("--b1", c[0]);
    bar.style.setProperty("--b2", c[1]);
    bar.style.setProperty("--b3", c[2]);
    bar.style.setProperty("--head", p < 0.55 ? mix(c[0], c[1], p / 0.55) : mix(c[1], c[2], (p - 0.55) / 0.45));
    bar.style.setProperty("--head-on", p > 0.004 ? "1" : "0");
    bar.style.setProperty("--heat", String(Math.max(0, Math.min(1, (p - 0.82) / 0.18))));
  }

  // --------------------------------- endings --------------------------------
  var content = document.querySelector(".post-content");

  function dark() { return root.getAttribute("data-theme") === "dark"; }

  // The place for a drawing after the last words. It is there, empty, from the
  // start: nothing moves when it fills, and it is on screen at 100%.
  function place() {
    var old = content.querySelector(".end-piece");
    if (old) old.remove();
    var c = document.createElement("canvas");
    c.className = "end-piece " + (dark() && window.BlackHole && window.BlackHole.possible() ? "end-hole" : "end-motif");
    c.setAttribute("aria-hidden", "true");
    content.appendChild(c);
    return c;
  }

  // Every post has its own motif, always the same one.
  function which() {
    var n = 0;
    location.pathname.split("").forEach(function (c) { n = (n * 31 + c.charCodeAt(0)) % 9973; });
    return n % 3;
  }

  // In the dark theme, a black hole the size of a coin: it opens, lights its disc,
  // turns more and more slowly and stays as a still picture.
  function tinyHole(c, quiet) {
    var B = window.BlackHole, g = c.getContext("2d"), dpr = Math.min(2, window.devicePixelRatio || 1), w = c.clientWidth, h = c.clientHeight, t = 0, last = 0;
    if (!w) return;
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    function ease(v) { v = Math.max(0, Math.min(1, v)); return v * v * (3 - 2 * v); }
    function frame(now) {
      if (!c.isConnected) return;
      if (!B.ready()) { if (B.possible()) requestAnimationFrame(frame); return; }
      var dt = last ? Math.min(0.05, (now - last) / 1000) : 0;
      last = now;
      t = quiet ? 9 : t + dt;
      // Winds down over the last seconds, so it comes to rest instead of stopping.
      var slow = Math.max(0, t - 5), at = 3 + Math.min(t, 5) + (slow - slow * slow / 8);
      g.clearRect(0, 0, c.width, c.height);
      B.draw(g, c, dpr, { x: w / 2, y: h / 2, unit: w / 27, time: at, mass: ease(t / 0.9), fill: ease((t - 0.4) / 2.2) });
      if (t < 9) requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  function piece(quiet) {
    var c = content.querySelector(".end-piece") || place();
    if (!c) return;
    if (c.classList.contains("end-hole")) tinyHole(c, quiet);
    else if (window.Ebru) window.Ebru.embed(c, which(), quiet);
  }

  // Once per visit: scrolling back and forth at the end does not repeat it.
  var done = false;
  function finish() {
    if (done || !content) return;
    done = true;
    bar.classList.add("is-done");
    piece(mqQuiet.matches);
  }

  if (content) place();
  new MutationObserver(function () {
    paint();
    if (amount() >= 0.999 && window.scrollY > 0) finish();
  }).observe(fill, { attributes: true, attributeFilter: ["style"] });
  // Changing theme redraws the piece in that theme's colours, already finished.
  var wasDark = dark();
  new MutationObserver(function () {
    paint();
    if (dark() === wasDark || !content) return;
    wasDark = dark();
    place();
    if (done) piece(true);
  }).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
  paint();
})();
