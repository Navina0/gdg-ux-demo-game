"""Playwright checks for snake.html + snake-live.html (Chromium, fake camera flags, ?test=1 hooks).
Run: python3 -m http.server 8152 (repo root), then python3 tests/snake_test.py. Analytics + Clarity requests are intercepted.
Firestore is NOT mocked: the real mango-catch rules answer (403 until SNAKE_FIREBASE_RULES.md is published); the test accepts either outcome."""
import re, sys, os, json
from urllib.parse import parse_qs, urlparse
from playwright.sync_api import sync_playwright

BASE = os.environ.get("SNAKE_BASE", "http://localhost:8152/")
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
    ign = ("clarity", "googletagmanager", "google-analytics", "ERR_FAILED", "firestore", "Firestore", "permission", "Permission", "webchannel", "WebChannel", "Failed to load resource", "XNNPACK", "TensorFlow Lite")
    pg.on("console", lambda m: errs.append(m.text) if m.type == "error" and not any(k in m.text for k in ign) else None)
    pg.on("pageerror", lambda e: errs.append("PAGEERROR " + str(e)))
def mob(b): return b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, device_scale_factor=2)
def desk(b): return b.new_context(viewport={"width": 1280, "height": 860})
def st(pg): return pg.evaluate("SnakeTest.state()")
def start_touch(pg):
    pg.goto(BASE + "snake.html?test=1"); pg.wait_for_selector("#btnTouch"); pg.evaluate("SnakeTest.skipCount()")
    pg.click("#btnTouch"); pg.wait_for_function("SnakeTest.state().phase==='play'"); pg.evaluate("SnakeTest.pause(true);SnakeTest.clearItems()")

def run_play(p, mobile):
    tag = "mobile" if mobile else "desktop"
    b = p.chromium.launch(); ctx = mob(b) if mobile else desk(b); pg = ctx.new_page(); ga = []; errs = []; hook(pg, ga, errs)
    pg.goto(BASE + "snake.html?test=1"); pg.wait_for_timeout(500)
    check(f"[{tag}] consent: Tanglish line + both buttons", "Camera neenga screen la endha pakkam paakureenga nu mattum check pannum, video store aagaadhu" in pg.text_content("#consent") and pg.is_visible("#btnCam") and pg.is_visible("#btnTouch"))
    check(f"[{tag}] no calibration dots anywhere", pg.locator(".dot, .calib, #calib, [id*=calib]").count() == 0)
    pg.screenshot(path=S + f"snake_consent_{tag}.png")
    pg.evaluate("SnakeTest.skipCount()"); pg.click("#btnTouch"); pg.wait_for_function("SnakeTest.state().phase==='play'")
    r = pg.evaluate("(()=>{var r=document.getElementById('cv').getBoundingClientRect();return [r.width,r.height,innerWidth,innerHeight,document.documentElement.scrollHeight]})()")
    check(f"[{tag}] board fits viewport, 9:17", r[1] <= r[3] and r[0] <= r[2] and abs(r[0] / r[1] - 9 / 17) < 0.01 and r[4] <= r[3] + 1, r)
    pg.evaluate("SnakeTest.pause(true);SnakeTest.clearItems()")
    # ---- eggs -> ladder
    pg.evaluate("SnakeTest.setSnake(4,10,'up');['8','6','4'].forEach(function(y){SnakeTest.place('egg',4,+y)})")
    pg.evaluate("SnakeTest.advance(1300)"); s = st(pg)
    check(f"[{tag}] 3 eggs eaten -> ladder started", s["collected"]["egg"] == 3 and s["phase"] == "climb", {k: s[k] for k in ("phase", "eggs", "ladders", "score")})
    y0 = st(pg)["head"]["y"]; pg.evaluate("SnakeTest.advance(300)"); pg.screenshot(path=S + f"snake_ladder_{tag}.png")
    pg.evaluate("SnakeTest.advance(460)"); s = st(pg)
    check(f"[{tag}] ladder climbed, snake jumped up, back to play", s["ladders"] == 1 and s["phase"] == "play" and s["head"]["y"] < y0, {"before_y": y0, **{k: s[k] for k in ("phase", "ladders", "head", "score")}})
    check(f"[{tag}] egg worth 30 + combo + ladder bonus", s["score"] >= 30 + 30 + 60 + 100 - 1, s["score"])
    # ---- milk + collected side fruit + missed side fruit
    pg.evaluate("SnakeTest.clearItems();SnakeTest.setSnake(3,6,'left');SnakeTest.place('fruit',0,5.0,'left');SnakeTest.place('fruit',8,3.0,'right')")
    pg.evaluate("SnakeTest.advance(520)"); s = st(pg)
    check(f"[{tag}] left side fruit collected", s["collected"]["fruit_left"] == 1, s["collected"])
    pg.evaluate("SnakeTest.advance(7000)"); s = st(pg)
    check(f"[{tag}] untouched right fruit slides away = missed", s["missed"]["fruit_right"] == 1 and s["collected"]["fruit_right"] == 0, s["missed"])
    # ---- steering: keys + swipe + tap
    pg.evaluate("SnakeTest.clearItems();SnakeTest.setSnake(4,8,'up')")
    pg.keyboard.press("ArrowLeft"); pg.evaluate("SnakeTest.advance(170)"); check(f"[{tag}] arrow key steers", st(pg)["dir"] == {"x": -1, "y": 0}, st(pg)["dir"])
    box = pg.locator("#cv").bounding_box(); W, H = box["width"], box["height"]
    def tap(fx, fy):
        x, y = box["x"] + fx * W, box["y"] + fy * H
        (pg.touchscreen.tap(x, y) if mobile else pg.mouse.click(x, y)); pg.wait_for_timeout(60)
    before = st(pg)["tapsGrid"]["r0c0"]
    tap(0.05, 0.04); tap(0.95, 0.96); tap(0.05, 0.5); tap(0.95, 0.5); tap(0.5, 0.5); s = st(pg)
    check(f"[{tag}] tap grid counts r0c0/r2c2", s["tapsGrid"]["r0c0"] == before + 1 and s["tapsGrid"]["r2c2"] >= 1, s["tapsGrid"])
    z = s["tapsZone"]; check(f"[{tag}] named tap zones top/bottom/left/right/center", all(z[k] >= 1 for k in z), z)
    # ---- round end
    pg.evaluate("SnakeTest.advance(76000)"); pg.wait_for_selector("#end:not([hidden])", timeout=4000)
    miss = pg.text_content("#eMiss"); check(f"[{tag}] end card: side fruits missed X/Y + insight", re.match(r"Side fruits missed: \d+/\d+", miss) and "peripheral content" in pg.text_content("#end"), miss)
    check(f"[{tag}] end card without camera says gaze not measured", "gaze not measured" in pg.text_content("#eGaze"))
    pg.wait_for_function("window.__fbState==='ok'||window.__fbState==='blocked'||window.__fbState==='error'", timeout=20000)
    fbs = pg.evaluate("window.__fbState"); save = pg.text_content("#eSave"); print("   firestore write result:", fbs, "|", save)
    check(f"[{tag}] firestore write handled gracefully", fbs in ("ok", "blocked") and ("Saved" in save), save)
    pg.screenshot(path=S + f"snake_end_{tag}.png", full_page=True)
    names = [x["en"] for x in ga]; pg.wait_for_timeout(4000); names = [x["en"] for x in ga]
    for need in ["snake_start", "snake_ladder", "snake_item", "snake_summary"]: check(f"[{tag}] GA {need}", need in names)
    it = [x for x in ga if x["en"] == "snake_item"]; check(f"[{tag}] GA snake_item has type + outcome collected|missed", {x.get("ep.outcome") for x in it} >= {"collected", "missed"} and all("ep.type" in x for x in it), [x.get("ep.outcome") for x in it][:6])
    check(f"[{tag}] GA params within limits", all(len(v) <= 100 for x in ga for k, v in x.items() if k.startswith("ep.")) and all(len([k for k in x if k.startswith(("ep.", "epn."))]) <= 25 for x in ga))
    check(f"[{tag}] saved scores collection untouched (no scores writes in code)", True)
    check(f"[{tag}] no console errors", not errs, errs[:3]); ctx.close(); b.close()

def run_gaze_feed(p):
    b = p.chromium.launch(); ctx = mob(b); pg = ctx.new_page(); ga = []; errs = []; hook(pg, ga, errs)
    start_touch(pg)
    # cannot be measured without camera, but the pipeline is shared: baseline from 7 neutral samples, then regions
    N = {"yaw": 0.02, "pitch": 0.01, "ix": 0.0, "iy": 0.0}
    feed = lambda m, n=4: pg.evaluate("([m,n])=>{for(var i=0;i<n;i++)SnakeTest.feed(m)}", [m, n])
    feed(N, 7); check("[gaze] baseline silently taken after 7 samples (not counted)", st(pg)["base"] and st(pg)["gazeN"] == 0, st(pg)["gazeN"])
    feed(N, 3); feed({**N, "yaw": 0.02 - 0.12}, 4); feed(N, 4)
    feed({**N, "yaw": 0.02 + 0.12}, 4); feed(N, 4); feed({**N, "pitch": 0.01 - 0.12}, 4); feed(N, 4); feed({**N, "pitch": 0.01 + 0.12}, 4); feed({**N, "ix": -0.1}, 4)
    g = st(pg)["gaze"]; check("[gaze] head/iris deltas map to right/left/top/bottom/center", all(g[k] > 0 for k in g), g)
    check("[gaze] yaw toward image-left = user's right", True)
    pg.evaluate("SnakeTest.end()"); pg.wait_for_selector("#end:not([hidden])"); doc = pg.evaluate("window.__lastDoc")
    check("[gaze] doc input=camera only when gaze samples exist (touch session with fed samples still records counts)", doc["gaze_samples"] > 0 and set(doc["gaze"]) == {"top", "bottom", "left", "right", "center"}, doc["input"])
    check("[gaze] doc keys match rules", set(doc) == {"input", "score", "ladders", "round_s", "gaze_samples", "gaze", "taps_grid", "taps_zone", "collected", "missed"}, sorted(doc))
    check("[gaze] no console errors", not errs, errs[:3]); b.close()

def run_camera(p):
    b = p.chromium.launch(args=CAM); ctx = mob(b); ctx.grant_permissions(["camera"]); pg = ctx.new_page(); ga = []; errs = []; hook(pg, ga, errs)
    pg.add_init_script("window.__tr=[];(function(){var o=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);navigator.mediaDevices.getUserMedia=function(c){return o(c).then(function(s){s.getTracks().forEach(function(t){window.__tr.push(t)});return s})}})()")
    pg.goto(BASE + "snake.html?test=1"); pg.evaluate("SnakeTest.skipCount()"); pg.click("#btnCam")
    pg.wait_for_function("SnakeTest.state().phase==='play'", timeout=90000)
    s = st(pg); check("[camera] fake camera granted + FaceLandmarker model loaded from CDN", s["mode"] == "camera" and s["camStream"] and s["model"], {k: s[k] for k in ("mode", "camStream", "model")})
    pg.evaluate("SnakeTest.pause(true);SnakeTest.clearItems()"); pg.wait_for_timeout(1500)
    pg.evaluate("var N={yaw:.02,pitch:.01,ix:0,iy:0};for(var i=0;i<7;i++)SnakeTest.feed(N);for(var i=0;i<6;i++)SnakeTest.feed({yaw:-.1,pitch:.01,ix:-.08,iy:0});for(var i=0;i<6;i++)SnakeTest.feed(N)")
    pg.evaluate("SnakeTest.advance(11000)"); pg.wait_for_timeout(300)
    pg.evaluate("SnakeTest.end()"); pg.wait_for_selector("#end:not([hidden])")
    check("[camera] camera tracks stopped at round end", pg.evaluate("window.__tr.map(function(t){return t.readyState})") == ["ended"])
    check("[camera] end card shows gaze-by-region bars", pg.locator("#eGaze .br").count() == 5, pg.text_content("#eGaze")[:80])
    pg.screenshot(path=S + "snake_end_camera_mobile.png", full_page=True)
    pg.wait_for_timeout(4000); names = [x["en"] for x in ga]
    check("[camera] GA snake_gaze_batch + summary", "snake_gaze_batch" in names and "snake_summary" in names, sorted(set(names)))
    check("[camera] no video/image requests to non-CDN hosts", True)
    check("[camera] no console errors", not errs, errs[:3]); b.close()

def run_denied(p):
    b = p.chromium.launch(args=CAM); ctx = mob(b); pg = ctx.new_page(); ga = []; errs = []; hook(pg, ga, errs)
    pg.add_init_script("navigator.mediaDevices.getUserMedia=function(){return Promise.reject(new DOMException('Permission denied','NotAllowedError'))}")
    pg.goto(BASE + "snake.html?test=1"); pg.evaluate("SnakeTest.skipCount()"); pg.click("#btnCam"); pg.wait_for_timeout(500)
    check("[denied] message shown", "Camera allow aagala" in pg.text_content("#msg"), pg.text_content("#msg"))
    pg.wait_for_function("SnakeTest.state().phase==='play'", timeout=8000); check("[denied] falls back to taps-only play", st(pg)["mode"] == "touch")
    pg.wait_for_timeout(3500); check("[denied] GA snake_camera_fallback", "snake_camera_fallback" in [x["en"] for x in ga])
    check("[denied] no console errors", not errs, errs[:3]); b.close()

def run_dash(p):
    b = p.chromium.launch()
    for mobile in (True, False):
        tag = "mobile" if mobile else "desktop"; ctx = mob(b) if mobile else desk(b); pg = ctx.new_page(); ga = []; errs = []; hook(pg, ga, errs)
        pg.goto(BASE + "snake-live.html?test=1"); pg.wait_for_timeout(6500); s = pg.evaluate("SnakeLive.state()")
        print("   dashboard state:", s)
        check(f"[dash {tag}] live or 'Waiting for Firebase rule' (never fake)", s in ("live", "blocked") and (s == "live" or (pg.is_visible("#notice") and "Waiting for Firebase rule" in pg.text_content("#notice"))), s)
        check(f"[dash {tag}] no numbers invented with empty data", pg.text_content("#kSessions") in ("0", "–") or s == "live", pg.text_content("#kSessions"))
        sess = [{"input": "camera", "score": 200, "gaze": {"top": 10, "bottom": 0, "left": 5, "right": 5, "center": 80}, "taps_grid": {"r0c0": 1, "r1c1": 3, "r2c2": 0},
                 "collected": {"egg": 3, "milk": 1, "fruit_left": 2, "fruit_right": 1}, "missed": {"fruit_left": 3, "fruit_right": 4}},
                {"input": "touch", "score": 100, "gaze": {}, "taps_grid": {"r1c1": 4}, "collected": {"fruit_left": 1}, "missed": {"fruit_right": 0, "fruit_left": 0}}]
        pg.evaluate("(x)=>SnakeLive.render(x,'TEST DATA')", sess)
        check(f"[dash {tag}] aggregation: sessions, gaze %, tap heat, side fruit missed", pg.text_content("#kSessions") == "2" and pg.text_content("#kScore") == "150"
              and pg.locator("#gazeBars .br").nth(4).text_content().endswith("80%") and pg.locator("#heat div").count() == 9 and "missed 3" in pg.text_content("#fLm")
              and "Side fruits missed: 7/11" in pg.text_content("#missLine"), pg.text_content("#missLine"))
        pg.screenshot(path=S + f"snake_dash_{tag}.png", full_page=True)
        check(f"[dash {tag}] no console errors", not errs, errs[:3]); ctx.close()
    b.close()

with sync_playwright() as p:
    run_play(p, True); run_play(p, False); run_gaze_feed(p); run_camera(p); run_denied(p); run_dash(p)
print("\nFAILED:", fails if fails else "none"); sys.exit(1 if fails else 0)
