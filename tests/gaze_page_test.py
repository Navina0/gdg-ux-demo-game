import sys, time, json, re
from urllib.parse import parse_qs, urlparse
from playwright.sync_api import sync_playwright

BASE = "http://localhost:8141/gaze.html?test=1"
SHOTS = "/workspace/mc-gaze-shots/"
ARGS = ["--use-fake-device-for-media-stream"]
res = {}
QUICK = "/workspace/mc-feed-shots/"
SPY = """window.__L={click:0,mousemove:0};(function(){var a=EventTarget.prototype.addEventListener,r=EventTarget.prototype.removeEventListener;
EventTarget.prototype.addEventListener=function(t,f,o){if(this===document&&(t==='click'||t==='mousemove'))window.__L[t]++;return a.call(this,t,f,o)};
EventTarget.prototype.removeEventListener=function(t,f,o){if(this===document&&(t==='click'||t==='mousemove'))window.__L[t]--;return r.call(this,t,f,o)}})()"""
TRACKS = "window.__tr=[];(function(){var o=navigator.mediaDevices&&navigator.mediaDevices.getUserMedia;if(!o)return;var f=o.bind(navigator.mediaDevices);navigator.mediaDevices.getUserMedia=function(c){return f(c).then(function(s){s.getTracks().forEach(function(t){window.__tr.push(t)});return s})}})()"

def hook(pg, ga, errs):
    def on_route(route):
        req = route.request
        q = parse_qs(urlparse(req.url).query)
        body = (req.post_data or "").strip()
        if body:
            for b in body.splitlines():
                p = parse_qs(b)
                ev = (p.get("en") or [None])[0]
                if ev:
                    d = {k: v[0] for k, v in p.items() if k.startswith(("ep.", "epn."))}
                    ga.append({"en": ev, "tid": (q.get("tid") or [None])[0], **d})
        else:
            ev = (q.get("en") or [None])[0]
            if ev:
                d = {k: v[0] for k, v in q.items() if k.startswith(("ep.", "epn."))}
                ga.append({"en": ev, "tid": (q.get("tid") or [None])[0], **d})
        route.fulfill(status=204, body="")
    pg.route(re.compile(r".*google-analytics\.com/.*collect.*"), on_route)
    pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
    pg.on("pageerror", lambda e: errs.append("PAGEERROR " + str(e)))

def names(ga): return [g["en"] for g in ga]

def run_camera(p, mobile):
    b = p.chromium.launch(args=ARGS + ["--use-fake-ui-for-media-stream"])
    ctx = b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, device_scale_factor=2,
                        permissions=["camera"]) if mobile else b.new_context(viewport={"width": 1100, "height": 800}, permissions=["camera"])
    pg = ctx.new_page(); ga = []; errs = []; hook(pg, ga, errs); pg.add_init_script(TRACKS); pg.add_init_script(SPY)
    pg.goto(BASE, wait_until="load"); pg.wait_for_timeout(800)
    pg.screenshot(path=SHOTS + ("1_consent_mobile.png" if mobile else "1_consent_desktop.png"))
    pg.click("#btnEnable")
    pg.wait_for_selector(".cdot", timeout=60000)
    pg.wait_for_timeout(500)
    # webgazer's own preview must be hidden
    hid = pg.evaluate("""()=>{var o=[];['webgazerVideoContainer','webgazerVideoFeed','webgazerFaceOverlay','webgazerFaceFeedbackBox'].forEach(function(id){var n=document.getElementById(id);if(n){var r=n.getBoundingClientRect();o.push([id,Math.round(r.left),getComputedStyle(n).opacity])}});return o}""")
    print("webgazer preview nodes (off-screen/opacity0):", hid)
    dots = pg.query_selector_all(".cdot"); print("quick calibration: dots on screen at once =", len(dots), "| Skip visible from start:", pg.is_visible(".cskip"))
    prog = []
    for i in range(5):
        prog.append(pg.text_content("#calibSub").split("·")[-1].strip())
        if i == 2: pg.screenshot(path=QUICK + ("quick_gaze_calib_mobile.png" if mobile else "quick_gaze_calib_desktop.png"))
        pg.click(".cdot"); pg.wait_for_timeout(450)
    print("progress counter:", prog, "OK" if prog == ["0/5", "1/5", "2/5", "3/5", "4/5"] else "BAD")
    pg.wait_for_selector("#stageWrap:not([hidden])", timeout=10000)
    print("calibration:", pg.evaluate("AttnTest.cal()"), "| training listeners:", pg.evaluate("window.__L"), "| learn note:", pg.is_visible("#learnNote"), pg.text_content("#learnNote"))
    pg.screenshot(path=SHOTS + ("2_session_mobile_start.png" if mobile else "2_session_desktop_start.png"))
    # simulate gaze: ~65% on the boy side, rest girl, a few off-picture; 60 points
    box = pg.eval_on_selector("#stage", "e=>{var r=e.getBoundingClientRect();return [r.left,r.top,r.width,r.height]}")
    import random; random.seed(3)
    for i in range(60):
        r = random.random()
        if r < 0.62: x, y = 0.18 + random.random()*0.2, 0.2 + random.random()*0.6
        elif r < 0.95: x, y = 0.62 + random.random()*0.2, 0.2 + random.random()*0.6
        else: x, y = 1.2, 0.5
        pg.evaluate("([x,y])=>AttnTest.feed(x,y)", [box[0]+x*box[2], box[1]+y*box[3]])
        pg.wait_for_timeout(20)
    pg.wait_for_timeout(500)
    st = pg.evaluate("AttnTest.state()"); print("state mid-session", st)
    print("pct boy/girl:", pg.text_content("#pctBoy"), pg.text_content("#pctGirl"), "|", pg.text_content("#nText"), pg.text_content("#offText"))
    # heatmap canvas has pixels in both colours?
    px = pg.evaluate("""()=>{var c=document.getElementById('heat'),x=c.getContext('2d'),d=x.getImageData(0,0,c.width,c.height).data,b=0,g=0;for(var i=0;i<d.length;i+=4){if(d[i+3]>20){if(d[i+2]>d[i]) b++; else g++;}}return {blue:b,pink:g}}""")
    print("heat pixels", px)
    pg.screenshot(path=SHOTS + ("3_heatmap_mobile.png" if mobile else "3_heatmap_desktop.png"))
    pg.check("#chkDot")
    pg.click("#btnStop"); pg.wait_for_selector("#result:not([hidden])", timeout=5000); pg.wait_for_timeout(400)
    print("camera tracks after stop (readyState):", pg.evaluate("window.__tr.map(function(t){return t.kind+':'+t.readyState})"))
    print("result:", pg.text_content("#resultText"))
    pg.screenshot(path=SHOTS + ("4_result_mobile.png" if mobile else "4_result_desktop.png"), full_page=True)
    pg.wait_for_timeout(7000)
    print("GA events:", names(ga))
    for g in ga:
        if g["en"] in ("attention_batch", "attention_summary", "attention_calibrated", "attention_session_start", "attention_consent"):
            print("  ", json.dumps(g)[:330])
    mx = max([len(v) for g in ga for k, v in g.items() if k.startswith("ep.")] or [0]); print("max GA param string len:", mx, "| tid", {g.get('tid') for g in ga})
    print("console errors:", [e for e in errs if "clarity" not in e.lower()])
    b.close()

def run_denied(p):
    # real denial: no fake-ui flag + no camera permission => Chromium headless denies the prompt
    b = p.chromium.launch(args=ARGS)
    ctx = b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, device_scale_factor=2)
    pg = ctx.new_page(); ga = []; errs = []; hook(pg, ga, errs); pg.add_init_script(TRACKS)
    pg.goto(BASE, wait_until="load"); pg.click("#btnEnable")
    pg.wait_for_function("document.body.dataset.phase==='session'", timeout=60000)
    print("denied path -> mode:", pg.evaluate("AttnTest.state().mode"), "| blurred:", pg.evaluate("document.getElementById('stage').classList.contains('blurred')"))
    box = pg.eval_on_selector("#stage", "e=>{var r=e.getBoundingClientRect();return [r.left,r.top,r.width,r.height]}")
    pg.screenshot(path=SHOTS + "5_denied_blurred_mobile.png")
    for fx, fy in [(.25,.5),(.28,.4),(.3,.6),(.72,.45),(.7,.55),(.5,.9),(.2,.3)]:
        pg.touchscreen.tap(box[0]+fx*box[2], box[1]+fy*box[3]); pg.wait_for_timeout(150)
    print("pct after taps:", pg.text_content("#pctBoy"), pg.text_content("#pctGirl"), "|", pg.text_content("#nText"), "|", pg.text_content("#srcText"))
    px = pg.evaluate("""()=>{var c=document.getElementById('heat'),x=c.getContext('2d'),d=x.getImageData(0,0,c.width,c.height).data,n=0;for(var i=3;i<d.length;i+=4){if(d[i]>20)n++}var r=document.getElementById('reveal'),y=r.getContext('2d'),e=y.getImageData(0,0,r.width,r.height).data,m=0;for(var j=3;j<e.length;j+=4){if(e[j]>20)m++}return {heat:n,reveal:m}}""")
    print("canvas pixels", px)
    pg.screenshot(path=SHOTS + "6_tap_reveal_heatmap_mobile.png")
    pg.click("#btnStop"); pg.wait_for_timeout(7000)
    print("GA events:", names(ga))
    for g in ga:
        if g["en"] in ("attention_summary", "attention_fallback", "attention_batch", "attention_session_start"): print("  ", json.dumps(g)[:300])
    print("console errors:", [e for e in errs if "clarity" not in e.lower() and "NotAllowed" not in e and "Permission" not in e])
    print("(raw errors incl. expected permission one:", [e[:90] for e in errs if "clarity" not in e.lower()], ")")
    b.close()

def run_denied_sim(p):
    # user taps "Block" on the browser prompt: getUserMedia rejects with NotAllowedError
    b = p.chromium.launch(args=ARGS)
    ctx = b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    pg = ctx.new_page(); ga = []; errs = []; hook(pg, ga, errs)
    pg.add_init_script("navigator.mediaDevices.getUserMedia=function(){return Promise.reject(new DOMException('Permission denied','NotAllowedError'))}")
    pg.goto(BASE, wait_until="load"); pg.click("#btnEnable")
    pg.wait_for_function("document.body.dataset.phase==='session'", timeout=30000)
    print("NotAllowedError -> mode:", pg.evaluate("AttnTest.state().mode"), "| blurred:", pg.evaluate("document.getElementById('stage').classList.contains('blurred')"))
    pg.wait_for_timeout(7000)
    print("GA events:", names(ga)); [print("  ", json.dumps(g)[:260]) for g in ga if g["en"] == "attention_fallback"]
    print("console errors:", errs); b.close()

def run_tap_choice(p):
    b = p.chromium.launch(args=ARGS)
    ctx = b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    pg = ctx.new_page(); ga = []; errs = []; hook(pg, ga, errs); pg.add_init_script(TRACKS)
    pg.goto(BASE, wait_until="load"); pg.click("#btnTap")
    st = pg.evaluate("AttnTest.state()"); print("tap choice -> state", st, "| camera tracks", pg.evaluate("AttnTest.streams()"))
    box = pg.eval_on_selector("#stage", "e=>{var r=e.getBoundingClientRect();return [r.left,r.top,r.width,r.height]}")
    for i in range(30): pg.touchscreen.tap(box[0]+(0.1+0.8*(i%10)/9)*box[2], box[1]+(0.2+0.5*((i*7)%10)/9)*box[3]); pg.wait_for_timeout(30)
    pg.wait_for_timeout(300)
    pg.evaluate("Object.defineProperty(document,'hidden',{get:()=>true,configurable:true});document.dispatchEvent(new Event('visibilitychange'))"); pg.wait_for_timeout(7000)
    print("session running after page hide:", pg.evaluate("AttnTest.state().running"))
    print("GA events:", names(ga)); 
    for g in ga:
        if g["en"] == "attention_batch": print("  ", json.dumps(g)[:300])
    # page hide stops session
    pg.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    print("console errors:", errs)
    b.close()

def run_noface(p):
    b = p.chromium.launch(args=ARGS + ["--use-fake-ui-for-media-stream"])
    ctx = b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, permissions=["camera"])
    pg = ctx.new_page(); ga = []; errs = []; hook(pg, ga, errs); pg.add_init_script(TRACKS)
    pg.goto(BASE, wait_until="load"); pg.click("#btnEnable"); pg.wait_for_selector(".cdot", timeout=60000)
    for _ in range(5): pg.click(".cdot"); pg.wait_for_timeout(200)
    pg.wait_for_function("document.body.dataset.phase==='session'", timeout=10000)
    print("session started in", pg.evaluate("AttnTest.state().mode"), "- waiting for no-face fallback (9 s)…")
    pg.wait_for_function("AttnTest.state() && AttnTest.state().mode==='tap'", timeout=30000)
    pg.wait_for_timeout(7000); print("GA events:", names(ga)); print("fell back to tap; camera tracks:", pg.evaluate("window.__tr.map(function(t){return t.kind+':'+t.readyState})"))
    print("GA events:", names(ga))
    b.close()

def run_skip(p):
    b = p.chromium.launch(args=ARGS + ["--use-fake-ui-for-media-stream"])
    ctx = b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, device_scale_factor=2, permissions=["camera"])
    pg = ctx.new_page(); ga = []; errs = []; hook(pg, ga, errs); pg.add_init_script(TRACKS); pg.add_init_script(SPY)
    pg.goto(BASE, wait_until="load"); pg.click("#btnEnable"); pg.wait_for_selector(".cdot", timeout=60000); pg.wait_for_timeout(300)
    pg.screenshot(path=QUICK + "quick_gaze_skip_button_mobile.png")
    pg.click(".cdot"); pg.wait_for_timeout(300)
    pg.click(".cskip"); pg.wait_for_function("document.body.dataset.phase==='session'", timeout=5000); pg.wait_for_timeout(400)
    print("skip -> state:", pg.evaluate("AttnTest.state()"), "| cal:", pg.evaluate("AttnTest.cal()"), "| training listeners:", pg.evaluate("window.__L"),
          "| learn note:", pg.is_visible("#learnNote"), "| camera tracks:", pg.evaluate("window.__tr.map(function(t){return t.readyState})"))
    pg.screenshot(path=QUICK + "quick_gaze_after_skip_mobile.png")
    pg.click("#btnStop"); pg.wait_for_timeout(7000)
    print("GA events:", names(ga)); [print("  ", json.dumps(g)[:260]) for g in ga if g["en"] in ("attention_calibrated", "attention_fallback")]
    print("camera tracks after stop:", pg.evaluate("window.__tr.map(function(t){return t.readyState})"))
    print("console errors:", errs); b.close()

which = sys.argv[1:] or ["cam_mobile", "cam_desktop", "skip", "denied", "denied_sim", "tap", "noface"]
with sync_playwright() as p:
    for w in which:
        print("\n===== " + w + " =====")
        try:
            {"cam_mobile": lambda: run_camera(p, True), "cam_desktop": lambda: run_camera(p, False), "denied": lambda: run_denied(p),
             "tap": lambda: run_tap_choice(p), "denied_sim": lambda: run_denied_sim(p), "noface": lambda: run_noface(p), "skip": lambda: run_skip(p)}[w]()
        except Exception as e:
            print("TEST FAILED:", type(e).__name__, str(e)[:600])
