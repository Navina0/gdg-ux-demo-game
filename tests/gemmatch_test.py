"""Playwright checks for gemmatch.html + gemmatch-live.html (Chromium, fake camera flags, ?test=1 hooks).
Run: python3 -m http.server 8153 (repo root), then python3 tests/gemmatch_test.py. GA/Clarity intercepted; Firestore is real (403 until rules are published)."""
import re, sys, os
from urllib.parse import parse_qs, urlparse
from playwright.sync_api import sync_playwright
BASE = os.environ.get("GM_BASE", "http://localhost:8153/")
S = "/workspace/mc-feed-shots/"
CAM = ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"]
fails = []
def check(n, ok, info=""):
    print(("PASS " if ok else "FAIL ") + n + (f" — {info}" if info != "" else ""))
    if not ok: fails.append(n)
def hook(pg, ga, errs):
    def on_route(route):
        req = route.request; body = (req.post_data_buffer or b"").decode("utf-8", "ignore").strip()
        for b in (body.splitlines() if body else [urlparse(req.url).query]):
            p = parse_qs(b); e = (p.get("en") or [None])[0]
            if e: ga.append({"en": e, **{k: v[0] for k, v in p.items() if k.startswith(("ep.", "epn."))}})
        route.fulfill(status=204, body="")
    pg.route(re.compile(r".*google-analytics\.com/.*collect.*"), on_route)
    pg.route(re.compile(r".*clarity\.ms.*"), lambda r: r.abort())
    ign = ("clarity", "googletagmanager", "google-analytics", "ERR_FAILED", "firestore", "Firestore", "permission", "Permission", "WebChannel", "Failed to load resource", "XNNPACK", "TensorFlow Lite")
    pg.on("console", lambda m: errs.append(m.text) if m.type == "error" and not any(k in m.text for k in ign) else None)
    pg.on("pageerror", lambda e: errs.append("PAGEERROR " + str(e)))
def mob(b): return b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, device_scale_factor=2)
def desk(b): return b.new_context(viewport={"width": 1280, "height": 860})
def st(pg): return pg.evaluate("GemTest.state()")
GRID = [[0,0,3,0,4,5,1]] + [[(c + 2 * r) % 6 for c in range(7)] for r in range(1, 8)]
NAMES = ["gemmatch_view", "gemmatch_start", "gemmatch_match", "gemmatch_item", "gemmatch_ad_viewed", "gemmatch_summary"]

def run_play(p, mobile, L):
    tag = f"{'mobile' if mobile else 'desktop'} L{L}"
    b = p.chromium.launch(); ctx = mob(b) if mobile else desk(b); pg = ctx.new_page(); ga = []; errs = []; hook(pg, ga, errs)
    pg.goto(BASE + f"gemmatch.html?test=1&layout={L}"); pg.wait_for_timeout(400)
    check(f"[{tag}] consent Tanglish + buttons, no calibration", "video store aagaadhu" in pg.text_content("#consent") and pg.is_visible("#btnCam") and pg.locator("[id*=calib]").count() == 0)
    pg.evaluate("GemTest.skipCount()"); pg.click("#btnTouch"); pg.wait_for_function("GemTest.state().phase==='play'")
    pg.wait_for_timeout(900); s = st(pg); check(f"[{tag}] layout {L}, ad region", s["layout"] == L and s["adRegion"] == ("bottom" if L == "A" else "top"), s["adRegion"])
    g = pg.evaluate("(()=>{var a=document.getElementById('ad').getBoundingClientRect(),c=document.getElementById('cv').getBoundingClientRect(),s=document.getElementById('stage').getBoundingClientRect();return {ad:[a.top,a.height],cv:[c.top,c.height],st:[s.top,s.height,s.width],vh:innerHeight}})()")
    pos_ok = (g["ad"][0] > g["cv"][0]) if L == "A" else (g["ad"][0] < g["cv"][0])
    check(f"[{tag}] ad strip {'below' if L == 'A' else 'above'} the board, 3/17 of stage, fits viewport", pos_ok and abs(g["ad"][1] / g["st"][1] - 3 / 17) < 0.02 and g["st"][0] + g["st"][1] <= g["vh"] + 1, g)
    pg.screenshot(path=S + f"gemmatch_game_{'mobile' if mobile else 'desktop'}_{L}.png")
    pg.evaluate("GemTest.pause(true);GemTest.noSides()"); pg.evaluate("(g)=>GemTest.setGrid(g)", GRID)
    # invalid swap reverts
    pg.evaluate("GemTest.swap(0,5,0,6);GemTest.advance(400)"); s = st(pg)
    check(f"[{tag}] non-matching swap reverts", s["grid"][0] == GRID[0] and s["boardState"] == "idle" and s["matches"] == 0, s["grid"][0])
    # real pointer: drag (desktop) or tap-tap (mobile) to swap (0,2)->(0,3)
    a = pg.evaluate("GemTest.cellCenter(0,2)"); bb = pg.evaluate("GemTest.cellCenter(0,3)")
    if mobile: pg.touchscreen.tap(a["x"], a["y"]); pg.wait_for_timeout(80); pg.touchscreen.tap(bb["x"], bb["y"])
    else: pg.mouse.move(a["x"], a["y"]); pg.mouse.down(); pg.mouse.move(a["x"] + 30, a["y"], steps=4); pg.mouse.up()
    pg.wait_for_timeout(80); pg.evaluate("GemTest.advance(3000)"); s = st(pg)
    check(f"[{tag}] swap makes a match-3, scores, board refills", s["matches"] >= 1 and s["score"] >= 30 and all(v >= 0 for row in s["grid"] for v in row) and s["boardState"] == "idle", {k: s[k] for k in ("matches", "score", "boardState")})
    # side items
    pg.evaluate("GemTest.spawnSide('left',3);GemTest.spawnSide('right',5)"); c = pg.evaluate("GemTest.sideCenter('left',3)")
    (pg.touchscreen.tap(c["x"], c["y"]) if mobile else pg.mouse.click(c["x"], c["y"])); pg.wait_for_timeout(80)
    pg.evaluate("GemTest.advance(4000)"); s = st(pg)
    check(f"[{tag}] left sparkle collected by tap, right sparkle missed", s["sideCounts"]["collected_left"] == 1 and s["sideCounts"]["missed_right"] == 1, s["sideCounts"])
    # ad tap
    pg.click("#ad"); s = st(pg); check(f"[{tag}] tap on ad = ad_viewed (tap)", s["ad"]["viewed"] and s["ad"]["method"] == "tap", s["ad"])
    z = s["tapsZone"]; check(f"[{tag}] tap zones count ad region + center + left", z[s["adRegion"]] >= 1 and z["center"] >= 1 and z["left"] >= 1, z)
    check(f"[{tag}] 3x3 tap grid counts", sum(s["tapsGrid"].values()) >= 3, s["tapsGrid"])
    pg.evaluate("GemTest.advance(71000)"); pg.wait_for_selector("#end:not([hidden])")
    t = pg.text_content("#end")
    check(f"[{tag}] end card: ad insight + talk line + side items X/Y", "I decided where to put my ad because I cannot disturb my customer while playing." in t and re.search(r"Side items missed: \d+/\d+", t) and "Ad seen" in t, pg.text_content("#eAd"))
    pg.wait_for_function("window.__fbState!=='saving'", timeout=20000); fbs = pg.evaluate("window.__fbState"); print("   firestore:", fbs, "|", pg.text_content("#eSave"))
    check(f"[{tag}] firestore write handled (ok or blocked->device only)", fbs in ("ok", "blocked"))
    doc = pg.evaluate("window.__lastDoc"); check(f"[{tag}] session doc has layout + rules keys", doc["layout"] == L and set(doc) == {"layout","input","score","matches","max_combo","round_s","gaze_samples","gaze","taps_grid","taps_zone","side","ad_viewed","ad_method","ad_gaze_ms"}, sorted(doc))
    pg.screenshot(path=S + f"gemmatch_end_{'mobile' if mobile else 'desktop'}_{L}.png", full_page=True)
    pg.wait_for_timeout(4000); names = [x["en"] for x in ga]
    for n in NAMES: check(f"[{tag}] GA {n}", n in names)
    check(f"[{tag}] every gemmatch_* GA event carries layout={L}", all(x.get("ep.layout") == L for x in ga if x["en"].startswith("gemmatch_")), [x["en"] for x in ga if x.get("ep.layout") != L and x["en"].startswith("gemmatch")][:4])
    check(f"[{tag}] GA params within limits", all(len(v) <= 100 for x in ga for k, v in x.items() if k.startswith("ep.")) and all(len([k for k in x if k.startswith(("ep.", "epn."))]) <= 25 for x in ga))
    check(f"[{tag}] no console errors", not errs, errs[:3]); b.close()

def run_gaze(p, L):
    b = p.chromium.launch(); ctx = mob(b); pg = ctx.new_page(); ga = []; errs = []; hook(pg, ga, errs)
    pg.goto(BASE + f"gemmatch.html?test=1&layout={L}"); pg.evaluate("GemTest.skipCount()"); pg.click("#btnTouch"); pg.wait_for_function("GemTest.state().phase==='play'")
    pg.evaluate("GemTest.pause(true);GemTest.noSides()")
    N = {"yaw": 0.02, "pitch": 0.01, "ix": 0, "iy": 0}
    pg.evaluate("(N)=>{for(var i=0;i<7;i++)GemTest.feed(N)}", N); check(f"[gaze {L}] silent baseline (7 samples, not counted)", st(pg)["base"] and st(pg)["gazeN"] == 0)
    pg.evaluate("(N)=>{for(var i=0;i<20;i++){GemTest.feed(N);GemTest.advance(150)}}", N)
    check(f"[gaze {L}] centre looks don't trigger ad", not st(pg)["ad"]["viewed"])
    adm = {**N, "pitch": 0.01 + 0.12} if L == "A" else {**N, "pitch": 0.01 - 0.12}
    pg.evaluate("(m)=>{for(var i=0;i<6;i++){GemTest.feed(m);GemTest.advance(150)}}", adm); s = st(pg)
    check(f"[gaze {L}] ≥300 ms gaze on ad zone ({s['adRegion']}) = ad_viewed (gaze)", s["ad"]["viewed"] and s["ad"]["method"] == "gaze" and s["gaze"][s["adRegion"]] >= 2, s["ad"])
    pg.evaluate("(N)=>{for(var i=0;i<4;i++)GemTest.feed(N);for(var i=0;i<4;i++)GemTest.feed({yaw:N.yaw-0.12,pitch:N.pitch,ix:0,iy:0});for(var i=0;i<4;i++)GemTest.feed(N);for(var i=0;i<4;i++)GemTest.feed({yaw:N.yaw+0.12,pitch:N.pitch,ix:0,iy:0})}", N)
    g = st(pg)["gaze"]; check(f"[gaze {L}] right/left regions too", g["right"] > 0 and g["left"] > 0, g)
    check(f"[gaze {L}] no console errors", not errs, errs[:3]); b.close()

def run_camera(p):
    b = p.chromium.launch(args=CAM); ctx = mob(b); ctx.grant_permissions(["camera"]); pg = ctx.new_page(); ga = []; errs = []; hook(pg, ga, errs)
    pg.add_init_script("window.__tr=[];(function(){var o=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);navigator.mediaDevices.getUserMedia=function(c){return o(c).then(function(s){s.getTracks().forEach(function(t){window.__tr.push(t)});return s})}})()")
    pg.goto(BASE + "gemmatch.html?test=1&layout=A"); pg.evaluate("GemTest.skipCount()"); pg.click("#btnCam")
    pg.wait_for_function("GemTest.state().phase==='play'", timeout=90000); s = st(pg)
    check("[camera] fake camera + FaceLandmarker loaded from CDN", s["mode"] == "camera" and s["camStream"] and s["model"], {k: s[k] for k in ("mode", "camStream", "model")})
    pg.evaluate("GemTest.pause(true);var N={yaw:.02,pitch:.01,ix:0,iy:0};for(var i=0;i<7;i++)GemTest.feed(N);for(var i=0;i<30;i++){GemTest.feed(N);GemTest.advance(150)}for(var i=0;i<4;i++){GemTest.feed({yaw:.02,pitch:.13,ix:0,iy:0});GemTest.advance(150)}")
    pg.evaluate("GemTest.advance(8000)"); pg.evaluate("GemTest.end()"); pg.wait_for_selector("#end:not([hidden])")
    check("[camera] camera stopped at round end", pg.evaluate("window.__tr.map(function(t){return t.readyState})") == ["ended"])
    t = pg.text_content("#eAdShare"); check("[camera] end card 'Ad zone gaze share X% · play area Y%'", re.match(r"Ad zone gaze share \d+% · play area \d+%", t), t)
    pg.screenshot(path=S + "gemmatch_end_camera_mobile.png", full_page=True)
    pg.wait_for_function("GemTest.state().ad.viewed===true"); pg.wait_for_timeout(9000); names = [x["en"] for x in ga]
    check("[camera] GA gemmatch_gaze_batch + ad_viewed", "gemmatch_gaze_batch" in names and "gemmatch_ad_viewed" in names, sorted(set(names)))
    check("[camera] no console errors", not errs, errs[:3]); b.close()

def run_denied(p):
    b = p.chromium.launch(args=CAM); ctx = mob(b); pg = ctx.new_page(); ga = []; errs = []; hook(pg, ga, errs)
    pg.add_init_script("navigator.mediaDevices.getUserMedia=function(){return Promise.reject(new DOMException('Permission denied','NotAllowedError'))}")
    pg.goto(BASE + "gemmatch.html?test=1&layout=B"); pg.evaluate("GemTest.skipCount()"); pg.click("#btnCam"); pg.wait_for_timeout(400)
    check("[denied] Tanglish fallback message", "Camera allow aagala" in pg.text_content("#msg"))
    pg.wait_for_function("GemTest.state().phase==='play'", timeout=8000); check("[denied] touch-only play", st(pg)["mode"] == "touch")
    pg.evaluate("GemTest.pause(true);GemTest.end()"); pg.wait_for_selector("#end:not([hidden])")
    pg.wait_for_timeout(3500); names = [x["en"] for x in ga]
    check("[denied] GA gemmatch_camera_fallback + ad_ignored", "gemmatch_camera_fallback" in names and "gemmatch_ad_ignored" in names, sorted(set(names)))
    check("[denied] no console errors", not errs, errs[:3]); b.close()

def run_dash(p):
    b = p.chromium.launch()
    for mobile in (True, False):
        tag = "mobile" if mobile else "desktop"; ctx = mob(b) if mobile else desk(b); pg = ctx.new_page(); ga = []; errs = []; hook(pg, ga, errs)
        pg.goto(BASE + "gemmatch-live.html?test=1"); pg.wait_for_timeout(6500); s = pg.evaluate("GemLive.state()"); print("   dashboard:", s)
        check(f"[dash {tag}] live or 'Waiting for Firebase rule'", s == "live" or (s == "blocked" and pg.is_visible("#notice") and "This device only" in pg.text_content("#srcTag")), s)
        check(f"[dash {tag}] has talk line", "I decided where to put my ad because I cannot disturb my customer while playing." in pg.text_content("body"))
        if not mobile: pg.screenshot(path=S + "gemmatch_dash_blocked_desktop.png", full_page=True)
        sess = [{"layout": "A", "input": "camera", "score": 400, "gaze": {"top": 5, "bottom": 5, "left": 5, "right": 5, "center": 80}, "taps_grid": {"r1c1": 6, "r2c1": 1}, "side": {"collected_left": 1, "missed_right": 3}, "ad_viewed": False},
                {"layout": "B", "input": "camera", "score": 200, "gaze": {"top": 30, "bottom": 0, "left": 0, "right": 0, "center": 70}, "taps_grid": {"r0c1": 2}, "side": {"collected_right": 2, "missed_left": 2}, "ad_viewed": True}]
        pg.evaluate("(x)=>GemLive.render(x,'TEST DATA')", sess)
        ra = pg.locator("#abt tr[data-layout=A] td").all_text_contents(); rb = pg.locator("#abt tr[data-layout=B] td").all_text_contents()
        check(f"[dash {tag}] aggregation KPIs + A vs B", pg.text_content("#kSessions") == "2" and pg.text_content("#kAd") == "50%" and pg.text_content("#kMiss") == "5/8"
              and pg.text_content("#sAd") == "18%" and pg.text_content("#sPlay") == "75%" and ra[1:] == ["1", "0%", "5%", "400", "3/4"] and rb[1:] == ["1", "100%", "30%", "200", "2/4"], [ra, rb, pg.text_content("#sAd")])
        check(f"[dash {tag}] no console errors", not errs, errs[:3]); ctx.close()
    b.close()

with sync_playwright() as p:
    run_play(p, True, "A"); run_play(p, True, "B"); run_play(p, False, "A"); run_gaze(p, "A"); run_gaze(p, "B"); run_camera(p); run_denied(p); run_dash(p)
print("\nFAILED:", fails if fails else "none"); sys.exit(1 if fails else 0)
