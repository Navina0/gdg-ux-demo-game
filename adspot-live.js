/* Live dashboard for adspot.html — Firestore onSnapshot over adspot_events + adspot_taps. Never shows invented numbers. */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var TEST = new URLSearchParams(location.search).get("test") === "1";
  var FB_VER = "10.12.2";
  var EV = [], TP = [], got = { e: false, t: false }, state = "wait";
  try { if (typeof window.track === "function") window.track("adspot_live_open", {}); } catch (e) {}

  function setStatus(s, txt) { state = s; var st = $("status"); st.dataset.state = s; $("statusTxt").textContent = txt; $("notice").hidden = s !== "blocked"; }
  function pct(a, b) { return b ? Math.round(a / b * 100) + "%" : "–"; }

  function render() {
    var sessions = EV.filter(function (d) { return d.type === "session"; }).length;
    var ads = EV.filter(function (d) { return d.type === "ad"; });
    var sums = EV.filter(function (d) { return d.type === "summary"; });
    function side(s) { var a = ads.filter(function (d) { return d.side === s; }); return { n: a.length, v: a.filter(function (d) { return d.viewed; }).length }; }
    var L = side("left"), R = side("right"), allV = L.v + R.v, allN = L.n + R.n;
    $("kSessions").textContent = state === "blocked" ? "–" : sessions;
    $("kRate").textContent = pct(allV, allN); $("kLeft").textContent = pct(L.v, L.n); $("kRight").textContent = pct(R.v, R.n);
    $("bL").style.width = L.n ? L.v / L.n * 100 + "%" : "0"; $("bR").style.width = R.n ? R.v / R.n * 100 + "%" : "0";
    $("tL").textContent = L.n ? L.v + "/" + L.n + " viewed" : "–"; $("tR").textContent = R.n ? R.v + "/" + R.n + " viewed" : "–";
    var g = { l: 0, c: 0, r: 0 };
    sums.forEach(function (d) { if (d.gaze_ready) { g.l += d.gaze_l_ms || 0; g.c += d.gaze_c_ms || 0; g.r += d.gaze_r_ms || 0; } });
    var gt = g.l + g.c + g.r;
    $("gL").style.width = gt ? g.l / gt * 100 + "%" : "0"; $("gC").style.width = gt ? g.c / gt * 100 + "%" : "0"; $("gR").style.width = gt ? g.r / gt * 100 + "%" : "0";
    $("gLt").textContent = "Left " + pct(g.l, gt); $("gCt").textContent = "Center " + pct(g.c, gt); $("gRt").textContent = "Right " + pct(g.r, gt);
    var r = [0, 0, 0, 0, 0, 0, 0, 0, 0], zl = 0, zr = 0, tot = 0;
    TP.forEach(function (d) { for (var i = 0; i < 9; i++) r[i] += d["r" + i] || 0; zl += d.adl || 0; zr += d.adr || 0; });
    tot = r.reduce(function (a, b) { return a + b; }, 0); var mx = Math.max.apply(null, r.concat([1]));
    var h = $("heat"); h.innerHTML = "";
    r.forEach(function (c) { var d = document.createElement("div"); d.style.background = "rgba(216,184,106," + (tot ? 0.06 + 0.8 * c / mx : 0).toFixed(2) + ")"; d.textContent = tot ? c + " · " + pct(c, tot) : "–"; h.appendChild(d); });
    $("zL").textContent = state === "blocked" ? "–" : zl; $("zR").textContent = state === "blocked" ? "–" : zr;
    if (state === "live") $("updated").textContent = "Live · " + sessions + " session(s) · updated " + new Date().toLocaleTimeString();
  }
  function ready() { if (got.e && got.t && state !== "blocked") setStatus("live", "Live"); render(); }

  var errd = false;
  function onErr(e) {
    if (errd) return; errd = true;
    var c = String((e && (e.code || e.message)) || e);
    if (/permission/i.test(c)) { setStatus("blocked", "Waiting for Firebase rule"); $("updated").textContent = "No data: Firestore rules do not allow adspot_* yet."; }
    else setStatus("error", "Connection problem");
    EV = []; TP = []; render();
  }
  function start() {
    Promise.all([import("https://www.gstatic.com/firebasejs/" + FB_VER + "/firebase-app.js"), import("https://www.gstatic.com/firebasejs/" + FB_VER + "/firebase-firestore.js")]).then(function (m) {
      var cfg = (window.GAME_CONFIG || {}).FIREBASE_CONFIG; if (!cfg) throw new Error("no config");
      var app; try { app = m[0].getApp("adspot-live"); } catch (e) { app = m[0].initializeApp(cfg, "adspot-live"); }
      var db = m[1].getFirestore(app), fs = m[1];
      fs.onSnapshot(fs.query(fs.collection(db, "adspot_events"), fs.limit(2000)), function (s) { EV = s.docs.map(function (d) { return d.data(); }); got.e = true; ready(); }, onErr);
      fs.onSnapshot(fs.query(fs.collection(db, "adspot_taps"), fs.limit(2000)), function (s) { TP = s.docs.map(function (d) { return d.data(); }); got.t = true; ready(); }, onErr);
    }).catch(onErr);
  }
  render();
  start();
  if (TEST) window.AdLiveTest = { inject: function (ev, tp) { errd = true; EV = ev; TP = tp; setStatus("live", "Live (test data)"); render(); } };
})();
