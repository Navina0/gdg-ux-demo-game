"""Playwright checks for observability.html, live.html, index launcher and mango.html.
Run: python3 -m http.server 8141 (repo root), then python3 tests/observability_test.py. Analytics requests are blocked."""
import re, sys
from urllib.parse import parse_qs, urlparse
from playwright.sync_api import sync_playwright

BASE = "http://localhost:8141/"
S = "/workspace/mc-feed-shots/"
CAM = ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"]
fails = []
def check(n, ok, info=""):
    print(("PASS " if ok else "FAIL ") + n + (f" — {info}" if info != "" else ""))
    if not ok: fails.append(n)
def hook(pg, ga, errs):
    def on_route(route):
        req = route.request; q = parse_qs(urlparse(req.url).query); body = (req.post_data_buffer or b"").decode("utf-8","ignore").strip()
        for b in (body.splitlines() if body else [urlparse(req.url).query]):
            p = parse_qs(b); e = (p.get("en") or [None])[0]
            if e: ga.append({"en": e, **{k: v[0] for k, v in p.items() if k.startswith(("ep.", "epn."))}})
        route.fulfill(status=204, body="")
    pg.route(re.compile(r".*google-analytics\.com/.*collect.*"), on_route)
    pg.route(re.compile(r".*clarity\.ms.*"), lambda r: r.abort())
    ign = ("clarity", "googletagmanager", "google-analytics", "ERR_FAILED", "firestore", "Firestore", "permission", "Permission")
    pg.on("console", lambda m: errs.append(m.text) if m.type == "error" and not any(k in m.text for k in ign) else None)
    pg.on("pageerror", lambda e: errs.append("PAGEERROR " + str(e)))
def mob(b): return b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, device_scale_factor=2)
def desk(b): return b.new_context(viewport={"width": 1280, "height": 860})

def gesture(pg, kind, secs=1.6, amp=0.09, hz=2.0):
    pg.evaluate("""([kind,secs,amp,hz])=>{
      for(var i=0;i<40;i++) ObsTest.landmarks(0,0.5,33);
      var n=Math.round(secs*30);
      for(var i=0;i<n;i++){ var t=i/30, s=Math.sin(2*Math.PI*hz*t)*amp, yaw=0, pitch=0.5;
        if(kind==='nod') pitch+=s; else if(kind==='shake') yaw+=s; else if(kind==='noise'){yaw+=(Math.random()-.5)*0.01;pitch+=(Math.random()-.5)*0.01}
        ObsTest.landmarks(yaw,pitch,33); }
    }""", [kind, secs, amp, hz])

def geom(pg):
    return pg.evaluate("()=>{var o={};['tYes','tNo','tGame'].forEach(function(id){var r=document.getElementById(id).getBoundingClientRect();o[id]=[Math.round(r.left),Math.round(r.top),Math.round(r.width),Math.round(r.height)]});return o}")

def cricket(pg, tag, tries=400):
    """wait (polling every animation frame via rAF-speed polls) until the ball is at the bat, then tap the pitch"""
    for _ in range(tries):
        b = pg.evaluate("ObsTest.ball()")
        if b and not b["hit"] and 0.95 <= b["p"] <= 1.05:
            pg.locator("#cgCanvas").click(position={"x": 20, "y": 20}, force=True); pg.wait_for_timeout(200)
            if pg.evaluate("ObsTest.state()")["runs"] > 0: return True
        pg.wait_for_timeout(15)
    return pg.evaluate("ObsTest.state()")["runs"] > 0

def run_touch(p, L, mobile):
    tag = f"L{L} {'mobile' if mobile else 'desktop'}"
    b = p.chromium.launch(); ctx = mob(b) if mobile else desk(b)
    pg = ctx.new_page(); ga = []; errs = []; hook(pg, ga, errs)
    pg.goto(BASE + f"observability.html?test=1&layout={L}&round_s=60&q_s=30"); pg.wait_for_timeout(600)
    check(f"[{tag}] banner", "Coimbatore exclusive" in pg.text_content("#banner") and "DevFest" in pg.text_content("#banner"))
    pg.click("#btnTap"); pg.wait_for_selector("#play:not([hidden])"); pg.wait_for_timeout(800)
    g = geom(pg)
    if L == "1": ok = abs(g["tYes"][1] - g["tNo"][1]) < 3 and g["tNo"][0] > g["tYes"][0] and g["tGame"][1] >= g["tYes"][1] + g["tYes"][3] - 3 and g["tGame"][2] > g["tYes"][2] * 1.8
    else: ok = abs(g["tYes"][0] - g["tNo"][0]) < 3 and g["tNo"][1] > g["tYes"][1] and g["tGame"][0] >= g["tYes"][0] + g["tYes"][2] - 3 and g["tGame"][3] > g["tYes"][3] * 1.5
    check(f"[{tag}] layout {L} geometry", ok, g)
    check(f"[{tag}] question mock shown", pg.locator("#qMock svg").count() == 1)
    # answer: correct for scored, any for poll
    st = pg.evaluate("ObsTest.state()"); a = st["key"] or "yes"
    pg.click("#tYes" if a == "yes" else "#tNo"); pg.wait_for_timeout(300)
    st2 = pg.evaluate("ObsTest.state()")
    check(f"[{tag}] tap answer recorded", st2["answered"] == 1 and st2["answers"][0]["m"] == "tap", st2["answers"])
    pg.wait_for_timeout(1000)
    got = cricket(pg, tag)
    check(f"[{tag}] cricket playable (tap at right moment scores runs)", got, pg.evaluate("ObsTest.state()")["hits"])
    pg.screenshot(path=S + f"obs_layout{L}_{'mobile' if mobile else 'desktop'}.png")
    # wait for round end via short test round? use stop by hiding page
    pg.evaluate("Object.defineProperty(document,'hidden',{value:true,configurable:true});document.dispatchEvent(new Event('visibilitychange'))"); pg.wait_for_timeout(500)
    check(f"[{tag}] result card", pg.is_visible("#result"), pg.text_content("#rMeta"))
    pg.screenshot(path=S + f"obs_result_L{L}_{'mobile' if mobile else 'desktop'}.png", full_page=True)
    pg.wait_for_timeout(7500)
    names = [x["en"] for x in ga]
    for need in ["obs_layout_view", "obs_consent", "obs_round_start", "obs_answer"]: check(f"[{tag}] GA {need}", need in names)
    lv = [x for x in ga if x["en"] == "obs_layout_view"]; check(f"[{tag}] GA logs layout", lv and lv[0].get("ep.layout") == L, lv[:1])
    check(f"[{tag}] GA obs_cricket", "obs_cricket" in names)
    check(f"[{tag}] GA params <=100", all(len(v) <= 100 for x in ga for k, v in x.items() if k.startswith("ep.")))
    check(f"[{tag}] no console errors", not errs, errs[:3]); b.close()

def run_head(p):
    b = p.chromium.launch(args=CAM); ctx = mob(b); ctx.grant_permissions(["camera"])
    pg = ctx.new_page(); ga = []; errs = []; hook(pg, ga, errs)
    pg.add_init_script("window.__tr=[];(function(){var o=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);navigator.mediaDevices.getUserMedia=function(c){return o(c).then(function(s){s.getTracks().forEach(function(t){window.__tr.push(t)});return s})}})()")
    pg.goto(BASE + "observability.html?test=1&layout=1&q_s=30"); pg.click("#btnEnable")
    pg.wait_for_selector("#headcheck:not([hidden])", timeout=60000); pg.wait_for_timeout(800)
    pg.screenshot(path=S + "obs_headcheck_mobile.png")
    gesture(pg, "noise", secs=1.2)   # neutral ~1.3 s -> baseline
    pg.wait_for_selector("#play:not([hidden])", timeout=8000)
    check("[head] head check (~1 s) leads to round, camera on", pg.evaluate("ObsTest.state()")["mode"] == "head")
    n0 = pg.evaluate("ObsTest.state()")["answered"]
    gesture(pg, "noise"); check("[head] noise does not answer", pg.evaluate("ObsTest.state()")["answered"] == n0)
    gesture(pg, "nod"); st = pg.evaluate("ObsTest.state()")
    check("[head] NOD -> YES", st["answered"] == n0 + 1 and st["answers"][-1] == {**st["answers"][-1], "a": "yes", "m": "nod"}, st["answers"][-1:])
    pg.screenshot(path=S + "obs_after_nod_mobile.png")
    pg.wait_for_timeout(1100)
    gesture(pg, "shake"); st = pg.evaluate("ObsTest.state()")
    check("[head] SHAKE -> NO", st["answered"] == n0 + 2 and st["answers"][-1]["a"] == "no" and st["answers"][-1]["m"] == "shake", st["answers"][-1:])
    pg.evaluate("Object.defineProperty(document,'hidden',{value:true,configurable:true});document.dispatchEvent(new Event('visibilitychange'))"); pg.wait_for_timeout(600)
    check("[head] camera stopped at end", pg.evaluate("window.__tr.map(function(t){return t.readyState})") == ["ended"])
    check("[head] result shows Tanglish camera line", "Video edhuvum store aagala" in pg.text_content("#result"))
    pg.wait_for_timeout(7500)
    ans = [(x.get("ep.answer"), x.get("ep.method")) for x in ga if x["en"] == "obs_answer"]
    check("[head] GA obs_answer nod/shake", ("yes", "nod") in ans and ("no", "shake") in ans, ans)
    check("[head] no console errors", not errs, errs[:3]); b.close()

def run_denied(p):
    b = p.chromium.launch(args=CAM); ctx = mob(b)
    pg = ctx.new_page(); ga = []; errs = []; hook(pg, ga, errs)
    pg.add_init_script("navigator.mediaDevices.getUserMedia=function(){return Promise.reject(new DOMException('Permission denied','NotAllowedError'))}")
    pg.goto(BASE + "observability.html?test=1&layout=2"); pg.click("#btnEnable")
    pg.wait_for_selector("#play:not([hidden])", timeout=60000); pg.wait_for_timeout(500)
    check("[denied] falls back to tap", pg.evaluate("ObsTest.state()")["mode"] == "touch")
    pg.click("#tYes"); pg.wait_for_timeout(300)
    check("[denied] tap YES works", pg.evaluate("ObsTest.state()")["answered"] == 1)
    pg.wait_for_timeout(7000)
    check("[denied] GA obs_fallback", "obs_fallback" in [x["en"] for x in ga])
    check("[denied] no console errors", not errs, errs[:3]); b.close()

def run_live(p):
    b = p.chromium.launch()
    for mobile in (True, False):
        ctx = mob(b) if mobile else desk(b); pg = ctx.new_page(); ga = []; errs = []; hook(pg, ga, errs)
        pg.goto(BASE + "live.html?test=1"); pg.wait_for_timeout(6000)
        st = pg.evaluate("LiveTest.state()")
        check(f"[live {'mobile' if mobile else 'desktop'}] waiting-for-rule state (Firestore blocks obs_*)", st["blocked"] and st["status"] == "blocked" and pg.is_visible("#notice"), st)
        check(f"[live {'mobile' if mobile else 'desktop'}] no fake numbers", pg.text_content("#a1") == "–" and pg.text_content("#t2") == "–")
        pg.screenshot(path=S + f"obs_live_dashboard_{'mobile' if mobile else 'desktop'}.png", full_page=True)
        check(f"[live {'mobile' if mobile else 'desktop'}] no console errors", not errs, errs[:3]); ctx.close()
    b.close()

def run_index(p):
    b = p.chromium.launch(); ctx = mob(b); pg = ctx.new_page(); errs = []; hook(pg, [], errs)
    pg.goto(BASE); pg.wait_for_url(re.compile(r"observability\.html"), timeout=8000)
    check("[index] root redirects to observability.html", pg.url.endswith("observability.html"), pg.url)
    pg.goto(BASE + "?stay=1"); pg.wait_for_timeout(1500); print("   stay url:", pg.url)
    links = pg.eval_on_selector_all(".links a", "a=>a.map(x=>x.getAttribute('href'))")
    check("[index] launcher links (stay=1)", links == ["mango.html", "feed.html", "gaze.html", "live.html"], links)
    pg.screenshot(path=S + "obs_index_launcher_mobile.png")
    pg.goto(BASE + "mango.html"); pg.wait_for_timeout(2500)
    pg.click("#btnStart") if pg.is_visible("#btnStart") else None
    pg.wait_for_timeout(2500)
    ok = pg.locator("#field").count() == 1 and pg.evaluate("()=>{var f=document.getElementById('field');return f && f.children.length>0}")
    print("   mango field children:", pg.evaluate("()=>document.getElementById('field').children.length"), "score:", pg.text_content("#score"))
    pg.screenshot(path=S + "obs_mango_mobile.png")
    check("[mango] mango.html loads with game canvas", ok)
    check("[index/mango] no console errors", not errs, errs[:3]); b.close()

if __name__ == "__main__":
    with sync_playwright() as p:
        run_touch(p, "1", True); run_touch(p, "2", True); run_touch(p, "2", False); run_head(p); run_denied(p); run_live(p); run_index(p)
    print("\nFAILED:" if fails else "\nALL PASSED", fails if fails else "")
