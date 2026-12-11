/* Effects Play · stage effects layer: text scramble, 3D tilt cards, magnetic buttons, glow trail, parallax landscape,
 * spiral 3D gallery, ASCII render of the live game, scroll-driven morph into the heatmap.
 * (Particle portrait, liquid distortion and exploded view live in effects-play.js.)
 * Respects prefers-reduced-motion; drops to "lite" on low-power devices or when frames get slow. */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var RM = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  var FINE = window.matchMedia && matchMedia("(pointer: fine)").matches;
  var conn = navigator.connection || {};
  var LITE = !!conn.saveData || ((navigator.hardwareConcurrency || 8) <= 4 && (navigator.deviceMemory || 8) <= 2) || /[?&]lite=1\b/.test(location.search);
  var state = { lite: LITE, scrambled: 0, ascii: false, helixDeg: 0, morph: 0 };
  function ev(n, p) { try { if (window.track) window.track(n, p || {}); } catch (e) {} }
  function setLite(v, why) { if (state.lite === v) return; state.lite = v; $("fxbadge").textContent = v ? "lite effects" : ""; if (v) ev("effects_lite", { reason: why }); }
  if (LITE) $("fxbadge").textContent = "lite effects"; else if (RM) $("fxbadge").textContent = "reduced motion · gentle effects";

  // frame-time watchdog → lite
  (function () { var n = 0, sum = 0, last = 0; function f(ts) { if (last) { sum += ts - last; n++; } last = ts; if (n >= 90) { if (sum / n > 30 && !document.hidden) setLite(true, "slow_frames"); n = 0; sum = 0; } if (!state.lite) requestAnimationFrame(f); } requestAnimationFrame(f); })();

  /* 1. text scramble / reveal */
  var GLYPHS = "▓▒░#$%&*+=<>/\\ABCDEFGHJKMNPRSTUVXYZ0123456789";
  function scramble(el) {
    var text = el.getAttribute("data-text") || el.textContent; el.setAttribute("data-text", text);
    if (RM) { el.textContent = text; return; }
    var t0 = performance.now(), dur = 900;
    (function tick(ts) { var p = Math.min(1, (ts - t0) / dur), out = "";
      for (var i = 0; i < text.length; i++) { var reveal = i / text.length < p * 1.15 - 0.15; out += reveal || text[i] === " " ? text[i] : GLYPHS[Math.floor(Math.random() * GLYPHS.length)]; }
      el.textContent = out; if (p < 1) requestAnimationFrame(tick); else el.textContent = text; })(t0);
    state.scrambled++;
  }
  var scr = document.querySelectorAll("[data-scramble]");
  if ("IntersectionObserver" in window) { var io = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { scramble(e.target); io.unobserve(e.target); } }); }, { threshold: 0.6 }); scr.forEach(function (el) { io.observe(el); }); }

  /* 2. 3D tilt / depth cards (Quick + Entry) */
  document.querySelectorAll(".tilt").forEach(function (card) {
    function mv(e) {
      if (RM) return; var r = card.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
      card.style.transform = "rotateX(" + ((0.5 - y) * 12).toFixed(2) + "deg) rotateY(" + ((x - 0.5) * 14).toFixed(2) + "deg)";
      card.style.setProperty("--mx", (x * 100).toFixed(1) + "%"); card.style.setProperty("--my", (y * 100).toFixed(1) + "%");
    }
    card.addEventListener("pointermove", mv); card.addEventListener("pointerdown", mv);
    card.addEventListener("pointerleave", function () { card.style.transform = ""; });
  });

  /* 3. magnetic buttons (fine pointers) */
  var mags = Array.prototype.slice.call(document.querySelectorAll(".go2, button.primary, #btnExplode, .asc, .seg button"));
  if (FINE && !RM) window.addEventListener("pointermove", function (e) {
    mags.forEach(function (b) { var r = b.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2, dx = e.clientX - cx, dy = e.clientY - cy, d = Math.hypot(dx, dy), R = Math.max(r.width, r.height) * 0.9 + 30;
      b.style.transform = d < R ? "translate(" + (dx * 0.22).toFixed(1) + "px," + (dy * 0.3).toFixed(1) + "px)" : ""; b.style.transition = "transform .18s ease-out"; });
  }, { passive: true });

  /* 4. glow trail (cursor or finger) */
  var tr = $("trail"), tx = tr.getContext("2d"), pts = [], trailOn = false;
  function trSize() { var d = Math.min(devicePixelRatio || 1, 2); tr.width = innerWidth * d; tr.height = innerHeight * d; tx.setTransform(d, 0, 0, d, 0, 0); }
  trSize(); addEventListener("resize", trSize);
  var boost = 1;
  function pushTrail(x, y) { pts.push({ x: x, y: y, t: performance.now() }); if (pts.length > (state.lite ? 22 : 44)) pts.shift(); if (!trailOn) { trailOn = true; requestAnimationFrame(trail); } }
  addEventListener("pointermove", function (e) { pushTrail(e.clientX, e.clientY); }, { passive: true });
  addEventListener("pointerdown", function (e) { pushTrail(e.clientX, e.clientY); }, { passive: true });
  function trail() {
    var now = performance.now(); pts = pts.filter(function (p) { return now - p.t < 450; }); tx.clearRect(0, 0, innerWidth, innerHeight);
    tx.globalCompositeOperation = "lighter";
    for (var i = 1; i < pts.length; i++) { var a = 1 - (now - pts[i].t) / 450; tx.strokeStyle = "rgba(243,210,140," + (a * 0.55).toFixed(3) + ")"; tx.lineWidth = (2 + a * 9) * boost * (RM ? 0.7 : 1); tx.lineCap = "round"; tx.beginPath(); tx.moveTo(pts[i - 1].x, pts[i - 1].y); tx.lineTo(pts[i].x, pts[i].y); tx.stroke(); }
    if (pts.length && !state.lite) { var h = pts[pts.length - 1], g = tx.createRadialGradient(h.x, h.y, 0, h.x, h.y, 26); g.addColorStop(0, "rgba(255,240,200," + (0.35 * boost).toFixed(2) + ")"); g.addColorStop(1, "rgba(255,240,200,0)"); tx.fillStyle = g; tx.beginPath(); tx.arc(h.x, h.y, 26, 0, 7); tx.fill(); }
    tx.globalCompositeOperation = "source-over";
    if (pts.length) requestAnimationFrame(trail); else { trailOn = false; tx.clearRect(0, 0, innerWidth, innerHeight); }
  }

  /* 5-7. scroll scenes: parallax landscape, spiral gallery, heatmap morph */
  var land = $("land"), layers = land ? land.querySelectorAll(".ly") : [], speeds = [0, 0.45, 0.28, 0.16, 0.06, 0.1];
  var helix = $("helix"), hcards = helix ? helix.querySelectorAll(".hcard") : [], RAD = 175;
  hcards.forEach(function (c, i) { c.style.transform = "rotateY(" + (i * 45) + "deg) translateZ(" + RAD + "px) translateY(" + ((i - 3.5) * 26) + "px)"; });
  function clamp(v) { return Math.max(0, Math.min(1, v)); }
  var ticking = false;
  function onScroll() { if (!ticking) { ticking = true; requestAnimationFrame(scene); } }
  function scene() {
    ticking = false; var vh = innerHeight;
    if (land && !RM) { var r = land.getBoundingClientRect(); if (r.bottom > 0 && r.top < vh) { var off = (vh / 2 - (r.top + r.height / 2)); layers.forEach(function (l, i) { l.style.transform = "translate3d(0," + (off * (speeds[i] || 0)).toFixed(1) + "px,0)"; }); } }
    if (helix) { var hr = $("spiral").getBoundingClientRect(), p = clamp((vh - hr.top) / (vh + hr.height)); state.helixDeg = RM ? -20 : -p * 400; helix.style.transform = "translateZ(-" + RAD + "px) rotateX(-8deg) rotateY(" + state.helixDeg.toFixed(1) + "deg)"; }
    var m = $("morph"); if (m && m.dataset.ready) { var mr = m.getBoundingClientRect(), mp = RM ? 1 : clamp((vh * 0.9 - mr.top) / (vh * 0.55)); state.morph = mp;
      m.style.setProperty("--r", (mp * 78).toFixed(1) + "%"); $("mLabel").textContent = mp > 0.97 ? "Predicted attention · illustrative" : "Scroll to morph into the heatmap"; }
  }
  addEventListener("scroll", onScroll, { passive: true }); addEventListener("resize", onScroll); scene();
  // morph: mirror the screenshot + prediction canvases as soon as a prediction is rendered
  var res = $("result");
  if (res && "MutationObserver" in window) new MutationObserver(function () {
    if (res.hidden) return; var s = $("cShot"), p = $("cPred"), ms = $("mShot"), mp = $("mPred");
    if (!s.width) return; ms.width = mp.width = s.width; ms.height = mp.height = s.height; ms.getContext("2d").drawImage(s, 0, 0); mp.getContext("2d").drawImage(p, 0, 0);
    $("morph").dataset.ready = "1"; scene();
  }).observe(res, { attributes: true, attributeFilter: ["hidden"] });
  var snapBtn = $("btnSnap"); [snapBtn, $("btnPredictNow")].forEach(function (bt) { if (bt) bt.addEventListener("click", function () { var m = $("morph"); if (m) delete m.dataset.ready; setTimeout(function chk() { if (!res.hidden && !snapBtn.disabled) { var s = $("cShot"), p = $("cPred"), ms = $("mShot"), mp = $("mPred"); ms.width = mp.width = s.width; ms.height = mp.height = s.height; ms.getContext("2d").drawImage(s, 0, 0); mp.getContext("2d").drawImage(p, 0, 0); m.dataset.ready = "1"; scene(); } else setTimeout(chk, 150); }, 200); }); });

  /* 8. ASCII-art render of the live game canvas */
  var RAMP = " .,:;-=+*#%@", asc = $("ascii"), gcv = $("game"), off = document.createElement("canvas"), ox = off.getContext("2d", { willReadFrequently: true }), aT = 0;
  function asciiFrame() {
    if (!state.ascii) return;
    var w = gcv.getBoundingClientRect().width, cols = Math.max(30, Math.min(state.lite ? 56 : 90, Math.floor(w / 4.35))), rows = Math.floor(cols * (4 / 3) * (4.35 / 7.2));
    off.width = cols; off.height = rows; ox.drawImage(gcv, 0, 0, cols, rows); var d = ox.getImageData(0, 0, cols, rows).data, out = "";
    for (var y = 0; y < rows; y++) { for (var x = 0; x < cols; x++) { var i = (y * cols + x) * 4, l = (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255; out += RAMP[Math.min(RAMP.length - 1, Math.floor(Math.pow(l, 0.8) * RAMP.length * 1.6))]; } out += "\n"; }
    asc.textContent = out;
  }
  function asciiLoop(ts) { if (!state.ascii) return; if (ts - aT > (state.lite ? 160 : 70)) { aT = ts; asciiFrame(); } requestAnimationFrame(asciiLoop); }
  function setAscii(on) {
    state.ascii = !!on; $("btnAscii").setAttribute("aria-pressed", String(state.ascii)); asc.hidden = !state.ascii;
    if (state.ascii) { asciiFrame(); requestAnimationFrame(asciiLoop); }
  }

  var FX = ["Particle portrait (hero title)", "Liquid distortion (hero glow + catch ripple)", "Parallax landscape", "Text scramble (headings)", "3D tilt cards (modes)", "Magnetic buttons + glow trail", "ASCII render (game)", "Spiral 3D gallery", "Exploded view", "Scroll morph → heatmap"];
  var fl = $("fxlist"); if (fl) fl.textContent = "10 effects: " + FX.join(" · ") + (RM ? " — reduced-motion: static versions" : "");
  window.FxStage = { push: pushTrail, setBoost: function (v) { boost = v; }, trailPts: function () { return pts.length; }, setAscii: setAscii, syncMorph: function () { var s = $("cShot"), p = $("cPred"), ms = $("mShot"), mp = $("mPred"); if (!s.width) return; ms.width = mp.width = s.width; ms.height = mp.height = s.height; ms.getContext("2d").drawImage(s, 0, 0); mp.getContext("2d").drawImage(p, 0, 0); $("morph").dataset.ready = "1"; scene(); }, state: function () { return { lite: state.lite, scrambled: state.scrambled, ascii: state.ascii, asciiLen: asc.textContent.length, helixDeg: state.helixDeg, morph: state.morph, rm: RM, trail: trailOn }; }, scene: scene };
})();
