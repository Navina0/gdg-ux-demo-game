/* Gem Rush — ad-placement study. No calibration: one-tap consent -> play.
   Side-look = head yaw + iris offset (MediaPipe FaceLandmarker, refined landmarks) vs a ~1 s silent neutral baseline.
   Nothing but aggregates is stored (no video, no images). */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var Q = new URLSearchParams(location.search);
  var TEST = Q.get("test") === "1";
  function qn(k, d) { var v = parseFloat(Q.get(k)); return TEST && isFinite(v) ? v : d; }
  var ROUND_MS = qn("round", 60) * 1000;
  var AD_FIRST = qn("adfirst", 6) * 1000, AD_GAP_MIN = qn("adgapmin", 8) * 1000, AD_GAP_MAX = qn("adgapmax", 10) * 1000, AD_SHOW = qn("adshow", 4) * 1000;
  var LOOK_MS = 300, BASE_MS = 1000, SIDE_T = 0.09;
  var FB_VER = "10.12.2";
  var SID = "s" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  function ev(name, props) { try { if (typeof window.track === "function") window.track(name, props || {}); } catch (e) {} }
  function buzz(p) { try { if (navigator.vibrate) navigator.vibrate(p); } catch (e) {} }

  // ---------- state ----------
  var S = { phase: "consent", input: "tap", t0: 0, score: 0, streak: 0, best: 0, taps: 0, gems: [], nextGem: 0, nextAd: 0, adNo: 0, ad: null, ads: [], lastSides: [], raf: 0, last: 0, over: false, caught: 0, missed: 0 };
  var TAPS = { r: [0, 0, 0, 0, 0, 0, 0, 0, 0], adl: 0, adr: 0 };   // whole-round totals
  var PEND = { r: [0, 0, 0, 0, 0, 0, 0, 0, 0], adl: 0, adr: 0, n: 0 }; // not yet flushed
  var GZ = { on: false, ready: false, baseBuf: [], base: 0, side: "center", last: 0, ms: { left: 0, center: 0, right: 0 }, startT: 0 };
  var fbState = "unknown"; // unknown | ok | blocked

  // ---------- Firebase (new collections only; graceful when rules deny) ----------
  var fbP = null;
  function fb() {
    if (!fbP) fbP = Promise.all([import("https://www.gstatic.com/firebasejs/" + FB_VER + "/firebase-app.js"), import("https://www.gstatic.com/firebasejs/" + FB_VER + "/firebase-firestore.js")]).then(function (m) {
      var cfg = (window.GAME_CONFIG || {}).FIREBASE_CONFIG; if (!cfg) throw new Error("no firebase config");
      var app; try { app = m[0].getApp("adspot"); } catch (e) { app = m[0].initializeApp(cfg, "adspot"); }
      return { fs: m[1], db: m[1].getFirestore(app) };
    });
    return fbP;
  }
  function fbErr(e) { var c = String((e && (e.code || e.message)) || e); fbState = /permission/i.test(c) ? "blocked" : fbState; }
  function put(coll, data) {
    if (fbState === "blocked") return Promise.resolve();
    return fb().then(function (f) {
      data.created_at = f.fs.serverTimestamp(); data.session = SID;
      return f.fs.addDoc(f.fs.collection(f.db, coll), data);
    }).then(function () { fbState = "ok"; }).catch(fbErr);
  }

  // ---------- camera + side detection ----------
  var camStreams = [];
  try { var md = navigator.mediaDevices; if (md && md.getUserMedia) { var og = md.getUserMedia.bind(md); md.getUserMedia = function (c) { return og(c).then(function (s) { camStreams.push(s); return s; }); }; } } catch (e) {}
  function stopCamera() { camStreams.forEach(function (s) { try { s.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {} }); camStreams = []; var v = $("cam"); try { v.srcObject = null; } catch (e) {} GZ.on = false; }

  // landmarks (478 pts, refined) -> signed side signal; positive = screen-right.
  // The raw camera image is un-mirrored: when the user looks at the screen's right, their face/iris move to image-LEFT (-x), so we flip the sign.
  function signalFromLandmarks(L) {
    if (!L || L.length < 478) return null;
    var n = L[1], a = L[234], b = L[454]; var fw = Math.abs(b.x - a.x); if (fw < 0.02) return null;
    var yaw = (n.x - (a.x + b.x) / 2) / fw;
    function ir(i, c1, c2) { var w = Math.abs(L[c2].x - L[c1].x); if (w < 0.004) return 0; return (L[i].x - (L[c1].x + L[c2].x) / 2) / w; }
    var iris = (ir(468, 33, 133) + ir(473, 362, 263)) / 2;
    return -(yaw + iris);
  }
  function classify(sig) { var d = sig - GZ.base; return d > SIDE_T ? "right" : d < -SIDE_T ? "left" : "center"; }

  // one gaze sample (screen-oriented signal) at time t (ms, performance.now)
  function sample(sig, t) {
    if (!GZ.on) return;
    if (!GZ.ready) {
      if (!GZ.startT) GZ.startT = t;
      GZ.baseBuf.push(sig);
      if (t - GZ.startT >= BASE_MS && GZ.baseBuf.length >= 5) { var s = GZ.baseBuf.slice().sort(function (x, y) { return x - y; }); GZ.base = s[s.length >> 1]; GZ.ready = true; GZ.last = t; GZ.side = "center"; }
      return;
    }
    var dt = Math.min(t - GZ.last, 100); GZ.last = t; if (dt < 0) dt = 0;
    var side = classify(sig);
    GZ.side = side;
    if (!S.over && S.phase === "play") {
      GZ.ms[side] += dt;
      var A = S.ad;
      if (A) {
        if (side === A.side) { if (A.runStart == null) A.runStart = t - dt; A.dwell += dt; A.best = Math.max(A.best, t - A.runStart); } else A.runStart = null;
      }
    }
  }

  var LM = null; // FaceLandmarker
  function loadLandmarker() {
    return import("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs").then(function (m) {
      return m.FilesetResolver.forVisionTasks("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm").then(function (fs) {
        return m.FaceLandmarker.createFromOptions(fs, {
          baseOptions: { modelAssetPath: "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task", delegate: "CPU" },
          runningMode: "VIDEO", numFaces: 1
        });
      });
    });
  }
  function startCamera() {
    if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return Promise.reject(new Error("unavailable"));
    return navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 320 }, height: { ideal: 240 } }, audio: false }).then(function (stream) {
      var v = $("cam"); v.srcObject = stream; var p = v.play(); if (p && p.catch) p.catch(function () {});
      GZ.on = true;
      return loadLandmarker().then(function (lm) { LM = lm; detectLoop(); });
    });
  }
  var lastVT = -1, lastDet = 0;
  function detectLoop() {
    if (!GZ.on) return;
    var v = $("cam"), now = performance.now();
    if (v.readyState >= 2 && v.currentTime !== lastVT && now - lastDet >= 45) {
      lastVT = v.currentTime; lastDet = now;
      try { var r = LM.detectForVideo(v, now); var f = r && r.faceLandmarks && r.faceLandmarks[0]; var sig = signalFromLandmarks(f); if (sig != null) sample(sig, now); } catch (e) {}
    }
    requestAnimationFrame(detectLoop);
  }

  // ---------- gems ----------
  var GEM_SVG = {
    gold: '<svg viewBox="0 0 48 48"><polygon points="24,3 43,17 24,45 5,17" fill="#d8b86a"/><polygon points="24,3 43,17 24,19 5,17" fill="#f3e2b3"/><polygon points="24,19 43,17 24,45" fill="#b8923c"/></svg>',
    diamond: '<svg viewBox="0 0 48 48"><polygon points="14,6 34,6 45,19 24,44 3,19" fill="#e9f1f7"/><polygon points="14,6 34,6 30,19 18,19" fill="#fff"/><polygon points="3,19 18,19 24,44" fill="#b9cddd"/><polygon points="45,19 30,19 24,44" fill="#9db6c9"/></svg>',
    dark: '<svg viewBox="0 0 48 48"><polygon points="24,3 43,17 24,45 5,17" fill="#17171c" stroke="#e07a7a" stroke-width="2"/><polygon points="24,3 43,17 24,19 5,17" fill="#2a2a33"/></svg>'
  };
  function board() { return $("board"); }
  function spawnGem() {
    var b = board(), W = b.clientWidth || 360, r = Math.random(), kind = r < 0.17 ? "dark" : r < 0.3 ? "diamond" : "gold";
    var el = document.createElement("div"); el.className = "gem" + (kind === "dark" ? " dark" : ""); el.innerHTML = GEM_SVG[kind];
    var x = W * (0.2 + Math.random() * 0.6) - 24, g = { el: el, kind: kind, x: x, y: -52, v: 130 + Math.random() * 60 + Math.min(110, (performance.now() - S.t0) / 1000 * 2.2), done: false };
    el.addEventListener("pointerdown", function () { catchGem(g); });
    $("gems").appendChild(el); S.gems.push(g);
  }
  function mult() { return 1 + Math.min(4, Math.floor(S.streak / 5)) * 0.5; }
  function pop(txt, bad) { var p = $("pop"); p.textContent = txt; p.className = "pop" + (bad ? " bad" : ""); p.hidden = false; p.style.animation = "none"; void p.offsetWidth; p.style.animation = ""; clearTimeout(pop.t); pop.t = setTimeout(function () { p.hidden = true; }, 700); }
  function catchGem(g) {
    if (g.done || S.over) return; g.done = true; g.el.classList.add("caught"); setTimeout(function () { g.el.remove(); }, 230);
    if (g.kind === "dark") { S.score = Math.max(0, S.score - 15); S.streak = 0; buzz([40, 30, 40]); pop("−15 obsidian", true); }
    else { var pts = Math.round((g.kind === "diamond" ? 20 : 10) * mult()); S.score += pts; S.streak++; S.caught++; S.best = Math.max(S.best, S.streak); buzz(14); pop("+" + pts); }
    hud();
  }
  function hud() {
    $("scoreChip").textContent = S.score;
    var sc = $("streakChip"); sc.hidden = S.streak < 2; sc.textContent = "×" + mult().toFixed(1).replace(".0", "") + " · " + S.streak;
  }

  // ---------- ads / key-feature cards ----------
  var ADS = [
    { tag: "Ad", t: "Aurum Jewels", b: "Hallmark gold, zero making charges this week.", cta: "Visit store" },
    { tag: "Key feature", t: "Instant UPI", b: "Pay in one tap. No OTP, no wait.", cta: "Try it" },
    { tag: "Ad", t: "Kovai Café", b: "Cold brew, buy 1 get 1. RS Puram.", cta: "Get offer" },
    { tag: "Key feature", t: "Live tracking", b: "See your order move on the map, live.", cta: "See how" },
    { tag: "Ad", t: "Velvet Stays", b: "Boutique rooms from ₹2,499 a night.", cta: "Book now" },
    { tag: "Key feature", t: "Smart rewards", b: "Earn gems on every play, redeem anywhere.", cta: "Learn more" }
  ];
  var AD_ICO = '<svg class="ad-ico" viewBox="0 0 48 48"><polygon points="24,4 42,18 24,44 6,18" fill="none" stroke="#d8b86a" stroke-width="2"/><polyline points="6,18 42,18" stroke="#d8b86a" stroke-width="1.5"/><polyline points="24,4 17,18 24,44 31,18 24,4" fill="none" stroke="#d8b86a" stroke-width="1" opacity=".6"/></svg>';
  function pickSide() {
    var l = S.lastSides, n = l.length, side = Math.random() < 0.5 ? "left" : "right";
    if (n >= 2 && l[n - 1] === l[n - 2] && l[n - 1] === side) side = side === "left" ? "right" : "left"; // never 3 in a row
    return side;
  }
  function showAd(now) {
    var side = TEST && window.__forceAdSide ? window.__forceAdSide : pickSide(); S.lastSides.push(side);
    var def = ADS[S.adNo % ADS.length], el = $(side === "left" ? "adL" : "adR");
    el.innerHTML = '<div class="tag">' + def.tag + "</div>" + AD_ICO + '<div class="ad-t">' + def.t + '</div><div class="ad-b">' + def.b + '</div><span class="ad-cta">' + def.cta + "</span>";
    el.classList.add("on"); el.setAttribute("aria-hidden", "false");
    S.ad = { no: ++S.adNo, side: side, kind: def.tag === "Ad" ? "ad" : "feature", t_ms: Math.round(now - S.t0), shownAt: now, until: now + AD_SHOW, runStart: null, best: 0, dwell: 0, tapped: false };
    return S.ad;
  }
  function endAd(now) {
    var A = S.ad; if (!A) return; S.ad = null;
    var el = $(A.side === "left" ? "adL" : "adR"); el.classList.remove("on"); el.setAttribute("aria-hidden", "true");
    var gazeView = A.best >= LOOK_MS, viewed = gazeView || A.tapped;
    var source = gazeView ? "gaze" : (A.tapped ? "tap" : (S.input === "camera" ? "gaze" : "tap"));
    var rec = { type: "ad", ad_no: A.no, side: A.side, kind: A.kind, viewed: viewed, dwell_ms: Math.round(A.dwell), best_run_ms: Math.round(A.best), tapped: A.tapped, source: source, t_ms: A.t_ms, ts: Date.now(), input: S.input };
    S.ads.push(rec);
    var evn = viewed ? "adspot_ad_viewed" : "adspot_ad_ignored";
    ev(evn, { side: A.side, source: source, dwell_ms: rec.dwell_ms, ad_no: A.no, kind: A.kind, t_ms: A.t_ms, input: S.input });
    put("adspot_events", { type: "ad", ad_no: rec.ad_no, side: rec.side, kind: rec.kind, viewed: viewed, dwell_ms: rec.dwell_ms, source: source, t_ms: rec.t_ms, input: S.input });
    S.lastAdEvent = evn;
  }

  // ---------- taps (3x3 grid + ad zones), batched ----------
  function onBoardTap(e) {
    if (S.phase !== "play" || S.over) return;
    S.taps++; PEND.n++;
    var ad = e.target.closest && e.target.closest(".ad");
    if (ad && ad.classList.contains("on")) {
      var side = ad.classList.contains("left") ? "left" : "right";
      if (side === "left") { TAPS.adl++; PEND.adl++; } else { TAPS.adr++; PEND.adr++; }
      if (S.ad && S.ad.side === side) S.ad.tapped = true;
      return;
    }
    var r = board().getBoundingClientRect(), col = Math.min(2, Math.max(0, Math.floor(3 * (e.clientX - r.left) / r.width))), row = Math.min(2, Math.max(0, Math.floor(3 * (e.clientY - r.top) / r.height)));
    TAPS.r[row * 3 + col]++; PEND.r[row * 3 + col]++;
  }
  function flushTaps(final) {
    if (!PEND.n) return;
    var p = PEND, doc = { n: p.n, adl: p.adl, adr: p.adr, final: !!final }, gp = { n: p.n, adl: p.adl, adr: p.adr };
    for (var i = 0; i < 9; i++) { doc["r" + i] = p.r[i]; gp["r" + i] = p.r[i]; }
    PEND = { r: [0, 0, 0, 0, 0, 0, 0, 0, 0], adl: 0, adr: 0, n: 0 };
    ev("adspot_tap_regions", gp);
    put("adspot_taps", doc);
  }

  // ---------- round loop ----------
  function tick(now) {
    if (S.over) return;
    var dt = Math.min(0.05, (now - S.last) / 1000); S.last = now;
    var el = now - S.t0, b = board(), H = b.clientHeight || 500;
    if (el >= ROUND_MS) return endRound();
    $("timeChip").textContent = Math.max(0, Math.ceil((ROUND_MS - el) / 1000));
    $("roundFill").style.width = Math.max(0, 100 - el / ROUND_MS * 100) + "%";
    if (now >= S.nextGem) { spawnGem(); S.nextGem = now + Math.max(330, 760 - el / 1000 * 6) + Math.random() * 160; }
    for (var i = S.gems.length - 1; i >= 0; i--) {
      var g = S.gems[i]; if (g.done) { S.gems.splice(i, 1); continue; }
      g.y += g.v * dt; g.el.style.transform = "translate3d(" + g.x + "px," + g.y + "px,0)";
      if (g.y > H) { g.done = true; g.el.remove(); S.gems.splice(i, 1); if (g.kind !== "dark") { S.missed++; if (S.streak) { S.streak = 0; hud(); } } }
    }
    if (S.ad && now >= S.ad.until) { endAd(now); }
    if (!S.ad && now >= S.nextAd && el < ROUND_MS - AD_SHOW) { showAd(now); S.nextAd = now + AD_SHOW + AD_GAP_MIN + Math.random() * (AD_GAP_MAX - AD_GAP_MIN) - AD_SHOW; if (S.nextAd < now + AD_SHOW + 800) S.nextAd = now + AD_SHOW + 800; }
    if (now - (S.lastFlush || S.t0) > 10000) { S.lastFlush = now; flushTaps(false); }
    S.raf = requestAnimationFrame(tick);
  }
  function startRound() {
    S.phase = "play"; document.body.dataset.phase = "play"; $("consent").hidden = true; $("result").hidden = true; $("play").hidden = false; $("hud").hidden = false;
    S.t0 = performance.now(); S.last = S.t0; S.nextGem = S.t0 + 300; S.nextAd = S.t0 + AD_FIRST; S.over = false;
    GZ.startT = 0; GZ.ready = false; GZ.baseBuf = [];
    var st = { input: S.input, test: TEST ? 1 : 0, page: "adspot" };
    ev("adspot_start", st);
    put("adspot_events", { type: "session", input: S.input, ua_mobile: /Mobi|Android|iPhone/i.test(navigator.userAgent), vw: innerWidth, vh: innerHeight });
    S.raf = requestAnimationFrame(tick);
  }
  function pct(a, b) { var t = a + b; return t ? Math.round(a / t * 100) : null; }
  function endRound() {
    if (S.over) return; S.over = true; cancelAnimationFrame(S.raf);
    if (S.ad) endAd(performance.now());
    flushTaps(true); stopCamera();
    S.phase = "result"; document.body.dataset.phase = "result";
    $("play").hidden = true; $("hud").hidden = true; $("result").hidden = false;
    document.querySelectorAll(".gem").forEach(function (g) { g.remove(); }); S.gems = [];
    var ads = S.ads, viewed = ads.filter(function (a) { return a.viewed; }), vl = viewed.filter(function (a) { return a.side === "left"; }), vr = viewed.filter(function (a) { return a.side === "right"; });
    var dl = vl.reduce(function (s, a) { return s + a.dwell_ms; }, 0), dr = vr.reduce(function (s, a) { return s + a.dwell_ms; }, 0);
    var L, R; if (dl + dr > 0) { L = dl; R = dr; } else { L = vl.length; R = vr.length; }
    var pr = pct(R, L), pl = pr == null ? null : 100 - pr, text;
    if (pr == null) text = "Intha round la edhu ad um kavanikala — next time key feature ah ange vechu paapom.";
    else if (pr === pl) text = "You looked at both ads equally (50% vs 50%) → rendu side um same, test innum konjam venum.";
    else if (pr > pl) text = "You looked at the RIGHT ad " + pr + "% vs LEFT " + pl + "% → key features right side la vekkalaam (right-handers).";
    else text = "You looked at the LEFT ad " + pl + "% vs RIGHT " + pr + "% → key features left side la vekkalaam.";
    $("insight").textContent = text;
    $("rScore").textContent = S.score; $("rStreak").textContent = S.best; $("rTaps").textContent = S.taps;
    $("rRate").textContent = ads.length ? viewed.length + "/" + ads.length : "–";
    var gt = GZ.ms.left + GZ.ms.center + GZ.ms.right;
    $("rGaze").textContent = GZ.ready && gt ? Math.round(GZ.ms.left / gt * 100) + " · " + Math.round(GZ.ms.center / gt * 100) + " · " + Math.round(GZ.ms.right / gt * 100) + "%" : "n/a";
    $("rMeta").textContent = (S.input === "camera" && GZ.ready ? "Input: camera + taps. " : S.input === "camera" ? "Camera couldn't read your face; taps only counted. " : "Input: taps only. ") + (fbState === "blocked" ? "Results stay on this device (shared logging is not enabled yet)." : "");
    var mx = Math.max.apply(null, TAPS.r.concat([1])), mh = $("miniHeat"); mh.innerHTML = "";
    TAPS.r.forEach(function (c) { var i = document.createElement("i"); i.style.background = "rgba(216,184,106," + (0.08 + 0.85 * c / mx).toFixed(2) + ")"; i.title = c + " taps"; mh.appendChild(i); });
    var sum = { score: S.score, best_streak: S.best, taps: S.taps, ads: ads.length, viewed: viewed.length, view_left: vl.length, view_right: vr.length, input: S.input,
      gaze_l_ms: Math.round(GZ.ms.left), gaze_c_ms: Math.round(GZ.ms.center), gaze_r_ms: Math.round(GZ.ms.right), gaze_ready: GZ.ready ? 1 : 0 };
    S.summary = sum; ev("adspot_summary", sum);
    put("adspot_events", { type: "summary", score: S.score, best_streak: S.best, taps: S.taps, ads: ads.length, viewed: viewed.length, input: S.input, gaze_ready: GZ.ready,
      gaze_l_ms: sum.gaze_l_ms, gaze_c_ms: sum.gaze_c_ms, gaze_r_ms: sum.gaze_r_ms });
    S.insight = text;
  }

  // ---------- flow ----------
  function begin(useCam) {
    $("btnCam").disabled = $("btnNoCam").disabled = true; $("msg").textContent = ""; $("msg").className = "msg";
    if (!useCam) { S.input = "tap"; return startRound(); }
    S.input = "camera";
    startRound();   // no calibration: start immediately, camera comes online in the background
    startCamera().catch(function (e) {
      S.input = "tap"; GZ.on = false; stopCamera();
      var n = $("footNote"); n.textContent = "Camera not available — tap-only mode. Game continues.";
      ev("adspot_camera_denied", { reason: String((e && e.name) || e).slice(0, 40) });
    });
  }
  $("btnCam").addEventListener("click", function () { begin(true); });
  $("btnNoCam").addEventListener("click", function () { begin(false); });
  $("btnAgain").addEventListener("click", function () { location.reload(); });
  board().addEventListener("pointerdown", onBoardTap);
  function hide() { if (S.phase === "play" && !S.over) endRound(); else stopCamera(); }
  document.addEventListener("visibilitychange", function () { if (document.hidden) hide(); });
  window.addEventListener("pagehide", hide);
  ev("adspot_open", { test: TEST ? 1 : 0 });

  // ---------- test hook (only with ?test=1) ----------
  if (TEST) window.AdTest = {
    state: function () { return { phase: S.phase, input: S.input, score: S.score, taps: S.taps, ad: S.ad && { side: S.ad.side, no: S.ad.no, best: S.ad.best, dwell: S.ad.dwell }, ads: S.ads.slice(), taps_r: TAPS.r.slice(), adl: TAPS.adl, adr: TAPS.adr, gaze: { ready: GZ.ready, side: GZ.side, ms: Object.assign({}, GZ.ms) }, fb: fbState, insight: S.insight || "", summary: S.summary || null }; },
    // simulate a camera user: baseline then a steady stream of screen-oriented side samples (~30 fps)
    simCamera: function () { S.input = "camera"; GZ.on = true; var self = this; clearInterval(this._iv); this.cur = "center"; this._iv = setInterval(function () { var v = self.cur === "left" ? -0.3 : self.cur === "right" ? 0.3 : 0; sample(v + (Math.random() - 0.5) * 0.02, performance.now()); }, 33); },
    look: function (s) { this.cur = s; },
    stopSim: function () { clearInterval(this._iv); },
    signalFromLandmarks: signalFromLandmarks,
    gemCount: function () { return S.gems.length; }
  };
})();
