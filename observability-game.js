/* observability.html — "Nod or Shake": frontend-observability YES/NO questions (nod = YES, shake = NO, tap fallback)
 * + a cricket-reaction mini-game ("IPL season" vibe, no official logos). Two layouts, assigned randomly or by ?layout=1|2:
 *   Layout 1: YES | NO squares on top, wide cricket rectangle below
 *   Layout 2: YES / NO squares stacked on the left, tall cricket rectangle on the right
 * Head pose only (MediaPipe face mesh via WebGazer.js); ~1 s neutral head check, no gaze calibration. No video stored.
 * GA4 via the unchanged track() wrapper: obs_consent, obs_layout_view, obs_answer, obs_cricket, obs_summary.
 * Firestore (mango-catch project): presence/answers in obs_presence / obs_answers — only if the published rules allow it. */
(function () {
  "use strict";
  var WG_URL = "https://cdn.jsdelivr.net/npm/webgazer@3.5.3/dist/webgazer.min.js";
  var WG_SRI = "sha384-J6eTDI/JV+IeuNBZptdW0lZGD/tyhytzwnEz740QtNouICJUNL0hbiUiZIOHrXYC";
  var MP_PATH = "https://cdn.jsdelivr.net/npm/@mediapipe/face_mesh@0.4.1633559619";
  var TEST = /[?&]test=1\b/.test(location.search);
  function qnum(name, def) { if (!TEST) return def; var m = location.search.match(new RegExp("[?&]" + name + "=(\\d+)")); return m ? +m[1] : def; }
  var ROUND_S = qnum("round_s", 60), Q_S = qnum("q_s", 10), BASE_MS = 1000;
  var WIN_MS = 1300, THR_YAW = 0.035, THR_PITCH = 0.035, DOMINANCE = 1.5, ARM_MS = 350, COOLDOWN_MS = 900;

  var $ = function (id) { return document.getElementById(id); };
  function ev(name, props) { try { if (typeof window.track === "function") window.track(name, Object.assign({ page: "observability" }, props || {})); } catch (e) {} }
  function phase(p) { document.body.setAttribute("data-phase", p); }
  function msg(t, ok) { var m = $("msg"); m.textContent = t || ""; m.className = "msg" + (ok ? " ok" : ""); }
  function pct(a, b) { return b > 0 ? Math.round(100 * a / b) : 0; }
  function buzz(p) { try { if (navigator.vibrate) navigator.vibrate(p); } catch (e) {} }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function shuffle(a) { a = a.slice(); for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
  var C = { bg: "#0f1420", panel: "#161d2c", line: "#2a3347", text: "#dfe5f1", muted: "#7d879c", accent: "#7c8cff", green: "#34d399", red: "#fb7185", amber: "#fbbf24" };
  function svg(inner) { return '<svg viewBox="0 0 320 220" xmlns="http://www.w3.org/2000/svg" font-family="Inter,system-ui,sans-serif">' + inner + "</svg>"; }
  function frame(title) {   // browser-like window
    return '<rect x="10" y="8" width="300" height="204" rx="12" fill="' + C.panel + '" stroke="' + C.line + '"/>' +
      '<circle cx="26" cy="22" r="3.5" fill="#3a4358"/><circle cx="38" cy="22" r="3.5" fill="#3a4358"/><circle cx="50" cy="22" r="3.5" fill="#3a4358"/>' +
      '<text x="160" y="26" text-anchor="middle" font-size="10" fill="' + C.muted + '">' + esc(title || "") + "</text>" +
      '<line x1="10" y1="34" x2="310" y2="34" stroke="' + C.line + '"/>';
  }
  function txt(x, y, s, o) { o = o || {}; return '<text x="' + x + '" y="' + y + '" font-size="' + (o.s || 12) + '" fill="' + (o.c || C.text) + '" font-weight="' + (o.w || 500) + '"' + (o.a ? ' text-anchor="' + o.a + '"' : "") + (o.ls ? ' letter-spacing="' + o.ls + '"' : "") + ">" + esc(s) + "</text>"; }
  var MOCK = {
    button_disabled: function () { return svg(frame("checkout") + txt(160, 70, "Order summary", { a: "middle", s: 13, w: 600 }) +
      '<rect x="60" y="84" width="200" height="10" rx="5" fill="#232b3d"/><rect x="60" y="102" width="140" height="10" rx="5" fill="#232b3d"/>' +
      '<rect x="80" y="140" width="160" height="44" rx="12" fill="#2b3345"/>' + txt(160, 167, "Pay ₹499", { a: "middle", s: 15, w: 700, c: "#6b7488" })); },
    button_primary: function () { return svg(frame("checkout") + txt(160, 70, "Order summary", { a: "middle", s: 13, w: 600 }) +
      '<rect x="60" y="84" width="200" height="10" rx="5" fill="#232b3d"/><rect x="60" y="102" width="140" height="10" rx="5" fill="#232b3d"/>' +
      '<rect x="80" y="140" width="160" height="44" rx="12" fill="' + C.accent + '"/>' + txt(160, 167, "Pay ₹499", { a: "middle", s: 15, w: 700, c: "#0b0e14" })); },
    backend_errors: function () {
      var bars = [30, 36, 28, 40, 62, 88, 110, 96], b = "";
      bars.forEach(function (h, i) { b += '<rect x="' + (40 + i * 32) + '" y="' + (180 - h) + '" width="20" height="' + h + '" rx="4" fill="' + (i >= 4 ? C.red : "#3a4660") + '"/>'; });
      return svg(frame("status · api") + '<rect x="26" y="46" width="96" height="24" rx="12" fill="rgba(52,211,153,.15)" stroke="' + C.green + '"/>' + txt(74, 62, "● All systems OK", { a: "middle", s: 10, w: 600, c: C.green }) +
        txt(294, 62, "5xx error rate 18%", { a: "end", s: 11, w: 600, c: C.red }) + b); },
    backend_ok: function () {
      var pts = "40,120 75,116 110,122 145,114 180,118 215,112 250,116 285,114";
      return svg(frame("status · api") + '<rect x="26" y="46" width="96" height="24" rx="12" fill="rgba(52,211,153,.15)" stroke="' + C.green + '"/>' + txt(74, 62, "● All systems OK", { a: "middle", s: 10, w: 600, c: C.green }) +
        txt(294, 62, "5xx error rate 0.1% · p95 180 ms", { a: "end", s: 11, w: 600, c: C.text }) +
        '<polyline points="' + pts + '" fill="none" stroke="' + C.green + '" stroke-width="3" stroke-linejoin="round"/>' + '<line x1="30" y1="180" x2="295" y2="180" stroke="' + C.line + '"/>'); },
    low_contrast: function () { return svg(frame("settings") + txt(40, 80, "Account", { s: 14, w: 600 }) +
      '<rect x="40" y="100" width="240" height="44" rx="10" fill="#1a2130"/>' + txt(56, 128, "Delete my account", { s: 14, c: "#343e52", w: 600 })); },
    tiny_target: function () { return svg(frame("photo") + '<rect x="40" y="50" width="240" height="140" rx="10" fill="#1b2231"/>' +
      '<circle cx="262" cy="66" r="7" fill="#2a3347" stroke="' + C.muted + '"/><path d="M259 63l6 6M265 63l-6 6" stroke="' + C.text + '" stroke-width="1.2"/>' +
      '<circle cx="262" cy="66" r="22" fill="none" stroke="' + C.amber + '" stroke-dasharray="3 3"/>' + txt(160, 206, "close icon 14 px · dashed = 44 px target", { a: "middle", s: 10, c: C.muted })); },
    helpful_error: function () { return svg(frame("sign in") + '<rect x="40" y="54" width="240" height="36" rx="8" fill="#141a27" stroke="' + C.line + '"/>' + txt(52, 77, "priya@example", { s: 12, c: C.muted }) +
      '<rect x="40" y="104" width="240" height="70" rx="10" fill="rgba(251,113,133,.08)" stroke="rgba(251,113,133,.5)"/>' +
      txt(54, 128, "Email is missing the domain", { s: 12, w: 700, c: C.red }) + txt(54, 150, "Try priya@example.com", { s: 12 }) +
      '<rect x="200" y="140" width="66" height="24" rx="8" fill="' + C.accent + '"/>' + txt(233, 156, "Fix it", { a: "middle", s: 11, w: 700, c: "#0b0e14" })); },
    loading_3s: function () { return svg(frame("dashboard") + '<circle cx="160" cy="105" r="30" fill="none" stroke="#232b3d" stroke-width="6"/>' +
      '<path d="M160 75a30 30 0 0 1 30 30" fill="none" stroke="' + C.accent + '" stroke-width="6" stroke-linecap="round"/>' +
      txt(160, 165, "Loading… 3.0 s", { a: "middle", s: 13, w: 600 }) + '<rect x="80" y="178" width="160" height="6" rx="3" fill="#232b3d"/><rect x="80" y="178" width="96" height="6" rx="3" fill="' + C.accent + '"/>'); },
    alert_fatigue: function () {
      var r = ""; for (var i = 0; i < 4; i++) { var y = 46 + i * 38; r += '<rect x="26" y="' + y + '" width="268" height="30" rx="8" fill="#1a2130" stroke="' + C.line + '"/><circle cx="42" cy="' + (y + 15) + '" r="5" fill="' + (i % 2 ? C.amber : C.red) + '"/>' +
        txt(56, y + 19, ["CPU > 70% on web-3", "Disk 65% on db-1", "Latency p95 400 ms", "Cert expires in 30 days"][i], { s: 11 }) + txt(284, y + 19, "2m ago", { a: "end", s: 10, c: C.muted }); }
      return svg(frame("alerts · 27 open") + r); },
    dark_dashboard: function () { return svg('<rect x="20" y="20" width="130" height="180" rx="12" fill="#f4f6fb"/>' + '<rect x="170" y="20" width="130" height="180" rx="12" fill="#141a27" stroke="' + C.line + '"/>' +
      txt(85, 44, "Light", { a: "middle", s: 11, c: "#4b5563", w: 600 }) + txt(235, 44, "Dark", { a: "middle", s: 11, c: C.muted, w: 600 }) +
      '<polyline points="36,150 56,120 76,135 96,95 116,110 136,80" fill="none" stroke="#4f46e5" stroke-width="3"/><polyline points="186,150 206,120 226,135 246,95 266,110 286,80" fill="none" stroke="#7c8cff" stroke-width="3"/>'); },
    ai_summary: function () { return svg(frame("incident #482") + '<rect x="26" y="46" width="268" height="150" rx="10" fill="#141a27" stroke="' + C.line + '"/>' +
      txt(40, 70, "AI summary", { s: 11, w: 700, c: C.accent, ls: ".08em" }) + txt(40, 96, "Checkout errors rose after the 14:02", { s: 12 }) + txt(40, 114, "deploy. Likely cause: payment", { s: 12 }) + txt(40, 132, "timeout config (confidence 72%).", { s: 12 }) +
      '<rect x="40" y="150" width="70" height="26" rx="8" fill="none" stroke="' + C.line + '"/>' + txt(75, 167, "Helpful", { a: "middle", s: 11 }) +
      '<rect x="118" y="150" width="90" height="26" rx="8" fill="none" stroke="' + C.line + '"/>' + txt(163, 167, "Not helpful", { a: "middle", s: 11 })); },
    skeleton: function () { var s = ""; for (var i = 0; i < 3; i++) { var y = 52 + i * 50; s += '<rect x="26" y="' + y + '" width="44" height="38" rx="8" fill="#232b3d"/><rect x="82" y="' + (y + 4) + '" width="180" height="10" rx="5" fill="#232b3d"/><rect x="82" y="' + (y + 22) + '" width="120" height="10" rx="5" fill="#1d2433"/>'; }
      return svg(frame("feed · skeleton") + s); }
  };
  // extra observability mocks
  MOCK.rage_clicks = function () {
    var rip = ""; [[150, 150, 10], [170, 140, 16], [160, 160, 22]].forEach(function (c) { rip += '<circle cx="' + c[0] + '" cy="' + c[1] + '" r="' + c[2] + '" fill="none" stroke="' + C.red + '" stroke-width="1.5" opacity="' + (0.9 - c[2] / 40) + '"/>'; });
    return svg(frame("checkout · session replay") + '<rect x="90" y="70" width="140" height="40" rx="10" fill="' + C.accent + '"/>' + txt(160, 95, "Place order", { a: "middle", s: 13, w: 700, c: "#0b0e14" }) + rip +
      '<rect x="96" y="150" width="128" height="26" rx="13" fill="rgba(251,113,133,.12)" stroke="rgba(251,113,133,.5)"/>' + txt(160, 167, "7 clicks in 2 s · no response", { a: "middle", s: 10, w: 600, c: C.red }));
  };
  MOCK.status_200 = function () {
    return svg(frame("network · checkout") + '<rect x="26" y="46" width="268" height="44" rx="8" fill="#141a27" stroke="' + C.line + '"/>' +
      '<rect x="36" y="58" width="46" height="20" rx="6" fill="rgba(52,211,153,.15)"/>' + txt(59, 72, "200", { a: "middle", s: 11, w: 700, c: C.green }) + txt(92, 72, "POST /api/order", { s: 11 }) + txt(284, 72, "142 ms", { a: "end", s: 11, c: C.muted }) +
      '<rect x="80" y="120" width="160" height="44" rx="12" fill="#2b3345"/>' + txt(160, 147, "Place order", { a: "middle", s: 14, w: 700, c: "#6b7488" }) +
      '<circle cx="262" cy="142" r="12" fill="none" stroke="' + C.muted + '" stroke-width="2"/><path d="M262 132a10 10 0 0 1 10 10" stroke="' + C.text + '" stroke-width="2" fill="none"/>');
  };
  var QUESTIONS = [
    { id: "backend_200_button", tag: "Observability", q: "Backend 200 OK, but is the button working?", mock: "status_200", a: "no" },
    { id: "wait_3s", tag: "Poll", q: "Would you wait for a 3 s spinner?", mock: "loading_3s", a: null },
    { id: "rage_clicks", tag: "Poll", q: "Rage clicks = bug?", mock: "rage_clicks", a: null },
    { id: "backend_errors", tag: "Observability", q: "Status says OK. Is the backend really healthy?", mock: "backend_errors", a: "no" },
    { id: "backend_ok", tag: "Observability", q: "Is this backend healthy?", mock: "backend_ok", a: "yes" },
    { id: "btn_disabled", tag: "UX", q: "Is this button clickable?", mock: "button_disabled", a: "no" },
    { id: "helpful_error", tag: "UX", q: "Does this error help the user fix it?", mock: "helpful_error", a: "yes" },
    { id: "low_contrast", tag: "Accessibility", q: "Is this text easy to read?", mock: "low_contrast", a: "no" },
    { id: "alert_fatigue", tag: "Poll", q: "Would you trust this alerts page?", mock: "alert_fatigue", a: null },
    { id: "ai_summary", tag: "Poll", q: "Would you trust an AI incident summary?", mock: "ai_summary", a: null }
  ];

  // ================= camera / WebGazer (face mesh only) =================
  var streams = [], cameraOn = false, posTimer = null, lastPos = null;
  (function wrapGUM() {
    try { var md = navigator.mediaDevices; if (md && md.getUserMedia) { var o = md.getUserMedia.bind(md);
      md.getUserMedia = function (c) { return o(c).then(function (s) { streams.push(s); return s; }); }; } } catch (e) {}
  })();
  function loadWebGazer() {
    return new Promise(function (res, rej) {
      if (window.webgazer) return res();
      var s = document.createElement("script"); s.src = WG_URL; s.integrity = WG_SRI; s.crossOrigin = "anonymous"; s.async = true;
      s.onload = function () { res(); }; s.onerror = function () { rej(new Error("webgazer_load_failed")); };
      document.head.appendChild(s);
    });
  }
  function stopCamera() {
    clearInterval(posTimer); posTimer = null; lastPos = null; Head.enabled = false;
    try { if (window.webgazer) { try { webgazer.pause(); } catch (e) {} try { webgazer.end(); } catch (e) {} } } catch (e) {}
    streams.forEach(function (s) { try { s.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {} }); streams = [];
    ["webgazerVideoContainer", "webgazerGazeDot", "webgazerFaceOverlay", "webgazerFaceFeedbackBox"].forEach(function (id) { var n = $(id); if (n && n.parentNode) n.parentNode.removeChild(n); });
    cameraOn = false; document.body.classList.remove("camon");
  }
  function errKind(e) { return String((e && (e.name || e.message)) || "error").slice(0, 40); }

  // ================= head gestures: nod = YES, shake = NO =================
  var Head = { buf: [], enabled: false, armedAt: 0, cooldownUntil: 0, vt: 0, seen: false, onAnswer: null, base: null, baseFrom: 0 };
  function headFromLandmarks(P) {       // 1 nose tip, 10 forehead, 152 chin, 234/454 cheeks
    var n = P && P[1], l = P && P[234], r = P && P[454], top = P && P[10], ch = P && P[152];
    if (!n || !l || !r || !top || !ch) return null;
    var fw = Math.hypot(r[0] - l[0], r[1] - l[1]), fh = Math.hypot(ch[0] - top[0], ch[1] - top[1]);
    if (fw < 10 || fh < 10) return null;
    return { yaw: (n[0] - (l[0] + r[0]) / 2) / fw, pitch: (n[1] - top[1]) / fh };
  }
  function reversals(vals, thr) {
    var dir = 0, last = vals[0], n = 0;
    for (var i = 1; i < vals.length; i++) {
      var v = vals[i];
      if (dir === 0) { if (v - last >= thr) { dir = 1; last = v; } else if (last - v >= thr) { dir = -1; last = v; } }
      else if (dir === 1) { if (v > last) last = v; else if (last - v >= thr) { dir = -1; last = v; n++; } }
      else { if (v < last) last = v; else if (v - last >= thr) { dir = 1; last = v; n++; } }
    }
    return n;
  }
  function median(a) { var s = a.slice().sort(function (x, y) { return x - y; }); return s.length ? s[s.length >> 1] : 0; }
  function setRing(id, p, circ) { var c = $(id); if (c) c.style.strokeDashoffset = String(circ * (1 - Math.max(0, Math.min(1, p)))); }
  function rings(pitchP, yawP) { setRing("ringYes", pitchP, 175.93); setRing("ringNo", yawP, 175.93); }
  function headSample(yaw, pitch, t) {
    Head.seen = true; Head.buf.push({ t: t, yaw: yaw, pitch: pitch });
    while (Head.buf.length && Head.buf[0].t < t - 5000) Head.buf.shift();
    if (Head.onSample) Head.onSample(t);
    if (!Head.enabled || t < Head.armedAt || t < Head.cooldownUntil) { rings(0, 0); return; }
    var win = Head.buf.filter(function (s) { return s.t >= t - WIN_MS; });
    if (win.length < 6) return;
    var base = Head.base;
    if (!base) { var older = Head.buf.filter(function (s) { return s.t < t - WIN_MS; });
      base = older.length >= 3 ? { yaw: median(older.map(function (s) { return s.yaw; })), pitch: median(older.map(function (s) { return s.pitch; })) } : { yaw: win[0].yaw, pitch: win[0].pitch }; }
    function axis(k, thr) { var v = win.map(function (s) { return s[k] - base[k]; }); return { rev: reversals(v, thr), pp: Math.max.apply(null, v) - Math.min.apply(null, v) }; }
    var y = axis("yaw", THR_YAW), p = axis("pitch", THR_PITCH);
    function prog(a) { return a.rev >= 2 ? 1 : a.rev === 1 ? 0.66 : a.pp >= (a === p ? THR_PITCH : THR_YAW) ? 0.33 : 0; }
    var pp = prog(p), yp = prog(y);
    if (p.pp > y.pp * DOMINANCE) yp = Math.min(yp, 0.2); else if (y.pp > p.pp * DOMINANCE) pp = Math.min(pp, 0.2); else { pp = Math.min(pp, 0.33); yp = Math.min(yp, 0.33); }
    rings(pp, yp);
    if (pp >= 1 && p.pp > y.pp * DOMINANCE) fireGesture("yes", "nod", t);
    else if (yp >= 1 && y.pp > p.pp * DOMINANCE) fireGesture("no", "shake", t);
  }
  function fireGesture(ans, method, t) {
    Head.cooldownUntil = t + COOLDOWN_MS; Head.buf = []; rings(ans === "yes" ? 1 : 0, ans === "no" ? 1 : 0);
    if (Head.onAnswer) Head.onAnswer(ans, method);
  }
  function pollPositions() {
    try {
      var tr = webgazer.getTracker && webgazer.getTracker(), pos = tr && tr.getPositions && tr.getPositions();
      if (!pos || pos === lastPos) return; lastPos = pos;
      var h = headFromLandmarks(pos); if (h) headSample(h.yaw, h.pitch, performance.now());
    } catch (e) {}
  }


  // ================= layout =================
  var LAYOUT = (function () { var m = location.search.match(/[?&]layout=(1|2)\b/); return m ? m[1] : (Math.random() < 0.5 ? "1" : "2"); })();
  var LAYSRC = /[?&]layout=(1|2)\b/.test(location.search) ? "url" : "random";
  document.body.setAttribute("data-layout", LAYOUT);

  // ================= Firestore (mango-catch) — presence + answers, only if rules allow =================
  var FB_VER = "10.12.2", fbP = null, fbState = "unknown";
  var VID = (function () { try { var v = localStorage.getItem("obs_vid"); if (!v) { v = "v_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); localStorage.setItem("obs_vid", v); } return v; } catch (e) { return "v_" + Math.random().toString(36).slice(2, 10); } })();
  function fb() {
    if (!fbP) fbP = Promise.all([import("https://www.gstatic.com/firebasejs/" + FB_VER + "/firebase-app.js"), import("https://www.gstatic.com/firebasejs/" + FB_VER + "/firebase-firestore.js")]).then(function (m) {
      var cfg = (window.GAME_CONFIG || {}).FIREBASE_CONFIG; if (!cfg) throw new Error("no firebase config");
      var app; try { app = m[0].getApp("obs"); } catch (e) { app = m[0].initializeApp(cfg, "obs"); }
      return { fs: m[1], db: m[1].getFirestore(app) };
    });
    return fbP;
  }
  function fbErr(e) { var c = String((e && (e.code || e.message)) || e); if (/permission/i.test(c)) fbState = "blocked"; }
  var hbTimer = null;
  function heartbeat(state) {
    return fb().then(function (f) {
      return f.fs.setDoc(f.fs.doc(f.db, "obs_presence", VID), { layout: LAYOUT, state: state, input: G && G.mode === "head" ? "camera" : "touch", last_seen: f.fs.serverTimestamp() }, { merge: true });
    }).then(function () { fbState = "ok"; }).catch(fbErr);
  }
  function startHeartbeat() { heartbeat("viewing"); clearInterval(hbTimer); hbTimer = setInterval(function () { if (!document.hidden) heartbeat(G && !G.over ? "playing" : "viewing"); }, 15000); }
  function saveAnswer(a) {
    fb().then(function (f) {
      return f.fs.addDoc(f.fs.collection(f.db, "obs_answers"), { layout: LAYOUT, question_id: a.id, answer: a.a, method: a.m, correct: a.poll ? "poll" : (a.correct ? "yes" : "no"), reaction_ms: a.rt, created_at: f.fs.serverTimestamp() });
    }).catch(fbErr);
  }

  // ================= cricket reaction mini-game (canvas) =================
  var CR = { cv: null, x: null, W: 0, H: 0, ball: null, nextAt: 0, runs: 0, balls: 0, hits: { six: 0, four: 0, runs: 0, miss: 0 }, swing: 0, call: null, callT: 0, running: false, raf: 0, last: 0 };
  function cgSize() {
    var cv = CR.cv, r = cv.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
    CR.W = Math.max(10, r.width); CR.H = Math.max(10, r.height); cv.width = CR.W * dpr; cv.height = CR.H * dpr; CR.x = cv.getContext("2d"); CR.x.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function cgNewBall(now) { CR.ball = { p: 0, v: 0.55 + Math.random() * 0.25 + Math.min(0.35, CR.balls * 0.02), hit: false, fly: 0, dir: Math.random() < 0.5 ? -1 : 1, res: null }; CR.balls++; }
  function cgCall(text, cls) { var c = $("cgCall"); c.textContent = text; c.className = "cg-call " + cls; c.hidden = false; CR.callT = performance.now(); }
  function cgSwing() {
    if (!G || G.over || !CR.running) return;
    CR.swing = performance.now();
    var b = CR.ball; if (!b || b.hit) return;
    var d = Math.abs(b.p - 1);      // 1 = at the bat
    var res;
    if (d <= 0.06) res = "six"; else if (d <= 0.14) res = "four"; else if (d <= 0.24) res = "runs"; else res = "miss";
    if (b.p > 1.24) res = "miss";
    b.hit = true; b.res = res; CR.hits[res]++;
    var runs = res === "six" ? 6 : res === "four" ? 4 : res === "runs" ? (Math.random() < 0.5 ? 1 : 2) : 0;
    CR.runs += runs; G.score += runs * 10;
    if (runs) { G.streak++; G.best = Math.max(G.best, G.streak); } else G.streak = 0;
    buzz(res === "six" ? [30, 30, 60] : runs ? 25 : [50, 30, 50]);
    cgCall(res === "six" ? "SIX!" : res === "four" ? "FOUR!" : runs ? runs + (runs > 1 ? " runs" : " run") : (b.p < 1 ? "Too early" : "Missed"), runs ? "good" : "bad");
    $("cgScore").textContent = CR.runs + " runs"; hud();
    ev("obs_cricket", { layout: LAYOUT, result: res, runs: runs, timing: Math.round((b.p - 1) * 100) / 100 });
  }
  function cgDraw(now) {
    var x = CR.x, W = CR.W, H = CR.H; if (!x) return;
    x.clearRect(0, 0, W, H);
    // ground
    var g = x.createLinearGradient(0, 0, 0, H); g.addColorStop(0, "#0f2a1c"); g.addColorStop(1, "#0b1d14"); x.fillStyle = g; x.fillRect(0, 0, W, H);
    // pitch (perspective trapezoid) from bowler end (top) to batter (bottom)
    var topW = W * 0.16, botW = W * 0.42, cx = W / 2, top = H * 0.08, bot = H * 0.92;
    x.fillStyle = "#b99a63"; x.beginPath(); x.moveTo(cx - topW / 2, top); x.lineTo(cx + topW / 2, top); x.lineTo(cx + botW / 2, bot); x.lineTo(cx - botW / 2, bot); x.closePath(); x.fill();
    x.strokeStyle = "rgba(255,255,255,.55)"; x.lineWidth = 1.5;
    x.beginPath(); x.moveTo(cx - botW * 0.42, bot - H * 0.1); x.lineTo(cx + botW * 0.42, bot - H * 0.1); x.stroke();   // batting crease
    // stumps at batter end
    var sy = bot - H * 0.02; for (var i = -1; i <= 1; i++) { x.fillStyle = "#f1e3b8"; x.fillRect(cx + i * 6 - 1.5, sy - 22, 3, 22); }
    // bowler end marker
    x.fillStyle = "rgba(255,255,255,.35)"; x.beginPath(); x.arc(cx, top + 6, 4, 0, 6.29); x.fill();
    // hit zone glow near the bat
    var zoneY = top + (bot - top) * 0.86;
    x.fillStyle = "rgba(124,140,255,.18)"; x.fillRect(cx - botW * 0.5, zoneY - H * 0.06, botW, H * 0.12);
    // bat
    var sw = Math.max(0, 1 - (now - CR.swing) / 220), ang = -0.9 + sw * 1.6;
    x.save(); x.translate(cx + 16, bot - H * 0.08); x.rotate(ang); x.fillStyle = "#e8c98a"; x.fillRect(-4, -6, 8, 40); x.fillStyle = "#3b2a1a"; x.fillRect(-3, -18, 6, 14); x.restore();
    // ball
    var b = CR.ball;
    if (b) {
      var p = b.p, bx, by, r;
      if (!b.hit || b.res === "miss") { by = top + (bot - top) * Math.min(p, 1.08) * 0.9; bx = cx + Math.sin(p * 9) * 3 * (1 - Math.min(p, 1)); r = 3 + 6 * Math.min(p, 1.1); }
      else { var f = b.fly, dist = b.res === "six" ? 1.2 : b.res === "four" ? 1 : 0.45; by = zoneY - f * H * 0.7 * dist - Math.sin(f * Math.PI) * H * 0.15; bx = cx + b.dir * f * W * 0.45 * dist; r = 8 - f * 4; }
      x.fillStyle = "#d7263d"; x.beginPath(); x.arc(bx, by, Math.max(2, r), 0, 6.29); x.fill();
      x.strokeStyle = "rgba(255,255,255,.7)"; x.lineWidth = 1; x.beginPath(); x.moveTo(bx - r * 0.6, by); x.lineTo(bx + r * 0.6, by); x.stroke();
    }
    if (CR.callT && now - CR.callT > 900) { $("cgCall").hidden = true; CR.callT = 0; }
  }
  function cgLoop(now) {
    if (!CR.running) return;
    var dt = CR.last ? Math.min(0.05, (now - CR.last) / 1000) : 0; CR.last = now;
    var b = CR.ball;
    if (!b) { if (now >= CR.nextAt) cgNewBall(now); }
    else if (!b.hit) { b.p += b.v * dt; if (b.p > 1.3) { b.hit = true; b.res = "miss"; CR.hits.miss++; G.streak = 0; cgCall("Bowled!", "bad"); hud(); ev("obs_cricket", { layout: LAYOUT, result: "bowled", runs: 0, timing: 0.3 }); } }
    else { b.fly += dt * 1.4; if (b.fly >= 1) { CR.ball = null; CR.nextAt = now + 600; } }
    cgDraw(now);
    CR.raf = requestAnimationFrame(cgLoop);
  }
  function cgStart() { CR.cv = $("cgCanvas"); cgSize(); CR.running = true; CR.last = 0; CR.nextAt = performance.now() + 500; CR.raf = requestAnimationFrame(cgLoop); }
  function cgStop() { CR.running = false; cancelAnimationFrame(CR.raf); }

  // ================= round / questions =================
  var G = null;
  function hud() { if (!G) return; $("scoreChip").textContent = G.score; var s = $("streakChip"); s.hidden = G.streak < 2; s.textContent = "Streak " + G.streak; }
  function startRound(mode) {
    G = { mode: mode, deck: shuffle(QUESTIONS), i: -1, q: null, score: 0, streak: 0, best: 0, answered: 0, scoredN: 0, correctN: 0, rts: [], answers: [], t0: performance.now(), qT0: 0, busy: false, over: false, raf: 0 };
    CR.runs = 0; CR.balls = 0; CR.hits = { six: 0, four: 0, runs: 0, miss: 0 }; CR.ball = null; $("cgScore").textContent = "0 runs";
    $("consent").hidden = true; $("headcheck").hidden = true; $("result").hidden = true; $("play").hidden = false; $("hud").hidden = false;
    phase("play"); $("layoutPill").textContent = "Layout " + LAYOUT;
    $("footNote").textContent = mode === "head" ? "Nod ↕ = YES · Shake ↔ = NO · tap the cricket pitch to hit" : "Tap YES / NO · tap the cricket pitch to hit";
    Head.enabled = mode === "head"; Head.onAnswer = function (a, m) { answer(a, m); };
    ev("obs_round_start", { layout: LAYOUT, layout_src: LAYSRC, input: mode === "head" ? "camera" : "touch", round_s: ROUND_S });
    heartbeat("playing");
    tick(); nextQ(); cgStart();
  }
  function tick() {
    cancelAnimationFrame(G.raf);
    (function loop() {
      if (!G || G.over) return;
      var el = (performance.now() - G.t0) / 1000, left = Math.max(0, ROUND_S - el);
      $("roundTimer").textContent = Math.ceil(left); $("roundFill").style.width = (100 * left / ROUND_S) + "%";
      if (G.q && !G.busy) {
        var ql = Math.max(0, Q_S - (performance.now() - G.qT0) / 1000);
        $("qFill").style.width = (100 * ql / Q_S) + "%";
        if (ql <= 0) timeoutQ();
      }
      if (left <= 0) { endRound("time"); return; }
      G.raf = requestAnimationFrame(loop);
    })();
  }
  function showQ() {
    var q = G.q;
    $("qTag").textContent = q.tag; $("qTag").className = "tag" + (q.a ? "" : " poll"); $("qNo").textContent = "Q" + (G.i + 1);
    $("qText").textContent = q.q; $("qMock").innerHTML = MOCK[q.mock]();
    var qb = $("qbar"); qb.classList.remove("enter"); void qb.offsetWidth; qb.classList.add("enter");
    $("tYes").classList.remove("chosen", "right", "wrong"); $("tNo").classList.remove("chosen", "right", "wrong"); rings(0, 0);
    G.qT0 = performance.now(); Head.armedAt = performance.now() + ARM_MS; Head.buf = [];
  }
  function nextQ() {
    if (!G || G.over) return;
    G.i++; if (G.i >= G.deck.length) G.deck = G.deck.concat(shuffle(QUESTIONS));
    G.q = G.deck[G.i]; G.busy = false; showQ();
  }
  function answer(ans, method) {
    if (!G || G.over || G.busy || !G.q) return;
    G.busy = true;
    var q = G.q, rt = Math.round(performance.now() - G.qT0), poll = !q.a, correct = poll ? null : ans === q.a;
    G.answered++; G.rts.push(rt);
    var tile = ans === "yes" ? $("tYes") : $("tNo"); tile.classList.add("chosen");
    if (poll) { buzz(15); tile.classList.add("right"); }
    else {
      G.scoredN++;
      if (correct) { G.correctN++; G.streak++; G.best = Math.max(G.best, G.streak); G.score += 100 + (G.streak >= 3 ? 50 : 0); buzz(25); tile.classList.add("right"); }
      else { G.streak = 0; buzz([40, 40, 40]); tile.classList.add("wrong"); (q.a === "yes" ? $("tYes") : $("tNo")).classList.add("right"); }
    }
    var a = { id: q.id, a: ans, m: method, rt: rt, correct: correct, poll: poll, key: q.a }; G.answers.push(a);
    hud(); saveAnswer(a);
    ev("obs_answer", { layout: LAYOUT, question_id: q.id, answer: ans, method: method, reaction_ms: rt, correct: poll ? "poll" : (correct ? "yes" : "no"), input: G.mode === "head" ? "camera" : "touch" });
    setTimeout(nextQ, 900);
  }
  function timeoutQ() {
    if (!G || G.busy || !G.q) return;
    G.busy = true; var q = G.q;
    var a = { id: q.id, a: "none", m: "timeout", rt: Q_S * 1000, correct: null, poll: !q.a, key: q.a }; G.answers.push(a);
    if (q.a) G.streak = 0;
    hud();
    ev("obs_answer", { layout: LAYOUT, question_id: q.id, answer: "none", method: "timeout", reaction_ms: Q_S * 1000, correct: q.a ? "missed" : "poll", input: G.mode === "head" ? "camera" : "touch" });
    setTimeout(nextQ, 300);
  }
  function endRound(reason) {
    if (!G || G.over) return;
    G.over = true; cancelAnimationFrame(G.raf); cgStop(); Head.enabled = false; stopCamera();
    var avg = G.rts.length ? Math.round(G.rts.reduce(function (a, b) { return a + b; }, 0) / G.rts.length) : 0, acc = pct(G.correctN, G.scoredN);
    var by = {}; G.answers.forEach(function (x) { by[x.m] = (by[x.m] || 0) + 1; });
    var yes = G.answers.filter(function (x) { return x.a === "yes"; }).length, no = G.answers.filter(function (x) { return x.a === "no"; }).length;
    ev("obs_summary", { layout: LAYOUT, input: G.mode === "head" ? "camera" : "touch", reason: reason, score: G.score, best_streak: G.best, accuracy: acc, avg_reaction_ms: avg,
      answered: G.answered, yes: yes, no: no, cricket_runs: CR.runs, sixes: CR.hits.six, fours: CR.hits.four, m_nod: by.nod || 0, m_shake: by.shake || 0, m_tap: by.tap || 0, m_timeout: by.timeout || 0,
      duration_s: Math.round((performance.now() - G.t0) / 100) / 10 });
    $("play").hidden = true; $("hud").hidden = true; $("result").hidden = false; phase("result");
    $("rScore").textContent = G.score; $("rStreak").textContent = G.best; $("rAcc").textContent = G.scoredN ? acc + "%" : "–"; $("rRt").textContent = avg ? avg + " ms" : "–"; $("rRuns").textContent = CR.runs;
    $("resultTitle").textContent = acc >= 80 && G.scoredN ? "Sharp eye" : "Nice run";
    $("rMeta").textContent = "Layout " + LAYOUT + " · " + (G.mode === "head" ? "camera (head pose)" : "tap") + " · YES " + yes + " / NO " + no;
    var ul = $("answers"); ul.textContent = "";
    G.answers.filter(function (x) { return x.a !== "none"; }).slice(0, 10).forEach(function (x) {
      var q = QUESTIONS.filter(function (k) { return k.id === x.id; })[0], li = document.createElement("li");
      var mark = x.poll ? "" : (x.correct ? " ✓" : " ✗");
      li.innerHTML = "<span>" + esc(q.q) + '</span><b class="' + x.a + '">' + x.a.toUpperCase() + mark + "</b>"; ul.appendChild(li);
    });
  }

  // ================= 1 s neutral head check =================
  function headCheck() {
    $("consent").hidden = true; $("headcheck").hidden = false; phase("headcheck");
    var t0 = 0;
    Head.onSample = function (t) {
      if ($("headcheck").hidden) return;
      if (!t0) { t0 = t; $("baseText").textContent = "Hold still…"; }
      setRing("ringBase", Math.min(1, (t - t0) / BASE_MS), 326.73);
      if (t - t0 >= BASE_MS) {
        var recent = Head.buf.filter(function (s) { return s.t >= t0; });
        Head.base = { yaw: median(recent.map(function (s) { return s.yaw; })), pitch: median(recent.map(function (s) { return s.pitch; })) };
        Head.onSample = null; startRound("head");
      }
    };
    setTimeout(function () { if (!$("headcheck").hidden && !Head.seen) $("baseText").textContent = "Face not found yet — keep your face in view"; }, 6000);
    setTimeout(function () { if (!$("headcheck").hidden && !Head.seen) { stopCamera(); ev("obs_fallback", { reason: "no_face_found" }); startRound("touch"); } }, 12000);
  }
  function enableCamera() {
    ev("obs_consent", { choice: "camera", layout: LAYOUT });
    $("btnEnable").disabled = true; $("btnTap").disabled = true; msg("Camera permission ketkudhu… Allow pannunga", true);
    function fallback(reason) {
      ev("obs_fallback", { reason: reason }); stopCamera();
      msg(reason === "denied" || reason === "unavailable" ? "Camera kidaikala — tap mode" : "Head tracking start aagala — tap mode");
      setTimeout(function () { msg(""); startRound("touch"); }, 1100);
    }
    if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return fallback("unavailable");
    loadWebGazer().then(function () {
      try { webgazer.params.faceMeshSolutionPath = MP_PATH; webgazer.params.saveDataAcrossSessions = false; webgazer.showVideoPreview(false).showPredictionPoints(false).showFaceOverlay(false).showFaceFeedbackBox(false); } catch (e) {}
      return webgazer.begin(function () {});
    }).then(function () {
      cameraOn = true; msg("");
      try { webgazer.showVideoPreview(false).showFaceOverlay(false).showFaceFeedbackBox(false).showPredictionPoints(false); webgazer.removeMouseEventListeners(); } catch (e) {}
      posTimer = setInterval(pollPositions, 33); headCheck();
    }).catch(function (e) {
      var k = errKind(e);
      fallback(/NotAllowed|Permission|Security/i.test(k) ? "denied" : /webgazer_load/.test(k) ? "cdn_blocked" : /NotFound|NotSupported|Overconstrained|NotReadable/i.test(k) ? "unavailable" : "camera_error");
    });
  }

  // ================= wiring =================
  function init() {
    if (init.done) return; init.done = true;
    $("layoutPill").textContent = "Layout " + LAYOUT;
    ev("obs_layout_view", { layout: LAYOUT, layout_src: LAYSRC, vw: Math.round(innerWidth / 10) * 10, vh: Math.round(innerHeight / 10) * 10 });
    startHeartbeat();
    $("btnEnable").onclick = enableCamera;
    $("btnTap").onclick = function () { ev("obs_consent", { choice: "touch", layout: LAYOUT }); startRound("touch"); };
    $("tYes").onclick = function () { answer("yes", "tap"); };
    $("tNo").onclick = function () { answer("no", "tap"); };
    $("cgCanvas").addEventListener("pointerdown", function (e) { e.preventDefault(); cgSwing(); });
    $("btnAgain").onclick = function () { stopCamera(); location.reload(); };
    window.addEventListener("resize", function () { if (CR.cv) cgSize(); });
    function leaving() { if (G && !G.over) endRound("page_hidden"); stopCamera(); }
    document.addEventListener("visibilitychange", function () { if (document.hidden) leaving(); });
    window.addEventListener("pagehide", leaving);
    if (TEST) window.ObsTest = {
      state: function () { return G && { mode: G.mode, layout: LAYOUT, i: G.i, q: G.q && G.q.id, key: G.q && G.q.a, score: G.score, streak: G.streak, best: G.best, answered: G.answered, scoredN: G.scoredN, correctN: G.correctN, over: G.over, busy: G.busy, answers: G.answers, runs: CR.runs, balls: CR.balls, hits: CR.hits }; },
      layout: function () { return { layout: LAYOUT, src: LAYSRC }; },
      ball: function () { return CR.ball && { p: CR.ball.p, hit: CR.ball.hit, res: CR.ball.res }; },
      swing: function () { cgSwing(); },
      landmarks: function (yaw, pitch, dtMs) {
        var P = new Array(468).fill([0, 0, 0]); P[234] = [0, 50, 0]; P[454] = [100, 50, 0]; P[10] = [50, 0, 0]; P[152] = [50, 100, 0]; P[1] = [50 + yaw * 100, pitch * 100, 0];
        var h = headFromLandmarks(P); Head.vt = (Head.vt || performance.now()) + dtMs; headSample(h.yaw, h.pitch, Head.vt);
      },
      fb: function () { return fbState; },
      streams: function () { return streams.map(function (s) { return s.getTracks().map(function (t) { return t.readyState; }); }); }
    };
  }
  document.addEventListener("DOMContentLoaded", init); if (document.readyState !== "loading") init();
})();
