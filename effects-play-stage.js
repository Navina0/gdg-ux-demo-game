/* Effects Play · stage controller. A strip of tappable effect chips that run each effect on the Mango Catch game card
 * immediately (no scrolling / hovering needed) + "Play all" tour. Lite mode only reduces quality; reduced-motion runs gentle
 * versions (explicit taps are never ignored). */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var core = window.EfxCore, fxs = window.FxStage;
  if (!core || !fxs) return;
  var RM = core.rm, card = $("gameCard"), lay = $("fxlay"), now = $("fxNow"), tourBtn = $("fxTour");
  var chips = Array.prototype.slice.call(document.querySelectorAll(".fxchip"));
  function lite() { return fxs.state().lite; }
  function ev(n, p) { try { if (window.track) window.track(n, p || {}); } catch (e) {} }
  var cur = null, tour = null, loops = [], timers = [];
  function loop(fn) { var o = { on: true }; (function f(ts) { if (!o.on) return; fn(ts); requestAnimationFrame(f); })(performance.now()); loops.push(o); return o; }
  function every(ms, fn) { fn(); timers.push(setInterval(fn, ms)); }
  function clearAll() { loops.forEach(function (o) { o.on = false; }); timers.forEach(clearInterval); loops = []; timers = []; }
  function cvSize(cv, d) { var r = lay.getBoundingClientRect(); cv.width = Math.round(r.width * d); cv.height = Math.round(r.height * d); return r; }

  /* scramble helper */
  var GL = "▓▒░#$%&*+=<>/ABCDEFGHJKMNPRSTUVXYZ0123456789";
  function scramble(el, text, dur) { var t0 = performance.now(); (function tick(ts) { var p = Math.min(1, (ts - t0) / dur), o = ""; for (var i = 0; i < text.length; i++) o += (i / text.length < p * 1.15 - 0.15 || text[i] === " ") ? text[i] : GL[Math.floor(Math.random() * GL.length)]; el.textContent = o; if (p < 1) requestAnimationFrame(tick); else el.textContent = text; })(t0); }

  var E = {};
  /* 1 · particle portrait */
  E.particle = { name: "Particle portrait", desc: "the title and mango break into particles and re-assemble; drag a finger through them", blocks: true, start: function () {
    lay.dataset.mode = "particle"; var cv = $("fxPart"), x = cv.getContext("2d"), d = lite() ? 1 : Math.min(devicePixelRatio || 1, 2), r = cvSize(cv, d), W = r.width, H = r.height;
    x.setTransform(d, 0, 0, d, 0, 0);
    var off = document.createElement("canvas"); off.width = W; off.height = H; var o = off.getContext("2d"), fs = W / 4.6;
    var ms = fs * 1.5; o.drawImage(core.sprites.mango, W / 2 - ms / 2, H * 0.17 - ms / 2 + fs * 0.35, ms, ms);
    var mimg = o.getImageData(0, 0, W, H).data; o.clearRect(0, 0, W, H);
    o.fillStyle = "#fff"; o.textAlign = "center"; o.textBaseline = "middle"; o.font = "600 " + fs + "px 'Playfair Display',Georgia,serif"; o.fillText("MANGO", W / 2, H * 0.50); o.fillText("CATCH", W / 2, H * 0.50 + fs * 1.05);
    var timg = o.getImageData(0, 0, W, H).data, step = lite() ? 5 : 3, cap = lite() ? 900 : 2200, pts = [];
    for (var y = 0; y < H; y += step) for (var xx = 0; xx < W; xx += step) { var i = (y * W + xx) * 4;
      if (mimg[i + 3] > 128) pts.push({ hx: xx, hy: y, col: "rgb(" + mimg[i] + "," + mimg[i + 1] + "," + mimg[i + 2] + ")" });
      else if (timg[i + 3] > 128) pts.push({ hx: xx, hy: y, col: Math.random() < 0.2 ? "#fff3cf" : "#e6c37a" }); }
    if (pts.length > cap) { var k = Math.ceil(pts.length / cap); pts = pts.filter(function (p, i) { return i % k === 0; }); }
    var t0 = 0, ptr = null; function scatter() { t0 = performance.now(); pts.forEach(function (p) { var a = Math.random() * 6.28, rr = (RM ? 30 : 140 + Math.random() * 260); p.x = W / 2 + Math.cos(a) * rr; p.y = H / 2 + Math.sin(a) * rr; p.vx = p.vy = 0; }); }
    scatter(); core.rebuildHero();
    function pm(e) { var b = cv.getBoundingClientRect(); ptr = { x: e.clientX - b.left, y: e.clientY - b.top }; }
    card.addEventListener("pointermove", pm); card.addEventListener("pointerdown", pm); card._pm = pm;
    every(3800, function () { scatter(); core.rebuildHero(); });
    loop(function () { x.clearRect(0, 0, W, H); for (var i = 0; i < pts.length; i++) { var p = pts[i], ax = (p.hx - p.x) * 0.07, ay = (p.hy - p.y) * 0.07;
      if (ptr) { var dx = p.x - ptr.x, dy = p.y - ptr.y, d2 = dx * dx + dy * dy; if (d2 < 4900) { var f = (4900 - d2) / 4900 * 7, dd = Math.sqrt(d2) || 1; ax += dx / dd * f; ay += dy / dd * f; } }
      p.vx = (p.vx + ax) * 0.82; p.vy = (p.vy + ay) * 0.82; p.x += p.vx; p.y += p.vy; x.fillStyle = p.col; x.fillRect(p.x, p.y, 2, 2); } });
  }, stop: function () { if (card._pm) { card.removeEventListener("pointermove", card._pm); card.removeEventListener("pointerdown", card._pm); card._pm = null; } } };

  /* 2 · liquid ripple */
  E.liquid = { name: "Liquid ripple", desc: "the whole game card wobbles like liquid, again and again", start: function () { every(650, function () { core.ripple(RM ? 9 : lite() ? 22 : 36, true); }); }, stop: function () {} };

  /* 3 · text scramble */
  var PH = ["MANGO CATCH", "EFFECTS PLAY", "WATCH YOUR SCREEN", "DEVFEST COIMBATORE"], phI = 0, whoOrig = "";
  E.scramble = { name: "Text scramble", desc: "the title and the player label decode from random glyphs", start: function () {
    lay.dataset.mode = "scramble"; var el = $("fxTitle"), who = $("who"); whoOrig = who.textContent;
    every(1800, function () { scramble(el, PH[phI++ % PH.length], 1100); scramble(who, whoOrig, 900); });
  }, stop: function () { var who = $("who"); if (whoOrig) who.textContent = whoOrig; $("fxTitle").textContent = ""; } };

  /* 4 · 3D tilt */
  E.tilt = { name: "3D tilt", desc: "the card sways in 3D with a moving glare; drag a finger to steer it", start: function () {
    var tx = 0, ty = 0, ptrAt = 0, t0 = performance.now(), amp = RM ? 0.4 : 1;
    function pm(e) { var r = card.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height; tx = (0.5 - y) * 22; ty = (x - 0.5) * 26; ptrAt = performance.now(); card.style.setProperty("--gx", (x * 100) + "%"); card.style.setProperty("--gy", (y * 100) + "%"); }
    card.addEventListener("pointermove", pm); card.addEventListener("pointerdown", pm); card._pm = pm;
    loop(function (ts) { var t = (ts - t0) / 1000, rx, ry; if (ts - ptrAt < 1200) { rx = tx; ry = ty; } else { rx = Math.sin(t * 1.7) * 11 * amp; ry = Math.cos(t * 1.25) * 15 * amp; card.style.setProperty("--gx", (50 + ry * 2.5) + "%"); card.style.setProperty("--gy", (30 - rx * 2.5) + "%"); }
      card.style.transform = "perspective(900px) rotateX(" + rx.toFixed(2) + "deg) rotateY(" + ry.toFixed(2) + "deg)"; });
  }, stop: function () { card.style.transform = ""; if (card._pm) { card.removeEventListener("pointermove", card._pm); card.removeEventListener("pointerdown", card._pm); card._pm = null; } } };

  /* 5 · glow trail (auto demo + touch drag) */
  E.trail = { name: "Glow trail", desc: "a golden comet sweeps across the game; drag your finger to draw your own", start: function () {
    fxs.setBoost(1.5); var t0 = performance.now();
    loop(function (ts) { var r = card.getBoundingClientRect(), t = (ts - t0) / 1000; fxs.push(r.left + r.width * (0.5 + 0.38 * Math.sin(t * 2.1)), r.top + r.height * (0.5 + 0.34 * Math.sin(t * 3.1 + 1))); });
  }, stop: function () { fxs.setBoost(1); } };

  /* 6 · ASCII */
  E.ascii = { name: "ASCII mode", desc: "the live game re-rendered as gold text characters", start: function () { fxs.setAscii(true); }, stop: function () { fxs.setAscii(false); } };

  /* 7 · parallax mountains (drawn into the game canvas, behind the mangoes) */
  function ridge(seed, n) { var a = [], s = seed; for (var i = 0; i <= n; i++) { s = (s * 16807) % 2147483647; a.push(s / 2147483647); } return a; }
  var RG = [ridge(11, 14), ridge(23, 14), ridge(37, 14)];
  E.mountains = { name: "Parallax mountains", desc: "three mountain layers drift at different speeds behind the falling mangoes", start: function () {
    window.__fxBg = function (x, W, H, ts) {
      var layers = lite() ? [1, 2] : [0, 1, 2], t = ts / 1000;
      var sg = x.createRadialGradient(W * 0.3, H * 0.52, 4, W * 0.3, H * 0.52, 120); sg.addColorStop(0, "rgba(255,243,207,.95)"); sg.addColorStop(0.3, "rgba(230,195,122,.55)"); sg.addColorStop(1, "rgba(216,180,106,0)"); x.fillStyle = sg; x.fillRect(0, H * 0.2, W, H * 0.6);
      layers.forEach(function (li) { var R = RG[li], speed = [6, 14, 28][li] * (RM ? 0.3 : 1), base = H * (0.56 + li * 0.12), amp = H * (0.24 - li * 0.05), seg = W / 4, off = (t * speed) % (seg * 14), cols = ["#241d17", "#17130f", "#0c0a08"][li];
        x.beginPath(); x.moveTo(0, H); for (var px = 0; px <= W + 8; px += 6) { var u = (px + off) / seg, i = Math.floor(u) % 14, f = u - Math.floor(u), h = R[i] * (1 - f) + R[i + 1] * f; var peak = Math.abs(Math.sin((u + li) * 2.1)) * 0.5 + h * 0.5; x.lineTo(px, base - peak * amp); }
        x.lineTo(W, H); x.closePath(); x.fillStyle = cols; x.fill(); x.strokeStyle = "rgba(243,223,174," + (0.28 - li * 0.08) + ")"; x.lineWidth = 1; x.stroke(); });
    };
  }, stop: function () { window.__fxBg = null; } };

  /* 8 · spiral 3D gallery in place */
  E.spiral = { name: "Spiral 3D gallery", desc: "the demos spin on a 3D helix over the game; tap a card to open it", blocks: true, start: function () {
    lay.dataset.mode = "spiral"; var h = $("fxHx3d"); h.textContent = ""; var src = document.querySelectorAll("#helix .hcard"), n = src.length, R = 168;
    Array.prototype.forEach.call(src, function (a, i) { var c = a.cloneNode(true); c.removeAttribute("class"); c.style.transform = "rotateY(" + (i * 360 / n) + "deg) translateZ(" + R + "px) translateY(" + ((i - (n - 1) / 2) * 22) + "px)"; c.style.pointerEvents = tour ? "none" : "auto"; h.appendChild(c); });
    lay.style.pointerEvents = tour ? "none" : "";
    var t0 = performance.now(); loop(function (ts) { var t = (ts - t0) / 1000; h.style.transform = "translateZ(-" + R + "px) rotateX(-10deg) rotateY(" + (-t * (RM ? 25 : 60)).toFixed(1) + "deg)"; });
  }, stop: function () { $("fxHx3d").textContent = ""; lay.style.pointerEvents = ""; } };

  /* 9 · exploded view */
  E.explode = { name: "Exploded view", desc: "the real game card splits into floating layers: HUD, board, glass", blocks: true, start: function () { core.setExplode(true, "chip"); }, stop: function () { core.setExplode(false, "chip"); } };

  /* 10 · scroll morph → heatmap (animated in place on tap) */
  E.morph = { name: "Morph into heatmap", desc: "snapshots the game, then the screenshot melts into the predicted attention heatmap · illustrative", blocks: true, start: function (tok) {
    now.textContent = "▶ 10 · Heatmap — taking a snapshot of the game…";
    core.run().then(function () {
      if (cur !== tok) return; fxs.syncMorph(); var s = $("cShot"), p = $("cPred"), a = $("fxMS"), b = $("fxMP");
      if (!s.width) { now.textContent = "Snapshot failed — tap again."; return; }
      var r = lay.getBoundingClientRect(); a.width = b.width = s.width; a.height = b.height = s.height;
      a.getContext("2d").drawImage(s, 0, 0); b.getContext("2d").drawImage(p, 0, 0);
      lay.dataset.mode = "morph"; card.classList.add("fxon"); var m = $("fxMorph"), t0 = performance.now();
      loop(function (ts) { var t = ((ts - t0) % 3600) / 3600, k = t < 0.45 ? t / 0.45 : t < 0.65 ? 1 : 1 - (t - 0.65) / 0.35; k = k * k * (3 - 2 * k); m.style.setProperty("--r", (k * 80).toFixed(1) + "%"); });
      now.textContent = "▶ 10 · Heatmap — screenshot → predicted attention · Orion-style, illustrative";
    });
  }, stop: function () { $("fxMorph").style.removeProperty("--r"); } };

  /* + · screen shake */
  E.shake = { name: "Screen shake", desc: "short, tasteful shake of the whole game container", start: function () { every(900, function () { core.shake(1.0, "chip"); }); }, stop: function () {} };

  var ORDER = ["particle", "liquid", "scramble", "tilt", "trail", "ascii", "mountains", "spiral", "explode", "morph", "shake"];
  function visible() { var r = $("gamewrap").getBoundingClientRect(); return r.top >= -4 && r.bottom <= innerHeight + 4; }

  function deactivate(silent) {
    if (!cur) return; var e = E[cur]; clearAll(); try { e.stop(); } catch (er) {}
    card.className = card.className.replace(/\bfx-\w+/g, "").replace(/\bfxon\b/, "").replace(/\s+/g, " ").trim(); delete lay.dataset.mode; core.demo(false);
    chips.forEach(function (c) { c.setAttribute("aria-pressed", "false"); }); cur = null;
    if (!silent) now.textContent = "Tap an effect — it runs on the game card right here.";
  }
  function activate(id, how) {
    if (cur === id && how === "tap") { deactivate(); return; }
    deactivate(true); var e = E[id], tok = id; cur = id;
    if (how === "tap" && tour) stopTour();
    chips.forEach(function (c) { c.setAttribute("aria-pressed", c.getAttribute("data-fx") === id ? "true" : "false"); });
    card.classList.add("fxon", "fx-" + id);
    if (core.phase() !== "play") core.demo(true);
    if (!visible()) $("fxbar").scrollIntoView({ block: "start", behavior: "auto" });
    var n = ORDER.indexOf(id) + 1;
    now.textContent = "▶ " + (n <= 10 ? n : "+") + " · " + e.name + " — " + e.desc + (RM ? " (gentle: reduced motion is on)" : lite() ? " (lite quality)" : "");
    ev("effects_fx", { fx: id, how: how || "tap", lite: lite() ? "yes" : "no", reduced_motion: RM ? "yes" : "no" });
    if (core.phase() === "play" && e.blocks) { now.textContent = "Effect paused while you play — it covers the game. Finish the round, then tap it."; card.classList.remove("fxon"); card.classList.remove("fx-" + id); chips.forEach(function (c) { c.setAttribute("aria-pressed", "false"); }); cur = null; return; }
    e.start(tok);
  }
  chips.forEach(function (c) { c.addEventListener("click", function () { activate(c.getAttribute("data-fx"), "tap"); }); });
  $("btnAscii").addEventListener("click", function () { activate("ascii", "tap"); });

  /* tour */
  function stopTour(msg) { if (!tour) return; clearTimeout(tour.t); tour = null; tourBtn.setAttribute("aria-pressed", "false"); tourBtn.textContent = "▶ Play all"; if (msg) now.textContent = msg; }
  function tourStep(i) {
    if (!tour) return; if (i >= ORDER.length) { deactivate(true); stopTour("Tour complete — tap any effect to replay it."); return; }
    tour.i = i; activate(ORDER[i], "tour"); tour.t = setTimeout(function () { tourStep(i + 1); }, ORDER[i] === "morph" ? 6500 : 3200);
  }
  tourBtn.addEventListener("click", function () {
    if (tour) { stopTour(); deactivate(); return; }
    tour = { i: 0 }; tourBtn.setAttribute("aria-pressed", "true"); tourBtn.textContent = "■ Stop tour"; ev("effects_tour", { lite: lite() ? "yes" : "no" });
    if (core.phase() === "play") { stopTour("Finish the round first, then tap Play all."); return; }
    tourStep(0);
  });

  /* when a round starts, drop effects that cover the game (with a visible note) */
  core.onStart = function () { stopTour(); if (cur && E[cur].blocks) { var nm = E[cur].name; deactivate(true); now.textContent = nm + " paused while you play — tap it again after the round."; } else if (cur === "ascii" || cur) { /* non-blocking effects keep running on the live game */ } };
  window.FxUI = { active: function () { return cur; }, activate: function (id) { activate(id, "tap"); }, tourOn: function () { return !!tour; }, ids: ORDER };
})();
