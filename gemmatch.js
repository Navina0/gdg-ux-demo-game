/* Gem Match — Ad Zone edition. Frontend-observability demo (DevFest Coimbatore, "The Backend Is Green. Your Users Are Not").
 * Ad slot sits in a low-gaze peripheral band (Layout A: bottom strip, Layout B: top strip). Gaze: MediaPipe FaceLandmarker (CDN),
 * head pose + iris offset vs a silent baseline -> 5 coarse regions. No calibration. No video stored or sent.
 * Firestore: NEW collection gemmatch_sessions (one doc per round). */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var TEST = /[?&]test=1\b/.test(location.search);
  var qL = (new URLSearchParams(location.search).get("layout") || "").toUpperCase();
  var LAYOUT = qL === "A" || qL === "B" ? qL : (Math.random() < 0.5 ? "A" : "B");
  var AD_REGION = LAYOUT === "A" ? "bottom" : "top";
  document.body.setAttribute("data-layout", LAYOUT); $("layPill").textContent = LAYOUT;
  var GC = 7, GR = 8, CELL = 48, W = 9 * CELL, H = 14 * CELL, OX = CELL, OY = 3 * CELL;
  var ROUND_MS = 70000, SWAP_MS = 140, CLEAR_MS = 170, FALL_MS_PER_ROW = 55, SIDE_LIFE = 3600;
  var VISION = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14";
  var MODEL = "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";
  var FB_VER = "10.12.2";
  var REGIONS = ["top", "bottom", "left", "right", "center"];
  var LABELS = LAYOUT === "A"
    ? { top: "Top · score shelf", bottom: "Bottom · ad zone", left: "Left · sparkles", right: "Right · sparkles", center: "Centre · gem board" }
    : { top: "Top · ad zone", bottom: "Bottom · tray", left: "Left · sparkles", right: "Right · sparkles", center: "Centre · gem board" };
  var GEMS = [
    { a: "#ff9aa9", b: "#b02f48", n: 0 }, { a: "#9cc0ff", b: "#2c55b8", n: 4 }, { a: "#8ff0c4", b: "#1d7a58", n: 6 },
    { a: "#d7b6ff", b: "#6a3db3", n: 3 }, { a: "#fff0c2", b: "#c49a45", n: 5 }, { a: "#ffffff", b: "#a9a296", n: 8 }
  ];
  function ev(n, p) { try { if (window.track) window.track(n, Object.assign({ layout: LAYOUT }, p || {})); } catch (e) {} }
  function zeroMap(keys) { var o = {}; keys.forEach(function (k) { o[k] = 0; }); return o; }
  var GRIDKEYS = []; for (var r0 = 0; r0 < 3; r0++) for (var c0 = 0; c0 < 3; c0++) GRIDKEYS.push("r" + r0 + "c" + c0);
  var SIDEKEYS = ["collected_left", "collected_right", "missed_left", "missed_right"];

  var S, mode = "touch", phase = "consent", paused = false;
  var cv = $("cv"), ctx = cv.getContext("2d");

  /* ------------------------------ board ------------------------------ */
  function rc() { return Math.floor(Math.random() * GEMS.length); }
  function gem(c, dy) { return { c: c, dy: dy || 0, pop: 0 }; }
  function freshGrid() {
    var g = [];
    for (var r = 0; r < GR; r++) { g.push([]); for (var c = 0; c < GC; c++) {
      var k, t = 0; do { k = rc(); t++; } while (t < 20 && ((c >= 2 && g[r][c - 1].c === k && g[r][c - 2].c === k) || (r >= 2 && g[r - 1][c].c === k && g[r - 2][c].c === k)));
      g[r].push(gem(k, GR));
    } }
    return g;
  }
  function findMatches(g) {
    var m = {}, r, c, run;
    for (r = 0; r < GR; r++) { run = 1; for (c = 1; c <= GC; c++) { if (c < GC && g[r][c] && g[r][c - 1] && g[r][c].c === g[r][c - 1].c) run++; else { if (run >= 3) for (var k = c - run; k < c; k++) m[r + "," + k] = 1; run = 1; } } }
    for (c = 0; c < GC; c++) { run = 1; for (r = 1; r <= GR; r++) { if (r < GR && g[r][c] && g[r - 1][c] && g[r][c].c === g[r - 1][c].c) run++; else { if (run >= 3) for (var k2 = r - run; k2 < r; k2++) m[k2 + "," + c] = 1; run = 1; } } }
    return Object.keys(m).map(function (s) { var p = s.split(","); return [+p[0], +p[1]]; });
  }
  function swapIn(g, a, b) { var t = g[a[0]][a[1]]; g[a[0]][a[1]] = g[b[0]][b[1]]; g[b[0]][b[1]] = t; }
  function hasMoves(g) {
    for (var r = 0; r < GR; r++) for (var c = 0; c < GC; c++) {
      var ns = [[r, c + 1], [r + 1, c]];
      for (var i = 0; i < 2; i++) { var n = ns[i]; if (n[0] >= GR || n[1] >= GC) continue; swapIn(g, [r, c], n); var ok = findMatches(g).length > 0; swapIn(g, [r, c], n); if (ok) return true; }
    }
    return false;
  }

  function newRound() {
    return { grid: freshGrid(), state: "fall", swap: null, clearT: 0, cascade: 0, moveCleared: 0, sel: null,
      elapsed: 0, score: 0, combo: 0, maxCombo: 0, matches: 0, moves: 0, side: [], sideAt: 3000, sideFlip: Math.random() < 0.5 ? 0 : 1,
      sideCounts: zeroMap(SIDEKEYS), fx: [], gaze: zeroMap(REGIONS), gazeBatch: zeroMap(REGIONS), gazeN: 0, noFace: 0,
      tapsGrid: zeroMap(GRIDKEYS), tapsZone: zeroMap(REGIONS), batchAt: 10000, ended: false,
      ad: { viewed: false, method: "none", runStart: null, gazeMs: 0, lastAdSampleAt: null, taps: 0 } };
  }
  S = newRound();

  function vib(p) { try { if (navigator.vibrate) navigator.vibrate(p); } catch (e) {} }
  function floatText(t, x, y, col) { S.fx.push({ t: t, x: x, y: y, c: col || "#f3dfae", born: S.elapsed }); }
  function mult() { return 1 + Math.min(3, Math.floor(S.combo / 2)); }

  function trySwap(a, b) {
    if (S.state !== "idle" || (phase !== "play")) return false;
    if (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) !== 1 || b[0] < 0 || b[1] < 0 || b[0] >= GR || b[1] >= GC) return false;
    S.swap = { a: a, b: b, t: 0, revert: false }; S.state = "swap"; S.sel = null; S.moves++; return true;
  }
  function startClear(list) {
    list.forEach(function (p) { S.grid[p[0]][p[1]].pop = 1; });
    S.clearList = list; S.clearT = 0; S.state = "clear"; S.cascade++;
    var pts = list.length * 10 * S.cascade * mult(); S.score += pts; S.moveCleared += list.length;
    var cx = 0, cy = 0; list.forEach(function (p) { cx += p[1]; cy += p[0]; }); floatText("+" + pts, cx / list.length, cy / list.length);
    vib(S.cascade > 1 ? [20, 30, 20] : 18);
  }
  function collapse() {
    S.clearList.forEach(function (p) { S.grid[p[0]][p[1]] = null; });
    for (var c = 0; c < GC; c++) {
      var w = GR - 1;
      for (var r = GR - 1; r >= 0; r--) { var gm = S.grid[r][c]; if (gm) { if (w !== r) { S.grid[w][c] = gm; S.grid[r][c] = null; gm.dy += (w - r); } w--; } }
      var n = w + 1; for (var r2 = w; r2 >= 0; r2--) S.grid[r2][c] = gem(rc(), n);
    }
    S.clearList = null; S.state = "fall";
  }
  function settle() {   // called when everything has landed
    var m = findMatches(S.grid);
    if (m.length) { startClear(m); return; }
    if (S.cascade > 0) {   // a move finished
      S.combo++; S.maxCombo = Math.max(S.maxCombo, S.combo); S.matches++;
      ev("gemmatch_match", { gems: S.moveCleared, cascade: S.cascade, combo: S.combo, score: S.score });
      if (S.cascade > 1) floatText("Cascade ×" + S.cascade, 3, -1.6, "#d8b46a");
    }
    S.cascade = 0; S.moveCleared = 0; S.state = "idle";
    if (!hasMoves(S.grid)) { S.grid = freshGrid(); S.state = "fall"; floatText("Shuffle", 3, -1.6, "#9b937f"); }
    hud();
  }
  function spawnSide() {
    var side = S.sideFlip ? "right" : "left"; S.sideFlip = 1 - S.sideFlip;
    S.side.push({ side: side, row: 1 + Math.floor(Math.random() * (GR - 2)), born: S.elapsed });
  }
  function collectSide(i) {
    var it = S.side.splice(i, 1)[0]; S.sideCounts["collected_" + it.side]++;
    var pts = 25 * mult(); S.score += pts; floatText("✦ +" + pts, it.side === "left" ? -1 : GC, it.row, "#f3dfae"); vib(25);
    ev("gemmatch_item", { outcome: "collected", side: it.side, score: S.score }); hud();
  }
  function update(dt) {
    if (phase !== "play") return;
    dt = Math.min(dt, 100); S.elapsed += dt;
    var g = S.grid;
    if (S.state === "swap") {
      S.swap.t += dt;
      if (S.swap.t >= SWAP_MS) {
        if (S.swap.revert) { S.swap = null; S.state = "idle"; }
        else {
          swapIn(g, S.swap.a, S.swap.b); var m = findMatches(g);
          if (m.length) { S.swap = null; startClear(m); }
          else { swapIn(g, S.swap.a, S.swap.b); S.swap = { a: S.swap.a, b: S.swap.b, t: 0, revert: true }; S.combo = 0; vib(8); hud(); }
        }
      }
    } else if (S.state === "clear") {
      S.clearT += dt; if (S.clearT >= CLEAR_MS) collapse();
    }
    if (S.state === "fall") {
      var moving = false;
      for (var r = 0; r < GR; r++) for (var c = 0; c < GC; c++) { var gm = g[r][c]; if (gm && gm.dy > 0) { gm.dy = Math.max(0, gm.dy - dt / FALL_MS_PER_ROW); if (gm.dy > 0) moving = true; } }
      if (!moving) settle();
    }
    // side sparkles
    if (S.elapsed >= S.sideAt) { spawnSide(); S.sideAt = S.elapsed + 3800 + Math.random() * 1700; }
    for (var i = S.side.length - 1; i >= 0; i--) {
      var it = S.side[i];
      if (S.elapsed - it.born > SIDE_LIFE) { S.side.splice(i, 1); S.sideCounts["missed_" + it.side]++; ev("gemmatch_item", { outcome: "missed", side: it.side, score: S.score }); }
    }
    S.fx = S.fx.filter(function (f) { return S.elapsed - f.born < 1000; });
    if (S.elapsed >= S.batchAt) { S.batchAt += 10000; flushBatch(); }
    hudTime();
    if (S.elapsed >= ROUND_MS && !S.ended) endRound();
  }

  /* ------------------------------ HUD ------------------------------ */
  var lastT = -1;
  function hudTime() { var t = Math.max(0, Math.ceil((ROUND_MS - S.elapsed) / 1000)); if (t !== lastT) { lastT = t; $("timeChip").textContent = t; $("timeChip").classList.toggle("low", t <= 10); } }
  function hud() { $("scoreChip").textContent = S.score; $("comboChip").hidden = S.combo < 2; $("comboChip").textContent = "×" + mult() + " · " + S.combo; }

  /* ------------------------------ render ------------------------------ */
  function resize() { var r = cv.getBoundingClientRect(), d = Math.min(window.devicePixelRatio || 1, 2); cv.width = Math.round(r.width * d); cv.height = Math.round(r.height * d); ctx.setTransform(cv.width / W, 0, 0, cv.height / H, 0, 0); }
  function poly(x, y, rad, n, rot) {
    ctx.beginPath();
    if (!n) { ctx.arc(x, y, rad, 0, 7); return; }
    for (var i = 0; i < n; i++) { var a = rot + i * 2 * Math.PI / n; ctx[i ? "lineTo" : "moveTo"](x + Math.cos(a) * rad, y + Math.sin(a) * rad); }
    ctx.closePath();
  }
  function drawGem(k, x, y, s, alpha) {
    var G0 = GEMS[k], rad = CELL * 0.36 * s; ctx.save(); ctx.globalAlpha = alpha;
    var gr = ctx.createRadialGradient(x - rad * 0.35, y - rad * 0.45, rad * 0.1, x, y, rad * 1.1); gr.addColorStop(0, G0.a); gr.addColorStop(1, G0.b);
    ctx.shadowColor = G0.b; ctx.shadowBlur = 10; ctx.fillStyle = gr; poly(x, y, rad, G0.n, G0.n === 4 ? 0 : -Math.PI / 2); ctx.fill(); ctx.shadowBlur = 0;
    ctx.strokeStyle = "rgba(255,255,255,.35)"; ctx.lineWidth = 1.2; ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,.55)"; ctx.beginPath(); ctx.ellipse(x - rad * 0.3, y - rad * 0.38, rad * 0.28, rad * 0.13, -0.6, 0, 7); ctx.fill();
    ctx.restore();
  }
  function cellXY(r, c) { return { x: OX + c * CELL + CELL / 2, y: OY + r * CELL + CELL / 2 }; }
  function draw() {
    var x = ctx, t = performance.now() / 1000;
    var bg = x.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, "#0c0c10"); bg.addColorStop(1, "#08080a"); x.fillStyle = bg; x.fillRect(0, 0, W, H);
    // side gutters (periphery)
    [0, 8].forEach(function (cx) { var gg = x.createLinearGradient(cx * CELL, 0, (cx + 1) * CELL, 0), l = cx === 0;
      gg.addColorStop(l ? 0 : 1, "rgba(216,180,106,.10)"); gg.addColorStop(l ? 1 : 0, "rgba(216,180,106,0)"); x.fillStyle = gg; x.fillRect(cx * CELL, OY, CELL, GR * CELL); });
    // board plate
    x.save(); x.fillStyle = "rgba(255,255,255,.025)"; x.strokeStyle = "rgba(216,180,106,.28)"; x.lineWidth = 1.5; rr(OX - 6, OY - 6, GC * CELL + 12, GR * CELL + 12, 16); x.fill(); x.stroke(); x.restore();
    for (var r = 0; r < GR; r++) for (var c = 0; c < GC; c++) if ((r + c) % 2 === 0) { x.fillStyle = "rgba(255,255,255,.022)"; x.fillRect(OX + c * CELL, OY + r * CELL, CELL, CELL); }
    // shelves text
    x.textAlign = "center"; x.fillStyle = "rgba(216,180,106,.55)"; x.font = "600 11px Inter, sans-serif";
    x.fillText("MATCH 3 OR MORE", W / 2, OY - 26); x.fillStyle = "rgba(155,147,127,.7)"; x.fillText("swipe gems · tap ✦ sparkles at the edges", W / 2, OY + GR * CELL + 36);
    if (S.combo >= 2) { x.font = "600 28px 'Playfair Display', Georgia, serif"; x.fillStyle = "#f3dfae"; x.fillText("Combo ×" + mult(), W / 2, OY - 58); }
    // gems
    var g = S.grid, sw = S.swap, k = sw ? Math.min(1, sw.t / SWAP_MS) : 0; if (sw && sw.revert) k = 1 - k;
    for (r = 0; r < GR; r++) for (c = 0; c < GC; c++) {
      var gm = g[r][c]; if (!gm) continue; var p = cellXY(r, c); p.y -= gm.dy * CELL;
      if (sw) {
        var isA = sw.a[0] === r && sw.a[1] === c, isB = sw.b[0] === r && sw.b[1] === c;
        if (isA || isB) { var o = cellXY.apply(null, isA ? sw.b : sw.a); p.x += (o.x - p.x) * k; p.y += (o.y - p.y) * k; }
      }
      if (p.y < OY - CELL * 0.5) continue;
      var s = 1, al = 1; if (gm.pop) { var q = Math.min(1, S.clearT / CLEAR_MS); s = 1 + q * 0.35; al = 1 - q; }
      drawGem(gm.c, p.x, p.y, s, al);
    }
    if (S.sel) { var sp = cellXY(S.sel[0], S.sel[1]); x.strokeStyle = "#f3dfae"; x.lineWidth = 2; rr(sp.x - CELL / 2 + 3, sp.y - CELL / 2 + 3, CELL - 6, CELL - 6, 10); x.stroke(); }
    // side sparkles with fading ring
    S.side.forEach(function (it) {
      var px = it.side === "left" ? CELL / 2 : W - CELL / 2, py = OY + it.row * CELL + CELL / 2, life = 1 - (S.elapsed - it.born) / SIDE_LIFE;
      x.save(); x.shadowColor = "rgba(243,223,174,.95)"; x.shadowBlur = 16; x.fillStyle = "#f3dfae"; star(px, py, 13 + Math.sin(t * 8) * 1.5, 5.5); x.fill(); x.restore();
      x.strokeStyle = "rgba(216,180,106,.8)"; x.lineWidth = 2; x.beginPath(); x.arc(px, py, 19, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * Math.max(0, life)); x.stroke();
    });
    x.font = "600 16px Inter, sans-serif";
    S.fx.forEach(function (f) { var a = 1 - (S.elapsed - f.born) / 1000; x.globalAlpha = Math.max(0, a); x.fillStyle = f.c; var p2 = cellXY(f.y, f.x); x.fillText(f.t, p2.x, p2.y - (1 - a) * 30); });
    x.globalAlpha = 1;
  }
  function star(cx, cy, R, r) { ctx.beginPath(); for (var i = 0; i < 8; i++) { var a = -Math.PI / 2 + i * Math.PI / 4, rr2 = i % 2 ? r : R; ctx[i ? "lineTo" : "moveTo"](cx + Math.cos(a) * rr2, cy + Math.sin(a) * rr2); } ctx.closePath(); }
  function rr(px, py, w, h, r) { ctx.beginPath(); ctx.moveTo(px + r, py); ctx.arcTo(px + w, py, px + w, py + h, r); ctx.arcTo(px + w, py + h, px, py + h, r); ctx.arcTo(px, py + h, px, py, r); ctx.arcTo(px, py, px + w, py, r); ctx.closePath(); }
  var lastFrame = 0;
  function frame(ts) { var dt = lastFrame ? ts - lastFrame : 16; lastFrame = ts; if (!paused && !document.hidden) update(dt); draw(); requestAnimationFrame(frame); }

  /* ------------------------------ input ------------------------------ */
  function toLogical(e) { var r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width * W, y: (e.clientY - r.top) / r.height * H }; }
  function cellAt(lp) { var c = Math.floor((lp.x - OX) / CELL), r = Math.floor((lp.y - OY) / CELL); return (r >= 0 && r < GR && c >= 0 && c < GC) ? [r, c] : null; }
  function stageRegion(clientX, clientY, onAd) {
    var r = $("stage").getBoundingClientRect(), fx = Math.min(0.999, Math.max(0, (clientX - r.left) / r.width)), fy = Math.min(0.999, Math.max(0, (clientY - r.top) / r.height));
    var zone = onAd ? AD_REGION : fy < 3 / 17 ? "top" : fy > 14 / 17 ? "bottom" : fx < 1 / 9 ? "left" : fx > 8 / 9 ? "right" : "center";
    return { grid: "r" + Math.floor(fy * 3) + "c" + Math.floor(fx * 3), zone: zone };
  }
  $("stage").addEventListener("pointerdown", function (e) {
    if (phase !== "play") return; var onAd = !!(e.target.closest && e.target.closest("#ad"));
    var rg = stageRegion(e.clientX, e.clientY, onAd); S.tapsGrid[rg.grid]++; S.tapsZone[rg.zone]++;
  }, true);
  $("ad").addEventListener("pointerdown", function () { if (phase !== "play") return; S.ad.taps++; markAdViewed("tap"); });
  var ptr = null;
  cv.addEventListener("pointerdown", function (e) {
    if (phase !== "play") return; var lp = toLogical(e);
    for (var i = 0; i < S.side.length; i++) { var it = S.side[i], px = it.side === "left" ? CELL / 2 : W - CELL / 2, py = OY + it.row * CELL + CELL / 2;
      if (Math.hypot(lp.x - px, lp.y - py) < CELL * 0.75) { collectSide(i); return; } }
    var cell = cellAt(lp); ptr = cell ? { cell: cell, x: e.clientX, y: e.clientY, moved: false } : null;
  });
  cv.addEventListener("pointermove", function (e) {
    if (!ptr || ptr.moved) return; var dx = e.clientX - ptr.x, dy = e.clientY - ptr.y, th = cv.getBoundingClientRect().width / 9 * 0.35;
    if (Math.abs(dx) > th || Math.abs(dy) > th) { ptr.moved = true; var c = ptr.cell, t = Math.abs(dx) > Math.abs(dy) ? [c[0], c[1] + (dx > 0 ? 1 : -1)] : [c[0] + (dy > 0 ? 1 : -1), c[1]]; trySwap(c, t); }
  });
  cv.addEventListener("pointerup", function () {
    if (!ptr) return; var p = ptr; ptr = null; if (p.moved) return;
    if (S.sel && Math.abs(S.sel[0] - p.cell[0]) + Math.abs(S.sel[1] - p.cell[1]) === 1) trySwap(S.sel, p.cell);
    else S.sel = (S.sel && S.sel[0] === p.cell[0] && S.sel[1] === p.cell[1]) ? null : p.cell;
  });
  cv.addEventListener("pointercancel", function () { ptr = null; });

  /* ------------------------------ gaze (same pipeline as snake.js) ------------------------------ */
  var G = { stream: null, lm: null, timer: 0, base: null, bs: [], sx: 0, sy: 0, loadedModel: false };
  var T_LOOK = 0.6;
  function metricsFromLandmarks(L) {
    function d(a, b) { return Math.abs(L[a].x - L[b].x); }
    var fw = d(454, 234) || 1e-6, fh = Math.abs(L[152].y - L[10].y) || 1e-6;
    var yaw = (L[1].x - (L[234].x + L[454].x) / 2) / fw, pitch = (L[1].y - (L[10].y + L[152].y) / 2) / fh;
    if (L.length < 478) return { yaw: yaw, pitch: pitch, ix: 0, iy: 0 };
    var ew1 = d(133, 33) || 1e-6, ew2 = d(263, 362) || 1e-6;
    var ix = ((L[468].x - (L[33].x + L[133].x) / 2) / ew1 + (L[473].x - (L[362].x + L[263].x) / 2) / ew2) / 2;
    var iy = ((L[468].y - (L[159].y + L[145].y) / 2) / ew1 + (L[473].y - (L[386].y + L[374].y) / 2) / ew2) / 2;
    return { yaw: yaw, pitch: pitch, ix: ix, iy: iy };
  }
  function processMetrics(m) {
    if (!G.base) {
      G.bs.push(m);
      if (G.bs.length >= 7) { var b = { yaw: 0, pitch: 0, ix: 0, iy: 0 }; G.bs.forEach(function (s) { b.yaw += s.yaw; b.pitch += s.pitch; b.ix += s.ix; b.iy += s.iy; });
        ["yaw", "pitch", "ix", "iy"].forEach(function (k) { b[k] /= G.bs.length; }); G.base = b; G.sx = 0; G.sy = 0; }
      return null;
    }
    var rx = -(0.4 * (m.yaw - G.base.yaw) / 0.06 + 0.6 * (m.ix - G.base.ix) / 0.05);   // raw image is mirrored vs the user
    var ry = 0.4 * (m.pitch - G.base.pitch) / 0.05 + 0.6 * (m.iy - G.base.iy) / 0.04;
    G.sx = G.sx * 0.5 + rx * 0.5; G.sy = G.sy * 0.5 + ry * 0.5;
    var ax = Math.abs(G.sx), ay = Math.abs(G.sy);
    if (ax >= T_LOOK || ay >= T_LOOK) return ax >= ay ? (G.sx > 0 ? "right" : "left") : (G.sy < 0 ? "top" : "bottom");
    return "center";
  }
  function gazeSample(region) {
    if (phase !== "play" || !region) return;
    S.gaze[region]++; S.gazeBatch[region]++; S.gazeN++;
    var A = S.ad;
    if (region === AD_REGION) {
      if (A.runStart === null) A.runStart = S.elapsed;
      if (A.lastAdSampleAt !== null) A.gazeMs += Math.min(300, S.elapsed - A.lastAdSampleAt);
      A.lastAdSampleAt = S.elapsed;
      if (S.elapsed - A.runStart >= 300) markAdViewed("gaze");
    } else { A.runStart = null; A.lastAdSampleAt = null; }
  }
  function markAdViewed(method) {
    if (S.ad.viewed) return; S.ad.viewed = true; S.ad.method = method; $("ad").classList.add("seen");
    ev("gemmatch_ad_viewed", { method: method, ad_region: AD_REGION, t_s: Math.round(S.elapsed / 1000) });
  }
  function detectLoop() {
    var v = $("cam"); if (!G.lm || !v || v.readyState < 2) return;
    try { var res = G.lm.detectForVideo(v, performance.now());
      if (res && res.faceLandmarks && res.faceLandmarks[0]) gazeSample(processMetrics(metricsFromLandmarks(res.faceLandmarks[0]))); else if (phase === "play") S.noFace++;
    } catch (e) {}
  }
  function stopCamera() { clearInterval(G.timer); G.timer = 0; if (G.stream) { G.stream.getTracks().forEach(function (t) { t.stop(); }); G.stream = null; } var v = $("cam"); if (v) v.srcObject = null; }
  function startCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return Promise.reject(new Error("NotSupported"));
    return navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 320 }, height: { ideal: 240 } }, audio: false }).then(function (st) {
      G.stream = st; var v = $("cam"); v.srcObject = st; return v.play().catch(function () {});
    }).then(function () {
      if (G.lm) return;
      return import(VISION + "/vision_bundle.mjs").then(function (vis) {
        return vis.FilesetResolver.forVisionTasks(VISION + "/wasm").then(function (fs) {
          function mk(del) { return vis.FaceLandmarker.createFromOptions(fs, { baseOptions: { modelAssetPath: MODEL, delegate: del }, runningMode: "VIDEO", numFaces: 1 }); }
          return mk("GPU").catch(function () { return mk("CPU"); });
        });
      }).then(function (lm) { G.lm = lm; G.loadedModel = true; }, function (e) { var er = new Error("model_load"); er.cause = e; throw er; });
    }).then(function () { G.timer = setInterval(detectLoop, 150); });
  }

  /* ------------------------------ flow ------------------------------ */
  function setPhase(p) { phase = p; document.body.setAttribute("data-phase", p); }
  function say(t) { $("msg").textContent = t || ""; }
  function begin(m) {
    mode = m; S = newRound(); G.base = null; G.bs = []; G.sx = G.sy = 0; lastT = -1; $("ad").classList.remove("seen");
    $("consent").hidden = true; $("end").hidden = true; $("hud").hidden = false; hud(); hudTime();
    ev("gemmatch_start", { input: mode, viewport: innerWidth + "x" + innerHeight });
    setPhase("count"); $("count").hidden = false; var n = 3; $("count").textContent = n;
    var iv = setInterval(function () { n--; if (n <= 0) { clearInterval(iv); $("count").hidden = true; setPhase("play"); } else $("count").textContent = n; }, 650);
    if (TEST && window.__gmNoCount) { clearInterval(iv); $("count").hidden = true; setPhase("play"); }
  }
  // baseline samples are also collected during the 3-2-1 countdown (player looks at the board)
  function enableCamera() {
    $("btnCam").disabled = true; $("btnTouch").disabled = true; say("Camera ready aagudhu… (face model load aagudhu)"); setPhase("loading");
    startCamera().then(function () { begin("camera"); }, function (e) {
      var k = String((e && (e.name || e.message)) || e), why = /NotAllowed|Permission|Security/i.test(k) ? "denied" : /model_load/.test(k) ? "model_blocked" : "unavailable";
      stopCamera(); ev("gemmatch_camera_fallback", { reason: why });
      $("btnCam").disabled = false; $("btnTouch").disabled = false; setPhase("consent");
      say(why === "denied" ? "Camera allow aagala — paravaayilla, touch la vilayaadalaam." : why === "model_blocked" ? "Gaze model load aagala — touch mode la vilayaadalaam." : "Camera kedaikkala — touch mode la vilayaadalaam.");
      setTimeout(function () { if (phase === "consent") begin("touch"); }, 1400);
    });
  }
  function flushBatch() {
    if (mode !== "camera") return; var b = S.gazeBatch, n = REGIONS.reduce(function (a, k) { return a + b[k]; }, 0); if (!n) return;
    ev("gemmatch_gaze_batch", { n: n, top: b.top, bottom: b.bottom, left: b.left, right: b.right, center: b.center, ad_region: AD_REGION, t_s: Math.round(S.elapsed / 1000) });
    S.gazeBatch = zeroMap(REGIONS);
  }
  function pct(a, b) { return b ? Math.round(100 * a / b) : 0; }
  function buildDoc() {
    var gz = S.gazeN > 0 && mode === "camera";
    return { layout: LAYOUT, input: gz ? "camera" : "touch", score: S.score, matches: S.matches, max_combo: S.maxCombo, round_s: Math.min(90, Math.round(S.elapsed / 1000)),
      gaze_samples: S.gazeN, gaze: S.gaze, taps_grid: S.tapsGrid, taps_zone: S.tapsZone, side: S.sideCounts,
      ad_viewed: S.ad.viewed, ad_method: S.ad.method, ad_gaze_ms: Math.min(90000, Math.round(S.ad.gazeMs)) };
  }
  function endRound() {
    S.ended = true; setPhase("end"); flushBatch(); stopCamera(); vib([60, 40, 60]);
    var doc = buildDoc(), sc = S.sideCounts, miss = sc.missed_left + sc.missed_right, tot = miss + sc.collected_left + sc.collected_right;
    var adShare = pct(S.gaze[AD_REGION], S.gazeN), playShare = pct(S.gaze.center, S.gazeN);
    if (!S.ad.viewed) ev("gemmatch_ad_ignored", { ad_region: AD_REGION, input: doc.input, gaze_n: S.gazeN });
    ev("gemmatch_summary", { score: S.score, matches: S.matches, max_combo: S.maxCombo, input: doc.input, gaze_n: S.gazeN, side_missed: miss, side_total: tot,
      ad_viewed: S.ad.viewed ? "yes" : "no", ad_method: S.ad.method, ad_gaze_share: adShare, play_gaze_share: playShare, ad_region: AD_REGION,
      gaze_top: S.gaze.top, gaze_bottom: S.gaze.bottom, gaze_left: S.gaze.left, gaze_right: S.gaze.right, gaze_center: S.gaze.center });
    $("eLay").textContent = LAYOUT + (LAYOUT === "A" ? " · ad strip below the board" : " · ad strip above the board");
    $("eScore").textContent = S.score;
    $("eSub").textContent = S.matches + " matches · best combo " + S.maxCombo + " · " + (sc.collected_left + sc.collected_right) + " sparkles";
    $("eAd").textContent = S.ad.viewed ? "Ad seen (" + (S.ad.method === "tap" ? "tapped" : "looked ≥300 ms") + ")" : "Ad ignored — play wasn't disturbed";
    $("eAdShare").textContent = doc.input === "camera" ? "Ad zone gaze share " + adShare + "% · play area " + playShare + "%" : (mode === "camera" ? "Face theriyala — gaze shares not measured." : "Camera off — gaze shares not measured (ad counted by tap only).");
    $("eMiss").textContent = "Side items missed: " + miss + "/" + tot;
    var gz = $("eGaze"); gz.textContent = "";
    if (doc.input === "camera") REGIONS.forEach(function (k) { gz.appendChild(bar(LABELS[k], pct(S.gaze[k], S.gazeN))); });
    else { var p = document.createElement("p"); p.className = "small"; p.textContent = mode === "camera" ? "Face theriyala — gaze data illa." : "Camera off — gaze not measured."; gz.appendChild(p); }
    var tg = $("eTaps"); tg.textContent = ""; var tt = GRIDKEYS.reduce(function (a, k) { return a + S.tapsGrid[k]; }, 0), mx = Math.max.apply(null, GRIDKEYS.map(function (k) { return S.tapsGrid[k]; }).concat([1]));
    GRIDKEYS.forEach(function (k) { var d = document.createElement("div"); d.textContent = tt ? pct(S.tapsGrid[k], tt) + "%" : "–"; d.style.background = "rgba(216,180,106," + (0.08 + 0.6 * S.tapsGrid[k] / mx) + ")"; tg.appendChild(d); });
    $("eSave").textContent = "Saving…"; $("hud").hidden = true; $("end").hidden = false;
    saveDoc(doc); window.__lastDoc = doc;
  }
  function bar(label, pc) { var d = document.createElement("div"); d.className = "br"; d.innerHTML = "<span></span><div class='tr'><i></i></div><b></b>"; d.children[0].textContent = label; d.children[1].firstChild.style.width = pc + "%"; d.children[2].textContent = pc + "%"; return d; }
  var fbP = null;
  function fb() {
    if (!fbP) fbP = Promise.all([import("https://www.gstatic.com/firebasejs/" + FB_VER + "/firebase-app.js"), import("https://www.gstatic.com/firebasejs/" + FB_VER + "/firebase-firestore.js")]).then(function (m) {
      var cfg = (window.GAME_CONFIG || {}).FIREBASE_CONFIG; if (!cfg) throw new Error("no firebase config");
      var app; try { app = m[0].getApp("gemmatch"); } catch (e) { app = m[0].initializeApp(cfg, "gemmatch"); }
      return { fs: m[1], db: m[1].getFirestore(app) };
    });
    return fbP;
  }
  function saveDoc(doc) {
    try { var a = JSON.parse(localStorage.getItem("gemmatch_local_sessions") || "[]"); a.push(Object.assign({ ts: Date.now() }, doc)); localStorage.setItem("gemmatch_local_sessions", JSON.stringify(a.slice(-30))); } catch (e) {}
    window.__fbState = "saving";
    fb().then(function (f) { return f.fs.addDoc(f.fs.collection(f.db, "gemmatch_sessions"), Object.assign({}, doc, { created_at: f.fs.serverTimestamp() })); }).then(function () {
      window.__fbState = "ok"; $("eSave").textContent = "Saved to the live dashboard ✓";
    }).catch(function (e) {
      var c = String((e && (e.code || e.message)) || e); window.__fbState = /permission/i.test(c) ? "blocked" : "error";
      $("eSave").textContent = window.__fbState === "blocked" ? "Saved on this device only — live dashboard needs the Firebase rule." : "Saved on this device only (no network).";
    });
  }

  /* ------------------------------ wiring ------------------------------ */
  $("btnCam").addEventListener("click", enableCamera);
  $("btnTouch").addEventListener("click", function () { begin("touch"); });
  $("btnAgain").addEventListener("click", function () { if (mode === "camera") enableCamera(); else begin("touch"); });
  window.addEventListener("resize", resize); window.addEventListener("pagehide", stopCamera);
  resize(); hud(); hudTime(); requestAnimationFrame(frame);
  ev("gemmatch_view", { ad_region: AD_REGION });

  if (TEST) {
    window.GemTest = {
      pause: function (v) { paused = v !== false; },
      advance: function (ms) { var left = ms; while (left > 0) { var d = Math.min(50, left); update(d); left -= d; } },
      state: function () { return { phase: phase, mode: mode, layout: LAYOUT, adRegion: AD_REGION, score: S.score, matches: S.matches, combo: S.combo, boardState: S.state,
        grid: S.grid.map(function (row) { return row.map(function (g) { return g ? g.c : -1; }); }), side: S.side.map(function (s) { return { side: s.side, row: s.row }; }),
        sideCounts: S.sideCounts, gaze: S.gaze, gazeN: S.gazeN, base: !!G.base, ad: { viewed: S.ad.viewed, method: S.ad.method, gazeMs: S.ad.gazeMs }, tapsGrid: S.tapsGrid, tapsZone: S.tapsZone,
        camStream: !!G.stream, model: G.loadedModel, fb: window.__fbState || "" }; },
      setGrid: function (rows) { S.grid = rows.map(function (row) { return row.map(function (k) { return gem(k, 0); }); }); S.state = "idle"; S.swap = null; },
      swap: function (r1, c1, r2, c2) { return trySwap([r1, c1], [r2, c2]); },
      spawnSide: function (side, row) { S.side.push({ side: side, row: row, born: S.elapsed }); }, noSides: function () { S.sideAt = 1e12; },
      cellCenter: function (r, c) { var b = cv.getBoundingClientRect(), p = cellXY(r, c); return { x: b.left + p.x / W * b.width, y: b.top + p.y / H * b.height }; },
      sideCenter: function (side, row) { var b = cv.getBoundingClientRect(); return { x: b.left + (side === "left" ? CELL / 2 : W - CELL / 2) / W * b.width, y: b.top + (OY + row * CELL + CELL / 2) / H * b.height }; },
      feed: function (m) { gazeSample(processMetrics(m)); }, skipCount: function () { window.__gmNoCount = true; }, end: function () { S.elapsed = ROUND_MS; update(1); }
    };
  }
})();
