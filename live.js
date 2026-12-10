/* live.html — live viewer counts per layout (active now + total) and YES/NO split for observability.html.
 * Reads Firestore collections obs_presence / obs_answers in the mango-catch project. If the published rules block them
 * (they currently allow only `scores`), shows a clear "Waiting for Firebase rule" state and no numbers. */
(function () {
  "use strict";
  var FB_VER = "10.12.2", ACTIVE_MS = 45000;
  var $ = function (id) { return document.getElementById(id); };
  function ev(name, props) { try { if (typeof window.track === "function") window.track(name, Object.assign({ page: "live" }, props || {})); } catch (e) {} }
  var QL = { backend_200_button: "Backend 200 OK, but is the button working?", wait_3s: "Would you wait for a 3 s spinner?", rage_clicks: "Rage clicks = bug?",
    backend_errors: "Status says OK. Is the backend really healthy?", backend_ok: "Is this backend healthy?", btn_disabled: "Is this button clickable?",
    helpful_error: "Does this error help the user fix it?", low_contrast: "Is this text easy to read?", alert_fatigue: "Would you trust this alerts page?", ai_summary: "Would you trust an AI incident summary?" };
  var presence = null, answers = null, blocked = false, gotData = false;

  function setStatus(state, text) { $("status").setAttribute("data-state", state); $("statusText").textContent = text; }
  function showBlocked() {
    blocked = true; setStatus("blocked", "Waiting for Firebase rule"); $("notice").hidden = false;
    ["a1", "t1", "a2", "t2", "yp1", "np1", "yp2", "np2"].forEach(function (id) { $(id).textContent = "–"; });
    $("qEmpty").textContent = "Waiting for Firebase rule";
  }
  function ts(v) { try { return v && v.toMillis ? v.toMillis() : 0; } catch (e) { return 0; } }
  function render() {
    if (blocked || presence === null || answers === null) return;
    var now = Date.now(), L = { "1": { active: 0, total: 0, yes: 0, no: 0 }, "2": { active: 0, total: 0, yes: 0, no: 0 } }, byQ = {};
    presence.forEach(function (d) { var l = L[d.layout]; if (!l) return; l.total++; if (now - ts(d.last_seen) <= ACTIVE_MS) l.active++; });
    answers.forEach(function (d) {
      var l = L[d.layout]; if (!l) return;
      if (d.answer === "yes") l.yes++; else if (d.answer === "no") l.no++;
      var q = byQ[d.question_id] || (byQ[d.question_id] = { yes: 0, no: 0 }); if (d.answer === "yes") q.yes++; else if (d.answer === "no") q.no++;
    });
    ["1", "2"].forEach(function (k) {
      var l = L[k], n = l.yes + l.no;
      $("a" + k).textContent = l.active; $("t" + k).textContent = l.total;
      $("yp" + k).textContent = l.yes + (n ? " (" + Math.round(100 * l.yes / n) + "%)" : ""); $("np" + k).textContent = l.no + (n ? " (" + Math.round(100 * l.no / n) + "%)" : "");
      $("y" + k).style.width = (n ? 100 * l.yes / n : 0) + "%"; $("n" + k).style.width = (n ? 100 * l.no / n : 0) + "%";
    });
    var tb = $("qtable").querySelector("tbody"); tb.textContent = "";
    var keys = Object.keys(byQ);
    if (!keys.length) { tb.innerHTML = '<tr><td colspan="3" class="empty">No answers yet</td></tr>'; }
    keys.forEach(function (k) { var tr = document.createElement("tr"); tr.innerHTML = "<td></td><td class='yes'></td><td class='no'></td>"; tr.children[0].textContent = QL[k] || k; tr.children[1].textContent = byQ[k].yes; tr.children[2].textContent = byQ[k].no; tb.appendChild(tr); });
    setStatus("live", "Live · Firebase");
    $("updated").textContent = "Updated " + new Date().toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata" }) + " IST · active = seen in the last 45 s";
    if (!gotData) { gotData = true; ev("live_data_loaded", { presence: presence.length, answers: answers.length }); }
  }
  function onErr(e) {
    var c = String((e && (e.code || e.message)) || e);
    if (/permission/i.test(c)) { showBlocked(); ev("live_blocked", { reason: "firestore_rules" }); }
    else setStatus("error", "Firebase error");
  }
  Promise.all([import("https://www.gstatic.com/firebasejs/" + FB_VER + "/firebase-app.js"), import("https://www.gstatic.com/firebasejs/" + FB_VER + "/firebase-firestore.js")]).then(function (m) {
    var cfg = (window.GAME_CONFIG || {}).FIREBASE_CONFIG; if (!cfg) throw new Error("no firebase config");
    var app; try { app = m[0].getApp("obs"); } catch (e) { app = m[0].initializeApp(cfg, "obs"); }
    var db = m[1].getFirestore(app), fs = m[1];
    fs.onSnapshot(fs.collection(db, "obs_presence"), function (s) { presence = s.docs.map(function (d) { return d.data(); }); render(); }, onErr);
    fs.onSnapshot(fs.collection(db, "obs_answers"), function (s) { answers = s.docs.map(function (d) { return d.data(); }); render(); }, onErr);
  }).catch(function () { setStatus("error", "Firebase unavailable"); });
  ev("live_view", {});
  if (/[?&]test=1\b/.test(location.search)) window.LiveTest = { state: function () { return { blocked: blocked, status: $("status").getAttribute("data-state"), presence: presence && presence.length, answers: answers && answers.length }; } };
})();
