/* Predicted attention — "Orion-style prediction · illustrative". Pixels in, saliency heatmap out. No camera. */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var H2C = "https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js";
  var fr = $("fr"), TEST = /[?&]test=1\b/.test(location.search), last = null;
  function track(n, p) { try { if (window.track) window.track(n, p || {}); } catch (e) {} }
  function say(t) { $("msg").textContent = t || ""; }

  document.querySelectorAll("#picker button").forEach(function (b) {
    b.addEventListener("click", function () {
      document.querySelectorAll("#picker button").forEach(function (x) { x.classList.toggle("on", x === b); });
      fr.src = b.getAttribute("data-src"); $("result").hidden = true; say("");
    });
  });
  document.querySelectorAll("#seg button").forEach(function (b) {
    b.addEventListener("click", function () { document.querySelectorAll("#seg button").forEach(function (x) { x.classList.toggle("on", x === b); }); $("views").setAttribute("data-v", b.getAttribute("data-v")); });
  });

  function loadH2C() {
    if (window.html2canvas) return Promise.resolve();
    return new Promise(function (res, rej) { var s = document.createElement("script"); s.src = H2C; s.onload = res; s.onerror = function () { rej(new Error("html2canvas_load")); }; document.head.appendChild(s); });
  }
  function fallbackCapture(doc) {   // composite every <canvas> in the page onto a dark background
    var win = fr.contentWindow, W = win.innerWidth, Hh = win.innerHeight, c = document.createElement("canvas"); c.width = W; c.height = Hh;
    var x = c.getContext("2d"); x.fillStyle = "#070709"; x.fillRect(0, 0, W, Hh);
    doc.querySelectorAll("canvas").forEach(function (cv) { var r = cv.getBoundingClientRect(); try { x.drawImage(cv, r.left, r.top, r.width, r.height); } catch (e) {} });
    return c;
  }
  function capture() {
    var doc = fr.contentDocument, win = fr.contentWindow;
    if (!doc || !doc.body) return Promise.reject(new Error("no_doc"));
    return loadH2C().then(function () {
      return window.html2canvas(doc.documentElement, { backgroundColor: "#070709", scale: 1, useCORS: true, logging: false, width: win.innerWidth, height: win.innerHeight, windowWidth: win.innerWidth, windowHeight: win.innerHeight, x: 0, y: 0, ignoreElements: function (el) { return el.tagName === "VIDEO"; } });
    }).catch(function () { return fallbackCapture(doc); });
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
    var btn = $("btnSnap"); btn.disabled = true; say("Snapshot edukkudhu…");
    capture().then(function (shot) {
      say("Predicting…");
      return new Promise(function (r) { setTimeout(function () { r(shot); }, 30); });
    }).then(function (shot) {
      var P = predict(shot), res = render(shot, P); $("result").hidden = false; $("views").setAttribute("data-v", "pred");
      document.querySelectorAll("#seg button").forEach(function (x) { x.classList.toggle("on", x.getAttribute("data-v") === "pred"); });
      say("Predicted from screenshot only — no camera."); var pick = document.querySelector("#picker button.on");
      track("predict_snapshot", { page: (pick && pick.getAttribute("data-src") || "").split("?")[0], top: res.shares[0], middle: res.shares[1], bottom: res.shares[2], w: shot.width, h: shot.height });
      if (window.innerWidth < 760) $("result").scrollIntoView({ behavior: "smooth", block: "start" });
    }).catch(function (e) { say("Snapshot failed — try again after the page loads."); }).then(function () { btn.disabled = false; });
  }
  $("btnSnap").addEventListener("click", run);
  if (TEST) window.PredictTest = { run: run, last: function () { return last; } };
  track("predict_view", {});
})();
