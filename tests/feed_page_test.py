"""Playwright checks for feed.html (run: python3 -m http.server 8141 in the repo root, then python3 tests/feed_page_test.py).
GA requests are intercepted and fulfilled with 204 so nothing real is sent."""
import sys, time, json, re, math, random
from urllib.parse import parse_qs, urlparse
from playwright.sync_api import sync_playwright

PORT = 8141
BASE = f"http://localhost:{PORT}/feed.html?test=1&layout_s=60&q_s=30"
SHOTS = "/workspace/mc-feed-shots/"
ARGS = ["--use-fake-device-for-media-stream"]
TRACKS = "window.__tr=[];(function(){var o=navigator.mediaDevices&&navigator.mediaDevices.getUserMedia;if(!o)return;var f=o.bind(navigator.mediaDevices);navigator.mediaDevices.getUserMedia=function(c){return f(c).then(function(s){s.getTracks().forEach(function(t){window.__tr.push(t)});return s})}})()"
SPY = """window.__L={click:0,mousemove:0};(function(){var a=EventTarget.prototype.addEventListener,r=EventTarget.prototype.removeEventListener;
EventTarget.prototype.addEventListener=function(t,f,o){if(this===document&&(t==='click'||t==='mousemove'))window.__L[t]++;return a.call(this,t,f,o)};
EventTarget.prototype.removeEventListener=function(t,f,o){if(this===document&&(t==='click'||t==='mousemove'))window.__L[t]--;return r.call(this,t,f,o)}})()"""
DENY = "navigator.mediaDevices.getUserMedia=function(){return Promise.reject(new DOMException('Permission denied','NotAllowedError'))}"
fails = []

def check(name, ok, info=""):
    print(("PASS " if ok else "FAIL ") + name + (" — " + str(info) if info != "" else ""))
    if not ok: fails.append(name)

def hook(pg, ga, errs):
    def on_route(route):
        req = route.request; q = parse_qs(urlparse(req.url).query); body = (req.post_data or "").strip()
        lines = body.splitlines() if body else [urlparse(req.url).query]
        for b in lines:
            p = parse_qs(b); ev = (p.get("en") or [None])[0]
            if not ev and body: p = {**q, **p}; ev = (p.get("en") or [None])[0]
            if ev: ga.append({"en": ev, **{k: v[0] for k, v in p.items() if k.startswith(("ep.", "epn."))}})
        route.fulfill(status=204, body="")
    pg.route(re.compile(r".*google-analytics\.com/.*collect.*"), on_route)
    pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
    pg.on("pageerror", lambda e: errs.append("PAGEERROR " + str(e)))

def st(pg): return pg.evaluate("FeedTest.state()")
def lm(yaw, pitch):  # synthetic MediaPipe landmarks: face 100x100 px
    P = [[0, 0, 0]] * 468; P = list(P)
    P[234] = [0, 50, 0]; P[454] = [100, 50, 0]; P[10] = [50, 0, 0]; P[152] = [50, 100, 0]; P[1] = [50 + yaw * 100, 50 + (pitch - 0.5) * 100, 0]
    return P
def head(pg, kind, secs=1.6, amp=0.09, hz=2.0):
    """feed neutral for 2.4 s (baseline), then a nod/shake/slow-turn/noise burst, 30 fps"""
    pg.evaluate("""([a,b])=>{ for(var i=0;i<72;i++) FeedTest.landmarks(a, 33) }""", [[0, 0], 0]) if False else None
    js = """([kind,secs,amp,hz,P0])=>{
      function mk(yaw,pitch){var P=new Array(468).fill([0,0,0]);P[234]=[0,50,0];P[454]=[100,50,0];P[10]=[50,0,0];P[152]=[50,100,0];P[1]=[50+yaw*100,pitch*100,0];return P}
      for(var i=0;i<72;i++) FeedTest.landmarks(mk(0,0.5),33);
      var n=Math.round(secs*30), out=null;
      for(var i=0;i<n;i++){ var t=i/30, yaw=0, pitch=0.5, s=Math.sin(2*Math.PI*hz*t)*amp;
        if(kind==='nod') pitch+=s; else if(kind==='shake') yaw+=s; else if(kind==='noise'){yaw+=(Math.random()-.5)*0.01;pitch+=(Math.random()-.5)*0.01}
        else if(kind==='slowturn'){yaw+= (i/n)*0.12}
        FeedTest.landmarks(mk(yaw,pitch),33); if(i===Math.round(n*0.35)) out=document.getElementById('ringYes').style.strokeDashoffset+'|'+document.getElementById('ringNo').style.strokeDashoffset }
      return out }"""
    return pg.evaluate(js, [kind, secs, amp, hz, 0])

def tile_center(pg, tile):
    r = pg.evaluate("FeedTest.tileRects()")[tile]; return r["x"] + r["w"] / 2, r["y"] + r["h"] / 2

def run_camera(p, mobile):
    tag = "mobile" if mobile else "desktop"
    b = p.chromium.launch(args=ARGS + ["--use-fake-ui-for-media-stream"])
    ctx = b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, device_scale_factor=2, permissions=["camera"]) if mobile \
        else b.new_context(viewport={"width": 1100, "height": 800}, permissions=["camera"])
    pg = ctx.new_page(); ga = []; errs = []; hook(pg, ga, errs); pg.add_init_script(TRACKS); pg.add_init_script(SPY)
    pg.goto(BASE + "&order=AB", wait_until="load"); pg.wait_for_timeout(700)
    pg.screenshot(path=SHOTS + f"1_consent_{tag}.png")
    pg.click("#btnEnable"); pg.wait_for_selector(".cdot", timeout=60000); pg.wait_for_timeout(400)
    pg.screenshot(path=SHOTS + f"2_calibration_{tag}.png")
    dots = pg.query_selector_all(".cdot"); check(f"[{tag}] quick calibration: one animated dot at a time", len(dots) == 1, len(dots))
    check(f"[{tag}] Skip button visible from the start", pg.is_visible(".cskip"), pg.text_content(".cskip"))
    prog = []
    for i in range(5):
        prog.append(pg.text_content("#calibSub").split("·")[-1].strip())
        if i == 2: pg.screenshot(path=SHOTS + f"quick_feed_calib_{tag}.png")
        pg.click(".cdot"); pg.wait_for_timeout(450)
    check(f"[{tag}] progress counter 0/5..4/5", prog == ["0/5", "1/5", "2/5", "3/5", "4/5"], prog)
    pg.wait_for_selector("#play:not([hidden])", timeout=10000); pg.wait_for_timeout(500)
    c = pg.evaluate("FeedTest.cal()"); check(f"[{tag}] quick5 calibration done, ~5 s or less", c["method"] == "quick5" and c["taps"] == 5 and c["sec"] <= 6, c)
    print(f"   quick calibration time ({tag}):", c["sec"], "s")
    check(f"[{tag}] WebGazer click/move training listeners still on", pg.evaluate("window.__L") == {"click": 1, "mousemove": 1}, pg.evaluate("window.__L"))
    check(f"[{tag}] learning note shown", pg.is_visible("#learnNote"), pg.text_content("#learnNote"))
    s = st(pg); check(f"[{tag}] gaze session, layout A first", s["mode"] == "gaze" and s["layout"] == "A", s["mode"])
    # --- layout A: gaze mostly on the game
    random.seed(5)
    for i in range(80):
        r = random.random()
        t = "game" if r < 0.6 else ("s1" if r < 0.85 else "s2")
        rc = pg.evaluate("FeedTest.tileRects()")[t]
        pg.evaluate("([x,y])=>FeedTest.gaze(x,y)", [rc["x"] + rc["w"] * (0.15 + random.random() * 0.7), rc["y"] + rc["h"] * (0.15 + random.random() * 0.7)])
    pg.evaluate("FeedTest.gaze(5,5)")  # off tile
    pg.wait_for_timeout(300)
    s = st(pg); on = s["counts"]["game"] + s["counts"]["s1"] + s["counts"]["s2"]
    check(f"[{tag}] A gaze counts mapped to tiles", s["counts"]["game"] > s["counts"]["s1"] > 0 and s["counts"]["s2"] > 0 and s["counts"]["off"] >= 1, s["counts"])
    check(f"[{tag}] live % shown", pg.text_content("#pGame").endswith("%") and int(pg.text_content("#pGame")[:-1]) > 40, pg.text_content("#pGame"))
    px = pg.evaluate("""()=>{var c=document.getElementById('heat'),x=c.getContext('2d'),d=x.getImageData(0,0,c.width,c.height).data,n=0;for(var i=3;i<d.length;i+=4)if(d[i]>20)n++;return n}""")
    check(f"[{tag}] heatmap painted", px > 500, px)
    pg.screenshot(path=SHOTS + f"3_layoutA_heatmap_{tag}.png")
    pg.click("#btnNext"); pg.wait_for_selector("#qcard:not([hidden])", timeout=3000); pg.wait_for_timeout(700)
    check(f"[{tag}] question 1 shown, head tracking armed", st(pg)["headEnabled"] and st(pg)["phase"] == "question")
    # --- negative gestures must not answer
    head(pg, "noise"); check(f"[{tag}] noise does not answer", "notice_ad" not in st(pg)["answers"])
    pg.wait_for_timeout(100)
    head(pg, "slowturn", secs=1.2); check(f"[{tag}] one slow turn does not answer", "notice_ad" not in st(pg)["answers"])
    # --- nod => YES (capture the ring mid-gesture)
    pg.evaluate("FeedTest.state()")  # keep alive
    mid = head(pg, "nod", secs=1.6)
    s = st(pg); check(f"[{tag}] NOD -> YES", s["answers"].get("notice_ad") == {"a": "yes", "m": "nod"}, s["answers"])
    pg.screenshot(path=SHOTS + f"4_question_nod_yes_{tag}.png")
    pg.wait_for_selector("#qcard", state="hidden", timeout=4000); pg.wait_for_timeout(300)
    s = st(pg); check(f"[{tag}] layout B next", s["layout"] == "B" and s["phase"] == "layout", s["layout"])
    for i in range(60):
        r = random.random(); t = "s1" if r < 0.5 else ("game" if r < 0.8 else "s2"); rc = pg.evaluate("FeedTest.tileRects()")[t]
        pg.evaluate("([x,y])=>FeedTest.gaze(x,y)", [rc["x"] + rc["w"] * random.random(), rc["y"] + rc["h"] * random.random()])
    pg.screenshot(path=SHOTS + f"5_layoutB_heatmap_{tag}.png")
    pg.click("#btnNext"); pg.wait_for_selector("#qcard:not([hidden])", timeout=3000); pg.wait_for_timeout(700)
    head(pg, "shake", secs=1.6)
    s = st(pg); check(f"[{tag}] SHAKE -> NO", s["answers"].get("easier_game") == {"a": "no", "m": "shake"}, s["answers"])
    pg.screenshot(path=SHOTS + f"6_question_shake_no_{tag}.png")
    pg.wait_for_selector("#result:not([hidden])", timeout=5000); pg.wait_for_timeout(600)
    check(f"[{tag}] result compares A vs B", "Layout A" in pg.text_content("#cmp") and "Layout B" in pg.text_content("#cmp") and "A " in pg.text_content("#resultText"), pg.text_content("#resultText"))
    print("   result:", pg.text_content("#resultText"), "|", pg.text_content("#answerText"))
    check(f"[{tag}] camera tracks ended", all(r == "ended" for r in pg.evaluate("window.__tr.map(function(t){return t.readyState})")) and len(pg.evaluate("window.__tr")) > 0, pg.evaluate("window.__tr.map(function(t){return t.readyState})"))
    pg.screenshot(path=SHOTS + f"7_result_{tag}.png", full_page=True)
    pg.wait_for_timeout(7500)
    n = [g["en"] for g in ga]; print("   GA:", {k: n.count(k) for k in sorted(set(n))})
    for need in ["feed_consent", "feed_calibrated", "feed_session_start", "feed_layout_view", "feed_tile_attention", "feed_answer", "feed_summary"]:
        check(f"[{tag}] GA {need}", need in n)
    ans = [g for g in ga if g["en"] == "feed_answer"]
    check(f"[{tag}] GA feed_answer yes/nod + no/shake", {(a.get("ep.answer"), a.get("ep.method")) for a in ans} == {("yes", "nod"), ("no", "shake")}, [(a.get("ep.answer"), a.get("ep.method")) for a in ans])
    cal = [g for g in ga if g["en"] == "feed_calibrated"]; check(f"[{tag}] GA feed_calibrated method=quick5", len(cal) == 1 and cal[0].get("ep.method") == "quick5", [(g.get("ep.method"), g.get("epn.taps")) for g in cal])
    tl = [g for g in ga if g["en"] == "feed_tile_attention"]
    check(f"[{tag}] tile events carry layout/tile/source=gaze", tl and all(g.get("ep.source") == "gaze" and g.get("ep.layout") in "AB" and g.get("ep.tile") in ("game", "s1", "s2") for g in tl), tl[0] if tl else "")
    check(f"[{tag}] GA params <=100 chars", all(len(v) <= 100 for g in ga for k, v in g.items() if k.startswith("ep.")), max([len(v) for g in ga for k, v in g.items() if k.startswith("ep.")] or [0]))
    sm = [g for g in ga if g["en"] == "feed_summary"]
    if sm: print("   summary:", {k[3:]: v for k, v in sm[0].items() if k.startswith(("ep.", "epn."))})
    check(f"[{tag}] no console errors", not errs, errs[:3]); b.close()

def run_denied(p):
    b = p.chromium.launch(args=ARGS + ["--use-fake-ui-for-media-stream"]); ctx = b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    pg = ctx.new_page(); ga = []; errs = []; hook(pg, ga, errs); pg.add_init_script(DENY)
    pg.goto(BASE, wait_until="load"); pg.wait_for_timeout(500); pg.click("#btnEnable")
    pg.wait_for_selector("#play:not([hidden])", timeout=60000); pg.wait_for_timeout(500)
    s = st(pg); check("[denied] falls back to tap mode", s["mode"] == "tap" and not s["headEnabled"], s["mode"])
    pg.screenshot(path=SHOTS + "8_denied_tap_fallback.png")
    pg.click("#btnNext"); pg.wait_for_selector("#qcard:not([hidden])"); check("[denied] head tracking off, tap buttons work", not st(pg)["headEnabled"])
    pg.click("#btnYes"); pg.wait_for_timeout(1100); pg.click("#btnNext"); pg.wait_for_selector("#qcard:not([hidden])"); pg.click("#btnNo")
    pg.wait_for_selector("#result:not([hidden])", timeout=5000); pg.wait_for_timeout(7500)
    ans = [(g.get("ep.answer"), g.get("ep.method")) for g in ga if g["en"] == "feed_answer"]
    check("[denied] tap answers yes/no logged", ans == [("yes", "tap"), ("no", "tap")], ans)
    fb = [g for g in ga if g["en"] == "feed_fallback"]; check("[denied] feed_fallback event", fb and fb[0].get("ep.reason") == "denied", fb[:1])
    check("[denied] no console errors (except expected)", not [e for e in errs if "Permission" not in e and "denied" not in e.lower()], errs[:3]); b.close()

def run_tap(p, order, mobile=True):
    b = p.chromium.launch(args=ARGS)
    ctx = b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, device_scale_factor=2) if mobile else b.new_context(viewport={"width": 1100, "height": 800})
    pg = ctx.new_page(); ga = []; errs = []; hook(pg, ga, errs)
    pg.goto(BASE + "&order=" + order, wait_until="load"); pg.wait_for_timeout(500); pg.click("#btnTap")
    pg.wait_for_selector("#play:not([hidden])"); pg.wait_for_timeout(300)
    first = order[0]; s = st(pg); check(f"[tap {order}] starts on layout {first}", s["layout"] == first and s["mode"] == "tap", s["layout"])
    # layout geometry
    rc = pg.evaluate("FeedTest.tileRects()")
    if first == "A": check("[tap A] squares stacked left, game tall right", abs(rc["s1"]["x"] - rc["s2"]["x"]) < 2 and rc["s2"]["y"] > rc["s1"]["y"] and rc["game"]["x"] > rc["s1"]["x"] + rc["s1"]["w"] - 2 and rc["game"]["h"] > rc["game"]["w"], {k: [round(v) for v in (r["x"], r["y"], r["w"], r["h"])] for k, r in rc.items()})
    else: check("[tap B] squares side by side, wide game below", abs(rc["s1"]["y"] - rc["s2"]["y"]) < 2 and rc["s2"]["x"] > rc["s1"]["x"] and rc["game"]["y"] > rc["s1"]["y"] + rc["s1"]["h"] - 2 and rc["game"]["w"] > rc["game"]["h"] * 1.5, {k: [round(v) for v in (r["x"], r["y"], r["w"], r["h"])] for k, r in rc.items()})
    check(f"[tap {order}] squares are square", all(abs(rc[k]["w"] - rc[k]["h"]) < 2 for k in ("s1", "s2")), [round(rc[k]["w"]) for k in ("s1", "s2")])
    # game is playable: tap real falling items
    pg.wait_for_timeout(1500); sc0 = pg.evaluate("FeedTest.game()"); hits = 0
    for _ in range(12):
        el = pg.query_selector(".gitem")
        if el:
            bb = el.bounding_box()
            if bb: pg.mouse.click(bb["x"] + bb["width"] / 2, bb["y"] + bb["height"] / 2); hits += 1
        pg.wait_for_timeout(350)
        if pg.evaluate("FeedTest.game()")["score"] > 0: break
    g = pg.evaluate("FeedTest.game()"); check(f"[tap {order}] game playable (items spawn, taps score)", sc0["items"] > 0 and (g["score"] > 0 or g["lives"] < 3), g)
    for t in ("s1", "s2"): x, y = tile_center(pg, t); pg.mouse.click(x, y)
    s = st(pg); check(f"[tap {order}] taps map to tiles", s["counts"]["s1"] >= 1 and s["counts"]["s2"] >= 1 and s["counts"]["game"] >= 1, s["counts"])
    pg.screenshot(path=SHOTS + f"9_tap_layout{first}_{'mobile' if mobile else 'desktop'}.png")
    pg.click("#btnNext"); pg.wait_for_selector("#qcard:not([hidden])"); pg.click("#btnYes"); pg.wait_for_selector("#qcard", state="hidden")
    s = st(pg); check(f"[tap {order}] second layout is {order[1]}", s["layout"] == order[1], s["layout"])
    x, y = tile_center(pg, "game"); pg.mouse.click(x, y); pg.mouse.click(*tile_center(pg, "s1"))
    pg.screenshot(path=SHOTS + f"10_tap_layout{order[1]}_{'mobile' if mobile else 'desktop'}.png")
    pg.click("#btnNext"); pg.wait_for_selector("#qcard:not([hidden])"); pg.click("#btnNo")
    pg.wait_for_selector("#result:not([hidden])", timeout=5000); pg.wait_for_timeout(500)
    if order == "AB": pg.screenshot(path=SHOTS + f"11_result_tap_{'mobile' if mobile else 'desktop'}.png", full_page=True)
    pg.wait_for_timeout(7500); n = [g["en"] for g in ga]
    for need in ["feed_consent", "feed_session_start", "feed_layout_view", "feed_tile_attention", "feed_answer", "feed_summary"]: check(f"[tap {order}] GA {need}", need in n)
    tl = [g for g in ga if g["en"] == "feed_tile_attention"]; check(f"[tap {order}] tile source=tap", tl and all(g.get("ep.source") == "tap" for g in tl))
    check(f"[tap {order}] no console errors", not errs, errs[:3]); b.close()

def run_hide(p):
    b = p.chromium.launch(args=ARGS + ["--use-fake-ui-for-media-stream"]); ctx = b.new_context(viewport={"width": 390, "height": 844}, permissions=["camera"])
    pg = ctx.new_page(); ga = []; errs = []; hook(pg, ga, errs); pg.add_init_script(TRACKS)
    pg.goto(BASE, wait_until="load"); pg.click("#btnEnable"); pg.wait_for_selector(".cdot", timeout=60000)
    for _ in range(5): pg.click(".cdot"); pg.wait_for_timeout(200)
    pg.wait_for_selector("#play:not([hidden])"); pg.wait_for_timeout(300)
    pg.evaluate("Object.defineProperty(document,'hidden',{value:true,configurable:true});document.dispatchEvent(new Event('visibilitychange'))"); pg.wait_for_timeout(600)
    check("[hide] page hidden ends session + stops camera", st(pg)["phase"] == "done" and all(r == "ended" for r in pg.evaluate("window.__tr.map(function(t){return t.readyState})")), pg.evaluate("window.__tr.map(function(t){return t.readyState})"))
    b.close()

def run_skip(p):
    b = p.chromium.launch(args=ARGS + ["--use-fake-ui-for-media-stream"]); ctx = b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, device_scale_factor=2, permissions=["camera"])
    pg = ctx.new_page(); ga = []; errs = []; hook(pg, ga, errs); pg.add_init_script(TRACKS); pg.add_init_script(SPY)
    pg.goto(BASE + "&order=AB", wait_until="load"); pg.click("#btnEnable"); pg.wait_for_selector(".cdot", timeout=60000); pg.wait_for_timeout(300)
    pg.screenshot(path=SHOTS + "quick_feed_skip_button_mobile.png")
    pg.click(".cdot"); pg.wait_for_timeout(300)          # one dot, then skip
    pg.click(".cskip"); pg.wait_for_selector("#play:not([hidden])", timeout=5000); pg.wait_for_timeout(400)
    s = st(pg); c = pg.evaluate("FeedTest.cal()")
    check("[skip] skip starts the GAZE session right away (camera stays on)", s["mode"] == "gaze" and c["cameraOn"] and c["method"] == "skip", (s["mode"], c))
    check("[skip] WebGazer click/move training listeners still on", pg.evaluate("window.__L") == {"click": 1, "mousemove": 1}, pg.evaluate("window.__L"))
    check("[skip] learning note shown", pg.is_visible("#learnNote"), pg.text_content("#learnNote"))
    check("[skip] camera track live", pg.evaluate("window.__tr.map(function(t){return t.readyState})") == ["live"])
    pg.screenshot(path=SHOTS + "quick_feed_after_skip_mobile.png")
    pg.click("#btnStop"); pg.wait_for_selector("#result:not([hidden])", timeout=5000); pg.wait_for_timeout(7500)
    cal = [g for g in ga if g["en"] == "feed_calibrated"]
    check("[skip] GA feed_calibrated method=skip", len(cal) == 1 and cal[0].get("ep.method") == "skip", cal)
    check("[skip] no feed_fallback to tap", not [g for g in ga if g["en"] == "feed_fallback"])
    check("[skip] camera stopped at end", pg.evaluate("window.__tr.map(function(t){return t.readyState})") == ["ended"])
    check("[skip] no console errors", not errs, errs[:3]); b.close()

if __name__ == "__main__":
    with sync_playwright() as p:
        run_camera(p, True); run_camera(p, False); run_denied(p); run_tap(p, "AB"); run_tap(p, "BA"); run_tap(p, "AB", mobile=False); run_hide(p); run_skip(p)
    print("\nFAILED:" if fails else "\nALL PASSED", fails if fails else "")
    sys.exit(1 if fails else 0)
