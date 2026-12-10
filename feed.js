/* feed.html — "Feed Paarvai": Snapchat-style wireframe feed to compare where people look.
 *   Layout A: 2 squares stacked (left) + 1 tall rectangle with a mini game (right)
 *   Layout B: 2 squares side by side (top row) + 1 wide rectangle with the mini game (next row)
 * Each viewer sees both layouts (random order, ~20 s each), answers YES/NO questions by nod / shake / tap,
 * and gets an A-vs-B comparison. Attention = WebGazer gaze (opt-in, quick 5-dot calibration or skip) or taps (fallback).
 * Only tile-relative x/y (0-100) points and counts go to GA4 via the unchanged track() wrapper. No video, no names. */
(function () {
  "use strict";
  var WG_URL = "https://cdn.jsdelivr.net/npm/webgazer@3.5.3/dist/webgazer.min.js";
  var WG_SRI = "sha384-J6eTDI/JV+IeuNBZptdW0lZGD/tyhytzwnEz740QtNouICJUNL0hbiUiZIOHrXYC";
  var MP_PATH = "https://cdn.jsdelivr.net/npm/@mediapipe/face_mesh@0.4.1633559619";   // WebGazer's default ./mediapipe path does not exist on GitHub Pages
  var TEST = /[?&]test=1\b/.test(location.search);
  function qnum(name, def) { if (!TEST) return def; var m = location.search.match(new RegExp("[?&]" + name + "=(\\d+)")); return m ? +m[1] : def; }
  var LAYOUT_S = qnum("layout_s", 20), Q_S = qnum("q_s", 12);       // test-only overrides
  var SAMPLE_MS = 125, BATCH_N = 25, DOTS = 5, NO_FACE_MS = 9000;
  var TILES = ["game", "s1", "s2"], TCOL = { game: "0,191,165", s1: "255,64,129", s2: "124,77,255" };
  var QUESTIONS = [
    { id: "notice_ad", en: "Did you notice the ad?", ta: "Ad ah paathingala?" },
    { id: "easier_game", en: "Was the game easier in this layout?", ta: "Indha layout la game easy ah irundhucha?" }
  ];
  // head gesture tuning (ratios of face size, so they do not depend on camera distance)
  var WIN_MS = 1300, THR_YAW = 0.035, THR_PITCH = 0.035, DOMINANCE = 1.5, ARM_MS = 500, COOLDOWN_MS = 1500;

  var $ = function (id) { return document.getElementById(id); };
  function ev(name, props) { try { if (typeof window.track === "function") window.track(name, Object.assign({ page: "feed" }, props || {})); } catch (e) {} }
  function phase(p) { document.body.setAttribute("data-phase", p); }
  function msg(t, ok) { var m = $("msg"); m.textContent = t || ""; m.className = "msg" + (ok ? " ok" : ""); }
  function pct(a, b) { return b > 0 ? Math.round(100 * a / b) : 0; }

  var S = null, streams = [], cameraOn = false;
  (function wrapGUM() {
    try { var md = navigator.mediaDevices; if (md && md.getUserMedia) { var o = md.getUserMedia.bind(md);
      md.getUserMedia = function (c) { return o(c).then(function (s) { streams.push(s); return s; }); }; } } catch (e) {}
  })();

  // ================= camera / WebGazer =================
  function loadWebGazer() {
    return new Promise(function (res, rej) {
      if (window.webgazer) return res();
      var s = document.createElement("script"); s.src = WG_URL; s.integrity = WG_SRI; s.crossOrigin = "anonymous"; s.async = true;
      s.onload = function () { res(); }; s.onerror = function () { rej(new Error("webgazer_load_failed")); };
      document.head.appendChild(s);
    });
  }
  var posTimer = null, lastPos = null;
  function stopCamera() {
    clearInterval(posTimer); posTimer = null; lastPos = null; Head.enabled = false;
    try { if (window.webgazer) { try { webgazer.clearGazeListener(); } catch (e) {} try { webgazer.pause(); } catch (e) {} try { webgazer.end(); } catch (e) {} } } catch (e) {}
    streams.forEach(function (s) { try { s.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {} }); streams = [];
    ["webgazerVideoContainer", "webgazerGazeDot", "webgazerFaceOverlay", "webgazerFaceFeedbackBox"].forEach(function (id) { var n = $(id); if (n && n.parentNode) n.parentNode.removeChild(n); });
    cameraOn = false; document.body.classList.remove("camon");
  }
  function errKind(e) { return String((e && (e.name || e.message)) || "error").slice(0, 40); }

  // ================= head gestures: nod = YES, shake = NO =================
  var Head = { buf: [], enabled: false, armedAt: 0, cooldownUntil: 0, vt: 0, seen: false, onAnswer: null };
  function headFromLandmarks(P) {       // 468-point MediaPipe face mesh: 1 nose tip, 10 forehead, 152 chin, 234/454 cheeks
    var n = P && P[1], l = P && P[234], r = P && P[454], top = P && P[10], ch = P && P[152];
    if (!n || !l || !r || !top || !ch) return null;
    var fw = Math.hypot(r[0] - l[0], r[1] - l[1]), fh = Math.hypot(ch[0] - top[0], ch[1] - top[1]);
    if (fw < 10 || fh < 10) return null;
    return { yaw: (n[0] - (l[0] + r[0]) / 2) / fw, pitch: (n[1] - top[1]) / fh };
  }
  function reversals(vals, thr) {       // zig-zag: count direction changes whose swing is >= thr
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
  function setRing(id, p) { var c = $(id); if (c) c.style.strokeDashoffset = String(175.93 * (1 - Math.max(0, Math.min(1, p)))); }
  function rings(pitchP, yawP) {
    setRing("ringYes", pitchP); setRing("ringNo", yawP);
    var o = document.querySelectorAll(".opt"); if (o[0]) o[0].classList.toggle("nodding", pitchP > 0); if (o[1]) o[1].classList.toggle("shaking", yawP > 0);
  }
  function headSample(yaw, pitch, t) {
    Head.seen = true; Head.buf.push({ t: t, yaw: yaw, pitch: pitch });
    while (Head.buf.length && Head.buf[0].t < t - 4000) Head.buf.shift();
    if (!Head.enabled || t < Head.armedAt || t < Head.cooldownUntil) { rings(0, 0); return; }
    var win = Head.buf.filter(function (s) { return s.t >= t - WIN_MS; });
    if (win.length < 6) return;
    var older = Head.buf.filter(function (s) { return s.t < t - WIN_MS; });          // neutral baseline = median of the older samples
    var base = older.length >= 3 ? { yaw: median(older.map(function (s) { return s.yaw; })), pitch: median(older.map(function (s) { return s.pitch; })) } : { yaw: win[0].yaw, pitch: win[0].pitch };
    function axis(k, thr) {
      var v = win.map(function (s) { return s[k] - base[k]; }), mx = Math.max.apply(null, v), mn = Math.min.apply(null, v);
      return { rev: reversals(v, thr), pp: mx - mn, thr: thr };
    }
    var y = axis("yaw", THR_YAW), p = axis("pitch", THR_PITCH);
    function prog(a) { return a.rev >= 2 ? 1 : a.rev === 1 ? 0.66 : a.pp >= a.thr ? 0.33 : 0; }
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

  // ================= mini game (self-contained, new code) =================
  var G = { items: [], score: 0, lives: 3, running: false, last: 0, acc: 0, over: false, raf: 0 };
  function gHud() { $("gScore").textContent = "🥭 " + G.score; $("gLives").textContent = "❤️".repeat(Math.max(0, G.lives)) + "🤍".repeat(Math.max(0, 3 - G.lives)); }
  function gSpawn() {
    var f = $("gField"), r = Math.random(), kind = r < 0.1 ? "gold" : r < 0.28 ? "chilli" : "mango", el = document.createElement("div");
    el.className = "gitem"; el.textContent = kind === "chilli" ? "🌶️" : "🥭"; if (kind === "gold") el.style.filter = "drop-shadow(0 0 6px gold) saturate(1.7)";
    var it = { el: el, kind: kind, fx: Math.random(), fy: -0.12, v: 95 + Math.random() * 70 };
    el.addEventListener("pointerdown", function (e) { e.preventDefault(); gHit(it); });
    f.appendChild(el); G.items.push(it);
  }
  function gHit(it) {
    if (!G.running || G.over || G.items.indexOf(it) < 0) return;
    if (it.kind === "chilli") { G.lives--; if (navigator.vibrate) { try { navigator.vibrate(40); } catch (e) {} } } else G.score += it.kind === "gold" ? 3 : 1;
    it.el.remove(); G.items.splice(G.items.indexOf(it), 1); gHud();
    if (G.lives <= 0) { G.over = true; $("gOver").hidden = false; }
  }
  function gClear() { G.items.forEach(function (i) { i.el.remove(); }); G.items = []; }
  function gReset() { gClear(); G.score = 0; G.lives = 3; G.over = false; $("gOver").hidden = true; gHud(); }
  function gLoop(ts) {
    if (!G.running) return;
    var dt = G.last ? Math.min(0.05, (ts - G.last) / 1000) : 0; G.last = ts;
    if (!G.over) {
      G.acc += dt; while (G.acc > 0.7) { G.acc -= 0.7; gSpawn(); }
      var f = $("gField"), W = f.clientWidth, H = f.clientHeight || 1;
      for (var i = G.items.length - 1; i >= 0; i--) {
        var it = G.items[i]; it.fy += it.v * dt / H;
        it.el.style.transform = "translate(" + (it.fx * Math.max(0, W - 44)).toFixed(1) + "px," + (it.fy * H).toFixed(1) + "px)";
        if (it.fy > 1.05) { it.el.remove(); G.items.splice(i, 1); }
      }
    }
    G.raf = requestAnimationFrame(gLoop);
  }
  function gRun(on) { if (on && !G.running) { G.running = true; G.last = 0; G.raf = requestAnimationFrame(gLoop); } else if (!on) { G.running = false; cancelAnimationFrame(G.raf); } }

  // ================= heatmap + hit-testing =================
  var feed, heat, hctx, FW = 0, FH = 0, dpr = 1;
  function tileRect(t) { var e = $(t === "game" ? "tGame" : t === "s1" ? "tS1" : "tS2"), r = e.getBoundingClientRect(), f = feed.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height, fx: (r.left - f.left) / f.width, fy: (r.top - f.top) / f.height, fw: r.width / f.width, fh: r.height / f.height }; }
  function sizeHeat() {
    var r = feed.getBoundingClientRect(); dpr = Math.min(window.devicePixelRatio || 1, 2); FW = Math.max(1, Math.round(r.width)); FH = Math.max(1, Math.round(r.height));
    heat.width = FW * dpr; heat.height = FH * dpr; hctx = heat.getContext("2d"); hctx.setTransform(dpr, 0, 0, dpr, 0, 0); redrawHeat();
  }
  function blob(ctx, x, y, R, tile) {
    var c = TCOL[tile], g = ctx.createRadialGradient(x, y, 0, x, y, R); g.addColorStop(0, "rgba(" + c + ",.38)"); g.addColorStop(1, "rgba(" + c + ",0)");
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, R, 0, 6.2832); ctx.fill();
  }
  function redrawHeat() {
    if (!hctx) return; hctx.clearRect(0, 0, FW, FH);
    if (!S || !S.cur) return;
    var rc = {}; TILES.forEach(function (t) { rc[t] = tileRect(t); });
    S.cur.pts.forEach(function (p) { var r = rc[p.tile]; blob(hctx, (r.fx + p.tx * r.fw) * FW, (r.fy + p.ty * r.fh) * FH, Math.max(22, FW * 0.08), p.tile); });
  }

  // ================= attention data =================
  function newLayoutRec(layout, seq) {
    return { layout: layout, seq: seq, src: S.mode === "gaze" ? "gaze" : "tap", pts: [], counts: { game: 0, s1: 0, s2: 0, off: 0 }, n: 0,
             batch: { game: [], s1: [], s2: [] }, batchI: { game: 0, s1: 0, s2: 0 }, t0: Date.now(), dur: 0, rects: null };
  }
  function flushTile(tile, force) {
    var c = S.cur, b = c.batch[tile]; if (!b.length || (!force && b.length < BATCH_N)) return;
    ev("feed_tile_attention", { layout: c.layout, tile: tile, source: c.src, i: c.batchI[tile]++, n: b.length, t0_s: Math.round((b[0][2] - c.t0) / 100) / 10,
      xs: b.map(function (p) { return p[0]; }).join(","), ys: b.map(function (p) { return p[1]; }).join(",") });
    c.batch[tile] = [];
  }
  function updateHud() {
    var c = S.cur, on = c.counts.game + c.counts.s1 + c.counts.s2, tot = on + c.counts.off;
    [["Game", "game"], ["S1", "s1"], ["S2", "s2"]].forEach(function (x) { var p = pct(c.counts[x[1]], on); $("p" + x[0]).textContent = p + "%"; $("b" + x[0]).style.width = p + "%"; });
    $("srcText").textContent = "source: " + c.src + " · layout " + c.layout; $("nText").textContent = tot + " pts"; $("offText").textContent = "veliya " + pct(c.counts.off, tot) + "%";
  }
  function addPoint(cx, cy) {            // viewport px -> tile-relative 0..1
    if (!S || !S.tracking || !S.cur) return;
    var c = S.cur, hit = null, i, r;
    c.n++;
    for (i = 0; i < TILES.length; i++) { r = tileRect(TILES[i]); if (cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h) { hit = { t: TILES[i], r: r }; break; } }
    if (!hit) { c.counts.off++; updateHud(); return; }
    var tx = (cx - hit.r.x) / hit.r.w, ty = (cy - hit.r.y) / hit.r.h;
    c.counts[hit.t]++; c.pts.push({ tile: hit.t, tx: tx, ty: ty });
    c.batch[hit.t].push([Math.round(tx * 100), Math.round(ty * 100), Date.now()]);
    if (hctx) blob(hctx, (hit.r.fx + tx * hit.r.fw) * FW, (hit.r.fy + ty * hit.r.fh) * FH, Math.max(22, FW * 0.08), hit.t);
    updateHud(); flushTile(hit.t, false);
  }
  function onGaze(d) {
    if (!S || !S.tracking || S.mode !== "gaze" || !d) return;
    var now = performance.now(); if (now - S.lastSample < SAMPLE_MS) return; S.lastSample = now; addPoint(d.x, d.y);
  }

  // ================= session flow =================
  function setLayout(L) {
    var f = feed; f.classList.add("switching");
    setTimeout(function () { f.setAttribute("data-layout", L); document.body.setAttribute("data-layout", L); f.classList.remove("switching"); sizeHeat(); }, 120);
  }
  function startSession(mode) {
    var order = Math.random() < 0.5 ? ["A", "B"] : ["B", "A"]; var o = TEST && location.search.match(/[?&]order=(AB|BA)/); if (o) order = o[1].split("");
    S = { mode: mode, order: order, idx: -1, cur: null, done: [], answers: {}, tracking: false, lastSample: 0, timer: null, noFace: null, q: null, phase: "layout", calTaps: 0, calSec: 0, t0: Date.now() };
    phase("play"); $("consent").hidden = true; $("result").hidden = true; $("calib").hidden = true; $("play").hidden = false;
    document.body.classList.toggle("tapmode", mode === "tap"); document.body.classList.toggle("camon", mode === "gaze" && cameraOn);
    gReset(); sizeHeat(); learnNote(mode === "gaze");
    ev("feed_session_start", { source: mode === "gaze" ? "gaze" : "tap", order: order.join(""), layout_s: LAYOUT_S, vw: Math.round(innerWidth / 10) * 10, vh: Math.round(innerHeight / 10) * 10 });
    nextStep();
  }
  function nextStep() {                  // layout1 -> q1 -> layout2 -> q2 -> result
    S.idx++;
    if (S.idx >= 2) return finishSession("completed");
    startLayout(S.order[S.idx], S.idx + 1);
  }
  function startLayout(L, seq) {
    S.phase = "layout"; S.cur = newLayoutRec(L, seq); $("qcard").hidden = true; setLayout(L);
    document.body.setAttribute("data-layout", L);
    var left = LAYOUT_S; $("timer").textContent = left + "s"; $("btnNext").hidden = false; updateHud();
    S.tracking = true; S.cur.t0 = Date.now(); gRun(true);
    clearInterval(S.timer);
    S.timer = setInterval(function () {
      left = Math.max(0, LAYOUT_S - Math.round((Date.now() - S.cur.t0) / 1000)); $("timer").textContent = left + "s";
      TILES.forEach(function (t) { var b = S.cur.batch[t]; if (b.length && Date.now() - b[b.length - 1][2] > 4000) flushTile(t, true); });
      if (left <= 0) endLayout("timeout");
    }, 250);
    clearTimeout(S.noFace);
    if (S.mode === "gaze" && seq === 1) S.noFace = setTimeout(function () { if (S && S.phase === "layout" && S.mode === "gaze" && S.cur.n === 0 && !Head.seen) switchToTap("no_face_found", true); }, NO_FACE_MS);
  }
  function endLayout(reason) {
    if (!S || S.phase !== "layout") return;
    var c = S.cur; S.tracking = false; clearInterval(S.timer); clearTimeout(S.noFace); gRun(false);
    TILES.forEach(function (t) { flushTile(t, true); });
    c.dur = Math.round((Date.now() - c.t0) / 100) / 10; c.rects = {}; TILES.forEach(function (t) { c.rects[t] = tileRect(t); }); c.fw = feed.getBoundingClientRect(); S.done.push(c);
    var on = c.counts.game + c.counts.s1 + c.counts.s2;
    ev("feed_layout_view", { layout: c.layout, seq: c.seq, source: c.src, reason: reason, dur_s: c.dur, n: c.n, game_n: c.counts.game, s1_n: c.counts.s1, s2_n: c.counts.s2, off_n: c.counts.off,
      game_pct: pct(c.counts.game, on), s1_pct: pct(c.counts.s1, on), s2_pct: pct(c.counts.s2, on), score: G.score });
    ask(QUESTIONS[c.seq - 1]);
  }
  // ---- YES / NO question (tap buttons, or nod / shake when the camera is on)
  function ask(q) {
    S.phase = "question"; S.q = { def: q, t0: Date.now(), answered: false };
    $("qEn").textContent = q.en; $("qTa").textContent = q.ta; $("btnYes").disabled = false; $("btnNo").disabled = false;
    $("btnYes").classList.remove("chosen"); $("btnNo").classList.remove("chosen"); rings(0, 0);
    $("qHint").textContent = (cameraOn && S.mode === "gaze") ? "Thalai aattunga: nod ↕ = YES · shake ↔ = NO (illa button tap pannunga)" : "YES / NO button tap pannunga";
    $("qcard").hidden = false; $("btnNext").hidden = true; $("timer").textContent = Q_S + "s";
    Head.buf = []; Head.vt = 0; Head.armedAt = performance.now() + ARM_MS; Head.cooldownUntil = 0; Head.enabled = cameraOn && S.mode === "gaze"; Head.onAnswer = function (a, m) { answer(a, m); };
    var left = Q_S; clearInterval(S.timer);
    S.timer = setInterval(function () { left--; $("timer").textContent = Math.max(0, left) + "s"; if (left <= 0) answer("none", "timeout"); }, 1000);
  }
  function answer(ans, method) {
    if (!S || S.phase !== "question" || !S.q || S.q.answered) return;
    S.q.answered = true; clearInterval(S.timer); Head.enabled = false;
    var id = S.q.def.id; S.answers[id] = { a: ans, m: method };
    $("btnYes").disabled = true; $("btnNo").disabled = true; if (ans === "yes") $("btnYes").classList.add("chosen"); if (ans === "no") $("btnNo").classList.add("chosen");
    ev("feed_answer", { question_id: id, answer: ans, method: method, latency_ms: Date.now() - S.q.t0, layout: S.cur ? S.cur.layout : "", source: S.mode === "gaze" ? "gaze" : "tap" });
    setTimeout(function () { if (!S) return; $("qcard").hidden = true; rings(0, 0); nextStep(); }, 800);
  }
  function switchToTap(reason) {
    ev("feed_fallback", { from: "gaze", to: "tap", reason: String(reason).slice(0, 40) });
    stopCamera(); S.mode = "tap"; if (S.cur) S.cur.src = "tap"; document.body.classList.add("tapmode");
    toast("Gaze work aagala (" + reason + ") — tap mode ku maaritom 👆"); if (S.cur) updateHud();
  }
  function toast(t) { var n = document.createElement("div"); n.className = "toast"; n.setAttribute("role", "status"); n.textContent = t;
    n.style.cssText = "position:fixed;left:50%;top:14px;transform:translateX(-50%);z-index:60;background:#111;color:#FFFC00;padding:8px 14px;border-radius:14px;font:600 13px system-ui;max-width:90vw;text-align:center";
    document.body.appendChild(n); setTimeout(function () { n.remove(); }, 3500); }
  function finishSession(reason) {
    if (!S || S.phase === "done") return;
    if (S.phase === "layout") { endLayoutQuiet(); }
    S.phase = "done"; S.tracking = false; clearInterval(S.timer); clearTimeout(S.noFace); gRun(false); stopCamera(); Head.enabled = false;
    $("qcard").hidden = true; phase("result");
    var ds = function (L) { return S.done.filter(function (d) { return d.layout === L; })[0]; }, A = ds("A"), B = ds("B");
    function pc(d, t) { if (!d) return 0; var on = d.counts.game + d.counts.s1 + d.counts.s2; return pct(d.counts[t], on); }
    var ad = S.answers.notice_ad || {}, ez = S.answers.easier_game || {};
    ev("feed_summary", { source: S.mode === "gaze" ? "gaze" : "tap", order: S.order.join(""), reason: reason, duration_s: Math.round((Date.now() - S.t0) / 100) / 10,
      a_n: A ? A.n : 0, a_game: pc(A, "game"), a_s1: pc(A, "s1"), a_s2: pc(A, "s2"), b_n: B ? B.n : 0, b_game: pc(B, "game"), b_s1: pc(B, "s1"), b_s2: pc(B, "s2"),
      ad_answer: ad.a || "none", ad_method: ad.m || "none", easier_answer: ez.a || "none", easier_method: ez.m || "none", score: G.score, cal_taps: S.calTaps });
    renderResult(A, B, pc);
  }
  function endLayoutQuiet() {
    var c = S.cur; if (!c) return; S.tracking = false; TILES.forEach(function (t) { flushTile(t, true); });
    c.dur = Math.round((Date.now() - c.t0) / 100) / 10; c.rects = {}; TILES.forEach(function (t) { c.rects[t] = tileRect(t); }); S.done.push(c);
  }
  function miniMap(canvas, d) {
    var W = 170, H = Math.round(170 * (d.fw ? d.fw.height / d.fw.width : 1)); canvas.width = W * 2; canvas.height = H * 2; var x = canvas.getContext("2d"); x.scale(2, 2);
    x.fillStyle = "#fff"; x.fillRect(0, 0, W, H); x.lineWidth = 1.5; x.strokeStyle = "#111"; x.font = "bold 9px system-ui"; x.fillStyle = "#555";
    TILES.forEach(function (t) { var r = d.rects[t], rx = r.fx * W, ry = r.fy * H, rw = r.fw * W, rh = r.fh * H; x.strokeRect(rx, ry, rw, rh); x.fillText(t === "game" ? "GAME" : t === "s1" ? "AD" : "STORY", rx + 4, ry + 11); });
    d.pts.forEach(function (p) { var r = d.rects[p.tile]; blob(x, (r.fx + p.tx * r.fw) * W, (r.fy + p.ty * r.fh) * H, 16, p.tile); });
  }
  function renderResult(A, B, pc) {
    var cmp = $("cmp"); cmp.textContent = "";
    [A, B].forEach(function (d, i) {
      var L = i ? "B" : "A", box = document.createElement("div"); box.className = "cmpc";
      var h = document.createElement("h3"); h.textContent = "Layout " + L + (d ? " (" + (d.seq === 1 ? "1st" : "2nd") + ")" : ""); box.appendChild(h);
      if (d && d.rects) { var cv = document.createElement("canvas"); box.appendChild(cv); miniMap(cv, d); }
      var nums = document.createElement("div"); nums.className = "nums";
      nums.textContent = d ? "🎮 game " + pc(d, "game") + "% · 🟥 square1 " + pc(d, "s1") + "% · 🟪 square2 " + pc(d, "s2") + "% · " + d.n + " pts (" + d.src + ")" : "paakala";
      box.appendChild(nums); cmp.appendChild(box);
    });
    var t = "";
    if (A && B) {
      var ga = pc(A, "game"), gb = pc(B, "game"), sa = pc(A, "s1"), sb = pc(B, "s1");
      t = "Game tile attention: A " + ga + "% vs B " + gb + "% → " + (ga === gb ? "rendum same" : (ga > gb ? "Layout A" : "Layout B") + " la game ku adhigam paathinga") + ". Ad square: A " + sa + "% vs B " + sb + "%.";
    } else t = "Rendu layout um paakala — marupadi try pannunga.";
    $("resultText").textContent = t;
    var ad = S.answers.notice_ad, ez = S.answers.easier_game, adG = S.done.reduce(function (m, d) { var on = d.counts.game + d.counts.s1 + d.counts.s2; return Math.max(m, pct(d.counts.s1, on)); }, 0);
    function nm(a) { return a ? (a.a === "none" ? "answer illa" : a.a.toUpperCase() + " (" + a.m + ")") : "answer illa"; }
    $("answerText").textContent = "Ad paathingala? " + nm(ad) + " · gaze/tap la ad square max " + adG + "%. Game easy ah? " + nm(ez) + ". Camera ippo off 📴 — video store aagala.";
    $("result").hidden = false; $("play").hidden = true; document.body.classList.remove("camon");
  }

  // ================= quick calibration: 5 dots (4 corners + centre), 1 tap each; Skip = start now, keep learning from taps =================
  var CAL_POS = [[14, 15], [86, 15], [14, 85], [86, 85], [50, 50]];
  function wgDataLen() { try { var d = webgazer.getRegression()[0].getData(); var c = d && d.screenXClicksArray, m = d && d.screenXTrailArray; return (c ? c.length : 0) + (m ? m.length : 0); } catch (e) { return -1; } }
  function learnNote(on) {
    var n = $("learnNote");
    if (!n) { n = document.createElement("p"); n.id = "learnNote"; n.className = "learn-note"; var m = document.querySelector("#play .meter"); m.insertBefore(n, m.firstChild); }
    n.textContent = "💡 Game-la tap panna panna accuracy improve aagum"; n.hidden = !on;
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
      // WebGazer's click + mousemove training listeners (added by begin()) are left on, so in-game taps keep training it
      ev("feed_calibrated", { source: "gaze", method: method, taps: taps, dots: DOTS, duration_s: sec });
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
    ev("feed_consent", { choice: "camera" });
    $("btnEnable").disabled = true; $("btnTap").disabled = true; msg("Camera permission ketkudhu… Allow pannunga 📷", true);
    function fallback(reason) { ev("feed_fallback", { from: "gaze", to: "tap", reason: reason }); stopCamera(); msg(reason === "denied" || reason === "unavailable" ? "Camera kidaikala (" + reason + ") — tap mode ku maaritom 👆" : "Gaze work aagala (" + reason + ") — tap mode ku maaritom 👆"); setTimeout(function () { msg(""); startSession("tap"); }, 1200); }
    if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return fallback("unavailable");
    loadWebGazer().then(function () {
      try {
        webgazer.params.faceMeshSolutionPath = MP_PATH; webgazer.params.saveDataAcrossSessions = false;
        webgazer.showVideoPreview(false).showPredictionPoints(false).showFaceOverlay(false).showFaceFeedbackBox(false);
        webgazer.setGazeListener(function (d) { onGaze(d); });
      } catch (e) {}
      return webgazer.begin(function () {});
    }).then(function () {
      cameraOn = true; document.body.classList.add("camon"); msg("");
      try { webgazer.showVideoPreview(false).showFaceOverlay(false).showFaceFeedbackBox(false).showPredictionPoints(false); } catch (e) {}
      posTimer = setInterval(pollPositions, 33); calibrate();
    }).catch(function (e) {
      if (window.console && console.warn) console.warn("feed: camera/webgazer failed:", errKind(e));
      var k = errKind(e); fallback(/NotAllowed|Permission|Security/i.test(k) ? "denied" : /webgazer_load/.test(k) ? "cdn_blocked" : /NotFound|NotSupported|Overconstrained|NotReadable/i.test(k) ? "unavailable" : "camera_error");
    });
  }

  // ================= wiring =================
  function init() {
    if (init.done) return; init.done = true;
    feed = $("feed"); heat = $("heat"); sizeHeat(); window.addEventListener("resize", function () { sizeHeat(); });
    $("btnEnable").onclick = enableCamera;
    $("btnTap").onclick = function () { ev("feed_consent", { choice: "tap" }); startSession("tap"); };
    $("btnNext").onclick = function () { endLayout("skipped"); };
    $("btnStop").onclick = function () { finishSession("stopped"); };
    $("btnAgain").onclick = function () { stopCamera(); location.reload(); };
    $("btnYes").onclick = function () { answer("yes", "tap"); };
    $("btnNo").onclick = function () { answer("no", "tap"); };
    $("chkHeat").onchange = function () { document.body.classList.toggle("noheat", !$("chkHeat").checked); };
    $("gOver").addEventListener("pointerdown", function () { gReset(); });
    // tap mode: taps are the attention signal. Squares are blurred until tapped ("peek"), the game tile is always sharp.
    feed.addEventListener("pointerdown", function (e) {
      if (!S || !S.tracking || S.mode !== "tap") return;
      var tile = e.target.closest ? e.target.closest(".tile") : null;
      if (tile && tile.classList.contains("sq")) { tile.classList.add("peek"); setTimeout(function () { tile.classList.remove("peek"); }, 2500); }
      addPoint(e.clientX, e.clientY);
    });
    function leaving() { if (S && S.phase !== "done") finishSession("page_hidden"); stopCamera(); }
    document.addEventListener("visibilitychange", function () { if (document.hidden) leaving(); });
    window.addEventListener("pagehide", leaving);
    if (TEST) window.FeedTest = {
      state: function () { return S && { mode: S.mode, phase: S.phase, order: S.order, layout: S.cur && S.cur.layout, seq: S.cur && S.cur.seq, counts: S.cur && S.cur.counts, n: S.cur && S.cur.n, answers: S.answers, score: G.score, lives: G.lives, tracking: S.tracking, headEnabled: Head.enabled, done: S.done.length }; },
      gaze: function (x, y) { if (S && S.tracking && S.mode === "gaze") addPoint(x, y); },
      headFeed: function (yaw, pitch, dtMs) { Head.vt = (Head.vt || performance.now() + ARM_MS + 200) + dtMs; headSample(yaw, pitch, Head.vt); },
      landmarks: function (P, dtMs) { var h = headFromLandmarks(P); if (!h) return null; this.headFeed(h.yaw, h.pitch, dtMs || 33); return h; },
      tileRects: function () { var o = {}; TILES.forEach(function (t) { o[t] = tileRect(t); }); return o; },
      game: function () { return { items: G.items.length, score: G.score, lives: G.lives, over: G.over, running: G.running }; },
      streams: function () { return streams.map(function (s) { return s.getTracks().map(function (t) { return t.readyState; }); }); },
      cal: function () { return S && { method: S.calMethod, taps: S.calTaps, sec: S.calSec, cameraOn: cameraOn }; },
      wgData: function () { return wgDataLen(); }
    };
  }
  document.addEventListener("DOMContentLoaded", init); if (document.readyState !== "loading") init();
})();
