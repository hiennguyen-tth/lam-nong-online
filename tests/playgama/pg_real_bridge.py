"""The shipped, unmodified Playgama Bridge 2.5.3 (its built-in 'mock' platform, 127.0.0.1) instead of the test mock:
initialize before any game file, one storage.get, game_ready exactly once (from the SDK's own ?debug=true log), loading
progress to 100, guest play online with real input, the guest farm comes back after a reload (same name and crop: the
credentials went through bridge.storage), a hidden tab (simulated) pauses the game, 0 console errors, nothing requested
outside the archive and the game API. (Web Storage is not asserted here: the SDK's mock platform keeps its storage in
localStorage itself.)"""
import re, sys
from pglib import PG, Server, build_test_package


def main():
    build_test_package()
    srv = Server()
    g = PG("real_bridge")
    try:
        for dev, w, h, mob in [("desktop", 1280, 720, False), ("phone", 390, 844, True)]:
            g.new_ctx(w, h, mob, bridge="real")
            g.open("debug=true")
            g.until("window.__pgReadyAt", 60)
            g.pg.wait_for_timeout(2500)
            real = [x[0] for x in g.ev("window.__pgReal||[]")]
            t_init = next((x[1] for x in g.ev("window.__pgReal") if x[0] == "initialize:resolved"), None)
            res = g.ev("performance.getEntriesByType('resource').map(e=>[e.name.split('?')[0].replace(location.origin+'/',''),Math.round(e.startTime)])")
            early = [r for r in res if "playgama-bridge" not in r[0] and "playgama-bridge-config" not in r[0] and (t_init is None or r[1] < t_init)]
            g.check(f"{dev}: real Bridge initialized before any game file was requested", t_init is not None and not early, early[:5])
            g.check(f"{dev}: loading progress reported up to 100", "progress:100" in real and "progress:10" in real, real)
            gr = [c for c in g.sdk_calls if c.startswith("platform.sendMessage:game_ready")]
            g.check(f"{dev}: game_ready sent exactly once (SDK log)", len(gr) == 1, g.sdk_calls[:8])
            g.check(f"{dev}: exactly one storage.get (SDK log)", sum(c.startswith("storage.get") for c in g.sdk_calls) == 1, [c[:40] for c in g.sdk_calls])
            g.check(f"{dev}: platform values read (language / device / external calls)", any(x.startswith("language:") for x in g.log()) and any(x.startswith("device:") for x in g.log()))
            ok = g.play()
            g.check(f"{dev}: real {'tap' if mob else 'click'} on Play -> online guest game", ok and not g.ev("PGNet.offline"))
            name = g.ev("document.getElementById('hud-name').textContent")
            g.pg.wait_for_timeout(2500)
            g.tap_plot(0)
            planted = g.until("PGNet.api('/api/me').then(j=>!!j.state.plots[0])", 25)
            g.check(f"{dev}: real input plants on the server", planted)
            g.ev("Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>'hidden'});Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});document.dispatchEvent(new Event('visibilitychange'))")
            g.pg.wait_for_timeout(800)
            g.check(f"{dev}: hidden tab -> 3D loop stopped, audio suspended", not g.ev("__farm3d.info().running") and g.ev("!PGAudio.ctx || PGAudio.ctx.state==='suspended'"))
            g.pg.reload()
            g.until("window.__pgReadyAt", 60)
            g.play()
            back = g.ev("PGNet.api('/api/me').then(j=>({n:j.state.name,p:!!j.state.plots[0]}))")
            g.check(f"{dev}: after a reload the same guest farm comes back (name + crop)", back["n"] == name and back["p"], [name, back])
            g.check(f"{dev}: no request outside the archive and the game API", not g.violations, g.violations[:3])
    finally:
        rc = g.finish()
        srv.stop()
    sys.exit(rc)


if __name__ == "__main__":
    main()
