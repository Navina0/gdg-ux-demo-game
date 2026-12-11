/* Mango Catch · Effects Play — DevFest Coimbatore.
 * Particle-portrait title, liquid distortion (SVG feTurbulence + feDisplacementMap), exploded-view layers,
 * a Quick / Entry catch game, and an Orion-style *illustrative* attention prediction from a screenshot (no camera).
 * Firestore: NEW collection effects_sessions (one doc per round). Never writes to `scores`. */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var TEST = /[?&]test=1\b/.test(location.search);
  var RM = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var FB_VER = "10.12.2", H2C = "https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js";
  function ev(n, p) { try { if (window.track) window.track(n, p || {}); } catch (e) {} }
  function vib(p) { try { if (navigator.vibrate) navigator.vibrate(p); } catch (e) {} }

  /* ================= particle portrait (title) ================= */
  var P = { cv: $("particles"), pts: [], mouse: null, run: true, t0: 0, visible: true };
  function buildParticles() {
    var cv = P.cv, r = cv.getBoundingClientRect(), d = Math.min(window.devicePixelRatio || 1, 2), W = Math.max(200, r.width), H = r.height;
    cv.width = W * d; cv.height = H * d; P.W = W; P.H = H; P.d = d; P.x = cv.getContext("2d"); P.x.setTransform(d, 0, 0, d, 0, 0);
    var off = document.createElement("canvas"); off.width = W; off.height = H; var o = off.getContext("2d");
    var fs = Math.min(64, W / 6.2); o.fillStyle = "#fff"; o.textAlign = "center"; o.textBaseline = "middle";
    o.font = "600 " + fs + "px 'Playfair Display', Georgia, serif"; o.fillText("Mango Catch", W / 2, H * 0.40);
    o.font = "600 " + Math.round(fs * 0.26) + "px Inter, sans-serif"; o.fillText("E F F E C T S   P L A Y", W / 2, H * 0.40 + fs * 0.85);
    o.beginPath(); o.ellipse(W / 2, H * 0.40 - fs * 1.05, fs * 0.28, fs * 0.33, 0.5, 0, 7); o.fill();   // mango mark
    var img = o.getImageData(0, 0, W, H).data, step = W < 420 ? 3 : 4, pts = [];
    for (var y = 0; y < H; y += step) for (var x = 0; x < W; x += step) if (img[(y * W + x) * 4 + 3] > 128) pts.push({ hx: x, hy: y, x: RM ? x : Math.random() * W, y: RM ? y : Math.random() * H + (Math.random() < 0.5 ? -H : H), vx: 0, vy: 0, g: Math.random() });
    if (pts.length > 2600) { var keep = []; for (var i = 0; i < pts.length; i += Math.ceil(pts.length / 2600)) keep.push(pts[i]); pts = keep; }
    P.pts = pts; P.t0 = performance.now();
  }
  function stepParticles() {
    var x = P.x; if (!x) return; x.clearRect(0, 0, P.W, P.H);
    var m = P.mouse;
    for (var i = 0; i < P.pts.length; i++) {
      var p = P.pts[i];
      if (!RM) {
        var ax = (p.hx - p.x) * 0.06, ay = (p.hy - p.y) * 0.06;
        if (m) { var dx = p.x - m.x, dy = p.y - m.y, d2 = dx * dx + dy * dy; if (d2 < 3600) { var f = (3600 - d2) / 3600 * 6; var dd = Math.sqrt(d2) || 1; ax += dx / dd * f; ay += dy / dd * f; } }
        p.vx = (p.vx + ax) * 0.82; p.vy = (p.vy + ay) * 0.82; p.x += p.vx; p.y += p.vy;
      }
      x.fillStyle = p.g > 0.85 ? "#fff3cf" : p.g > 0.4 ? "#e6c37a" : "#b98f45";
      x.fillRect(p.x, p.y, 1.8, 1.8);
    }
  }
  function particleLoop() { if (P.visible && !document.hidden) stepParticles(); if (!RM) requestAnimationFrame(particleLoop); }
  function pmove(e) { var r = P.cv.getBoundingClientRect(); P.mouse = { x: e.clientX - r.left, y: e.clientY - r.top }; }
  P.cv.addEventListener("pointermove", pmove); P.cv.addEventListener("pointerdown", pmove);
  P.cv.addEventListener("pointerleave", function () { P.mouse = null; }); P.cv.addEventListener("pointerup", function (e) { if (e.pointerType !== "mouse") P.mouse = null; });
  if ("IntersectionObserver" in window) new IntersectionObserver(function (es) { P.visible = es[0].isIntersecting; }).observe(P.cv);

  /* ================= liquid distortion (hero blob, continuous) + ripple (on catches) ================= */
  var liqT = 0;
  function liquidLoop(ts) {
    if (!RM && !document.hidden && P.visible) { liqT = ts / 1000; $("liqTurb").setAttribute("baseFrequency", (0.010 + 0.004 * Math.sin(liqT * 0.7)).toFixed(4) + " " + (0.018 + 0.006 * Math.cos(liqT * 0.5)).toFixed(4)); }
    if (!RM) requestAnimationFrame(liquidLoop);
  }
  var ripUntil = 0, ripOn = false;
  function ripple(strength) {
    if (RM) return; ripUntil = performance.now() + 420; ripStrength = strength || 22;
    if (!ripOn) { ripOn = true; $("gameCard").classList.add("rip"); requestAnimationFrame(ripLoop); }
  }
  var ripStrength = 22;
  function ripLoop(ts) {
    var left = ripUntil - performance.now();
    if (left <= 0) { $("ripDisp").setAttribute("scale", "0"); $("gameCard").classList.remove("rip"); ripOn = false; return; }
    var k = left / 420; $("ripDisp").setAttribute("scale", (ripStrength * k).toFixed(1)); $("ripTurb").setAttribute("seed", String(1 + Math.floor(ts / 60) % 50));
    requestAnimationFrame(ripLoop);
  }

  /* ================= exploded view ================= */
  var stack = $("stack"), autoExploded = false;
  function setExplode(open, how) { stack.classList.toggle("open", open); ev("effects_explode", { open: open ? "yes" : "no", how: how }); }
  function toggleExplode(how) { setExplode(!stack.classList.contains("open"), how); }
  stack.addEventListener("click", function () { toggleExplode("tap"); });
  stack.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggleExplode("key"); } });
  $("btnExplode").addEventListener("click", function () { toggleExplode("button"); });
  if ("IntersectionObserver" in window) new IntersectionObserver(function (es) {
    var e = es[0];   // explode while the card sits in the middle of the viewport, reassemble when it leaves
    if (e.intersectionRatio > 0.75 && !stack.classList.contains("open") && !autoExploded) { autoExploded = true; setExplode(true, "scroll"); }
    else if (e.intersectionRatio < 0.2 && autoExploded) { autoExploded = false; stack.classList.remove("open"); }
  }, { threshold: [0, 0.2, 0.75, 1] }).observe(stack);

  /* ================= catch game ================= */
  var gc = $("game"), gx = gc.getContext("2d"), GW = 360, GH = 480, ROUND = 45000;
  var G = { phase: "ready", mode: "quick", nick: "", t: 0, score: 0, caught: 0, missed: 0, gold: 0, rotten: 0, combo: 0, items: [], spawnAt: 0, bx: GW / 2, tx: GW / 2, fx: [], keys: {} };
  function gsize() { var r = gc.getBoundingClientRect(), d = Math.min(window.devicePixelRatio || 1, 2); gc.width = Math.round(r.width * d); gc.height = Math.round(r.height * d); gx.setTransform(gc.width / GW, 0, 0, gc.height / GH, 0, 0); }
  function mult() { return 1 + Math.min(2, Math.floor(G.combo / 5)); }
  function start(mode, nick) {
    G = { phase: "play", mode: mode, nick: nick || "", t: 0, score: 0, caught: 0, missed: 0, gold: 0, rotten: 0, combo: 0, items: [], spawnAt: 300, bx: GW / 2, tx: GW / 2, fx: [], keys: {} };
    $("ready").hidden = true; $("over").hidden = true; $("who").textContent = mode === "entry" ? "Entry Play · " + G.nick : "Quick Play"; hud();
    ev("effects_start", { mode: mode });
    $("gamewrap").scrollIntoView({ behavior: RM ? "auto" : "smooth", block: "center" });
  }
  function spawn() {
    var r = Math.random(), type = r < 0.12 ? "gold" : r < 0.27 ? "rotten" : "mango", sp = 0.11 + Math.min(0.12, G.t / ROUND * 0.12);
    G.items.push({ type: type, x: 24 + Math.random() * (GW - 48), y: -20, vy: sp * (0.85 + Math.random() * 0.3), rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.004 });
  }
  function gupdate(dt) {
    if (G.phase !== "play") return; dt = Math.min(dt, 60); G.t += dt;
    if (G.keys.ArrowLeft) G.tx -= dt * 0.45; if (G.keys.ArrowRight) G.tx += dt * 0.45;
    G.tx = Math.max(34, Math.min(GW - 34, G.tx)); G.bx += (G.tx - G.bx) * Math.min(1, dt / 60);
    if (G.t >= G.spawnAt) { spawn(); G.spawnAt = G.t + Math.max(330, 720 - G.t / ROUND * 380); }
    for (var i = G.items.length - 1; i >= 0; i--) {
      var it = G.items[i]; it.y += it.vy * dt; it.rot += it.vr * dt;
      if (it.y > GH - 62 && it.y < GH - 30 && Math.abs(it.x - G.bx) < 40) {   // caught
        G.items.splice(i, 1);
        if (it.type === "rotten") { G.score = Math.max(0, G.score - 2); G.rotten++; G.combo = 0; G.fx.push({ t: "−2", x: it.x, y: GH - 80, c: "#ff8d8d", born: G.t }); vib([30, 30, 30]); ripple(12); }
        else { G.combo++; var pts = (it.type === "gold" ? 3 : 1) * mult(); G.score += pts; G.caught++; if (it.type === "gold") G.gold++; G.fx.push({ t: "+" + pts, x: it.x, y: GH - 80, c: it.type === "gold" ? "#fff3cf" : "#f3dfae", born: G.t }); vib(it.type === "gold" ? 30 : 12); ripple(it.type === "gold" ? 30 : 18); }
        hud(); continue;
      }
      if (it.y > GH + 20) { G.items.splice(i, 1); if (it.type !== "rotten") { G.missed++; G.combo = 0; hud(); } }
    }
    G.fx = G.fx.filter(function (f) { return G.t - f.born < 700; });
    hudTime();
    if (G.t >= ROUND) end();
  }
  var lastSec = -1;
  function hudTime() { var s = Math.max(0, Math.ceil((ROUND - G.t) / 1000)); if (s !== lastSec) { lastSec = s; $("tChip").textContent = s; $("tChip").classList.toggle("low", s <= 10); } }
  function hud() { $("sChip").textContent = G.score; $("cChip").hidden = mult() < 2; $("cChip").textContent = "×" + mult(); }
  function mango(x, y, r, type, rot) {
    gx.save(); gx.translate(x, y); gx.rotate(rot);
    var g = gx.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.1, 0, 0, r * 1.1);
    if (type === "gold") { g.addColorStop(0, "#fffbe6"); g.addColorStop(0.55, "#e6c37a"); g.addColorStop(1, "#9a7330"); gx.shadowColor = "rgba(243,223,174,.95)"; gx.shadowBlur = 16; }
    else if (type === "rotten") { g.addColorStop(0, "#8a7a6a"); g.addColorStop(0.6, "#4b3b44"); g.addColorStop(1, "#231a20"); }
    else { g.addColorStop(0, "#ffe0a3"); g.addColorStop(0.55, "#f2a33a"); g.addColorStop(1, "#b9661a"); }
    gx.fillStyle = g; gx.beginPath(); gx.ellipse(0, 0, r * 0.86, r, 0.35, 0, 7); gx.fill(); gx.shadowBlur = 0;
    gx.fillStyle = type === "rotten" ? "#3d4a35" : "#4f8a4a"; gx.beginPath(); gx.ellipse(r * 0.35, -r * 0.95, r * 0.42, r * 0.17, -0.6, 0, 7); gx.fill();
    gx.restore();
  }
  function gdraw() {
    var x = gx, bg = x.createLinearGradient(0, 0, 0, GH); bg.addColorStop(0, "#101014"); bg.addColorStop(1, "#08080a"); x.fillStyle = bg; x.fillRect(0, 0, GW, GH);
    x.fillStyle = "rgba(216,180,106,.05)"; for (var yy = 30; yy < GH; yy += 30) for (var xx = 30; xx < GW; xx += 30) x.fillRect(xx, yy, 1.5, 1.5);
    var glow = x.createRadialGradient(GW * 0.75, 40, 10, GW * 0.75, 40, 220); glow.addColorStop(0, "rgba(242,163,58,.18)"); glow.addColorStop(1, "rgba(242,163,58,0)"); x.fillStyle = glow; x.fillRect(0, 0, GW, GH);
    G.items.forEach(function (it) { mango(it.x, it.y, it.type === "gold" ? 17 : 16, it.type, it.rot); });
    // basket
    var bx = G.bx, by = GH - 46; x.save(); x.shadowColor = "rgba(216,180,106,.55)"; x.shadowBlur = 16;
    var bg2 = x.createLinearGradient(0, by, 0, by + 30); bg2.addColorStop(0, "#f3dfae"); bg2.addColorStop(1, "#a07a3a"); x.fillStyle = bg2;
    x.beginPath(); x.moveTo(bx - 40, by); x.lineTo(bx + 40, by); x.lineTo(bx + 30, by + 28); x.lineTo(bx - 30, by + 28); x.closePath(); x.fill(); x.restore();
    x.strokeStyle = "rgba(23,17,10,.35)"; x.lineWidth = 1.5; for (var k = -2; k <= 2; k++) { x.beginPath(); x.moveTo(bx + k * 14, by + 3); x.lineTo(bx + k * 11, by + 26); x.stroke(); }
    x.textAlign = "center"; x.font = "700 18px Inter, sans-serif";
    G.fx.forEach(function (f) { var a = 1 - (G.t - f.born) / 700; x.globalAlpha = Math.max(0, a); x.fillStyle = f.c; x.fillText(f.t, f.x, f.y - (1 - a) * 30); }); x.globalAlpha = 1;
  }
  var lastTs = 0, gpaused = false;
  function gloop(ts) { var dt = lastTs ? ts - lastTs : 16; lastTs = ts; if (!gpaused && !document.hidden) gupdate(dt); gdraw(); requestAnimationFrame(gloop); }
  function gpos(e) { var r = gc.getBoundingClientRect(); G.tx = (e.clientX - r.left) / r.width * GW; }
  gc.addEventListener("pointerdown", function (e) { gpos(e); try { gc.setPointerCapture(e.pointerId); } catch (er) {} });
  gc.addEventListener("pointermove", function (e) { if (e.pointerType === "mouse" || e.buttons || e.pressure > 0) gpos(e); });
  window.addEventListener("keydown", function (e) { if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && G.phase === "play") { G.keys[e.key] = true; e.preventDefault(); } });
  window.addEventListener("keyup", function (e) { G.keys[e.key] = false; });
  function end() {
    G.phase = "over"; var best = 0; try { best = +(localStorage.getItem("effects_best") || 0); if (G.score > best) localStorage.setItem("effects_best", String(G.score)); } catch (e) {}
    $("oMode").textContent = (G.mode === "entry" ? "Entry Play · " + G.nick : "Quick Play") + " · round complete";
    $("oScore").textContent = G.score; $("oSub").textContent = G.caught + " caught · " + G.gold + " gold · " + G.missed + " missed · " + G.rotten + " rotten" + (G.score > best ? " · new personal best" : " · best " + Math.max(best, G.score));
    $("over").hidden = false; $("oSave").textContent = "";
    ev("effects_game_end", { mode: G.mode, score: G.score, caught: G.caught, missed: G.missed, gold: G.gold, rotten: G.rotten });
    save();
  }
  var fbP = null;
  function fb() {
    if (!fbP) fbP = Promise.all([import("https://www.gstatic.com/firebasejs/" + FB_VER + "/firebase-app.js"), import("https://www.gstatic.com/firebasejs/" + FB_VER + "/firebase-firestore.js")]).then(function (m) {
      var cfg = (window.GAME_CONFIG || {}).FIREBASE_CONFIG; if (!cfg) throw new Error("no firebase config");
      var app; try { app = m[0].getApp("effects"); } catch (e) { app = m[0].initializeApp(cfg, "effects"); }
      return { fs: m[1], db: m[1].getFirestore(app) };
    });
    return fbP;
  }
  function save() {
    var doc = { mode: G.mode, score: Math.min(5000, G.score), caught: G.caught, missed: G.missed, gold: G.gold, rotten: G.rotten, round_s: Math.round(Math.min(G.t, 60000) / 1000) };
    if (G.mode === "entry") doc.nickname = G.nick;
    window.__lastDoc = doc; window.__fbState = "saving";
    fb().then(function (f) { return f.fs.addDoc(f.fs.collection(f.db, "effects_sessions"), Object.assign({}, doc, { created_at: f.fs.serverTimestamp() })); }).then(function () {
      window.__fbState = "ok"; $("oSave").textContent = "Saved ✓";
    }).catch(function (e) { var c = String((e && (e.code || e.message)) || e); window.__fbState = /permission/i.test(c) ? "blocked" : "error"; $("oSave").textContent = "Saved on this device only."; });
  }
  $("btnQuick").addEventListener("click", function () { ev("effects_mode_quick", {}); start("quick"); });
  $("entryForm").addEventListener("submit", function (e) {
    e.preventDefault(); var v = ($("nick").value || "").trim().replace(/\s+/g, " ");
    if (!/^[A-Za-z0-9 _.\-]{2,16}$/.test(v)) { $("nickErr").textContent = "2–16 letters, numbers, space, _ . - only."; return; }
    $("nickErr").textContent = ""; $("nick").blur(); ev("effects_mode_entry", {}); start("entry", v);   // nickname never goes to analytics
  });
  $("btnAgain").addEventListener("click", function () { if (G.mode === "entry") start("entry", G.nick); else { ev("effects_mode_quick", { again: "yes" }); start("quick"); } });
  $("btnPredictNow").addEventListener("click", function () { $("predict").scrollIntoView({ behavior: RM ? "auto" : "smooth" }); run(); });

  /* ================= Orion-style prediction (saliency logic reused from predict.js) ================= */
  var last = null;
  function loadH2C() { if (window.html2canvas) return Promise.resolve(); return new Promise(function (res, rej) { var s = document.createElement("script"); s.src = H2C; s.onload = res; s.onerror = function () { rej(new Error("h2c")); }; document.head.appendChild(s); }); }
  function fallbackCapture() { var card = $("gameCard"), r = card.getBoundingClientRect(), c = document.createElement("canvas"); c.width = Math.round(r.width); c.height = Math.round(r.height);
    var x = c.getContext("2d"); x.fillStyle = "#0b0b0e"; x.fillRect(0, 0, c.width, c.height); var gr = gc.getBoundingClientRect(); x.drawImage(gc, gr.left - r.left, gr.top - r.top, gr.width, gr.height); return c; }
  function capture() {
    var card = $("gameCard"); card.classList.remove("rip");
    return loadH2C().then(function () { return window.html2canvas(card, { backgroundColor: "#0b0b0e", scale: 1, useCORS: true, logging: false }); }).catch(function () { return fallbackCapture(); });
  }
  /* ---------- saliency from pixels ---------- */
  function boxBlur(a, w, h, r, passes) {
    var tmp = new Float32Array(a.length);
    for (var p = 0; p < passes; p++) {
      for (var y = 0; y < h; y++) { var s = 0, i0 = y * w; for (var x = -r; x <= r; x++) s += a[i0 + Math.min(w - 1, Math.max(0, x))];
        for (x = 0; x < w; x++) { tmp[i0 + x] = s / (2 * r + 1); s += a[i0 + Math.min(w - 1, x + r + 1)] - a[i0 + Math.max(0, x - r)]; } }
      for (var x2 = 0; x2 < w; x2++) { var s2 = 0; for (var y2 = -r; y2 <= r; y2++) s2 += tmp[Math.min(h - 1, Math.max(0, y2)) * w + x2];
        for (y2 = 0; y2 < h; y2++) { a[y2 * w + x2] = s2 / (2 * r + 1); s2 += tmp[Math.min(h - 1, y2 + r + 1) * w + x2] - tmp[Math.max(0, y2 - r) * w + x2]; } }
    }
    return a;
  }
  function norm(a) { var mn = 1e9, mx = -1e9; for (var i = 0; i < a.length; i++) { if (a[i] < mn) mn = a[i]; if (a[i] > mx) mx = a[i]; } var d = mx - mn || 1; for (i = 0; i < a.length; i++) a[i] = (a[i] - mn) / d; return a; }
  function rgb2lab(r, g, b) {
    function f(c) { c /= 255; return c > 0.04045 ? Math.pow((c + 0.055) / 1.055, 2.4) : c / 12.92; }
    var R = f(r), G = f(g), B = f(b), X = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047, Y = R * 0.2126 + G * 0.7152 + B * 0.0722, Z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
    function t(v) { return v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116; }
    var fx = t(X), fy = t(Y), fz = t(Z); return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
  }
  function predict(src) {
    var w = 108, h = Math.max(40, Math.round(src.height / src.width * w)), c = document.createElement("canvas"); c.width = w; c.height = h;
    var x = c.getContext("2d"); x.drawImage(src, 0, 0, w, h); var px = x.getImageData(0, 0, w, h).data, n = w * h;
    var L = new Float32Array(n), A = new Float32Array(n), B = new Float32Array(n), ml = 0, ma = 0, mb = 0;
    for (var i = 0; i < n; i++) { var lab = rgb2lab(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]); L[i] = lab[0]; A[i] = lab[1]; B[i] = lab[2]; ml += lab[0]; ma += lab[1]; mb += lab[2]; }
    ml /= n; ma /= n; mb /= n;
    var col = new Float32Array(n), edge = new Float32Array(n), bright = new Float32Array(n);
    for (i = 0; i < n; i++) { col[i] = Math.sqrt(Math.pow(L[i] - ml, 2) + Math.pow(A[i] - ma, 2) + Math.pow(B[i] - mb, 2)); }
    for (var yy = 1; yy < h - 1; yy++) for (var xx = 1; xx < w - 1; xx++) {   // Sobel on lightness
      var o = yy * w + xx, gx = -L[o - w - 1] - 2 * L[o - 1] - L[o + w - 1] + L[o - w + 1] + 2 * L[o + 1] + L[o + w + 1], gy = -L[o - w - 1] - 2 * L[o - w] - L[o - w + 1] + L[o + w - 1] + 2 * L[o + w] + L[o + w + 1];
      edge[o] = Math.sqrt(gx * gx + gy * gy);
    }
    for (i = 0; i < n; i++) bright[i] = Math.max(0, L[i] - 55) * (1 + col[i] / 40);   // bright, high-contrast blobs: text / faces / gems
    var edgeDen = boxBlur(Float32Array.from(edge), w, h, 3, 2);                          // dense edges = large text / detail
    norm(col); norm(edge); norm(bright); norm(edgeDen);
    var m = new Float32Array(n); for (i = 0; i < n; i++) m[i] = 0.38 * col[i] + 0.27 * edge[i] + 0.15 * bright[i] + 0.20 * edgeDen[i];
    boxBlur(m, w, h, 4, 3); norm(m);
    for (yy = 0; yy < h; yy++) for (xx = 0; xx < w; xx++) {   // mild centre / top bias
      var dx = (xx / w - 0.5) / 0.55, dy = (yy / h - 0.42) / 0.6; m[yy * w + xx] *= 0.72 + 0.28 * Math.exp(-(dx * dx + dy * dy) / 2) + 0.08 * (1 - yy / h);
    }
    norm(m);
    for (i = 0; i < n; i++) m[i] = m[i] < 0.12 ? 0 : (m[i] - 0.12) / 0.88;   // threshold the floor
    return { m: m, w: w, h: h };
  }
  var STOPS = [[0, [27, 42, 143]], [0.25, [31, 165, 214]], [0.5, [69, 212, 138]], [0.7, [232, 224, 74]], [0.85, [240, 138, 44]], [1, [215, 30, 30]]];
  function jet(v) { for (var i = 1; i < STOPS.length; i++) if (v <= STOPS[i][0]) { var a = STOPS[i - 1], b = STOPS[i], t = (v - a[0]) / (b[0] - a[0]); return [0, 1, 2].map(function (k) { return a[1][k] + (b[1][k] - a[1][k]) * t; }); } return STOPS[5][1]; }
  function spots(P) {
    var m = P.m, w = P.w, h = P.h, out = [], used = new Uint8Array(m.length);
    for (var k = 0; k < 3; k++) {
      var best = -1, bi = -1; for (var i = 0; i < m.length; i++) if (!used[i] && m[i] > best) { best = m[i]; bi = i; }
      if (bi < 0 || best <= 0.05) break; var cx = bi % w, cy = Math.floor(bi / w); out.push({ x: cx / w, y: cy / h, v: best });
      for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) if (Math.hypot((x - cx) / w, (y - cy) / h) < 0.2) used[y * w + x] = 1;
    }
    return out;
  }
  function render(shot, P) {
    var W = shot.width, Hh = shot.height, cs = $("cShot"), cp = $("cPred"); cs.width = cp.width = W; cs.height = cp.height = Hh;
    cs.getContext("2d").drawImage(shot, 0, 0);
    var px = cp.getContext("2d"); px.drawImage(shot, 0, 0);
    var ov = document.createElement("canvas"); ov.width = P.w; ov.height = P.h; var ox = ov.getContext("2d"), img = ox.createImageData(P.w, P.h);
    for (var i = 0; i < P.m.length; i++) { var c = jet(P.m[i]); img.data[i * 4] = c[0]; img.data[i * 4 + 1] = c[1]; img.data[i * 4 + 2] = c[2]; img.data[i * 4 + 3] = P.m[i] < 0.02 ? 0 : 255; }
    ox.putImageData(img, 0, 0); px.save(); px.globalAlpha = 0.55; px.imageSmoothingEnabled = true; px.imageSmoothingQuality = "high"; px.drawImage(ov, 0, 0, W, Hh); px.restore();
    var sp = spots(P), r = Math.max(12, W * 0.04);
    sp.forEach(function (s, i) { var X = s.x * W, Y = s.y * Hh; px.fillStyle = "#070709"; px.strokeStyle = "#f3dfae"; px.lineWidth = 2; px.beginPath(); px.arc(X, Y, r, 0, 7); px.fill(); px.stroke();
      px.fillStyle = "#f3dfae"; px.font = "700 " + Math.round(r * 1.1) + "px Inter, sans-serif"; px.textAlign = "center"; px.textBaseline = "middle"; px.fillText(String(i + 1), X, Y + 1); });
    var thirds = [0, 0, 0], tot = 0; for (var y = 0; y < P.h; y++) for (var x = 0; x < P.w; x++) { var v = P.m[y * P.w + x]; thirds[Math.min(2, Math.floor(y / P.h * 3))] += v; tot += v; }
    var sh = thirds.map(function (t) { return tot ? Math.round(100 * t / tot) : 0; });
    var names = ["Top third", "Middle third", "Bottom third"], bars = $("bars"); bars.textContent = "";
    sh.forEach(function (v, i) { var d = document.createElement("div"); d.className = "br"; d.innerHTML = "<span></span><div class='tr'><i></i></div><b></b>"; d.children[0].textContent = names[i].replace(" third", ""); d.children[1].firstChild.style.width = v + "%"; d.children[2].textContent = v + "%"; bars.appendChild(d); });
    var ol = $("spots"); ol.textContent = "";
    function zone(y) { return y < 1 / 3 ? "top" : y < 2 / 3 ? "middle" : "bottom"; }
    sp.forEach(function (s, i) { var li = document.createElement("li"); li.innerHTML = "<b></b> "; li.firstChild.textContent = "Hotspot " + (i + 1); li.appendChild(document.createTextNode("— " + zone(s.y) + " " + (s.x < 0.34 ? "left" : s.x > 0.66 ? "right" : "centre") + ", strength " + Math.round(s.v * 100) + "%")); ol.appendChild(li); });
    last = { shares: sh, spots: sp, w: W, h: Hh };
    return last;
  }

  function run() {
    var btn = $("btnSnap"); btn.disabled = true; $("pMsg").textContent = "Snapshot edukkudhu…";
    capture().then(function (shot) {
      var Pm = predict(shot), res = render(shot, Pm); $("result").hidden = false;
      document.querySelectorAll("#seg button").forEach(function (x) { x.classList.toggle("on", x.getAttribute("data-v") === "pred"); }); $("views").setAttribute("data-v", "pred");
      $("pMsg").textContent = "Predicted from screenshot only — no camera.";
      ev("effects_snapshot", { phase: G.phase, top: res.shares[0], middle: res.shares[1], bottom: res.shares[2] });
    }).catch(function () { $("pMsg").textContent = "Snapshot failed — try again."; }).then(function () { btn.disabled = false; });
  }
  $("btnSnap").addEventListener("click", run);
  document.querySelectorAll("#seg button").forEach(function (b) {
    b.addEventListener("click", function () { document.querySelectorAll("#seg button").forEach(function (x) { x.classList.toggle("on", x === b); }); $("views").setAttribute("data-v", b.getAttribute("data-v")); });
  });

  /* ================= boot ================= */
  function boot() { buildParticles(); stepParticles(); gsize(); }
  var rsT = 0; window.addEventListener("resize", function () { clearTimeout(rsT); rsT = setTimeout(boot, 150); });
  (document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve()).then(function () { boot(); if (!RM) { requestAnimationFrame(particleLoop); requestAnimationFrame(liquidLoop); } });
  gsize(); requestAnimationFrame(gloop);
  ev("effects_view", { reduced_motion: RM ? "yes" : "no" });
  if (TEST) window.FxTest = { state: function () { return { phase: G.phase, mode: G.mode, nick: G.nick, score: G.score, caught: G.caught, t: G.t, items: G.items.length, particles: P.pts.length, exploded: stack.classList.contains("open"), rip: ripOn, fb: window.__fbState || "" }; },
    pause: function (v) { gpaused = v !== false; }, advance: function (ms) { while (ms > 0) { var d = Math.min(50, ms); gupdate(d); ms -= d; } },
    drop: function (type, x) { G.items.push({ type: type, x: x === undefined ? G.bx : x, y: GH - 70, vy: 0.2, rot: 0, vr: 0 }); }, last: function () { return last; }, run: run, end: function () { G.t = ROUND; gupdate(1); } };
})();
