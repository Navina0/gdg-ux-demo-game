"""Run: python3 -m http.server 8156 (repo root), then python3 tests/effects_play_v3_test.py
Real clicks on a phone viewport: every effect chip must visibly change something; shake; game start; lite; reduced motion."""
import os, sys, json
from playwright.sync_api import sync_playwright
BASE = os.environ.get("FX_BASE", "http://localhost:8156/"); SH = "/workspace/mc-feed-shots/"
fails = []; errs = []
def check(n, c, extra=""):
    print(("PASS " if c else "FAIL ") + n, extra); (None if c else fails.append(n))
def newpage(b, **kw):
    ctx = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, has_touch=True, is_mobile=True, **kw)
    ctx.route("**/*googletagmanager*/**", lambda r: r.fulfill(status=204)); ctx.route("**/*google-analytics*/**", lambda r: r.fulfill(status=204)); ctx.route("**/*clarity.ms/**", lambda r: r.fulfill(status=204))
    pg = ctx.new_page(); pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.on("console", lambda m: m.type == "error" and not any(k in m.text for k in ["403", "ermission", "Failed to load resource"]) and errs.append(m.text)); return pg
def px(pg, sel):
    return pg.evaluate("""s=>{const c=document.querySelector(s);const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let n=0;for(let i=3;i<d.length;i+=16)if(d[i]>20)n++;return n}""", sel)
def gamehash(pg):
    return pg.evaluate("""()=>{const c=document.getElementById('game');const d=c.getContext('2d').getImageData(0,Math.floor(c.height*.5),c.width,Math.floor(c.height*.4)).data;let h=0;for(let i=0;i<d.length;i+=37)h=(h*31+d[i])|0;return h}""")
def sample_tf(pg, sel, ms=260):
    return pg.evaluate("""([s,ms])=>new Promise(res=>{const el=document.querySelector(s);const seen=new Set();const t0=performance.now();(function f(){seen.add(getComputedStyle(el).transform);if(performance.now()-t0<ms)requestAnimationFrame(f);else res([...seen])})()})""", [sel, ms])
def run_chips(pg, tag, shots):
    pg.goto(BASE + "effects-play.html?test=1" + ("&lite=1" if tag == "lite" else "")); pg.wait_for_timeout(800)
    pg.locator("#fxbar").scroll_into_view_if_needed(); pg.wait_for_timeout(300)
    if shots: pg.locator("#fxbar").screenshot(path=SH + "effects_v3_strip.png")
    for i, cid in enumerate(["particle", "liquid", "scramble", "tilt", "trail", "ascii", "mountains", "spiral", "explode", "morph", "shake"]):
        chip = pg.locator(f'.fxchip[data-fx="{cid}"]'); before = gamehash(pg)
        chip.click(); pg.wait_for_timeout({"morph": 4500, "scramble": 120}.get(cid, 900))
        st = pg.evaluate("({a:FxUI.active(),on:document.querySelector('.fxchip[aria-pressed=true]')?.dataset.fx,cls:document.getElementById('gameCard').className,now:document.getElementById('fxNow').textContent})")
        ok = st["a"] == cid and st["on"] == cid and ("fx-" + cid) in st["cls"]
        extra = ""
        if cid == "particle": n = px(pg, "#fxPart"); ok = ok and n > 300; extra = n
        elif cid == "liquid":
            hit = pg.evaluate("""()=>new Promise(r=>{let n=0;const t0=performance.now();(function f(){if(document.getElementById('gameCard').classList.contains('rip'))n++;if(performance.now()-t0<700)requestAnimationFrame(f);else r(n)})()})"""); ok = ok and hit > 3; extra = hit
        elif cid == "scramble":
            seen = set(); [seen.add(pg.evaluate("document.getElementById('fxTitle').textContent")) or pg.wait_for_timeout(70) for _ in range(14)]
            ok = ok and len(seen) > 4 and any(len(x) > 3 for x in seen); extra = len(seen)
        elif cid == "tilt":
            tf = pg.evaluate("document.getElementById('gameCard').style.transform"); ok = ok and "rotateX" in tf; extra = tf
        elif cid == "trail":
            n = pg.evaluate("FxStage.trailPts()"); p = px(pg, "#trail"); ok = ok and n > 3 and p > 50; extra = (n, p)
        elif cid == "ascii": L = pg.evaluate("FxStage.state().asciiLen"); ok = ok and L > 1500 and not pg.evaluate("document.getElementById('ascii').hidden"); extra = L
        elif cid == "mountains": h2 = gamehash(pg); ok = ok and h2 != before and pg.evaluate("typeof window.__fxBg==='function'"); extra = (before, h2)
        elif cid == "spiral":
            nn = pg.evaluate("document.getElementById('fxHx3d').children.length"); t1 = pg.evaluate("document.getElementById('fxHx3d').style.transform"); pg.wait_for_timeout(300); t2 = pg.evaluate("document.getElementById('fxHx3d').style.transform"); ok = ok and nn == 8 and t1 != t2; extra = (nn, t1 != t2)
        elif cid == "explode": tf = pg.evaluate("getComputedStyle(document.getElementById('gameCard')).transform"); ok = ok and tf != "none"; extra = tf[:40]
        elif cid == "morph":
            w = pg.evaluate("document.getElementById('fxMS').width"); rs = set(); [rs.add(pg.evaluate("document.getElementById('fxMorph').style.getPropertyValue('--r')")) or pg.wait_for_timeout(120) for _ in range(12)]
            ok = ok and w > 0 and len(rs) > 3 and "illustrative" in pg.evaluate("document.getElementById('fxNow').textContent") + pg.content(); extra = (w, len(rs))
        elif cid == "shake":
            before_n = pg.evaluate("window.__shakes||0"); pg.wait_for_timeout(1000); after = pg.evaluate("window.__shakes||0"); tfs = sample_tf(pg, "#shakeBox", 1100); ok = ok and after > before_n and len(tfs) > 2; extra = (before_n, after, len(tfs))
        check(f"[{tag}] chip {i+1} {cid}: visible change", ok, extra)
        if shots: pg.locator("#fxbar").evaluate("e=>e.scrollIntoView({block:'start'})"); pg.wait_for_timeout(200); pg.screenshot(path=SH + f"effects_v3_{i+1:02d}_{cid}.png")
        if cid == "explode": pg.evaluate("window.scrollTo(0, document.getElementById('fxbar').getBoundingClientRect().top + scrollY - 8)")
        chip.click(); pg.wait_for_timeout(200)  # toggle off
        check(f"[{tag}] chip {cid} toggles off", pg.evaluate("FxUI.active()") is None)
    # tour
    pg.locator("#fxTour").click(); pg.wait_for_timeout(500); seq = []
    for _ in range(40):
        a = pg.evaluate("FxUI.active()")
        if a and (not seq or seq[-1] != a): seq.append(a)
        if not pg.evaluate("FxUI.tourOn()"): break
        pg.wait_for_timeout(1000)
    check(f"[{tag}] tour cycles", len(seq) >= 10, seq)
    check(f"[{tag}] tour stops itself", not pg.evaluate("FxUI.tourOn()") and pg.evaluate("FxUI.active()") is None)
with sync_playwright() as p:
    b = p.chromium.launch(args=["--use-gl=swiftshader", "--enable-unsafe-swiftshader"])
    pg = newpage(b); run_chips(pg, "normal", True)
    # ---- game: quick + entry, real taps; shake on catch / miss / tap
    pg.goto(BASE + "effects-play.html?test=1"); pg.wait_for_timeout(700)
    pg.click("#btnQuick"); pg.wait_for_timeout(1000); st = pg.evaluate("FxTest.state()"); check("quick play starts", st["phase"] == "play")
    box = pg.locator("#game").bounding_box(); pg.touchscreen.tap(box["x"] + 40, box["y"] + 200); pg.wait_for_timeout(500)
    st2 = pg.evaluate("FxTest.state()"); check("quick: tap moves basket", st2["tx"] < 100, (st["tx"], st2["tx"]))
    pg.touchscreen.tap(box["x"] + box["width"] - 40, box["y"] + 200); pg.wait_for_timeout(500); check("quick: tap right moves basket", pg.evaluate("FxTest.state().tx") > 250)
    pg.evaluate("FxTest.pause(true)"); n0 = pg.evaluate("window.__shakes||0"); pg.evaluate("FxTest.drop('mango')"); pg.evaluate("FxTest.advance(120)")
    check("shake on catch", pg.evaluate("window.__shakes") > n0 and pg.evaluate("window.__lastShake") in ("catch", "catch_gold"), pg.evaluate("window.__lastShake"))
    tfs = []; pg.evaluate("FxTest.pause(false)"); pg.evaluate("FxTest.drop('gold')"); tfs = sample_tf(pg, "#shakeBox", 400); check("catch shake visibly moves container (transform)", len(tfs) > 2, len(tfs))
    pg.evaluate("FxTest.pause(true)"); n1 = pg.evaluate("window.__shakes"); pg.evaluate("FxTest.drop('mango', 5)"); pg.evaluate("document.getElementById('game')"); 
    pg.evaluate("FxTest.advance(900)"); check("shake on miss", pg.evaluate("window.__lastShake") == "miss" or pg.evaluate("window.__shakes") > n1, pg.evaluate("window.__lastShake"))
    pg.evaluate("FxTest.pause(false)")
    # duration 150-250ms
    d = pg.evaluate("""()=>{const el=document.getElementById('shakeBox');return new Promise(r=>{EfxCore.shake(1,'t');const a=el.getAnimations()[0];r(a?a.effect.getTiming().duration:-1)})}"""); check("shake duration 150-250ms", 150 <= d <= 250, d)
    check("layout untouched by shake (position)", pg.evaluate("getComputedStyle(document.getElementById('shakeBox')).position") == "relative")
    # lite doesn't block shake; RM page does gentle shake
    pg.screenshot(path=SH + "effects_v3_game_quick.png")
    pg.goto(BASE + "effects-play.html?test=1"); pg.wait_for_timeout(500)
    pg.fill("#nick", "Navi_1"); pg.click("#entryForm button[type=submit]"); pg.wait_for_timeout(800)
    st = pg.evaluate("FxTest.state()"); check("entry play starts", st["phase"] == "play" and st["mode"] == "entry" and st["nick"] == "Navi_1")
    box = pg.locator("#game").bounding_box(); pg.touchscreen.tap(box["x"] + 50, box["y"] + 150); pg.wait_for_timeout(400); check("entry: tap moves basket", pg.evaluate("FxTest.state().tx") < 110)
    # effect pauses when round starts (blocking) and non-blocking continues
    pg.goto(BASE + "effects-play.html?test=1"); pg.wait_for_timeout(500); pg.locator('.fxchip[data-fx="spiral"]').click(); pg.wait_for_timeout(400)
    pg.click("#btnQuick"); pg.wait_for_timeout(500); check("blocking effect pauses with visible note", pg.evaluate("FxUI.active()") is None and "paused" in pg.evaluate("document.getElementById('fxNow').textContent"))
    pg.locator('.fxchip[data-fx="ascii"]').click(); pg.wait_for_timeout(500); check("ascii on live round", pg.evaluate("FxStage.state().asciiLen") > 1500 and pg.evaluate("FxTest.state().phase") == "play")
    # mango closeup
    pg.goto(BASE + "effects-play.html?test=1"); pg.wait_for_timeout(500)
    pg.evaluate("""()=>{const S=EfxMango.sprite;const c=document.createElement('canvas');c.width=900;c.height=330;c.id='mcl';c.style.cssText='position:fixed;left:0;top:0;z-index:999;background:#0b0b0e;width:390px;height:143px';document.body.appendChild(c);const x=c.getContext('2d');x.fillStyle='#101014';x.fillRect(0,0,900,330);['mango','gold','rotten'].forEach((t,i)=>x.drawImage(S[t],i*300+20,10,260,260*1));x.fillStyle='#f3dfae';x.font='24px Inter';['natural','gold bonus','rotten'].forEach((t,i)=>x.fillText(t,i*300+100,320))}""")
    pg.locator("#mcl").screenshot(path=SH + "effects_v3_mango_closeup.png")
    # lite
    pl = newpage(b); run_chips(pl, "lite", False)
    # reduced motion (real emulation)
    pr = newpage(b, reduced_motion="reduce"); run_chips(pr, "reduced-motion", False)
    pr.goto(BASE + "effects-play.html?test=1"); pr.wait_for_timeout(400); pr.click("#btnQuick"); pr.wait_for_timeout(300); n = pr.evaluate("window.__shakes||0"); pr.evaluate("FxTest.pause(true)"); pr.evaluate("FxTest.drop('gold')"); pr.evaluate("FxTest.advance(100)")
    check("[reduced-motion] shake still fires (gentle)", pr.evaluate("window.__shakes") > n)
    # normal phone must NOT be flagged reduced-motion
    pn = newpage(b); pn.goto(BASE + "effects-play.html?test=1"); pn.wait_for_timeout(400); check("normal phone: reduced-motion false, lite false", pn.evaluate("FxStage.state().rm===false && FxStage.state().lite===false"), pn.evaluate("FxStage.state()"))
    check("no page errors", not errs, errs[:4])
    b.close()
print("FAILS:", fails); sys.exit(1 if fails else 0)
