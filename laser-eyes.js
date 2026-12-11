/* Laser Eyes: Gaze Blaster — frontend-observability demo (DevFest Coimbatore).
 * Mirrored front-camera preview (on-screen only; never stored or sent) + gold "laser" lens from both irises to the gaze point.
 * Gaze = head pose + iris offset vs a silent baseline (no calibration), smoothed, mapped to stage coords + tiles.
 * Fire = blink (both eyes) or jawOpen (FaceLandmarker blendshapes) or tap. Firestore: NEW collection laser_sessions. */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var TEST = /[?&]test=1\b/.test(location.search);
  var qL = (new URLSearchParams(location.search).get("layout") || "").toUpperCase();
  var LAYOUT = qL === "A" || qL === "B" ? qL : (Math.random() < 0.5 ? "A" : "B");
  document.body.setAttribute("data-layout", LAYOUT); $("layPill").textContent = LAYOUT;
  var TILES = ["sq1", "sq2", "big"];
  var LABELS = LAYOUT === "A" ? { sq1: "Left square · top", sq2: "Left square · bottom", big: "Big tile · right", none: "Outside tiles" }
                              : { sq1: "Top square · left", sq2: "Top square · right", big: "Wide tile · bottom", none: "Outside tiles" };
  var ROUND_MS = 60000, TARGET_LIFE = 2600, MAX_TARGETS = 2;
  var BLINK_T = 0.5, BLINK_REL = 0.3, JAW_T = 0.45, JAW_REL = 0.25, FIRE_GAP = 400, RAGE_N = 3, RAGE_MS = 600, RAGE_PX = 40;
  var VISION = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14";
  var MODEL = "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";
  var FB_VER = "10.12.2";
  function ev(n, p) { try { if (window.track) window.track(n, Object.assign({ layout: LAYOUT }, p || {})); } catch (e) {} }
  function zm(keys, v) { var o = {}; keys.forEach(function (k) { o[k] = v === undefined ? 0 : v; }); return o; }
  var GRIDKEYS = []; for (var a0 = 0; a0 < 3; a0++) for (var b0 = 0; b0 < 3; b0++) GRIDKEYS.push("r" + a0 + "c" + b0);
  var TN = TILES.concat(["none"]);

  var cv = $("cv"), ctx = cv.getContext("2d"), SW = 300, SH = 500, R = {};
  var S, mode = "touch", phase = "consent", paused = false;

  /* ------------------------------ layout ------------------------------ */
  function layoutTiles() {
    var p = Math.round(Math.min(SW, SH) * 0.04), g = p;
    if (LAYOUT === "A") {
      var s = Math.min((SW - 3 * p) * 0.4, (SH * 0.78 - g) / 2), bw = SW - 3 * p - s, h = 2 * s + g, y0 = Math.max(p, (SH - h) / 2);
      R = { sq1: { x: p, y: y0, w: s, h: s }, sq2: { x: p, y: y0 + s + g, w: s, h: s }, big: { x: 2 * p + s, y: y0, w: bw, h: h } };
    } else {
      var s2 = (SW - 3 * p) / 2, rh = Math.min(s2 * 1.25, SH * 0.78 - s2 - g), h2 = s2 + g + rh, y1 = Math.max(p, (SH - h2) / 2);
      R = { sq1: { x: p, y: y1, w: s2, h: s2 }, sq2: { x: 2 * p + s2, y: y1, w: s2, h: s2 }, big: { x: p, y: y1 + s2 + g, w: SW - 2 * p, h: rh } };
    }
  }
  function tileAt(x, y) { for (var i = 0; i < TILES.length; i++) { var t = R[TILES[i]]; if (x >= t.x && x <= t.x + t.w && y >= t.y && y <= t.y + t.h) return TILES[i]; } return "none"; }
  function resize() {
    var r = $("stage").getBoundingClientRect(), d = Math.min(window.devicePixelRatio || 1, 2); SW = Math.max(100, r.width); SH = Math.max(100, r.height);
    cv.width = Math.round(SW * d); cv.height = Math.round(SH * d); ctx.setTransform(d, 0, 0, d, 0, 0); layoutTiles();
  }

  /* ------------------------------ round state ------------------------------ */
  function newRound() {
    return { elapsed: 0, score: 0, combo: 0, maxCombo: 0, targets: [], spawnAt: 600, fx: [], shotsFx: [],
      hits: zm(TILES), shots: zm(TN), misses: zm(TN), spawned: zm(TILES), expired: zm(TILES), unseen: zm(TILES),
      firstLook: zm(TILES, -1), gazeMs: zm(TN), buckets: {}, gazeN: 0, gazeBatch: zm(TN), batchAt: 10000,
      triggers: { blink: 0, jaw: 0, tap: 0 }, rage: 0, lastRageAt: -9999, taps: [], tapsGrid: zm(GRIDKEYS), ended: false };
  }
  S = newRound();
  function vib(p) { try { if (navigator.vibrate) navigator.vibrate(p); } catch (e) {} }
  function mult() { return 1 + Math.min(3, Math.floor(S.combo / 3)); }

  /* ------------------------------ gaze point ------------------------------ */
  var G = { stream: null, lm: null, timer: 0, base: null, bs: [], sx: 0, sy: 0, pt: null, stable: null, eyes: null, lastFace: 0, loadedModel: false, bl: 0, br: 0, jaw: 0, blinkArmed: true, jawArmed: true, lastFire: -9999 };
  function look(x, y) {   // the attention point moved (gaze in camera mode, tap position in touch mode)
    if (phase !== "play") return;
    var t = tileAt(x, y);
    if (t !== "none" && S.firstLook[t] < 0) { S.firstLook[t] = Math.round(S.elapsed); ev("laser_first_look", { tile: t, ms: S.firstLook[t], input: mode }); }
    S.targets.forEach(function (tg) { if (tg.tile === t) tg.seen = true; });
    S.buckets[Math.floor(S.elapsed / 1000)] = S.buckets[Math.floor(S.elapsed / 1000)] || {}; if (t !== "none") S.buckets[Math.floor(S.elapsed / 1000)][t] = 1;
  }
  function metricsFromLandmarks(L) {
    function d(a, b) { return Math.abs(L[a].x - L[b].x); }
    var fw = d(454, 234) || 1e-6, fh = Math.abs(L[152].y - L[10].y) || 1e-6;
    var yaw = (L[1].x - (L[234].x + L[454].x) / 2) / fw, pitch = (L[1].y - (L[10].y + L[152].y) / 2) / fh;
    if (L.length < 478) return { yaw: yaw, pitch: pitch, ix: 0, iy: 0 };
    var ew1 = d(133, 33) || 1e-6, ew2 = d(263, 362) || 1e-6;
    var ix = ((L[468].x - (L[33].x + L[133].x) / 2) / ew1 + (L[473].x - (L[362].x + L[263].x) / 2) / ew2) / 2;
    var iy = ((L[468].y - (L[159].y + L[145].y) / 2) / ew1 + (L[473].y - (L[386].y + L[374].y) / 2) / ew2) / 2;
    return { yaw: yaw, pitch: pitch, ix: ix, iy: iy, eyes: [L[468], L[473]] };
  }
  function videoToStage(p) {   // normalized raw video coords -> mirrored on-screen stage coords (object-fit: cover)
    var v = $("cam"), vw = v.videoWidth || 320, vh = v.videoHeight || 240, s = Math.max(SW / vw, SH / vh), ox = (SW - vw * s) / 2, oy = (SH - vh * s) / 2;
    return { x: SW - (p.x * vw * s + ox), y: p.y * vh * s + oy };
  }
  function onFace(m, bs) {
    G.lastFace = performance.now();
    if (m.eyes) G.eyes = m.eyes.map(videoToStage);
    bs = bs || {}; G.bl = bs.eyeBlinkLeft || 0; G.br = bs.eyeBlinkRight || 0; G.jaw = bs.jawOpen || 0;
    var closing = Math.max(G.bl, G.br) > 0.35 || G.jaw > 0.35;
    if (!G.base) {
      if (!closing) G.bs.push(m);
      if (G.bs.length >= 7) { var b = { yaw: 0, pitch: 0, ix: 0, iy: 0 }; G.bs.forEach(function (s) { b.yaw += s.yaw; b.pitch += s.pitch; b.ix += s.ix; b.iy += s.iy; });
        ["yaw", "pitch", "ix", "iy"].forEach(function (k) { b[k] /= G.bs.length; }); G.base = b; }
    } else if (!closing) {   // freeze the crosshair while blinking / mouth open, so firing doesn't move it
      var rx = -(0.4 * (m.yaw - G.base.yaw) / 0.06 + 0.6 * (m.ix - G.base.ix) / 0.05);
      var ry = 0.4 * (m.pitch - G.base.pitch) / 0.05 + 0.6 * (m.iy - G.base.iy) / 0.04;
      G.sx = G.sx * 0.6 + rx * 0.4; G.sy = G.sy * 0.6 + ry * 0.4;
      var x = Math.max(0, Math.min(SW, SW * (0.5 + G.sx * 0.32))), y = Math.max(0, Math.min(SH, SH * (0.5 + G.sy * 0.32)));
      G.pt = { x: x, y: y }; G.stable = G.pt;
      if (phase === "play") { var t = tileAt(x, y); S.gazeN++; S.gazeBatch[t]++; }
    }
    // triggers (both eyes closed, or jaw open); re-arm only after release
    if (G.bl > BLINK_T && G.br > BLINK_T) { if (G.blinkArmed) { G.blinkArmed = false; fireGaze("blink"); } } else if (G.bl < BLINK_REL && G.br < BLINK_REL) G.blinkArmed = true;
    if (G.jaw > JAW_T) { if (G.jawArmed) { G.jawArmed = false; fireGaze("jaw"); } } else if (G.jaw < JAW_REL) G.jawArmed = true;
  }
  function fireGaze(trig) { if (G.stable && S.elapsed - G.lastFire >= FIRE_GAP) { G.lastFire = S.elapsed; fire(trig, G.stable.x, G.stable.y); } }
  function detectLoop() {
    var v = $("cam"); if (!G.lm || !v || v.readyState < 2) return;
    try {
      var res = G.lm.detectForVideo(v, performance.now());
      if (res && res.faceLandmarks && res.faceLandmarks[0]) {
        var bs = {}; ((res.faceBlendshapes && res.faceBlendshapes[0] && res.faceBlendshapes[0].categories) || []).forEach(function (c) { bs[c.categoryName] = c.score; });
        onFace(metricsFromLandmarks(res.faceLandmarks[0]), bs);
      }
    } catch (e) {}
  }

  /* ------------------------------ game ------------------------------ */
  function spawn(tile, fx, fy) {
    tile = tile || TILES[Math.floor(Math.random() * 3)]; var t = R[tile], r = Math.max(18, Math.min(t.w, t.h) * 0.16);
    fx = fx === undefined ? 0.2 + Math.random() * 0.6 : fx; fy = fy === undefined ? 0.2 + Math.random() * 0.6 : fy;
    var tg = { tile: tile, fx: fx, fy: fy, r: r, born: S.elapsed, seen: false };
    if (G.pt && mode === "camera" && tileAt(G.pt.x, G.pt.y) === tile) tg.seen = true;
    S.targets.push(tg); S.spawned[tile]++; return tg;
  }
  function tpos(tg) { var t = R[tg.tile]; return { x: t.x + tg.fx * t.w, y: t.y + tg.fy * t.h }; }
  function fire(trig, x, y) {
    if (phase !== "play") return null;
    S.triggers[trig]++;
    var tile = tileAt(x, y), best = -1, bd = 1e9, slack = mode === "camera" && trig !== "tap" ? 1.6 : 1.15;
    S.targets.forEach(function (tg, i) { var p = tpos(tg), d = Math.hypot(p.x - x, p.y - y); if (d <= tg.r * slack && d < bd) { bd = d; best = i; } });
    S.shots[tile]++; S.shotsFx.push({ x: x, y: y, born: S.elapsed, hit: best >= 0 });
    if (best >= 0) {
      var tg = S.targets.splice(best, 1)[0]; S.hits[tg.tile]++; S.combo++; S.maxCombo = Math.max(S.maxCombo, S.combo);
      var pts = 100 * mult(); S.score += pts; var p = tpos(tg); S.fx.push({ t: "+" + pts, x: p.x, y: p.y, born: S.elapsed }); vib(25);
      ev("laser_target", { outcome: "hit", tile: tg.tile, seen: true, ms: Math.round(S.elapsed - tg.born) });
    } else { S.misses[tile]++; S.combo = 0; vib(8); }
    ev("laser_shot", { trigger: trig, tile: tile, hit: best >= 0 ? "yes" : "no", input: mode });
    hud(); return best >= 0;
  }
  function update(dt) {
    if (phase !== "play") return;
    dt = Math.min(dt, 100); S.elapsed += dt;
    if (S.targets.length < MAX_TARGETS && S.elapsed >= S.spawnAt) { spawn(); S.spawnAt = S.elapsed + 900 + Math.random() * 500; }
    for (var i = S.targets.length - 1; i >= 0; i--) {
      var tg = S.targets[i];
      if (S.elapsed - tg.born > TARGET_LIFE) { S.targets.splice(i, 1); S.expired[tg.tile]++; if (!tg.seen) S.unseen[tg.tile]++; S.combo = 0; hud();
        ev("laser_target", { outcome: "expired", tile: tg.tile, seen: tg.seen }); }
    }
    if (mode === "camera" && G.pt && performance.now() - G.lastFace < 600) { var t = tileAt(G.pt.x, G.pt.y); S.gazeMs[t] += dt; look(G.pt.x, G.pt.y); }
    S.fx = S.fx.filter(function (f) { return S.elapsed - f.born < 800; }); S.shotsFx = S.shotsFx.filter(function (f) { return S.elapsed - f.born < 350; });
    if (S.elapsed >= S.batchAt) { S.batchAt += 10000; flushBatch(); }
    hudTime();
    if (S.elapsed >= ROUND_MS && !S.ended) endRound();
  }
  var lastT = -1;
  function hudTime() { var t = Math.max(0, Math.ceil((ROUND_MS - S.elapsed) / 1000)); if (t !== lastT) { lastT = t; $("timeChip").textContent = t; $("timeChip").classList.toggle("low", t <= 10); } }
  function hud() { $("scoreChip").textContent = S.score; $("comboChip").hidden = S.combo < 3; $("comboChip").textContent = "×" + mult() + " · " + S.combo; }

  /* ------------------------------ render ------------------------------ */
  function rr(x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
  function draw() {
    var x = ctx, now = performance.now() / 1000; x.clearRect(0, 0, SW, SH);
    var gt = G.pt ? tileAt(G.pt.x, G.pt.y) : "none";
    TILES.forEach(function (k) {
      var t = R[k], on = phase === "play" && gt === k && (mode === "camera" || G.pt);
      x.save(); rr(t.x, t.y, t.w, t.h, 16); x.fillStyle = on ? "rgba(216,180,106,.10)" : "rgba(10,10,12,.38)"; x.fill();
      x.lineWidth = on ? 2 : 1.2; x.strokeStyle = on ? "rgba(243,223,174,.85)" : "rgba(216,180,106,.35)"; x.stroke(); x.restore();
      x.fillStyle = "rgba(216,180,106,.7)"; x.font = "600 10px Inter, sans-serif"; x.textAlign = "left"; x.fillText(LABELS[k].toUpperCase(), t.x + 10, t.y + 18);
    });
    // targets
    S.targets.forEach(function (tg) {
      var p = tpos(tg), life = 1 - (S.elapsed - tg.born) / TARGET_LIFE, pulse = 1 + Math.sin(now * 7) * 0.04;
      x.save(); x.shadowColor = "rgba(243,223,174,.9)"; x.shadowBlur = 18;
      var gr = x.createRadialGradient(p.x, p.y, 2, p.x, p.y, tg.r * pulse); gr.addColorStop(0, "#fff6dc"); gr.addColorStop(0.45, "#d8b46a"); gr.addColorStop(1, "rgba(216,180,106,.15)");
      x.fillStyle = gr; x.beginPath(); x.arc(p.x, p.y, tg.r * pulse, 0, 7); x.fill(); x.restore();
      x.strokeStyle = "rgba(255,255,255,.75)"; x.lineWidth = 2; x.beginPath(); x.arc(p.x, p.y, tg.r + 6, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * Math.max(0, life)); x.stroke();
      x.strokeStyle = "rgba(23,17,10,.7)"; x.lineWidth = 1.5; x.beginPath(); x.arc(p.x, p.y, tg.r * 0.45, 0, 7); x.stroke();
    });
    // lens: lasers from both eyes to the gaze point
    var firing = S.shotsFx.length && S.elapsed - S.shotsFx[S.shotsFx.length - 1].born < 200;
    if (mode === "camera" && G.pt && G.eyes && performance.now() - G.lastFace < 600) {
      G.eyes.forEach(function (e) {
        x.save(); x.lineCap = "round"; x.shadowColor = "rgba(255,214,120,.95)"; x.shadowBlur = firing ? 26 : 14;
        var lg = x.createLinearGradient(e.x, e.y, G.pt.x, G.pt.y); lg.addColorStop(0, "rgba(255,246,220,.95)"); lg.addColorStop(1, "rgba(216,180,106," + (firing ? .95 : .55) + ")");
        x.strokeStyle = lg; x.lineWidth = firing ? 6 : 2.5 + Math.sin(now * 30) * 0.6; x.beginPath(); x.moveTo(e.x, e.y); x.lineTo(G.pt.x, G.pt.y); x.stroke();
        x.fillStyle = "#fff6dc"; x.beginPath(); x.arc(e.x, e.y, firing ? 7 : 4.5, 0, 7); x.fill(); x.restore();
      });
    }
    if (G.pt && (phase === "play" || phase === "count")) {   // live gaze dot / crosshair
      var q = G.pt; x.save(); x.shadowColor = "rgba(243,223,174,.9)"; x.shadowBlur = 12; x.strokeStyle = "#f3dfae"; x.lineWidth = 2;
      x.beginPath(); x.arc(q.x, q.y, 13, 0, 7); x.stroke(); x.beginPath(); x.moveTo(q.x - 20, q.y); x.lineTo(q.x - 7, q.y); x.moveTo(q.x + 7, q.y); x.lineTo(q.x + 20, q.y); x.moveTo(q.x, q.y - 20); x.lineTo(q.x, q.y - 7); x.moveTo(q.x, q.y + 7); x.lineTo(q.x, q.y + 20); x.stroke();
      x.fillStyle = "#fff6dc"; x.beginPath(); x.arc(q.x, q.y, 3, 0, 7); x.fill(); x.restore();
    }
    S.shotsFx.forEach(function (f) { var a = 1 - (S.elapsed - f.born) / 350; x.strokeStyle = f.hit ? "rgba(243,223,174," + a + ")" : "rgba(255,141,141," + a * 0.7 + ")"; x.lineWidth = 2; x.beginPath(); x.arc(f.x, f.y, 14 + (1 - a) * 30, 0, 7); x.stroke(); });
    x.textAlign = "center"; x.font = "700 18px Inter, sans-serif";
    S.fx.forEach(function (f) { var a = 1 - (S.elapsed - f.born) / 800; x.globalAlpha = Math.max(0, a); x.fillStyle = "#f3dfae"; x.fillText(f.t, f.x, f.y - 20 - (1 - a) * 26); }); x.globalAlpha = 1;
  }
  var lastFrame = 0;
  function frame(ts) { var dt = lastFrame ? ts - lastFrame : 16; lastFrame = ts; if (!paused && !document.hidden) update(dt); draw(); requestAnimationFrame(frame); }

  /* ------------------------------ taps ------------------------------ */
  function onTap(clientX, clientY) {
    if (phase !== "play") return;
    var r = $("stage").getBoundingClientRect(), x = clientX - r.left, y = clientY - r.top;
    S.tapsGrid["r" + Math.min(2, Math.floor(y / r.height * 3)) + "c" + Math.min(2, Math.floor(x / r.width * 3))]++;
    var now = S.elapsed; S.taps.push({ t: now, x: x, y: y }); S.taps = S.taps.filter(function (p) { return now - p.t <= RAGE_MS; });
    var near = S.taps.filter(function (p) { return Math.hypot(p.x - x, p.y - y) <= RAGE_PX; }).length;
    if (near >= RAGE_N && now - S.lastRageAt > RAGE_MS) { S.rage++; S.lastRageAt = now; ev("laser_rage_tap", { tile: tileAt(x, y), taps: near }); }
    if (mode === "touch") { G.pt = { x: x, y: y }; look(x, y); }
    fire("tap", x, y);
  }
  cv.addEventListener("pointerdown", function (e) { onTap(e.clientX, e.clientY); });

  /* ------------------------------ camera ------------------------------ */
  function stopCamera() { clearInterval(G.timer); G.timer = 0; if (G.stream) { G.stream.getTracks().forEach(function (t) { t.stop(); }); G.stream = null; } var v = $("cam"); if (v) v.srcObject = null; }
  function startCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return Promise.reject(new Error("NotSupported"));
    return navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } }, audio: false }).then(function (st) {
      G.stream = st; var v = $("cam"); v.srcObject = st; return v.play().catch(function () {});
    }).then(function () {
      if (G.lm) return;
      return import(VISION + "/vision_bundle.mjs").then(function (vis) {
        return vis.FilesetResolver.forVisionTasks(VISION + "/wasm").then(function (fs) {
          function mk(del) { return vis.FaceLandmarker.createFromOptions(fs, { baseOptions: { modelAssetPath: MODEL, delegate: del }, runningMode: "VIDEO", numFaces: 1, outputFaceBlendshapes: true }); }
          return mk("GPU").catch(function () { return mk("CPU"); });
        });
      }).then(function (lm) { G.lm = lm; G.loadedModel = true; }, function (e) { var er = new Error("model_load"); er.cause = e; throw er; });
    }).then(function () { G.timer = setInterval(detectLoop, 66); });
  }

  /* ------------------------------ flow ------------------------------ */
  function setPhase(p) { phase = p; document.body.setAttribute("data-phase", p); }
  function begin(m) {
    mode = m; document.body.setAttribute("data-mode", m); S = newRound(); G.base = null; G.bs = []; G.sx = G.sy = 0; G.pt = G.stable = null; G.lastFire = -9999; lastT = -1;
    $("consent").hidden = true; $("end").hidden = true; $("hud").hidden = false; $("trig").hidden = false;
    $("trigText").textContent = m === "camera" ? "Look at a target · blink or open mouth to fire · tap works too" : "Tap the targets · camera off";
    hud(); hudTime(); ev("laser_start", { input: m, viewport: innerWidth + "x" + innerHeight });
    setPhase("count"); $("count").hidden = false; var n = 3; $("count").textContent = n;
    var iv = setInterval(function () { n--; if (n <= 0) { clearInterval(iv); $("count").hidden = true; setPhase("play"); } else $("count").textContent = n; }, 650);
    if (TEST && window.__lzNoCount) { clearInterval(iv); $("count").hidden = true; setPhase("play"); }
  }
  function enableCamera() {
    $("btnCam").disabled = true; $("btnTouch").disabled = true; $("msg").textContent = "Camera ready aagudhu… (face model load aagudhu)"; setPhase("loading");
    startCamera().then(function () { begin("camera"); }, function (e) {
      var k = String((e && (e.name || e.message)) || e), why = /NotAllowed|Permission|Security/i.test(k) ? "denied" : /model_load/.test(k) ? "model_blocked" : "unavailable";
      stopCamera(); ev("laser_camera_fallback", { reason: why });
      $("btnCam").disabled = false; $("btnTouch").disabled = false; setPhase("consent");
      $("msg").textContent = why === "denied" ? "Camera allow aagala — paravaayilla, touch la vilayaadalaam." : why === "model_blocked" ? "Gaze model load aagala — touch mode la vilayaadalaam." : "Camera kedaikkala — touch mode la vilayaadalaam.";
      setTimeout(function () { if (phase === "consent") begin("touch"); }, 1400);
    });
  }
  function flushBatch() {
    if (mode !== "camera") return; var b = S.gazeBatch, n = TN.reduce(function (a, k) { return a + b[k]; }, 0); if (!n) return;
    ev("laser_gaze_batch", { n: n, sq1: b.sq1, sq2: b.sq2, big: b.big, none: b.none, t_s: Math.round(S.elapsed / 1000) }); S.gazeBatch = zm(TN);
  }
  function pct(a, b) { return b ? Math.round(100 * a / b) : 0; }
  function zeroPct() {   // % of round seconds in which each tile got no attention at all
    var secs = Math.max(1, Math.ceil(S.elapsed / 1000)), o = {};
    TILES.forEach(function (k) { var seen = 0; for (var s = 0; s < secs; s++) if (S.buckets[s] && S.buckets[s][k]) seen++; o[k] = Math.round(100 * (secs - seen) / secs); });
    return o;
  }
  function blindSpot() {
    var best = null, bp = -1; TILES.forEach(function (k) { var tot = S.expired[k] + S.hits[k]; if (!tot) return; var p = pct(S.unseen[k], tot); if (p > bp) { bp = p; best = k; } });
    return best ? { tile: best, pct: bp } : null;
  }
  function buildDoc() {
    var cam = mode === "camera" && S.gazeN > 0;
    return { layout: LAYOUT, input: cam ? "camera" : "touch", score: S.score, max_combo: S.maxCombo, round_s: Math.min(90, Math.round(S.elapsed / 1000)), gaze_samples: S.gazeN,
      hits: S.hits, shots: S.shots, targets: S.spawned, unseen: S.unseen, first_look_ms: S.firstLook,
      gaze_ms: TN.reduce(function (o, k) { o[k] = Math.min(90000, Math.round(S.gazeMs[k])); return o; }, {}), zero_gaze_pct: zeroPct(),
      triggers: S.triggers, rage_taps: S.rage, taps_grid: S.tapsGrid };
  }
  function bar(label, pc, val) { var d = document.createElement("div"); d.className = "br"; d.innerHTML = "<span></span><div class='tr'><i></i></div><b></b>"; d.children[0].textContent = label; d.children[1].firstChild.style.width = Math.max(0, Math.min(100, pc)) + "%"; d.children[2].textContent = val; return d; }
  function endRound() {
    S.ended = true; setPhase("end"); flushBatch(); stopCamera(); document.body.setAttribute("data-mode", "touch"); vib([60, 40, 60]);
    S.targets.forEach(function (tg) { S.spawned[tg.tile]--; }); S.targets = [];   // unresolved targets at the buzzer don't count
    var doc = buildDoc(), bsp = blindSpot(), hitsT = TILES.reduce(function (a, k) { return a + S.hits[k]; }, 0), shotsT = TN.reduce(function (a, k) { return a + S.shots[k]; }, 0);
    ev("laser_summary", { score: S.score, input: doc.input, hits: hitsT, shots: shotsT, max_combo: S.maxCombo, rage_taps: S.rage, blink: S.triggers.blink, jaw: S.triggers.jaw, tap: S.triggers.tap,
      blind_tile: bsp ? bsp.tile : "", blind_pct: bsp ? bsp.pct : 0, fl_sq1: S.firstLook.sq1, fl_sq2: S.firstLook.sq2, fl_big: S.firstLook.big,
      gaze_sq1_ms: doc.gaze_ms.sq1, gaze_sq2_ms: doc.gaze_ms.sq2, gaze_big_ms: doc.gaze_ms.big, gaze_n: S.gazeN });
    $("eLay").textContent = LAYOUT + (LAYOUT === "A" ? " · squares left, big tile right" : " · squares on top, wide tile below");
    $("eScore").textContent = S.score;
    $("eSub").textContent = hitsT + " hits / " + shotsT + " shots · best combo " + S.maxCombo + " · rage taps " + S.rage;
    $("eBlind").textContent = bsp ? "Blind spot: " + LABELS[bsp.tile] + " — " + bsp.pct + "% of its targets were never looked at" : "Blind spot: – (no targets resolved)";
    var eh = $("eHits"); eh.textContent = ""; var mxh = Math.max.apply(null, TILES.map(function (k) { return S.hits[k]; }).concat([1]));
    TILES.forEach(function (k) { eh.appendChild(bar(LABELS[k], 100 * S.hits[k] / mxh, S.hits[k] + "/" + (S.expired[k] + S.hits[k]))); });
    $("eFirstH").textContent = mode === "camera" ? "Time to first look" : "Time to first touch (camera off)";
    var ef = $("eFirst"); ef.textContent = "";
    TILES.forEach(function (k) { var v = S.firstLook[k]; ef.appendChild(bar(LABELS[k], v < 0 ? 100 : 100 * v / ROUND_MS * 4, v < 0 ? "never" : (v / 1000).toFixed(1) + " s")); });
    var et = $("eTrig"); et.textContent = "";
    [["Blink", S.triggers.blink], ["Mouth", S.triggers.jaw], ["Tap", S.triggers.tap], ["Rage taps", S.rage]].forEach(function (p) { var d = document.createElement("div"); d.innerHTML = "<b></b><span></span>"; d.firstChild.textContent = p[1]; d.lastChild.textContent = p[0]; et.appendChild(d); });
    $("eSave").textContent = "Saving…"; $("hud").hidden = true; $("trig").hidden = true; $("end").hidden = false;
    saveDoc(doc); window.__lastDoc = doc;
  }
  var fbP = null;
  function fb() {
    if (!fbP) fbP = Promise.all([import("https://www.gstatic.com/firebasejs/" + FB_VER + "/firebase-app.js"), import("https://www.gstatic.com/firebasejs/" + FB_VER + "/firebase-firestore.js")]).then(function (m) {
      var cfg = (window.GAME_CONFIG || {}).FIREBASE_CONFIG; if (!cfg) throw new Error("no firebase config");
      var app; try { app = m[0].getApp("laser"); } catch (e) { app = m[0].initializeApp(cfg, "laser"); }
      return { fs: m[1], db: m[1].getFirestore(app) };
    });
    return fbP;
  }
  function saveDoc(doc) {
    try { var a = JSON.parse(localStorage.getItem("laser_local_sessions") || "[]"); a.push(Object.assign({ ts: Date.now() }, doc)); localStorage.setItem("laser_local_sessions", JSON.stringify(a.slice(-30))); } catch (e) {}
    window.__fbState = "saving";
    fb().then(function (f) { return f.fs.addDoc(f.fs.collection(f.db, "laser_sessions"), Object.assign({}, doc, { created_at: f.fs.serverTimestamp() })); }).then(function () {
      window.__fbState = "ok"; $("eSave").textContent = "Saved to the live dashboard ✓";
    }).catch(function (e) {
      var c = String((e && (e.code || e.message)) || e); window.__fbState = /permission/i.test(c) ? "blocked" : "error";
      $("eSave").textContent = window.__fbState === "blocked" ? "Saved on this device only — live dashboard needs the Firebase rule." : "Saved on this device only (no network).";
    });
  }

  $("btnCam").addEventListener("click", enableCamera);
  $("btnTouch").addEventListener("click", function () { begin("touch"); });
  $("btnAgain").addEventListener("click", function () { if (mode === "camera") enableCamera(); else begin("touch"); });
  window.addEventListener("resize", resize); window.addEventListener("pagehide", stopCamera);
  resize(); hud(); hudTime(); requestAnimationFrame(frame);
  ev("laser_view", {});

  if (TEST) {
    window.LaserTest = {
      pause: function (v) { paused = v !== false; },
      advance: function (ms) { var left = ms; while (left > 0) { var d = Math.min(50, left); update(d); left -= d; } },
      state: function () { return { phase: phase, mode: mode, layout: LAYOUT, score: S.score, combo: S.combo, hits: S.hits, shots: S.shots, misses: S.misses, spawned: S.spawned, expired: S.expired, unseen: S.unseen,
        firstLook: S.firstLook, gazeMs: S.gazeMs, gazeN: S.gazeN, triggers: S.triggers, rage: S.rage, tapsGrid: S.tapsGrid, targets: S.targets.length, base: !!G.base, pt: G.pt,
        camStream: !!G.stream, model: G.loadedModel, fb: window.__fbState || "", tiles: R, stage: [SW, SH] }; },
      rects: function () { var b = $("stage").getBoundingClientRect(), o = {}; TILES.forEach(function (k) { var t = R[k]; o[k] = { x: b.left + t.x, y: b.top + t.y, w: t.w, h: t.h }; }); return o; },
      noSpawn: function () { S.spawnAt = 1e12; }, clearTargets: function () { S.targets = []; },
      spawn: function (tile, fx, fy) { var tg = spawn(tile, fx, fy), p = tpos(tg), b = $("stage").getBoundingClientRect(); return { x: b.left + p.x, y: b.top + p.y }; },
      feed: function (m, bs) { onFace(m, bs); },
      setPoint: function (tile, fx, fy) { var t = R[tile]; G.pt = G.stable = { x: t.x + fx * t.w, y: t.y + fy * t.h }; G.lastFace = performance.now(); G.base = G.base || { yaw: 0, pitch: 0, ix: 0, iy: 0 }; },
      skipCount: function () { window.__lzNoCount = true; }, end: function () { S.elapsed = ROUND_MS; update(1); }
    };
  }
})();
