"""Bridge storage write frequency (Required step 4, self-check 1: never every action).
A. offline farm (isExternalCallsSupported=false, every action changes the local save): 60 s of steady real clicks
   (plots + shop purchases) -> at most 4 storage.set (first change at once, then at most one per 20 s); a hidden tab
   writes the pending change at once; the stored data equals what the game shows.
B. online farm (the save holds the guest credentials, settings and ced01a6's progress snapshot): 60 s of steady real
   clicks -> at most 4 writes (one per 20 s).
Both: exactly one storage.get, no Web Storage."""
import json, sys, time
from pglib import PG, Server, build_test_package


def tapping(g, secs):
    t0 = time.time(); n = 0; i = 0
    while time.time() - t0 < secs:
        g.tap_plot(i % 9); i += 1; n += 1
        g.pg.wait_for_timeout(1500)
        if i % 6 == 0:
            g.press("#nav button[data-panel=shop]")
            # the farmer walks to the shop first; the panel opens when they arrive
            if g.until("!document.getElementById('sheet').hidden && !document.querySelector('#sheet section[data-panel=shop]').hidden", 20):
                g.pg.wait_for_timeout(300)
                b = g.pg.locator("#shop .row-btns button:not([disabled])").first
                if b.count():
                    (b.tap if g.mob else b.click)(); n += 1
                g.pg.wait_for_timeout(400)
                g.press("#sheet-close")
    return n


def sets(g, since):
    return [c for c in g.ev("window.__pgCalls.slice()")[since:] if c[0].startswith("storage.set")]


def main():
    build_test_package()
    g = PG("storage")
    srv = None
    try:
        g.new_ctx(1280, 720)
        g.open("pgext=0")
        g.play()
        g.pg.wait_for_timeout(2500)
        k = len(g.ev("window.__pgCalls"))
        n = tapping(g, 60)
        s = sets(g, k)
        g.check(f"A offline: {n} real actions in 60 s -> {len(s)} storage.set (<= 4, >= 1)", 1 <= len(s) <= 4, [x[1] for x in s])
        coins = g.ev("document.getElementById('hud-coins').textContent")
        g.ev("Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>'hidden'});document.dispatchEvent(new Event('visibilitychange'))")
        g.pg.wait_for_timeout(300)
        db = g.ev("JSON.parse(window.__pgDB.fvo||'{}')")
        off = json.loads(db.get("fvo_off", "null") or "null")
        g.check("A offline: hidden tab writes the pending change at once; stored coins = shown coins", off is not None and str(off["p"]["coins"]) == coins, {"shown": coins, "stored": off and off["p"]["coins"]})
        names = [c[0] for c in g.ev("window.__pgCalls")]
        g.check("A: exactly one storage.get", sum(x.startswith("storage.get") for x in names) == 1)
        g.check("A: no Web Storage call by the page", g.ev("window.__webStorage.length") == 0)
        srv = Server()
        g.new_ctx(390, 844, mob=True)
        g.open("pgdev=mobile")
        g.play()
        g.pg.wait_for_timeout(2500)
        k = len(g.ev("window.__pgCalls"))
        n = tapping(g, 60)
        s = sets(g, k)
        g.check(f"B online (phone): {n} real actions in 60 s -> {len(s)} storage.set (<= 4: credentials, settings and the progress snapshot ln_progress, at most one write per 20 s)", len(s) <= 4, [x[1] for x in s])
        names = [c[0] for c in g.ev("window.__pgCalls")]
        g.check("B: exactly one storage.get", sum(x.startswith("storage.get") for x in names) == 1)
        g.check("B: no Web Storage call by the page", g.ev("window.__webStorage.length") == 0)
    finally:
        rc = g.finish()
        if srv:
            srv.stop()
    sys.exit(rc)


if __name__ == "__main__":
    main()
