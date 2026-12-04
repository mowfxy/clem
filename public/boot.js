// The desktop app's opening screen: Clem's mark, drawn before any of the app has loaded and kept until the workspace
// is ready (the app calls window.clemBoot.done()). Plain script so it paints on the first frame. The mark's geometry and
// the hand-drawn refresh arrow under it match core/mark.ts and loadingArrow in core/wobble.ts (tests/wobble.test.ts
// checks the arrow below against it).
(function () {
  // The theme goes on before anything paints, on the web and on the desktop alike, so a light-mode start never flashes
  // dark: the choice from Settings, or by default the system's (Windows') light or dark setting. Same rule as src/theme/theme.ts.
  var theme = "dark";
  try { var chosen = localStorage.getItem("clem-theme"); theme = chosen === "light" || chosen === "dark" ? chosen : matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"; } catch (e) {}
  // The public website (clem.m4labs.xyz) is the app's night only: every page but sign-in, the checker and admin.
  if (location.protocol !== "clem:" && location.hostname !== "admin.m4labs.xyz" && location.hostname !== "check.clem.m4labs.xyz" && !/^#\/?(login|desktop-signin|drive-connect|check|admin)/.test(location.hash)) theme = "dark";
  document.documentElement.dataset.theme = theme;
  if (location.protocol !== "clem:") return;
  var light = theme === "light", paper = light ? "#e9eff6" : "#05080f", ink = light ? "#0b0b0a" : "#F4F2EC";
  var style = document.createElement("style");
  style.textContent =
    "#clem-boot{position:fixed;inset:0;z-index:2147483000;display:grid;place-items:center;background:" + paper + ";color:" + ink + ";transition:opacity .45s ease,visibility 0s linear .45s}" +
    "#clem-boot .boot-stage{display:grid;justify-items:center;gap:30px}" +
    "#clem-boot .boot-mark{width:76px;height:76px;overflow:visible;animation:clem-boot-in .6s cubic-bezier(.2,.7,.2,1) backwards}" +
    "#clem-boot .boot-arrow{width:26px;height:26px;overflow:visible;opacity:0;animation:clem-boot-fade .4s ease 1s forwards}" +
    "#clem-boot.is-leaving{opacity:0;visibility:hidden}" +
    "#clem-boot.is-leaving .boot-mark{transform:scale(1.06);transition:transform .45s cubic-bezier(.2,.7,.2,1)}" +
    "@keyframes clem-boot-in{from{opacity:0;scale:.86}to{opacity:1;scale:1}}" +
    "@keyframes clem-boot-fade{to{opacity:1}}" +
    "@media (prefers-reduced-motion:reduce){#clem-boot *{animation:none!important}#clem-boot .boot-arrow{opacity:1}}";
  document.head.appendChild(style);
  var root = document.createElement("div");
  root.id = "clem-boot";
  root.setAttribute("role", "status");
  root.setAttribute("aria-label", "Opening Clem");
  root.innerHTML =
    '<div class="boot-stage"><svg class="boot-mark" viewBox="0 0 100 100" aria-hidden="true">' +
    '<path d="M70.89 15.56C78.88 19.44 86.71 29.77 89.89 37.94C92.77 45.35 92.92 52.63 88.85 59.66C84.46 67.24 65.87 80.58 57.77 84.27C51.49 87.13 44.84 87.6 38.77 83.89C35.63 81.96 11.04 58.55 9.48 55.83C7.34 52.07 7.45 48.27 10.22 44.88C13.26 41.13 44.74 19.42 50.21 16.47C56.68 12.98 64.17 12.31 70.89 15.56ZM73.25 31.75C61.68 33.22 51.39 38.98 45.85 44.76C40.22 50.65 34.1 61.01 37.34 74.86C43.36 65.18 53.84 64.07 60.49 58.13C66.5 52.76 73.53 45 73.25 31.75Z" fill="currentColor" fill-rule="evenodd"/></svg>' +
    '<svg class="boot-arrow" viewBox="0 0 100 100" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="7.4" stroke-linecap="round" stroke-linejoin="round"/></svg></div>';
  (document.body || document.documentElement).appendChild(root);
  var started = performance.now();

  // arrow:start — the same drawing as loadingArrow in core/wobble.ts: kicks round a third of a turn at a time, the
  // line boiling, drawn on twos (twelve drawings a second).
  var arrow = function (seconds) {
    var TAU = Math.PI * 2, M = 48, beat = .7, k = Math.floor(seconds / beat), f = (seconds - k * beat) / .38;
    var x = Math.max(0, Math.min(1, f)), rot = (k + 1 + 2.7 * Math.pow(x - 1, 3) + 1.7 * Math.pow(x - 1, 2)) * TAU / 3;
    var span = TAU * (.78 - Math.sin(Math.min(1, f) * Math.PI) * .08), R = 27, boil = Math.floor(seconds * 6) % 3, arc = [];
    for (var i = 0; i < M; i++) {
      var s = i / (M - 1), t = rot - Math.PI / 2 + span * s, w = 1.4 * Math.sin(TAU * 1.5 * s - seconds * TAU);
      arc.push([50 + (R + w) * Math.cos(t), 50 + (R + w) * Math.sin(t)]);
    }
    var a = rot - Math.PI / 2 + span, tip = arc[M - 1], tx = -Math.sin(a), ty = Math.cos(a), nx = Math.cos(a), ny = Math.sin(a), L = 12;
    var head = [[tip[0] - tx * L * .75 + nx * L * .6, tip[1] - ty * L * .75 + ny * L * .6], tip, [tip[0] - tx * L * .75 - nx * L * .6, tip[1] - ty * L * .75 - ny * L * .6]];
    var pen = function (pts) {
      var g = boil * 1.9, A = 1.2;
      return "M" + pts.map(function (p) {
        var px = p[0], py = p[1];
        return (px + A * (.7 * Math.sin(py * .15 + g) + .3 * Math.sin(py * .4 + px * .1 + g * 1.7))).toFixed(1) + "," +
          (py + A * (.7 * Math.sin(px * .14 + g * 1.3) + .3 * Math.sin(px * .37 - py * .09 + g * 2.1))).toFixed(1);
      }).join("L");
    };
    return pen(arc) + pen(head);
  };
  // arrow:end
  var line = root.querySelector(".boot-arrow path"), still = false, spun = 0;
  try { still = matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) {}
  line.setAttribute("d", arrow(0));
  if (!still) spun = setInterval(function () {
    if (!root.isConnected) return clearInterval(spun);
    line.setAttribute("d", arrow(Math.floor((performance.now() - started) / 1000 * 12) / 12));
  }, 1000 / 12);

  var finished = false;
  function done() {
    if (finished) return;
    finished = true;
    // Always show the mark for a moment, so a fast start still reads as an opening rather than a flicker.
    setTimeout(function () {
      root.classList.add("is-leaving");
      setTimeout(function () { root.remove(); style.remove(); }, 500);
    }, Math.max(0, 900 - (performance.now() - started)));
  }
  window.clemBoot = { done: done };
  // Never trap someone behind the opening screen if something upstream fails to report in.
  setTimeout(done, 25000);
})();
