"""Playwright checks for laser-eyes.html + laser-eyes-live.html (Chromium, fake camera flags, ?test=1 hooks).
Run: python3 -m http.server 8154 (repo root), then python3 tests/laser_eyes_test.py. GA/Clarity intercepted; Firestore is real (403 until rules are published)."""
import re, sys, os
from urllib.parse import parse_qs, urlparse
from playwright.sync_api import sync_playwright
BASE = os.environ.get("LZ_BASE", "http://localhost:8154/")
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
def st(pg): return pg.evaluate("LaserTest.state()")
N = {"yaw": 0.02, "pitch": 0.01, "ix": 0, "iy": 0, "eyes": [{"x": 0.44, "y": 0.42}, {"x": 0.56, "y": 0.42}]}
OPEN = {"eyeBlinkLeft": 0.05, "eyeBlinkRight": 0.05, "jawOpen": 0.02}

def geom_ok(r, L):
    a, b, c = r["sq1"], r["sq2"], r["big"]
    if L == "A": return abs(a["x"] - b["x"]) < 2 and b["y"] > a["y"] + a["h"] - 1 and abs(a["w"] - a["h"]) < 2 and c["x"] > a["x"] + a["w"] and abs(c["h"] - (b["y"] + b["h"] - a["y"])) < 2
    return abs(a["y"] - b["y"]) < 2 and b["x"] > a["x"] + a["w"] - 1 and abs(a["w"] - a["h"]) < 2 and c["y"] > a["y"] + a["h"] and c["w"] > a["w"] * 1.9

def run_touch(p, mobile, L):
    tag = f"{'mobile' if mobile else 'desktop'} L{L}"
    b = p.chromium.launch(); ctx = mob(b) if mobile else desk(b); pg = ctx.new_page(); ga = []; errs = []; hook(pg, ga, errs)
    pg.goto(BASE + f"laser-eyes.html?test=1&layout={L}"); pg.wait_for_timeout(400)
    check(f"[{tag}] consent Tanglish + both buttons, no calibration", "video store aagaadhu" in pg.text_content("#consent") and pg.is_visible("#btnCam") and pg.locator("[id*=calib]").count() == 0)
    pg.evaluate("LaserTest.skipCount()"); pg.click("#btnTouch"); pg.wait_for_function("LaserTest.state().phase==='play'")
    r = pg.evaluate("LaserTest.rects()"); check(f"[{tag}] layout {L} tile geometry", geom_ok(r, L), {k: [round(v) for v in r[k].values()] for k in r})
    pg.wait_for_timeout(1500); pg.screenshot(path=S + f"laser_game_{'mobile' if mobile else 'desktop'}_{L}_touch.png")
    pg.evaluate("LaserTest.pause(true);LaserTest.noSpawn();LaserTest.clearTargets()")
    def tap(x, y): (pg.touchscreen.tap(x, y) if mobile else pg.mouse.click(x, y)); pg.wait_for_timeout(40)
    t = pg.evaluate("LaserTest.spawn('big',0.5,0.5)"); tap(t["x"], t["y"]); s = st(pg)
    check(f"[{tag}] tap on target = hit (big)", s["hits"]["big"] == 1 and s["triggers"]["tap"] == 1 and s["score"] >= 100, {k: s[k] for k in ("hits", "triggers", "score")})
    check(f"[{tag}] touch mode: first look (touch) recorded for big", s["firstLook"]["big"] >= 0 and s["firstLook"]["sq1"] == -1, s["firstLook"])
    pg.evaluate("LaserTest.spawn('sq1',0.5,0.5);LaserTest.advance(2800)"); s = st(pg)
    check(f"[{tag}] untouched sq1 target expires unseen", s["expired"]["sq1"] == 1 and s["unseen"]["sq1"] == 1, {k: s[k] for k in ("expired", "unseen")})
    q = r["sq2"]; x, y = q["x"] + q["w"] * 0.3, q["y"] + q["h"] * 0.3
    for _ in range(3): tap(x, y)
    s = st(pg); check(f"[{tag}] 3 taps in 600 ms / 40 px = 1 rage tap; misses counted", s["rage"] == 1 and s["misses"]["sq2"] == 3, {"rage": s["rage"], "misses": s["misses"]})
    check(f"[{tag}] 3x3 tap grid", sum(s["tapsGrid"].values()) == 4, s["tapsGrid"])
    pg.evaluate("LaserTest.advance(60000)"); pg.wait_for_selector("#end:not([hidden])"); txt = pg.text_content("#end")
    check(f"[{tag}] end card: blind spot line, hits per tile, first touch, triggers, rage", re.search(r"Blind spot: .+ — \d+% of its targets were never looked at", txt) and "Time to first touch" in txt and "Rage taps" in txt and pg.locator("#eHits .br").count() == 3, pg.text_content("#eBlind"))
    pg.wait_for_function("window.__fbState!=='saving'", timeout=20000); fbs = pg.evaluate("window.__fbState"); print("   firestore:", fbs, "|", pg.text_content("#eSave"))
    check(f"[{tag}] firestore handled (ok or blocked -> device only)", fbs in ("ok", "blocked"))
    doc = pg.evaluate("window.__lastDoc")
    check(f"[{tag}] doc keys match rules + layout", doc["layout"] == L and set(doc) == {"layout","input","score","max_combo","round_s","gaze_samples","hits","shots","targets","unseen","first_look_ms","gaze_ms","zero_gaze_pct","triggers","rage_taps","taps_grid"}, sorted(doc))
    check(f"[{tag}] zero-gaze % computed per tile", all(0 <= doc["zero_gaze_pct"][k] <= 100 for k in ("sq1", "sq2", "big")) and doc["zero_gaze_pct"]["sq1"] == 100, doc["zero_gaze_pct"])
    pg.screenshot(path=S + f"laser_end_{'mobile' if mobile else 'desktop'}_{L}.png", full_page=True)
    pg.wait_for_timeout(4500); names = [x["en"] for x in ga]
    for n in ["laser_view", "laser_start", "laser_shot", "laser_target", "laser_first_look", "laser_rage_tap", "laser_summary"]: check(f"[{tag}] GA {n}", n in names)
    check(f"[{tag}] every laser_* event carries layout", all(x.get("ep.layout") == L for x in ga if x["en"].startswith("laser_")))
    sh = [x for x in ga if x["en"] == "laser_shot"]; check(f"[{tag}] laser_shot has trigger/tile/hit", sh and all(k in sh[0] for k in ("ep.trigger", "ep.tile", "ep.hit")), sh[:1])
    check(f"[{tag}] GA params within limits", all(len(v) <= 100 for x in ga for k, v in x.items() if k.startswith("ep.")) and all(len([k for k in x if k.startswith(("ep.", "epn."))]) <= 25 for x in ga))
    check(f"[{tag}] no console errors", not errs, errs[:3]); b.close()

def run_camera(p, L):
    b = p.chromium.launch(args=CAM); ctx = mob(b); ctx.grant_permissions(["camera"]); pg = ctx.new_page(); ga = []; errs = []; hook(pg, ga, errs)
    pg.add_init_script("window.__tr=[];(function(){var o=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);navigator.mediaDevices.getUserMedia=function(c){return o(c).then(function(s){s.getTracks().forEach(function(t){window.__tr.push(t)});return s})}})()")
    pg.goto(BASE + f"laser-eyes.html?test=1&layout={L}"); pg.evaluate("LaserTest.skipCount()"); pg.click("#btnCam")
    pg.wait_for_function("LaserTest.state().phase==='play'", timeout=90000); s = st(pg)
    check(f"[camera {L}] fake camera + FaceLandmarker (blendshapes) loaded", s["mode"] == "camera" and s["camStream"] and s["model"], {k: s[k] for k in ("mode", "camStream", "model")})
    check(f"[camera {L}] mirrored video preview visible", pg.evaluate("getComputedStyle(document.getElementById('cam')).transform") .startswith("matrix(-1"))
    pg.evaluate("LaserTest.pause(true);LaserTest.noSpawn();LaserTest.clearTargets()")
    pg.evaluate("([N,O])=>{for(var i=0;i<7;i++)LaserTest.feed(N,O)}", [N, OPEN]); check(f"[camera {L}] silent baseline after 7 open-eye samples", st(pg)["base"])
    right = {**N, "yaw": 0.02 - 0.15, "ix": -0.06}
    pg.evaluate("([m,O])=>{for(var i=0;i<12;i++){LaserTest.feed(m,O);LaserTest.advance(66)}}", [right, OPEN]); s = st(pg)
    check(f"[camera {L}] looking right moves gaze point right of centre", s["pt"]["x"] > s["stage"][0] * 0.6, [s["pt"], s["stage"]])
    # aim at sq2 + blink both eyes = fire
    pg.evaluate("LaserTest.setPoint('sq2',0.5,0.5);LaserTest.advance(500)")
    pg.evaluate("LaserTest.spawn('sq2',0.5,0.5)")
    pg.evaluate("([m])=>LaserTest.feed(m,{eyeBlinkLeft:.85,eyeBlinkRight:.8,jawOpen:.02})", [N]); s = st(pg)
    check(f"[camera {L}] blink (both > 0.5) fires at gaze point -> hit", s["triggers"]["blink"] == 1 and s["hits"]["sq2"] == 1, {k: s[k] for k in ("triggers", "hits")})
    pg.evaluate("([m])=>LaserTest.feed(m,{eyeBlinkLeft:.85,eyeBlinkRight:.1,jawOpen:.02})", [N]); check(f"[camera {L}] one-eye wink does not fire", st(pg)["triggers"]["blink"] == 1)
    pg.evaluate("([m,O])=>{LaserTest.feed(m,O)}", [N, OPEN])
    pg.evaluate("LaserTest.setPoint('big',0.5,0.5);LaserTest.advance(500);LaserTest.spawn('big',0.5,0.5)")
    pg.evaluate("([m])=>LaserTest.feed(m,{eyeBlinkLeft:.05,eyeBlinkRight:.05,jawOpen:.7})", [N]); s = st(pg)
    check(f"[camera {L}] jawOpen (> 0.45) fires -> hit", s["triggers"]["jaw"] == 1 and s["hits"]["big"] == 1, {k: s[k] for k in ("triggers", "hits")})
    pg.evaluate("([m,O])=>{LaserTest.feed(m,O)}", [N, OPEN])
    check(f"[camera {L}] first look per tile + gaze time", s["firstLook"]["sq2"] >= 0 and s["firstLook"]["big"] >= 0 and s["gazeMs"]["sq2"] > 0, {"fl": s["firstLook"], "ms": s["gazeMs"]})
    # target in sq1 never looked at -> unseen
    pg.evaluate("LaserTest.setPoint('big',0.3,0.3);LaserTest.spawn('sq1',0.5,0.5);for(var i=0;i<45;i++){LaserTest.setPoint('big',0.3,0.3);LaserTest.advance(66)}"); s = st(pg)
    check(f"[camera {L}] sq1 target never looked at = unseen", s["unseen"]["sq1"] == 1, s["unseen"])
    pg.evaluate("LaserTest.spawn('big',0.62,0.4);LaserTest.setPoint('big',0.5,0.55)"); pg.evaluate("([m,O])=>LaserTest.feed({yaw:m.yaw,pitch:m.pitch,ix:m.ix,iy:m.iy,eyes:m.eyes},{eyeBlinkLeft:.9,eyeBlinkRight:.9,jawOpen:0})", [N, OPEN])
    pg.evaluate("LaserTest.advance(60)"); pg.wait_for_timeout(120)
    pg.screenshot(path=S + f"laser_game_camera_lens_{L}.png")
    pg.evaluate("([m,O])=>LaserTest.feed(m,O)", [N, OPEN]); pg.evaluate("for(var i=0;i<160;i++){LaserTest.setPoint('big',0.5,0.5);LaserTest.advance(66)}")
    pg.evaluate("LaserTest.end()"); pg.wait_for_selector("#end:not([hidden])")
    check(f"[camera {L}] camera tracks stopped at round end", pg.evaluate("window.__tr.map(function(t){return t.readyState})") == ["ended"])
    txt = pg.text_content("#end"); check(f"[camera {L}] end card: time to first look + blink/mouth counts", "Time to first look" in txt and "Blink" in txt and "Mouth" in txt)
    pg.screenshot(path=S + f"laser_end_camera_{L}.png", full_page=True)
    pg.wait_for_timeout(9000); names = [x["en"] for x in ga]
    check(f"[camera {L}] GA laser_gaze_batch + laser_shot(blink/jaw)", "laser_gaze_batch" in names and {x.get("ep.trigger") for x in ga if x["en"] == "laser_shot"} >= {"blink", "jaw"}, sorted(set(names)))
    check(f"[camera {L}] no console errors", not errs, errs[:3]); b.close()

def run_denied(p):
    b = p.chromium.launch(args=CAM); ctx = mob(b); pg = ctx.new_page(); ga = []; errs = []; hook(pg, ga, errs)
    pg.add_init_script("navigator.mediaDevices.getUserMedia=function(){return Promise.reject(new DOMException('Permission denied','NotAllowedError'))}")
    pg.goto(BASE + "laser-eyes.html?test=1&layout=B"); pg.evaluate("LaserTest.skipCount()"); pg.click("#btnCam"); pg.wait_for_timeout(400)
    check("[denied] Tanglish fallback message", "Camera allow aagala" in pg.text_content("#msg"))
    pg.wait_for_function("LaserTest.state().phase==='play'", timeout=8000); check("[denied] touch-only play", st(pg)["mode"] == "touch")
    pg.wait_for_timeout(9000); check("[denied] GA laser_camera_fallback", "laser_camera_fallback" in [x["en"] for x in ga])
    check("[denied] no console errors", not errs, errs[:3]); b.close()

def run_dash(p):
    b = p.chromium.launch()
    for mobile in (True, False):
        tag = "mobile" if mobile else "desktop"; ctx = mob(b) if mobile else desk(b); pg = ctx.new_page(); ga = []; errs = []; hook(pg, ga, errs)
        pg.goto(BASE + "laser-eyes-live.html?test=1"); pg.wait_for_timeout(6500); s = pg.evaluate("LaserLive.state()"); print("   dashboard:", s)
        check(f"[dash {tag}] live or 'Waiting for Firebase rule'", s == "live" or (s == "blocked" and pg.is_visible("#notice") and "This device only" in pg.text_content("#srcTag")), s)
        z = {"sq1": 0, "sq2": 0, "big": 0}
        sess = [{"layout": "A", "input": "camera", "score": 1000, "rage_taps": 2, "hits": {"sq1": 1, "sq2": 2, "big": 5}, "targets": {"sq1": 4, "sq2": 4, "big": 8}, "unseen": {"sq1": 3, "sq2": 1, "big": 0},
                 "first_look_ms": {"sq1": -1, "sq2": 4000, "big": 1000}, "gaze_ms": {"sq1": 1000, "sq2": 3000, "big": 6000, "none": 0}, "zero_gaze_pct": {"sq1": 90, "sq2": 50, "big": 10}, "triggers": {"blink": 5, "jaw": 2, "tap": 1}},
                {"layout": "B", "input": "touch", "score": 600, "rage_taps": 1, "hits": {"sq1": 2, "sq2": 0, "big": 3}, "targets": {"sq1": 2, "sq2": 4, "big": 4}, "unseen": {"sq1": 0, "sq2": 4, "big": 1},
                 "first_look_ms": {"sq1": 2000, "sq2": -1, "big": 3000}, "gaze_ms": {}, "zero_gaze_pct": {"sq1": 50, "sq2": 100, "big": 30}, "triggers": {"tap": 9}}]
        pg.evaluate("(x)=>LaserLive.render(x,'TEST DATA')", sess)
        ra = pg.locator("#abt tr[data-layout=A] td").all_text_contents(); rb = pg.locator("#abt tr[data-layout=B] td").all_text_contents()
        ok = (pg.text_content("#kSessions") == "2" and pg.text_content("#kScore") == "800" and pg.text_content("#kRage") == "3" and pg.text_content("#kBlind") == "Square 2"
              and pg.locator("#heat div[data-k=big] b").text_content() == "60%" and pg.locator("#trig div[data-k=tap] b").text_content() == "10"
              and ra[1:] == ["1", "1000", "50%", "25%", "Square 1", "1.0 s"] and rb[1:] == ["1", "600", "50%", "50%", "Square 2", "3.0 s"])
        check(f"[dash {tag}] KPIs, gaze heat, triggers, A vs B", ok, [ra, rb, pg.text_content("#kBlind")])
        if not mobile: pg.screenshot(path=S + "laser_dash_testdata_desktop.png", full_page=True)
        check(f"[dash {tag}] no console errors", not errs, errs[:3]); ctx.close()
    b.close()

with sync_playwright() as p:
    run_touch(p, True, "A"); run_touch(p, True, "B"); run_touch(p, False, "A"); run_camera(p, "A"); run_camera(p, "B"); run_denied(p); run_dash(p)
print("\nFAILED:", fails if fails else "none"); sys.exit(1 if fails else 0)
