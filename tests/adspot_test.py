"""Playwright checks for adspot.html + adspot-live.html (simulated side input via ?test=1 hook).
Run: python3 -m http.server 8141 (repo root), then python3 tests/adspot_test.py. BASE env overrides the URL base."""
import os, re, sys, time
from urllib.parse import parse_qs, urlparse
from playwright.sync_api import sync_playwright

BASE = os.environ.get("BASE", "http://localhost:8141/")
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
    ign = ("clarity", "googletagmanager", "google-analytics", "ERR_FAILED", "firestore", "Firestore", "permission", "Permission", "TensorFlow Lite", "XNNPACK", "INFO:")
    pg.on("console", lambda m: errs.append(m.text) if m.type == "error" and not any(k in m.text for k in ign) else None)
    pg.on("pageerror", lambda e: errs.append("PAGEERROR " + str(e)))
def mob(b): return b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True, device_scale_factor=2, permissions=["camera"])
def desk(b): return b.new_context(viewport={"width": 1280, "height": 860}, permissions=["camera"])
QS = "?test=1&round=26&adfirst=8&adgapmin=5&adgapmax=5&adshow=3"

def wait_ad(pg, no, timeout=15000):
    pg.wait_for_function(f"()=>{{var s=AdTest.state();return s.ad&&s.ad.no=={no}}}", timeout=timeout)

def run_logic(p, mobile):
    tag = "mobile" if mobile else "desktop"
    b = p.chromium.launch(args=CAM); ctx = mob(b) if mobile else desk(b)
    pg = ctx.new_page(); ga = []; errs = []; hook(pg, ga, errs)
    pg.goto(BASE + "adspot.html" + QS); pg.wait_for_timeout(500)
    check(f"[{tag}] consent has Tanglish line + no-camera option", "kannu" in pg.text_content("#consent") and pg.is_visible("#btnNoCam") and "video" in pg.text_content("#consent").lower())
    check(f"[{tag}] no calibration screen / dots", pg.locator("#calib, .calib, .dot9").count() == 0)
    pg.evaluate("window.__forceAdSide='left'")
    pg.click("#btnCam"); pg.wait_for_selector("#play:not([hidden])", timeout=3000)
    check(f"[{tag}] game starts directly (no calibration)", pg.evaluate("AdTest.state().phase") == "play")
    pg.wait_for_timeout(4500)   # let camera/landmarker init settle (headless fake feed has no face)
    pg.evaluate("AdTest.simCamera()")
    pg.wait_for_timeout(1400)   # >1 s silent baseline
    check(f"[{tag}] silent baseline ready", pg.evaluate("AdTest.state().gaze.ready"))
    # ad1 -> force right, user looks right => viewed by gaze
    pg.evaluate("window.__forceAdSide='right'")
    wait_ad(pg, 1, 20000); pg.evaluate("AdTest.look('right')")
    ad_vis = pg.evaluate("document.querySelector('#adR').classList.contains('on')")
    check(f"[{tag}] ad shown on side (right)", ad_vis)
    if mobile or not mobile:
        sh = S + f"adspot_{tag}_ad.png"; pg.screenshot(path=sh)
    pg.wait_for_function("AdTest.state().ads.length>=1", timeout=6000); pg.evaluate("AdTest.look('center')")
    a1 = pg.evaluate("AdTest.state().ads[0]")
    check(f"[{tag}] ad1 viewed via gaze", a1["viewed"] and a1["source"] == "gaze" and a1["side"] == "right" and a1["dwell_ms"] >= 300, a1)
    # ad2 left; user looks right (wrong way) => ignored
    pg.evaluate("window.__forceAdSide='left'"); wait_ad(pg, 2, 9000); pg.evaluate("AdTest.look('right')")
    pg.wait_for_function("AdTest.state().ads.length>=2", timeout=6000); pg.evaluate("AdTest.look('center')")
    a2 = pg.evaluate("AdTest.state().ads[1]")
    check(f"[{tag}] ad2 ignored when looking away", (not a2["viewed"]) and a2["side"] == "left" and a2["source"] == "gaze", a2)
    # ad3: tap it (no gaze) => viewed via tap; also tap board corners for region grid
    pg.evaluate("window.__forceAdSide='right'"); wait_ad(pg, 3, 9000)
    pg.locator("#adR").click(position={"x": 20, "y": 20}, force=True)
    bx = pg.locator("#board").bounding_box()
    for fx, fy in [(0.1, 0.1), (0.9, 0.1), (0.5, 0.5), (0.9, 0.95), (0.1, 0.95)]:
        pg.mouse.click(bx["x"] + bx["width"] * fx, bx["y"] + bx["height"] * fy)
    pg.wait_for_function("AdTest.state().ads.length>=3", timeout=6000)
    a3 = pg.evaluate("AdTest.state().ads[2]")
    check(f"[{tag}] ad3 viewed via tap", a3["viewed"] and a3["source"] == "tap" and a3["tapped"], a3)
    pg.wait_for_selector("#result:not([hidden])", timeout=15000)
    st = pg.evaluate("AdTest.state()")
    r = st["taps_r"]
    check(f"[{tag}] tap regions counted (corners/centre) + ad zone", r[0] >= 1 and r[2] >= 1 and r[4] >= 1 and r[8] >= 1 and r[6] >= 1 and st["adr"] == 1 and st["taps"] >= 6, f"{r} adr={st['adr']} taps={st['taps']}")
    check(f"[{tag}] gaze distribution tracked", sum(st["gaze"]["ms"].values()) > 5000 and st["gaze"]["ms"]["right"] > 500, st["gaze"]["ms"])
    ins = pg.text_content("#insight")
    check(f"[{tag}] insight card text", re.search(r"looked at the (RIGHT|LEFT) ad \d+% vs (LEFT|RIGHT) \d+% → key features (right|left) side la vekkalaam", ins) is not None, ins)
    check(f"[{tag}] score card", pg.text_content("#rScore").isdigit())
    pg.screenshot(path=S + f"adspot_{tag}_result.png")
    check(f"[{tag}] firestore state handled (blocked or ok)", st["fb"] in ("blocked", "ok", "unknown"), st["fb"])
    pg.wait_for_timeout(8000)
    names = [g["en"] for g in ga]
    for n in ("adspot_ad_viewed", "adspot_ad_ignored", "adspot_tap_regions", "adspot_summary"):
        check(f"[{tag}] GA {n}", n in names, {k: names.count(k) for k in set(names) if k.startswith("adspot")})
    v = [g for g in ga if g["en"] == "adspot_ad_viewed"]
    check(f"[{tag}] GA viewed has side/source/dwell", bool(v) and "ep.side" in v[0] and "ep.source" in v[0] and ("epn.dwell_ms" in v[0] or "ep.dwell_ms" in v[0]), v[:1])
    check(f"[{tag}] no console errors", not errs, errs[:4])
    b.close()

def run_denied(p):
    b = p.chromium.launch(); ctx = b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    pg = ctx.new_page(); ga = []; errs = []; hook(pg, ga, errs)
    pg.add_init_script("navigator.mediaDevices.getUserMedia=function(){return Promise.reject(new DOMException('Permission denied','NotAllowedError'))}")
    pg.goto(BASE + "adspot.html?test=1&round=10&adfirst=2&adshow=3"); pg.click("#btnCam"); pg.wait_for_selector("#play:not([hidden])")
    pg.wait_for_timeout(800)
    s = pg.evaluate("AdTest.state()")
    check("[denied] falls back to tap-only and keeps playing", s["input"] == "tap" and s["phase"] == "play" and "tap-only" in pg.text_content("#footNote"), s["input"])
    wait_ad(pg, 1, 6000); pg.wait_for_function("AdTest.state().ads.length>=1", timeout=6000)
    a = pg.evaluate("AdTest.state().ads[0]")
    check("[denied] ignored ad logged with source tap", (not a["viewed"]) and a["source"] == "tap", a)
    pg.wait_for_selector("#result:not([hidden])", timeout=12000)
    check("[denied] result shown", pg.text_content("#rGaze") == "n/a")
    check("[denied] no console errors", not errs, errs[:3]); b.close()

def run_nocam(p):
    b = p.chromium.launch(); ctx = b.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    pg = ctx.new_page(); ga = []; errs = []; hook(pg, ga, errs)
    pg.add_init_script("window.__gum=0;navigator.mediaDevices.getUserMedia=function(){window.__gum++;return Promise.reject(new Error('x'))}")
    pg.goto(BASE + "adspot.html?test=1&round=8"); pg.click("#btnNoCam"); pg.wait_for_selector("#play:not([hidden])"); pg.wait_for_timeout(1500)
    check("[nocam] camera never requested", pg.evaluate("window.__gum") == 0 and pg.evaluate("AdTest.state().input") == "tap")
    pg.wait_for_selector("#result:not([hidden])", timeout=12000); check("[nocam] no console errors", not errs, errs[:3]); b.close()

def run_unit(p):
    b = p.chromium.launch(); pg = b.new_page(); pg.goto(BASE + "adspot.html?test=1")
    r = pg.evaluate("""()=>{function mk(yaw,iris){var L=[];for(var i=0;i<478;i++)L.push({x:.5,y:.5});
      L[234]={x:.35,y:.5};L[454]={x:.65,y:.5};L[1]={x:.5+yaw*.3,y:.5};
      L[33]={x:.40,y:.5};L[133]={x:.46,y:.5};L[362]={x:.54,y:.5};L[263]={x:.60,y:.5};
      L[468]={x:.43+iris*.06,y:.5};L[473]={x:.57+iris*.06,y:.5};return L}
      return {c:AdTest.signalFromLandmarks(mk(0,0)),r:AdTest.signalFromLandmarks(mk(-.3,-.5)),l:AdTest.signalFromLandmarks(mk(.3,.5)),bad:AdTest.signalFromLandmarks([])}}""")
    check("[unit] landmarks→signal: centre≈0, look right>0.09, look left<-0.09, bad→null", abs(r["c"]) < 0.02 and r["r"] > 0.09 and r["l"] < -0.09 and r["bad"] is None, r); b.close()

def run_dash(p):
    b = p.chromium.launch(); ctx = mob(b); pg = ctx.new_page(); ga = []; errs = []; hook(pg, ga, errs)
    pg.goto(BASE + "adspot-live.html?test=1"); pg.wait_for_timeout(6000)
    st = pg.get_attribute("#status", "data-state")
    check("[dash] real Firestore state is blocked or live (never fake)", st in ("blocked", "live", "error"), st)
    if st == "blocked":
        check("[dash] 'Waiting for Firebase rule' shown, no numbers", pg.is_visible("#notice") and pg.text_content("#kSessions") == "–" and pg.text_content("#kRate") == "–")
    pg.screenshot(path=S + "adspot_dash_local_blocked.png")
    ev = [{"type": "session"}, {"type": "session"}, {"type": "ad", "side": "left", "viewed": False}, {"type": "ad", "side": "left", "viewed": True},
          {"type": "ad", "side": "right", "viewed": True}, {"type": "ad", "side": "right", "viewed": True},
          {"type": "summary", "gaze_ready": True, "gaze_l_ms": 1000, "gaze_c_ms": 6000, "gaze_r_ms": 3000}]
    tp = [{"r0": 1, "r4": 3, "r8": 6, "adl": 1, "adr": 2}]
    pg.evaluate("([a,b])=>AdLiveTest.inject(a,b)", [ev, tp])
    t = lambda i: pg.text_content(i)
    check("[dash] KPIs from injected data (test hook only)", t("#kSessions") == "2" and t("#kRate") == "75%" and t("#kLeft") == "50%" and t("#kRight") == "100%", (t("#kSessions"), t("#kRate"), t("#kLeft"), t("#kRight")))
    check("[dash] gaze distribution", "10%" in t("#gLt") and "60%" in t("#gCt") and "30%" in t("#gRt"), (t("#gLt"), t("#gCt"), t("#gRt")))
    check("[dash] heatmap + ad zones", pg.locator("#heat div").count() == 9 and "6" in pg.locator("#heat div").nth(8).text_content() and t("#zR") == "2" and t("#zL") == "1")
    pg.screenshot(path=S + "adspot_dash_local_data.png")
    check("[dash] no console errors", not errs, errs[:3]); b.close()

with sync_playwright() as p:
    for m in (True, False): run_logic(p, m)
    run_denied(p); run_nocam(p); run_unit(p); run_dash(p)
print("\nFAILS:", fails if fails else "none"); sys.exit(1 if fails else 0)
