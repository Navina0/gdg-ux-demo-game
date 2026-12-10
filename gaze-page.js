/* gaze.html — "Kannu Paarvai": one standalone attention experiment (boy vs girl picture).
 * Camera mode: WebGazer.js (loaded from jsDelivr only after the player taps "Enable camera") + quick 5-dot calibration (or skip).
 * Tap mode (camera denied / unavailable / no face found): picture is blurred, each tap reveals a circle.
 * Both feed ONE heatmap + running boy/girl percentage. Only normalised x/y points (0-100, rounded to 0.01) go to GA4
 * through the existing track() wrapper in analytics.js (unchanged). No video is stored or sent; the camera stops on
 * stop / finish / page hide. Existing game files are not touched. */
(function () {
  "use strict";
  var WG_URL = "https://cdn.jsdelivr.net/npm/webgazer@3.5.3/dist/webgazer.min.js";
  var MP_PATH = "https://cdn.jsdelivr.net/npm/@mediapipe/face_mesh@0.4.1633559619";   // WebGazer defaults to ./mediapipe/face_mesh, which does not exist on GitHub Pages
  var WG_SRI = "sha384-J6eTDI/JV+IeuNBZptdW0lZGD/tyhytzwnEz740QtNouICJUNL0hbiUiZIOHrXYC";
  var SAMPLE_MS = 125;        // ~8 Hz gaze sampling
  var BATCH_N = 25;           // 25 points per GA4 event: "xs"/"ys" strings stay <= 99 chars (GA4 param value limit is 100)
  var SESSION_S = 30;         // look time after calibration
  var DOTS = 5;
  var NO_FACE_FALLBACK_MS = 9000;

  var $ = function (id) { return document.getElementById(id); };
  var TEST = /[?&]test=1\b/.test(location.search);
  function ev(name, props) { try { if (typeof window.track === "function") window.track(name, Object.assign({ page: "gaze" }, props || {})); } catch (e) {} }
  function phase(p) { document.body.setAttribute("data-phase", p); }
  function msg(t, ok) { var m = $("msg"); m.textContent = t || ""; m.className = "msg" + (ok ? " ok" : ""); }

  var S = null;               // current session state
  var streams = [];           // every camera stream, so we can really stop the camera
  var cameraOn = false, wgLoaded = false;

  (function wrapGUM() {
    try {
      var md = navigator.mediaDevices;
      if (md && md.getUserMedia) {
        var orig = md.getUserMedia.bind(md);
        md.getUserMedia = function (c) { return orig(c).then(function (s) { streams.push(s); return s; }); };
      }
    } catch (e) {}
  })();

  // ---------- camera / WebGazer ----------
  function loadWebGazer() {
    return new Promise(function (res, rej) {
      if (window.webgazer) { wgLoaded = true; return res(); }
      var s = document.createElement("script");
      s.src = WG_URL; s.integrity = WG_SRI; s.crossOrigin = "anonymous"; s.async = true;
      s.onload = function () { wgLoaded = true; res(); };
      s.onerror = function () { rej(new Error("webgazer_load_failed")); };
      document.head.appendChild(s);
    });
  }
  function stopCamera() {
    try { if (window.webgazer) { try { webgazer.clearGazeListener(); } catch (e) {} try { webgazer.pause(); } catch (e) {} try { webgazer.end(); } catch (e) {} } } catch (e) {}
    streams.forEach(function (s) { try { s.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {} });
    streams = [];
    ["webgazerVideoContainer", "webgazerGazeDot", "webgazerFaceOverlay", "webgazerFaceFeedbackBox"].forEach(function (id) { var n = $(id); if (n && n.parentNode) n.parentNode.removeChild(n); });
    cameraOn = false;
  }
  function errKind(e) { var n = (e && (e.name || e.message)) || "error"; return String(n).slice(0, 40); }

  // ---------- heatmap + reveal canvases ----------
  var stage, pic, heat, reveal, hctx, rctx, W = 0, H = 0, dpr = 1, dirty = false, drawnTo = 0;
  function sizeCanvases() {
    var r = stage.getBoundingClientRect(); dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = Math.max(1, Math.round(r.width)); H = Math.max(1, Math.round(r.height));
    [heat, reveal].forEach(function (c) { c.width = W * dpr; c.height = H * dpr; });
    hctx = heat.getContext("2d"); rctx = reveal.getContext("2d");
    hctx.setTransform(dpr, 0, 0, dpr, 0, 0); rctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawnTo = 0; if (S) { redrawReveal(); dirty = true; schedule(); }
  }
  function blob(p) {   // one soft blob; two colours: blue = boy half, pink = girl half
    var R = Math.max(26, W * 0.09), x = p.x * W, y = p.y * H, c = p.x < 0.5 ? "30,136,229" : "233,30,99";
    var g = hctx.createRadialGradient(x, y, 0, x, y, R);
    g.addColorStop(0, "rgba(" + c + ",.30)"); g.addColorStop(1, "rgba(" + c + ",0)");
    hctx.fillStyle = g; hctx.beginPath(); hctx.arc(x, y, R, 0, 6.2832); hctx.fill();
  }
  function schedule() { if (dirty && !schedule.q) { schedule.q = true; requestAnimationFrame(function () { schedule.q = false; draw(); }); } }
  function draw() {
    if (!S) return; dirty = false;
    if (drawnTo === 0) hctx.clearRect(0, 0, W, H);
    for (; drawnTo < S.heat.length; drawnTo++) blob(S.heat[drawnTo]);
  }
  function drawReveal(p) {   // sharp copy of the picture inside a circle (same object-fit:cover mapping as the <img>)
    if (!pic.naturalWidth) return;
    var sc = Math.max(W / pic.naturalWidth, H / pic.naturalHeight), dw = pic.naturalWidth * sc, dh = pic.naturalHeight * sc;
    rctx.save(); rctx.beginPath(); rctx.arc(p.x * W, p.y * H, Math.max(34, W * 0.13), 0, 6.2832); rctx.clip();
    rctx.drawImage(pic, (W - dw) / 2, (H - dh) / 2, dw, dh); rctx.restore();
  }
  function redrawReveal() { rctx.clearRect(0, 0, W, H); if (S && S.mode === "tap") S.heat.forEach(drawReveal); }

  // ---------- data: points, percentages, GA4 batches ----------
  function newSession(mode) {
    return { mode: mode, src: mode === "gaze" ? "gaze" : "tap", t0: Date.now(), heat: [], batch: [], batchI: 0, counts: { boy: 0, girl: 0, off: 0 },
             n: 0, first: "", lastSample: 0, running: false, timer: null, noFace: null, calTaps: 0, calSec: 0 };
  }
  function pct(a, b) { return b > 0 ? Math.round(100 * a / b) : 0; }
  function updateHud() {
    var c = S.counts, on = c.boy + c.girl, tot = on + c.off;
    $("pctBoy").textContent = pct(c.boy, on) + "%"; $("pctGirl").textContent = pct(c.girl, on) + "%";
    $("barBoy").style.width = pct(c.boy, on) + "%"; $("barGirl").style.width = pct(c.girl, on) + "%";
    $("srcText").textContent = "source: " + S.src; $("nText").textContent = tot + " points"; $("offText").textContent = "veliya " + pct(c.off, tot) + "%";
  }
  function flush(force) {
    if (!S || !S.batch.length || (!force && S.batch.length < BATCH_N)) return;
    var xs = [], ys = [];
    S.batch.forEach(function (p) { xs.push(p[0]); ys.push(p[1]); });
    ev("attention_batch", { source: S.src, i: S.batchI++, n: S.batch.length, t0_s: Math.round((S.batch[0][2] - S.t0) / 100) / 10, xs: xs.join(","), ys: ys.join(",") });
    S.batch = [];
  }
  function addPoint(cx, cy) {   // cx/cy are viewport pixels; stored normalised to the picture
    if (!S || !S.running) return;
    var r = stage.getBoundingClientRect(), nx = (cx - r.left) / r.width, ny = (cy - r.top) / r.height;
    S.n++;
    if (nx < 0 || nx > 1 || ny < 0 || ny > 1) { S.counts.off++; updateHud(); return; }
    var side = nx < 0.5 ? "boy" : "girl"; S.counts[side]++; if (!S.first) S.first = side;
    var p = { x: nx, y: ny }; S.heat.push(p);
    S.batch.push([Math.round(nx * 100), Math.round(ny * 100), Date.now()]);   // 0.01 resolution
    if (S.mode === "tap") drawReveal(p);
    dirty = true; schedule(); updateHud(); flush(false);
  }
  function onGaze(data) {   // WebGazer calls this every video frame; keep ~8 Hz
    if (!S || !S.running || S.mode !== "gaze" || !data) return;
    var now = performance.now(); if (now - S.lastSample < SAMPLE_MS) return;
    S.lastSample = now; addPoint(data.x, data.y);
  }

  // ---------- session flow ----------
  function startSession(mode) {
    S = newSession(mode); drawnTo = 0;
    phase("session"); $("consent").hidden = true; $("result").hidden = true; $("calib").hidden = true; $("stageWrap").hidden = false;
    stage.classList.toggle("blurred", mode === "tap"); $("blurHint").hidden = mode !== "tap";
    $("btnStop").hidden = false; $("dotOpt").hidden = mode !== "gaze"; $("chkDot").checked = false; document.body.removeAttribute("data-dot");
    $("phaseText").textContent = mode === "gaze" ? "👀 Paarunga (gaze)" : "👆 Tap panni reveal pannunga";
    sizeCanvases(); hctx.clearRect(0, 0, W, H); rctx.clearRect(0, 0, W, H); updateHud(); learnNote(mode === "gaze");
    S.running = true; S.t0 = Date.now();
    ev("attention_session_start", { source: S.src, mode: mode, sample_hz: mode === "gaze" ? Math.round(1000 / SAMPLE_MS) : 0, vw: Math.round(innerWidth / 10) * 10, vh: Math.round(innerHeight / 10) * 10 });
    var left = SESSION_S; $("timer").textContent = left + "s";
    S.timer = setInterval(function () {
      left = Math.max(0, SESSION_S - Math.round((Date.now() - S.t0) / 1000)); $("timer").textContent = left + "s";
      if (S.batch.length && Date.now() - S.batch[S.batch.length - 1][2] > 4000) flush(true);
      if (left <= 0) finish("timeout");
    }, 250);
    if (mode === "gaze") S.noFace = setTimeout(function () {
      if (S && S.running && S.mode === "gaze" && S.n === 0) switchToTap("no_face_found");
    }, NO_FACE_FALLBACK_MS);
  }
  function finish(reason) {
    if (!S || !S.running) return;
    S.running = false; clearInterval(S.timer); clearTimeout(S.noFace); flush(true);
    var c = S.counts, on = c.boy + c.girl, tot = on + c.off, dur = Math.round((Date.now() - S.t0) / 100) / 10;
    ev("attention_summary", { source: S.src, reason: reason, duration_s: dur, samples: tot, boy_n: c.boy, girl_n: c.girl, off_n: c.off,
      boy_pct: pct(c.boy, on), girl_pct: pct(c.girl, on), off_pct: pct(c.off, tot), first_look: S.first || "none", batches: S.batchI, cal_taps: S.calTaps, cal_s: S.calSec });
    stopCamera(); phase("result"); $("dotOpt").hidden = true; $("btnStop").hidden = true;
    var txt = on === 0 ? "Points edhuvum record aagala. Marupadi try pannunga (velicham, mugam camera paakkanum) illa tap mode use pannunga."
      : "Neenga paiyana " + pct(c.boy, on) + "% , ponna " + pct(c.girl, on) + "% paathinga" + (S.first ? " (modhalla " + (S.first === "boy" ? "paiyan" : "ponnu") + ")" : "") +
        ". Source: " + S.src + " · " + tot + " points. Camera ippo off 📴 — video store aagala.";
    $("resultText").textContent = txt; $("result").hidden = false; $("timer").textContent = "done"; $("phaseText").textContent = "✅ Mudinjidichu";
    $("result").scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
  function switchToTap(reason) {
    ev("attention_fallback", { from: "gaze", to: "tap", reason: String(reason).slice(0, 40) });
    if (S) { S.running = false; clearInterval(S.timer); clearTimeout(S.noFace); }
    stopCamera(); phase("consent"); $("stageWrap").hidden = true; $("calib").hidden = true; $("consent").hidden = false;
    msg(reason === "denied" || reason === "unavailable" ? "Camera kidaikala (" + reason + ") — tap mode ku maaritom 👆" : "Gaze work aagala (" + reason + ") — tap mode ku maaritom 👆");
    setTimeout(function () { msg(""); startSession("tap"); }, 1200);
  }

  // ---------- quick calibration: 5 dots (4 corners + centre), 1 tap each; Skip = start now, keep learning from taps ----------
  var CAL_POS = [[14, 15], [86, 15], [14, 85], [86, 85], [50, 50]];
  function wgDataLen() { try { var d = webgazer.getRegression()[0].getData(); var c = d && d.screenXClicksArray, m = d && d.screenXTrailArray; return (c ? c.length : 0) + (m ? m.length : 0); } catch (e) { return -1; } }
  function learnNote(on) {
    var n = $("learnNote");
    if (!n) { n = document.createElement("p"); n.id = "learnNote"; n.className = "learn-note"; var m = document.querySelector("#stageWrap .meter"); m.insertBefore(n, m.firstChild); }
    n.textContent = "💡 Picture-la tap panna panna accuracy improve aagum"; n.hidden = !on;
  }
  function calibrate() {
    var box = $("calib"); box.hidden = false; phase("calibrating"); $("consent").hidden = true;
    Array.prototype.slice.call(box.querySelectorAll(".cdot,.cskip")).forEach(function (n) { n.remove(); });
    var step = 0, taps = 0, t0 = Date.now();
    var skip = document.createElement("button"); skip.type = "button"; skip.className = "mini cskip"; skip.textContent = "Skip ⏭";
    skip.style.cssText = "position:absolute;right:14px;top:calc(14px + env(safe-area-inset-top))";
    skip.onclick = function (e) { e.stopPropagation(); finishCal("skip"); }; box.appendChild(skip);
    var d = document.createElement("button"); d.type = "button"; d.className = "cdot quick"; d.setAttribute("aria-label", "Calibration dot"); box.appendChild(d);
    function place() { d.style.left = CAL_POS[step][0] + "%"; d.style.top = CAL_POS[step][1] + "%"; $("calibSub").textContent = "Dot ah paathukittey tap pannunga · " + step + "/" + DOTS; }
    function finishCal(method) {
      var sec = Math.round((Date.now() - t0) / 10) / 100;
      // WebGazer's click + mousemove training listeners (added by begin()) are left on, so taps keep training it
      ev("attention_calibrated", { source: "gaze", method: method, taps: taps, dots: DOTS, duration_s: sec });
      box.hidden = true; startSession("gaze"); S.calTaps = taps; S.calSec = sec; S.calMethod = method;
    }
    d.addEventListener("click", function (e) {
      e.stopPropagation(); if (step >= DOTS) return;
      var r = d.getBoundingClientRect();
      try { webgazer.recordScreenPosition(r.left + r.width / 2, r.top + r.height / 2, "click"); } catch (x) {}
      step++; taps++;
      if (step >= DOTS) { $("calibSub").textContent = "Dot ah paathukittey tap pannunga · " + DOTS + "/" + DOTS; setTimeout(function () { finishCal("quick5"); }, 250); return; }
      d.classList.remove("pop"); void d.offsetWidth; d.classList.add("pop");
      place();
    });
    place();
  }

  function enableCamera() {
    ev("attention_consent", { choice: "camera" });
    $("btnEnable").disabled = true; $("btnTap").disabled = true; msg("Camera permission ketkudhu… Allow pannunga 📷", true);
    if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { return switchToTap("unavailable"); }
    loadWebGazer().then(function () {
      try {
        webgazer.params.faceMeshSolutionPath = MP_PATH;
        webgazer.params.saveDataAcrossSessions = false;                    // never keep training data on the device
        webgazer.showVideoPreview(false).showPredictionPoints(false).showFaceOverlay(false).showFaceFeedbackBox(false);
        webgazer.setGazeListener(function (d) { onGaze(d); });
      } catch (e) {}
      return webgazer.begin(function () {});
    }).then(function () {
      cameraOn = true; msg("");
      try { webgazer.showVideoPreview(false).showFaceOverlay(false).showFaceFeedbackBox(false).showPredictionPoints(false); } catch (e) {}
      calibrate();
    }).catch(function (e) {
      if (window.console && console.warn) console.warn("gaze: camera/webgazer failed:", errKind(e));
      var k = errKind(e), denied = /NotAllowed|Permission|Security/i.test(k);
      switchToTap(denied ? "denied" : /webgazer_load/.test(k) ? "cdn_blocked" : /NotFound|NotSupported|Overconstrained|NotReadable/i.test(k) ? "unavailable" : "camera_error");
    });
  }

  // ---------- wiring ----------
  document.addEventListener("DOMContentLoaded", init);
  if (document.readyState !== "loading") init();
  function init() {
    if (init.done) return; init.done = true;
    stage = $("stage"); pic = $("pic"); heat = $("heat"); reveal = $("reveal");
    sizeCanvases(); window.addEventListener("resize", sizeCanvases);
    $("btnEnable").onclick = enableCamera;
    $("btnTap").onclick = function () { ev("attention_consent", { choice: "tap" }); startSession("tap"); };
    $("btnStop").onclick = function () { finish("stopped"); };
    $("btnAgain").onclick = function () { stopCamera(); location.reload(); };
    $("chkDot").onchange = function () { if ($("chkDot").checked) document.body.setAttribute("data-dot", "1"); else document.body.removeAttribute("data-dot"); try { webgazer.showPredictionPoints($("chkDot").checked); } catch (e) {} };
    stage.addEventListener("pointerdown", function (e) {
      if (!S || !S.running || S.mode !== "tap") return;
      $("blurHint").hidden = true; addPoint(e.clientX, e.clientY);
    });
    function leaving() { if (S && S.running) finish("page_hidden"); stopCamera(); }
    document.addEventListener("visibilitychange", function () { if (document.hidden) leaving(); });
    window.addEventListener("pagehide", leaving);
    if (TEST) window.AttnTest = {
      feed: function (x, y) { if (S && S.running && S.mode === "gaze") addPoint(x, y); },
      state: function () { return S && { mode: S.mode, src: S.src, n: S.n, counts: S.counts, running: S.running, batchI: S.batchI }; },
      streams: function () { return streams.map(function (s) { return s.getTracks().map(function (t) { return t.readyState; }); }); },
      cal: function () { return S && { method: S.calMethod, taps: S.calTaps, sec: S.calSec, cameraOn: cameraOn }; },
      wgData: function () { return wgDataLen(); }
    };
  }
})();
