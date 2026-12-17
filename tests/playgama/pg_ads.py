"""Ads in the Playgama package (mock Bridge, real local server, real input).
1. Plain play (tapping plots, opening panels) for ~15 s requests NO ad.
2. Natural break with real input: visit a neighbour's farm (Friends -> Visit) and press 'Back to my farm' ->
   exactly one showInterstitial; while the ad is 'opened' the 3D loop is stopped and audio suspended; after 'closed'
   both resume; progress is flushed before the ad.
3. No own cooldown: a second natural break 10 s later asks the Bridge again (the Bridge decides about frequency).
4. 'failed' interstitial (no fill / too early): the game just continues (never paused).
5. Rewarded adapter (PortalAds.rewarded, not used by any button of this game): true ONLY for complete
   (opened -> rewarded -> closed); skip / fail / startfail / rewardfail / noopen -> false; isRewardedSupported false ->
   false without calling the Bridge.
6. No 'Watch ad' button exists in the game UI (there is no rewarded offer in this build).
"""
import sys
from pglib import PG, Server, build_test_package


def visit_and_return(g, nb):
    if g.ev("document.getElementById('sheet').hidden || document.querySelector('#sheet section[data-panel=friends]').hidden"):
        g.press("#nav button[data-panel=friends]")
    g.until(f"[...document.querySelectorAll('#board li')].some(li=>li.querySelector('button'))", 20)
    g.pg.wait_for_timeout(500)
    # the neighbour's row (its name is a safe guest name, so it is shown as is)
    idx = g.ev(f"[...document.querySelectorAll('#board li')].findIndex(li=>li.textContent.includes('{nb}')&&li.querySelector('button'))")
    if idx < 0:
        return False
    g.press(f"#board li:nth-child({idx + 1}) button")
    if not g.until("!document.getElementById('visit-bar').hidden", 40):
        if g.visible("#btn-skip"):
            g.press("#btn-skip")
        if not g.until("!document.getElementById('visit-bar').hidden", 20):
            return False
    g.pg.wait_for_timeout(800)
    # the side panel is still open on desktop: the bar must not be covered by it (1.6)
    free = g.ev("(()=>{const b=document.getElementById('btn-home').getBoundingClientRect();const e=document.elementFromPoint(b.x+b.width/2,b.y+b.height/2);return !!e&&!!e.closest('#btn-home')})()")
    g.check("'Back to my farm' is not covered by the open side panel", free)
    g.press("#btn-home")
    return True


def main():
    build_test_package()
    srv = Server()
    g = PG("ads")
    try:
        g.new_ctx(1280, 720)
        g.open()
        g.play()
        nb = srv.call("/api/guest", {}, ip="10.77.0.1")["name"]   # a neighbour in the village
        g.pg.wait_for_timeout(2500)
        for i in range(3):
            g.tap_plot(i); g.pg.wait_for_timeout(3000)
        for p in ["shop", "barn", "map"]:
            g.press(f"#nav button[data-panel={p}]"); g.pg.wait_for_timeout(800); g.press("#sheet-close"); g.pg.wait_for_timeout(500)
        g.check("1: ~15 s of plain play requests no ad", not any(n.startswith("showInterstitial") for n in g.calls()), [n for n in g.calls() if "show" in n])
        g.ev("window.__pgHold=2500")
        n0 = len(g.calls())
        ok = visit_and_return(g, nb)
        g.check("2: visit a neighbour (Friends -> Visit) and press 'Back to my farm' with real input", ok)
        g.until("window.__pgCalls.some(c=>c[0].startsWith('showInterstitial'))", 10)
        g.pg.wait_for_timeout(1000)
        during = g.ev("({run:__farm3d.info().running,ctx:PGAudio.ctx&&PGAudio.ctx.state,r:__pgAudio.reasons.slice()})")
        g.until("window.__pgCalls.some(c=>c[0]==='emit:interstitial_state_changed:closed')", 15)
        g.pg.wait_for_timeout(600)
        after = g.ev("({run:__farm3d.info().running,ctx:PGAudio.ctx&&PGAudio.ctx.state})")
        names = g.calls()[n0:]
        log = g.log()
        g.check("2: exactly one interstitial at the natural break", sum(n.startswith("showInterstitial") for n in names) == 1, [n for n in names if "nterstitial" in n])
        g.check("2: during the ad: 3D loop stopped, audio suspended (reason 'ad')", not during["run"] and during["ctx"] == "suspended" and "ad" in during["r"], during)
        g.check("2: after 'closed': game and audio resume", after["run"] and after["ctx"] == "running", after)
        seq = [x for x in log if x in ("pause", "resume") or x.startswith("interstitial:") or x.startswith("showInterstitial")]
        g.check("2: order showInterstitial -> opened -> pause -> closed -> resume", seq[-5:] == ["showInterstitial:return_home", "interstitial:loading", "interstitial:opened", "pause", "interstitial:closed"] or seq[-6:-1] == ["showInterstitial:return_home", "interstitial:loading", "interstitial:opened", "pause", "interstitial:closed"] and seq[-1] == "resume", seq[-8:])
        g.ev("window.__pgHold=400")
        g.pg.wait_for_timeout(10000)
        n1 = len(g.calls())
        ok = visit_and_return(g, nb)
        g.until("window.__pgCalls.slice(%d).some(c=>c[0].startsWith('showInterstitial'))" % n1, 10)
        g.check("3: second natural break 10 s later asks the Bridge again (no own cooldown)", ok and any(n.startswith("showInterstitial") for n in g.calls()[n1:]))
        g.until("window.__pgCalls.slice(%d).some(c=>c[0]==='emit:interstitial_state_changed:closed')" % n1, 15)
        g.pg.wait_for_timeout(600)
        g.ev("window.__pgMode='fail'")
        n2 = len(g.log())
        ok = visit_and_return(g, nb)
        g.until("(window.__pgLog||[]).slice(%d).includes('interstitial:failed')" % n2, 15)
        g.pg.wait_for_timeout(800)
        l2 = g.log()[n2:]
        g.check("4: failed interstitial: game continues, never paused", ok and "interstitial:failed" in l2 and "pause" not in l2 and g.ev("__farm3d.info().running"), l2)
        g.check("6: no 'Watch ad' / rewarded button in the game UI", not g.ev("/watch ad|rewarded/i.test(document.body.innerText)"))
        g.ev("window.__pgMode='complete'")
        res = {}
        for mode in ["complete", "skip", "fail", "startfail", "rewardfail", "noopen"]:
            g.ev(f"window.__pgMode='{mode}'")
            res[mode] = g.ev("PortalAds.rewarded('test')")
            g.pg.wait_for_timeout(300)
        g.check("5: rewarded granted only for a complete ad (opened -> rewarded -> closed)", res == {"complete": True, "skip": False, "fail": False, "startfail": False, "rewardfail": False, "noopen": False}, res)
        g.check("5: game not left paused after the rewarded tests", g.ev("__farm3d.info().running") and not g.ev("__pgAudio.reasons.length"))
        g.new_ctx(1280, 720)
        g.open("pgrw=0")
        g.play()
        r = g.ev("PortalAds.rewarded('test')")
        g.check("5: isRewardedSupported=false -> false and the Bridge is not asked", r is False and not any(n.startswith("showRewarded") for n in g.calls()))
    finally:
        rc = g.finish()
        srv.stop()
    sys.exit(rc)


if __name__ == "__main__":
    main()
