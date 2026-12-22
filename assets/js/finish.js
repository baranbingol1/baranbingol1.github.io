/*
 * Reading progress: a gold bar, and two comets when the post is done. The width
 * itself is still set by the script in _layouts/post.html.
 * Reduced motion and forced colours get a plain bar with no celebration.
 */
(function () {
  "use strict";

  var root = document.documentElement;
  var bar = document.querySelector(".reading-progress");
  var fill = document.querySelector(".reading-progress-fill");
  if (!bar || !fill) return;

  var mqQuiet = matchMedia("(prefers-reduced-motion: reduce), (forced-colors: active)");
  var GOLD = { light: ["#6b4c00", "#9a6c00", "#c28700"], dark: ["#8c6a26", "#d8ab52", "#ffe29c"] };
  var armed = true;

  var style = document.createElement("style");
  style.textContent =
    ".reading-progress{overflow:visible}" +
    ".reading-progress-fill{position:relative;transform-origin:top;" +
    "background:linear-gradient(90deg,var(--b1),var(--b2) 55%,var(--b3));background-size:100vw 100%}" +
    // The head glows harder over the last stretch, so the end is felt coming.
    ".reading-progress-fill::after{content:'';position:absolute;right:0;top:0;width:28px;height:3px;border-radius:0 3px 3px 0;" +
    "background:linear-gradient(90deg,transparent,var(--head));opacity:var(--head-on,0);" +
    "box-shadow:6px 0 calc(10px + var(--heat,0) * 16px) calc(1px + var(--heat,0) * 3px) var(--head)}" +
    ".reading-progress.is-done .reading-progress-fill{box-shadow:0 0 10px var(--b3)}" +
    ".finish-bit{position:fixed;top:0;left:0;z-index:61;pointer-events:none}" +
    "@media (forced-colors:active){.reading-progress-fill{background:Highlight}.reading-progress-fill::after{display:none}}" +
    "@media print{.finish-bit{display:none}}";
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

  // --------------------------------- pieces ---------------------------------

  function bit(css, frames, timing) {
    var el = document.createElement("span");
    el.className = "finish-bit";
    el.style.cssText = css;
    root.appendChild(el);
    var run = el.animate(frames, timing);
    run.onfinish = run.oncancel = function () { el.remove(); };
  }

  function move(x, y, scale) { return "translate(" + x + "px," + y + "px) scale(" + scale + ")"; }

  // Sparks thrown from a point on the bar, falling as they die.
  function sparks(x, count, delay) {
    var c = colours();
    for (var i = 0; i < count; i++) {
      var size = 2 + Math.random() * 3;
      var angle = Math.PI * (0.06 + Math.random() * 0.88);
      var reach = 30 + Math.pow(Math.random(), 1.3) * 140;
      var dx = Math.cos(angle) * reach, dy = Math.sin(angle) * reach * 0.65;
      bit("width:" + size + "px;height:" + size + "px;border-radius:50%;background:" + c[1 + (i % 2)] + ";box-shadow:0 0 6px " + c[2],
        [{ transform: move(x, 0, 1), opacity: 1 },
         { transform: move(x + dx * 0.85, dy * 0.8, 0.9), opacity: 1, offset: 0.5 },
         { transform: move(x + dx, dy + 46, 0), opacity: 0 }],
        { duration: 700 + Math.random() * 600, delay: delay, easing: "cubic-bezier(.12,.7,.35,1)", fill: "both" });
    }
  }

  function ring(x, size, delay) {
    bit("width:" + size + "px;height:" + size + "px;margin:" + (-size / 2 + 2) + "px 0 0 " + (-size / 2) + "px;border-radius:50%;border:1.5px solid " + colours()[2],
      [{ transform: move(x, 0, 0.1), opacity: 1 }, { transform: move(x, 0, 1), opacity: 0 }],
      { duration: 620, delay: delay, easing: "cubic-bezier(.1,.7,.3,1)", fill: "both" });
  }

  // Light splits at the middle of the bar, runs to both ends and goes off there.
  function burst(width) {
    var c = colours(), half = width / 2;
    [-1, 1].forEach(function (side) {
      var from = side < 0 ? half - 180 : half, to = side < 0 ? 0 : width - 180;
      bit("width:180px;height:4px;border-radius:4px;background:linear-gradient(" + (side < 0 ? 270 : 90) + "deg,transparent," + c[2] + ",#fff);box-shadow:0 0 16px 2px " + c[2],
        [{ transform: "translate(" + from + "px,0)" }, { transform: "translate(" + to + "px,0)" }],
        { duration: 340, easing: "cubic-bezier(.55,0,.25,1)" });
      var end = side < 0 ? 6 : width - 6;
      ring(end, 90, 320);
      sparks(end, 18, 320);
    });
    fill.animate(
      [{ transform: "scaleY(1)", filter: "brightness(1)" },
       { transform: "scaleY(3.2)", filter: "brightness(1.45)", offset: 0.2 },
       { transform: "scaleY(.7)", filter: "brightness(1.1)", offset: 0.55 },
       { transform: "scaleY(1)", filter: "brightness(1)" }],
      { duration: 640, delay: 300, easing: "cubic-bezier(.3,.7,.3,1)" });
  }

  function finish() {
    bar.classList.add("is-done");
    if (mqQuiet.matches) return;
    burst(bar.getBoundingClientRect().width);
    // Then the comets leave its two ends. They need margins to land in, so phones
    // and narrow windows stop at the burst.
    setTimeout(function () {
      if (window.Backdrop) window.Backdrop.finale();
    }, 340);
  }

  new MutationObserver(function () {
    paint();
    var p = amount();
    if (p >= 0.999 && armed && window.scrollY > 0) { armed = false; finish(); }
    if (p < 0.9) { armed = true; bar.classList.remove("is-done"); }
  }).observe(fill, { attributes: true, attributeFilter: ["style"] });
  new MutationObserver(paint).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
  paint();
})();
