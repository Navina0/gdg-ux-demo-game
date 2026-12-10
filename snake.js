/* Snake & Ladder — Attention edition. Frontend-observability demo (DevFest Coimbatore).
 * Gaze: MediaPipe FaceLandmarker (CDN), head pose + iris offset vs a silent baseline, mapped to 5 coarse regions.
 * No calibration. No video stored or sent — only region counts. Firestore: NEW collection snake_sessions (one doc per round). */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var TEST = /[?&]test=1\b/.test(location.search);
  var COLS = 9, ROWS = 17, CELL = 48, W = COLS * CELL, H = ROWS * CELL;
  var ROUND_MS = 75000, STEP_MS = 165, FRUIT_ROW_MS = 520, MAX_LEN = 16;
  var VISION = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14";
  var MODEL = "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";
  var FB_VER = "10.12.2";
  var REGIONS = ["top", "bottom", "left", "right", "center"];
  var PTS = { egg: 30, milk: 10, fruit: 15 };
  function ev(n, p) { try { if (window.track) window.track(n, p || {}); } catch (e) {} }
  function zeroMap(keys) { var o = {}; keys.forEach(function (k) { o[k] = 0; }); return o; }
  var GRIDKEYS = []; for (var r = 0; r < 3; r++) for (var c = 0; c < 3; c++) GRIDKEYS.push("r" + r + "c" + c);
  var COLLKEYS = ["egg", "milk", "fruit_left", "fruit_right"], MISSKEYS = ["fruit_left", "fruit_right"];

  /* ------------------------------ state ------------------------------ */
  var S = null;           // round state
  var mode = "touch";     // "camera" | "touch"
  var phase = "consent";  // consent | loading | count | play | climb | end
  var paused = false;     // test hook: stop the rAF loop's own time advance
  var cv = $("cv"), ctx = cv.getContext("2d"), dpr = 1;

  function newRound() {
    var mid = Math.floor(COLS / 2);
    return {
      cells: [{ x: mid, y: 9 }, { x: mid, y: 10 }, { x: mid, y: 11 }, { x: mid, y: 12 }],
      prev: null, dir: { x: 0, y: -1 }, dirQ: [], grow: 0, stepAcc: 0,
      items: [], fx: [], elapsed: 0, score: 0, combo: 0, lastCollectAt: -99999, eggs: 0, ladders: 0,
      collected: zeroMap(COLLKEYS), missed: zeroMap(MISSKEYS),
      gaze: zeroMap(REGIONS), gazeBatch: zeroMap(REGIONS), gazeN: 0, noFace: 0,
      tapsGrid: zeroMap(GRIDKEYS), tapsZone: zeroMap(REGIONS),
      nextFruitAt: 2500, fruitSide: Math.random() < 0.5 ? 0 : 1, eggAt: 0, milkAt: 0, climb: null, ended: false, batchAt: 10000, alpha: 1
    };
  }
  S = newRound();

  /* ------------------------------ helpers ------------------------------ */
  function zoneOfCell(cx, cy) {
    if (cy <= 2) return "top"; if (cy >= 14) return "bottom";
    if (cx <= 1) return "left"; if (cx >= COLS - 2) return "right"; return "center";
  }
  function occupied(x, y) {
    return S.cells.some(function (c) { return c.x === x && c.y === y; }) || S.items.some(function (i) { return i.x === x && Math.round(i.y) === y; });
  }
  function rnd(a, b) { return a + Math.floor(Math.random() * (b - a + 1)); }
  function spawn(type) {
    for (var t = 0; t < 30; t++) {
      var x = rnd(1, COLS - 2), y = type === "egg" ? rnd(0, 2) : rnd(14, 16);
      if (!occupied(x, y)) { S.items.push({ type: type, x: x, y: y, born: S.elapsed }); return; }
    }
  }
  function spawnFruit() {
    var side = S.fruitSide; S.fruitSide = 1 - side;
    S.items.push({ type: "fruit", side: side ? "right" : "left", x: side ? COLS - 1 : 0, y: 2.6, born: S.elapsed });
  }
  function countType(t) { return S.items.filter(function (i) { return i.type === t; }).length; }
  function vib(p) { try { if (navigator.vibrate) navigator.vibrate(p); } catch (e) {} }
  function floatText(txt, x, y, col) { S.fx.push({ t: txt, x: x, y: y, c: col || "#f3dfae", born: S.elapsed }); }

  /* ------------------------------ game update ------------------------------ */
  function mult() { return S.combo >= 5 ? 3 : S.combo >= 3 ? 2 : 1; }
  function collect(it) {
    var key = it.type === "fruit" ? "fruit_" + it.side : it.type;
    S.collected[key]++;
    var now = S.elapsed;
    S.combo = (now - S.lastCollectAt < 3200) ? S.combo + 1 : 1; S.lastCollectAt = now;
    var pts = PTS[it.type] * mult(); S.score += pts;
    floatText("+" + pts, it.x, Math.round(it.y), it.type === "egg" ? "#f3dfae" : it.type === "milk" ? "#f6f1e7" : "#ffb3bf");
    S.grow += 1; vib(it.type === "egg" ? 30 : 15);
    ev("snake_item", { type: it.type, outcome: "collected", side: it.type === "fruit" ? it.side : "", score: S.score, combo: S.combo });
    if (it.type === "egg") { S.eggs++; if (S.eggs % 3 === 0) ladder(); }
    hud();
  }
  function ladder() {
    var minY = Math.min.apply(null, S.cells.map(function (c) { return c.y; }));
    var dy = Math.max(0, Math.min(6, minY - 1));
    S.ladders++; S.score += 50 * mult();
    S.climb = { t: 0, dur: 750, dy: dy, x: S.cells[0].x, y0: S.cells[0].y };
    phase = "climb"; vib([40, 40, 80]);
    floatText("LADDER +" + 50 * mult(), S.cells[0].x, Math.max(1, S.cells[0].y - 1), "#d8b46a");
    ev("snake_ladder", { count: S.ladders, eggs: S.eggs, score: S.score });
    hud();
  }
  function step() {
    S.prev = S.cells.map(function (c) { return { x: c.x, y: c.y }; });
    while (S.dirQ.length) {
      var d = S.dirQ.shift();
      if (!(d.x === -S.dir.x && d.y === -S.dir.y) && !(d.x === S.dir.x && d.y === S.dir.y)) { S.dir = d; break; }
    }
    var h = S.cells[0], nx = (h.x + S.dir.x + COLS) % COLS, ny = (h.y + S.dir.y + ROWS) % ROWS;
    if (S.cells.slice(0, -1).some(function (c) { return c.x === nx && c.y === ny; })) {   // bumped into itself: trim, keep playing
      S.cells = S.cells.slice(0, 3); S.combo = 0; S.grow = 0; vib(60); hud();
    }
    S.cells.unshift({ x: nx, y: ny });
    if (S.grow > 0 && S.cells.length <= MAX_LEN) S.grow--; else { S.cells.pop(); S.grow = Math.max(0, S.grow - 1); }
    S.alpha = 0;
    for (var i = S.items.length - 1; i >= 0; i--) {
      var it = S.items[i];
      if (it.x === nx && Math.round(it.y) === ny) { S.items.splice(i, 1); collect(it); if (phase === "climb") break; }
    }
  }
  function update(dt) {
    if (phase !== "play" && phase !== "climb") return;
    dt = Math.min(dt, 100); S.elapsed += dt;
    if (phase === "climb") {
      S.climb.t += dt;
      if (S.climb.t >= S.climb.dur) { S.cells.forEach(function (c) { c.y -= S.climb.dy; }); S.prev = null; S.climb = null; phase = "play"; }
    } else {
      S.stepAcc += dt;
      while (S.stepAcc >= STEP_MS && phase === "play") { S.stepAcc -= STEP_MS; step(); }
      S.alpha = Math.min(1, S.stepAcc / STEP_MS);
    }
    // spawns
    if (countType("egg") < 2 && S.elapsed >= S.eggAt) { spawn("egg"); S.eggAt = S.elapsed + 700; }
    if (countType("milk") < 2 && S.elapsed >= S.milkAt) { spawn("milk"); S.milkAt = S.elapsed + 900; }
    if (S.elapsed >= S.nextFruitAt) { spawnFruit(); S.nextFruitAt = S.elapsed + 3600 + Math.random() * 1600; }
    // fruits slide down the side columns and expire
    for (var i = S.items.length - 1; i >= 0; i--) {
      var it = S.items[i];
      if (it.type !== "fruit") continue;
      it.y += dt / FRUIT_ROW_MS;
      if (it.y > 14.2) {
        S.items.splice(i, 1); S.missed["fruit_" + it.side]++;
        floatText("missed", it.x, 13, "#8a8272");
        ev("snake_item", { type: "fruit", outcome: "missed", side: it.side, score: S.score });
      }
    }
    S.fx = S.fx.filter(function (f) { return S.elapsed - f.born < 900; });
    if (S.combo > 0 && S.elapsed - S.lastCollectAt > 3200) { S.combo = 0; hud(); }
    if (S.elapsed >= S.batchAt) { S.batchAt += 10000; flushBatch(); }
    hudTime();
    if (S.elapsed >= ROUND_MS && !S.ended) endRound();
  }

  /* ------------------------------ HUD ------------------------------ */
  var lastT = -1;
  function hudTime() {
    var t = Math.max(0, Math.ceil((ROUND_MS - S.elapsed) / 1000));
    if (t !== lastT) { lastT = t; $("timeChip").textContent = t; $("timeChip").classList.toggle("low", t <= 10); }
  }
  function hud() {
    $("scoreChip").textContent = S.score;
    var m = mult(); $("comboChip").hidden = S.combo < 2; $("comboChip").textContent = "×" + m;
    var pips = $("ladChip").querySelectorAll("i"), on = S.eggs % 3;
    for (var i = 0; i < 3; i++) pips[i].classList.toggle("on", i < on);
    $("ladN").textContent = S.ladders;
  }

  /* ------------------------------ render ------------------------------ */
  function resize() {
    var r = cv.getBoundingClientRect(); dpr = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
    ctx.setTransform(cv.width / W, 0, 0, cv.height / H, 0, 0);
  }
  function lerpPos(i) {
    var c = S.cells[i], p = S.prev && (S.prev[i] || S.prev[S.prev.length - 1]);
    if (!p || Math.abs(c.x - p.x) > 1 || Math.abs(c.y - p.y) > 1) return { x: c.x, y: c.y };
    var a = phase === "play" ? S.alpha : 1;
    return { x: p.x + (c.x - p.x) * a, y: p.y + (c.y - p.y) * a };
  }
  function ease(t) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; }
  function draw() {
    var t = performance.now() / 1000, x = ctx;
    var g = x.createLinearGradient(0, 0, 0, H); g.addColorStop(0, "#0d0f0e"); g.addColorStop(0.5, "#09090c"); g.addColorStop(1, "#0e0b0c");
    x.fillStyle = g; x.fillRect(0, 0, W, H);
    // side rails (periphery) + zones
    [0, COLS - 1].forEach(function (cx) {
      var gg = x.createLinearGradient(cx * CELL, 0, (cx + 1) * CELL, 0); var l = cx === 0;
      gg.addColorStop(l ? 0 : 1, "rgba(196,71,90,.13)"); gg.addColorStop(l ? 1 : 0, "rgba(196,71,90,0)");
      x.fillStyle = gg; x.fillRect(cx * CELL, 3 * CELL, CELL, 11 * CELL);
    });
    x.fillStyle = "rgba(216,180,106,.06)"; for (var gx = 0; gx < COLS; gx++) for (var gy = 3; gy < 14; gy++) { x.beginPath(); x.arc(gx * CELL + CELL / 2, gy * CELL + CELL / 2, 1.3, 0, 7); x.fill(); }
    // tree canopy (top)
    var cg = x.createLinearGradient(0, 0, 0, 3 * CELL); cg.addColorStop(0, "rgba(34,72,56,.62)"); cg.addColorStop(1, "rgba(16,36,30,.30)");
    x.fillStyle = cg; x.beginPath(); x.moveTo(0, 0); x.lineTo(W, 0); x.lineTo(W, 2.55 * CELL);
    for (var k = COLS; k >= 0; k--) x.quadraticCurveTo((k + 0.5) * CELL, 3.35 * CELL + (k % 2) * 8, k * CELL, 2.55 * CELL);
    x.closePath(); x.fill();
    x.strokeStyle = "rgba(216,180,106,.28)"; x.lineWidth = 2; x.beginPath(); x.moveTo(0, 0.9 * CELL); x.bezierCurveTo(W * .3, 0.4 * CELL, W * .6, 1.5 * CELL, W, 0.7 * CELL); x.stroke();
    x.beginPath(); x.moveTo(W * .15, 0); x.quadraticCurveTo(W * .35, 1.2 * CELL, W * .55, 2.1 * CELL); x.stroke();
    // bottom band
    var bg2 = x.createLinearGradient(0, 14 * CELL, 0, H); bg2.addColorStop(0, "rgba(246,241,231,.0)"); bg2.addColorStop(1, "rgba(246,241,231,.07)");
    x.fillStyle = bg2; x.fillRect(0, 14 * CELL, W, 3 * CELL);
    x.strokeStyle = "rgba(216,180,106,.25)"; x.lineWidth = 1.5; x.beginPath(); x.moveTo(0, 14 * CELL); x.lineTo(W, 14 * CELL); x.stroke();

    // items
    S.items.forEach(function (it) {
      var px = it.x * CELL + CELL / 2, py = it.y * CELL + CELL / 2, pulse = 1 + Math.sin(t * 4 + it.x) * 0.05;
      if (it.type === "egg") {
        x.save(); x.shadowColor = "rgba(243,223,174,.9)"; x.shadowBlur = 16; var eg = x.createRadialGradient(px - 5, py - 7, 2, px, py, 20);
        eg.addColorStop(0, "#fffaf0"); eg.addColorStop(1, "#d8b46a"); x.fillStyle = eg; x.beginPath(); x.ellipse(px, py, 13 * pulse, 17 * pulse, 0, 0, 7); x.fill(); x.restore();
        x.strokeStyle = "rgba(216,180,106,.5)"; x.beginPath(); x.moveTo(px, py - 17); x.lineTo(px, py - 24); x.stroke();
      } else if (it.type === "milk") {
        x.save(); x.shadowColor = "rgba(246,241,231,.6)"; x.shadowBlur = 12; x.fillStyle = "#f6f1e7"; rr(px - 11, py - 8, 22, 22, 5); x.fill(); x.restore();
        x.fillStyle = "rgba(216,180,106,.9)"; x.fillRect(px - 11, py - 11, 22, 5); x.fillStyle = "rgba(120,110,95,.4)"; x.fillRect(px - 6, py, 12, 3);
      } else {
        x.save(); x.shadowColor = "rgba(255,120,140,.8)"; x.shadowBlur = 14; var fg = x.createRadialGradient(px - 5, py - 5, 2, px, py, 16);
        fg.addColorStop(0, "#ffb3bf"); fg.addColorStop(1, "#b02f48"); x.fillStyle = fg; x.beginPath(); x.arc(px, py, 14 * pulse, 0, 7); x.fill(); x.restore();
        x.fillStyle = "#d8b46a"; x.beginPath(); x.ellipse(px + 5, py - 15, 7, 3.5, -0.5, 0, 7); x.fill();
      }
    });

    // snake
    var pts = S.cells.map(function (_, i) { var p = lerpPos(i); return { x: p.x * CELL + CELL / 2, y: p.y * CELL + CELL / 2 }; });
    var off = 0, cl = S.climb;
    if (cl) { off = -cl.dy * CELL * ease(Math.min(1, cl.t / cl.dur)); drawLadder(cl); }
    pts.forEach(function (p) { p.y += off; });
    x.save(); x.lineJoin = "round"; x.lineCap = "round"; x.shadowColor = "rgba(216,180,106,.6)"; x.shadowBlur = 14;
    for (var i = pts.length - 1; i > 0; i--) {
      var a = pts[i], b = pts[i - 1]; if (Math.abs(a.x - b.x) > CELL * 1.6 || Math.abs(a.y - b.y) > CELL * 1.6) continue;
      var f = 1 - i / (pts.length + 2); x.strokeStyle = "rgb(" + Math.round(120 + 110 * f) + "," + Math.round(90 + 90 * f) + "," + Math.round(40 + 60 * f) + ")";
      x.lineWidth = CELL * (0.38 + 0.2 * f); x.beginPath(); x.moveTo(a.x, a.y); x.lineTo(b.x, b.y); x.stroke();
    }
    x.restore();
    var hp = pts[0]; x.fillStyle = "#f3dfae"; x.beginPath(); x.arc(hp.x, hp.y, CELL * 0.31, 0, 7); x.fill();
    var ex = S.dir.x, ey = S.dir.y, nxv = -ey, nyv = ex;
    x.fillStyle = "#17110a"; [-1, 1].forEach(function (s) { x.beginPath(); x.arc(hp.x + ex * 6 + nxv * s * 7, hp.y + ey * 6 + nyv * s * 7, 3.4, 0, 7); x.fill(); });
    // floating texts
    x.textAlign = "center"; x.font = "600 17px Inter, sans-serif";
    S.fx.forEach(function (f) { var a = 1 - (S.elapsed - f.born) / 900; x.globalAlpha = Math.max(0, a); x.fillStyle = f.c; x.fillText(f.t, f.x * CELL + CELL / 2, f.y * CELL + 6 - (1 - a) * 30); });
    x.globalAlpha = 1;
  }
  function drawLadder(cl) {
    var x = ctx, px = cl.x * CELL + CELL / 2, y0 = cl.y * CELL + CELL / 2, y1 = (cl.y - cl.dy) * CELL + CELL / 2, p = Math.min(1, cl.t / cl.dur);
    x.save(); x.globalAlpha = 0.9 * (p < 0.85 ? 1 : (1 - p) / 0.15); x.strokeStyle = "#d8b46a"; x.lineWidth = 3; x.shadowColor = "rgba(216,180,106,.8)"; x.shadowBlur = 12;
    x.beginPath(); x.moveTo(px - 15, y0); x.lineTo(px - 15, y1); x.moveTo(px + 15, y0); x.lineTo(px + 15, y1); x.stroke();
    x.lineWidth = 2; for (var y = y0; y >= y1 - 1; y -= 14) { x.beginPath(); x.moveTo(px - 15, y); x.lineTo(px + 15, y); x.stroke(); }
    x.restore();
  }
  function rr(px, py, w, h, r) { ctx.beginPath(); ctx.moveTo(px + r, py); ctx.arcTo(px + w, py, px + w, py + h, r); ctx.arcTo(px + w, py + h, px, py + h, r); ctx.arcTo(px, py + h, px, py, r); ctx.arcTo(px, py, px + w, py, r); ctx.closePath(); }
  var lastFrame = 0;
  function frame(ts) {
    var dt = lastFrame ? ts - lastFrame : 16; lastFrame = ts;
    if (!paused && !document.hidden) update(dt);
    draw(); requestAnimationFrame(frame);
  }

  /* ------------------------------ input ------------------------------ */
  var DIRS = { up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };
  function steer(name) { if (phase === "play" || phase === "count") { if (S.dirQ.length < 2) S.dirQ.push(DIRS[name]); } }
  window.addEventListener("keydown", function (e) {
    var m = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", w: "up", s: "down", a: "left", d: "right" }[e.key];
    if (m) { steer(m); e.preventDefault(); }
  });
  function regionOfPoint(clientX, clientY) {
    var r = cv.getBoundingClientRect(), fx = (clientX - r.left) / r.width, fy = (clientY - r.top) / r.height;
    fx = Math.min(0.999, Math.max(0, fx)); fy = Math.min(0.999, Math.max(0, fy));
    return { grid: "r" + Math.floor(fy * 3) + "c" + Math.floor(fx * 3), zone: zoneOfCell(Math.floor(fx * COLS), Math.floor(fy * ROWS)), fx: fx, fy: fy };
  }
  function countTap(clientX, clientY) {
    if (phase !== "play" && phase !== "climb") return null;
    var rg = regionOfPoint(clientX, clientY); S.tapsGrid[rg.grid]++; S.tapsZone[rg.zone]++; return rg;
  }
  var ptr = null;
  cv.addEventListener("pointerdown", function (e) { ptr = { x: e.clientX, y: e.clientY, swiped: false }; countTap(e.clientX, e.clientY); });
  cv.addEventListener("pointermove", function (e) {
    if (!ptr || ptr.swiped) return; var dx = e.clientX - ptr.x, dy = e.clientY - ptr.y;
    if (Math.abs(dx) > 22 || Math.abs(dy) > 22) { ptr.swiped = true; steer(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : (dy > 0 ? "down" : "up")); }
  });
  function endPtr(e) {
    if (!ptr) return; var p = ptr; ptr = null;
    if (!p.swiped) {   // tap: steer toward the tapped side, relative to the head
      var r = cv.getBoundingClientRect(), h = S.cells[0], hx = r.left + (h.x + 0.5) / COLS * r.width, hy = r.top + (h.y + 0.5) / ROWS * r.height;
      var dx = e.clientX - hx, dy = e.clientY - hy;
      steer(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : (dy > 0 ? "down" : "up"));
    }
  }
  cv.addEventListener("pointerup", endPtr); cv.addEventListener("pointercancel", function () { ptr = null; });

  /* ------------------------------ gaze (MediaPipe FaceLandmarker) ------------------------------ */
  var G = { stream: null, lm: null, timer: 0, base: null, bs: [], sx: 0, sy: 0, ready: false, lastFace: 0, loadedModel: false };
  var T_LOOK = 0.6;
  function metricsFromLandmarks(L) {
    function d(a, b) { return Math.abs(L[a].x - L[b].x); }
    var fw = d(454, 234) || 1e-6, fh = Math.abs(L[152].y - L[10].y) || 1e-6;
    var yaw = (L[1].x - (L[234].x + L[454].x) / 2) / fw, pitch = (L[1].y - (L[10].y + L[152].y) / 2) / fh;
    if (L.length < 478) return { yaw: yaw, pitch: pitch, ix: 0, iy: 0, noIris: true };
    var ew1 = d(133, 33) || 1e-6, ew2 = d(263, 362) || 1e-6;
    var ix = ((L[468].x - (L[33].x + L[133].x) / 2) / ew1 + (L[473].x - (L[362].x + L[263].x) / 2) / ew2) / 2;
    var iy = ((L[468].y - (L[159].y + L[145].y) / 2) / ew1 + (L[473].y - (L[386].y + L[374].y) / 2) / ew2) / 2;
    return { yaw: yaw, pitch: pitch, ix: ix, iy: iy };
  }
  /* raw metrics -> coarse screen region; baseline = first 7 valid samples (~1 s, silent) */
  function processMetrics(m) {
    if (!G.base) {
      G.bs.push(m);
      if (G.bs.length >= 7) {
        var b = { yaw: 0, pitch: 0, ix: 0, iy: 0 }; G.bs.forEach(function (s) { b.yaw += s.yaw; b.pitch += s.pitch; b.ix += s.ix; b.iy += s.iy; });
        ["yaw", "pitch", "ix", "iy"].forEach(function (k) { b[k] /= G.bs.length; }); G.base = b; G.sx = 0; G.sy = 0;
      }
      return null;
    }
    var rx = -(0.4 * (m.yaw - G.base.yaw) / 0.06 + 0.6 * (m.ix - G.base.ix) / 0.05);   // raw image is mirrored vs the user: image-left = user's right
    var ry = 0.4 * (m.pitch - G.base.pitch) / 0.05 + 0.6 * (m.iy - G.base.iy) / 0.04;
    G.sx = G.sx * 0.5 + rx * 0.5; G.sy = G.sy * 0.5 + ry * 0.5;
    var ax = Math.abs(G.sx), ay = Math.abs(G.sy), region = "center";
    if (ax >= T_LOOK || ay >= T_LOOK) region = ax >= ay ? (G.sx > 0 ? "right" : "left") : (G.sy < 0 ? "top" : "bottom");
    return region;
  }
  function gazeSample(region) {
    if (phase !== "play" && phase !== "climb") return;
    if (!region) return;
    S.gaze[region]++; S.gazeBatch[region]++; S.gazeN++;
  }
  function onFace(m) { G.lastFace = performance.now(); gazeSample(processMetrics(m)); }
  function detectLoop() {
    var v = $("cam"); if (!G.lm || !v || v.readyState < 2) return;
    try {
      var res = G.lm.detectForVideo(v, performance.now());
      if (res && res.faceLandmarks && res.faceLandmarks[0]) onFace(metricsFromLandmarks(res.faceLandmarks[0]));
      else if (phase === "play") S.noFace++;
    } catch (e) { /* skip this frame */ }
  }
  function stopCamera() {
    clearInterval(G.timer); G.timer = 0;
    if (G.stream) { G.stream.getTracks().forEach(function (t) { t.stop(); }); G.stream = null; }
    var v = $("cam"); if (v) v.srcObject = null;
  }
  function startCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return Promise.reject(new Error("NotSupported"));
    return navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 320 }, height: { ideal: 240 } }, audio: false }).then(function (st) {
      G.stream = st; var v = $("cam"); v.srcObject = st; return v.play().catch(function () {});
    }).then(function () {
      if (G.lm) return;
      return import(VISION + "/vision_bundle.mjs").then(function (vis) {
        return vis.FilesetResolver.forVisionTasks(VISION + "/wasm").then(function (fs) {
          function mk(del) { return vis.FaceLandmarker.createFromOptions(fs, { baseOptions: { modelAssetPath: MODEL, delegate: del }, runningMode: "VIDEO", numFaces: 1, outputFaceBlendshapes: false }); }
          return mk("GPU").catch(function () { return mk("CPU"); });
        });
      }).then(function (lm) { G.lm = lm; G.loadedModel = true; }, function (e) { var er = new Error("model_load"); er.cause = e; throw er; });
    }).then(function () { G.timer = setInterval(detectLoop, 150); });
  }

  /* ------------------------------ flow ------------------------------ */
  function setPhase(p) { phase = p; document.body.setAttribute("data-phase", p); }
  function say(t) { $("msg").textContent = t || ""; }
  function begin(m) {
    mode = m; S = newRound(); G.base = null; G.bs = []; G.sx = G.sy = 0; lastT = -1;
    $("consent").hidden = true; $("end").hidden = true; $("hud").hidden = false; $("legend").hidden = false; hud(); hudTime();
    ev("snake_start", { input: mode, viewport: innerWidth + "x" + innerHeight });
    setPhase("count"); $("count").hidden = false; var n = 3; $("count").textContent = n;
    var iv = setInterval(function () {
      n--; if (n <= 0) { clearInterval(iv); $("count").hidden = true; setPhase("play"); } else $("count").textContent = n;
    }, 650);
    if (TEST && window.__snakeNoCount) { clearInterval(iv); $("count").hidden = true; setPhase("play"); }
  }
  function enableCamera() {
    $("btnCam").disabled = true; $("btnTouch").disabled = true; say("Camera ready aagudhu… (face model load aagudhu)"); setPhase("loading");
    startCamera().then(function () { begin("camera"); }, function (e) {
      var k = String((e && (e.name || e.message)) || e), why = /NotAllowed|Permission|Security/i.test(k) ? "denied" : /model_load/.test(k) ? "model_blocked" : "unavailable";
      stopCamera(); ev("snake_camera_fallback", { reason: why });
      $("btnCam").disabled = false; $("btnTouch").disabled = false; setPhase("consent");
      say(why === "denied" ? "Camera allow aagala — paravaayilla, touch la vilayaadalaam." : why === "model_blocked" ? "Gaze model load aagala — touch mode la vilayaadalaam." : "Camera kedaikkala — touch mode la vilayaadalaam.");
      setTimeout(function () { if (phase === "consent") begin("touch"); }, 1400);
    });
  }
  function flushBatch() {
    if (mode !== "camera") return; var b = S.gazeBatch, n = REGIONS.reduce(function (a, k) { return a + b[k]; }, 0); if (!n) return;
    ev("snake_gaze_batch", { n: n, top: b.top, bottom: b.bottom, left: b.left, right: b.right, center: b.center, t_s: Math.round(S.elapsed / 1000) });
    S.gazeBatch = zeroMap(REGIONS);
  }
  function buildDoc() {
    var gz = S.gazeN > 0 && mode === "camera";
    return {
      input: gz ? "camera" : "touch", score: S.score, ladders: S.ladders, round_s: Math.min(90, Math.round(S.elapsed / 1000)), gaze_samples: S.gazeN,
      gaze: S.gaze, taps_grid: S.tapsGrid, taps_zone: S.tapsZone, collected: S.collected, missed: S.missed
    };
  }
  function endRound() {
    S.ended = true; setPhase("end"); flushBatch(); stopCamera(); vib([60, 40, 60]);
    var doc = buildDoc(), mf = S.missed.fruit_left + S.missed.fruit_right, cf = S.collected.fruit_left + S.collected.fruit_right, tot = mf + cf;
    ev("snake_summary", { score: S.score, ladders: S.ladders, input: doc.input, gaze_n: S.gazeN, fruit_missed: mf, fruit_collected: cf, eggs: S.collected.egg, milk: S.collected.milk,
      gaze_top: S.gaze.top, gaze_bottom: S.gaze.bottom, gaze_left: S.gaze.left, gaze_right: S.gaze.right, gaze_center: S.gaze.center });
    // end card
    $("eScore").textContent = S.score;
    $("eSub").textContent = S.ladders + " ladder" + (S.ladders === 1 ? "" : "s") + " · " + S.collected.egg + " eggs · " + S.collected.milk + " milk · " + cf + " fruits";
    $("eMiss").textContent = "Side fruits missed: " + mf + "/" + tot;
    var gz = $("eGaze"); gz.textContent = "";
    var labels = { top: "Top · eggs", bottom: "Bottom · milk", left: "Left · fruits", right: "Right · fruits", center: "Centre · snake" };
    if (doc.input === "camera") {
      REGIONS.forEach(function (k) { var pc = Math.round(100 * S.gaze[k] / S.gazeN); gz.appendChild(bar(labels[k], pc)); });
    } else { var p = document.createElement("p"); p.className = "small"; p.textContent = mode === "camera" ? "Face theriyala — gaze data illa." : "Camera off — gaze not measured."; gz.appendChild(p); }
    var tg = $("eTaps"); tg.textContent = ""; var tt = GRIDKEYS.reduce(function (a, k) { return a + S.tapsGrid[k]; }, 0), mx = Math.max.apply(null, GRIDKEYS.map(function (k) { return S.tapsGrid[k]; }).concat([1]));
    GRIDKEYS.forEach(function (k) { var d = document.createElement("div"); d.textContent = tt ? Math.round(100 * S.tapsGrid[k] / tt) + "%" : "–"; d.style.background = "rgba(216,180,106," + (0.08 + 0.6 * S.tapsGrid[k] / mx) + ")"; tg.appendChild(d); });
    $("eSave").textContent = "Saving…"; $("hud").hidden = true; $("legend").hidden = true; $("end").hidden = false;
    saveDoc(doc);
    window.__lastDoc = doc;
  }
  function bar(label, pc) {
    var d = document.createElement("div"); d.className = "br"; d.innerHTML = "<span></span><div class='tr'><i></i></div><b></b>";
    d.children[0].textContent = label; d.children[1].firstChild.style.width = pc + "%"; d.children[2].textContent = pc + "%"; return d;
  }
  /* ------------------------------ persistence ------------------------------ */
  var fbP = null;
  function fb() {
    if (!fbP) fbP = Promise.all([import("https://www.gstatic.com/firebasejs/" + FB_VER + "/firebase-app.js"), import("https://www.gstatic.com/firebasejs/" + FB_VER + "/firebase-firestore.js")]).then(function (m) {
      var cfg = (window.GAME_CONFIG || {}).FIREBASE_CONFIG; if (!cfg) throw new Error("no firebase config");
      var app; try { app = m[0].getApp("snake"); } catch (e) { app = m[0].initializeApp(cfg, "snake"); }
      return { fs: m[1], db: m[1].getFirestore(app) };
    });
    return fbP;
  }
  function saveDoc(doc) {
    try { var a = JSON.parse(localStorage.getItem("snake_local_sessions") || "[]"); a.push(Object.assign({ ts: Date.now() }, doc)); localStorage.setItem("snake_local_sessions", JSON.stringify(a.slice(-30))); } catch (e) {}
    window.__fbState = "saving";
    fb().then(function (f) { return f.fs.addDoc(f.fs.collection(f.db, "snake_sessions"), Object.assign({}, doc, { created_at: f.fs.serverTimestamp() })); }).then(function () {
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
  ev("snake_view", {});

  if (TEST) {
    window.SnakeTest = {
      pause: function (v) { paused = v !== false; },
      advance: function (ms) { var left = ms; while (left > 0) { var d = Math.min(50, left); update(d); left -= d; } },
      state: function () { return { phase: phase, mode: mode, score: S.score, eggs: S.eggs, ladders: S.ladders, len: S.cells.length, head: S.cells[0], dir: S.dir, items: S.items.map(function (i) { return { type: i.type, x: i.x, y: i.y, side: i.side }; }),
        collected: S.collected, missed: S.missed, gaze: S.gaze, gazeN: S.gazeN, tapsGrid: S.tapsGrid, tapsZone: S.tapsZone, combo: S.combo, base: !!G.base, elapsed: S.elapsed, fb: window.__fbState || "", camStream: !!G.stream, model: G.loadedModel }; },
      setSnake: function (x, y, dir) { S.cells = [{ x: x, y: y }, { x: x, y: y + 1 }, { x: x, y: y + 2 }, { x: x, y: y + 3 }]; S.prev = null; S.dir = DIRS[dir]; S.dirQ = []; S.stepAcc = 0; },
      clearItems: function () { S.items = []; S.eggAt = S.milkAt = S.nextFruitAt = 1e9; },
      place: function (type, x, y, side) { S.items.push({ type: type, x: x, y: y, side: side, born: S.elapsed }); },
      feed: function (m) { onFace(m); }, noFace: function () { if (phase === "play") S.noFace++; },
      steer: steer, tap: countTap, region: function (x, y) { return regionOfPoint(x, y); },
      skipCount: function () { window.__snakeNoCount = true; }, end: function () { S.elapsed = ROUND_MS; update(1); }
    };
  }
})();
