"""Smoke test of the Playgama package on desktop (1280x720, mouse) and phone (390x844 portrait, touch; 844x390 landscape),
mock Bridge, real local game server, real input. See pglib.py for the harness.
Checks per device: Bridge initialized (and the save read once) before ANY game file is requested; one storage.get;
game_ready exactly once, after the title screen is interactive, with loading progress up to 100; guest play with no
registration (no text/password inputs anywhere); real tap on a plot reaches the server; Esc does nothing; visible text:
no emoji/placeholder icons, no 'Esc', phone: no keyboard/mouse wording, joystick only on touch devices; no Web Storage, no
synthesized audio (no OscillatorNode), recorded effects loaded from audio/; platform pause / audio off / hidden tab ->
3D loop stopped and audio suspended, and back; no page scrolling; 0 console errors; requests only to the archive and the
game API."""
import re, sys
from pglib import PG, Server, build_test_package

KEYWORDS = re.compile(r"\b(WASD|W A S D|arrow keys?|keyboard|mouse|click|Shift|Esc|Escape)\b", re.I)
DEVICES = [("desktop", 1280, 720, False), ("phone", 390, 844, True), ("phone-landscape", 844, 390, True)]


def run_device(g, srv, dev, w, h, mob):
    tag = f"{dev}"
    g.new_ctx(w, h, mob)
    g.open("pgdev=" + ("mobile" if mob else "desktop"))
    g.until("window.__pgReadyAt", 60)
    calls = g.ev("window.__pgCalls.slice()")
    names = [c[0] for c in calls]
    t_init = next((c[1] for c in calls if c[0] == "initialize:resolved"), None)
    t_get = next((c[1] for c in calls if c[0].startswith("storage.get")), None)
    res = g.ev("performance.getEntriesByType('resource').map(e=>[e.name.split('?')[0].replace(location.origin+'/',''),Math.round(e.startTime)])")
    early = [r for r in res if "playgama-bridge" not in r[0] and (t_init is None or r[1] < t_init or r[1] < (t_get or 0))]
    g.check(f"{tag}: no game file requested before bridge.initialize() + storage.get", t_init is not None and t_get is not None and not early, {"t_init": t_init, "t_get": t_get, "early": early[:5], "n": len(res)})
    g.check(f"{tag}: Bridge is the first <script> in <head>", g.ev("(()=>{const s=document.head.querySelector('script');return !!s&&s.getAttribute('src')==='vendor/playgama-bridge/playgama-bridge.js'&&!s.async&&!s.defer})()"))
    g.check(f"{tag}: exactly one storage.get", sum(n.startswith("storage.get") for n in names) == 1, [n for n in names if n.startswith("storage")])
    g.check(f"{tag}: no SDK call before initialize", not any(n.startswith("CALLED-BEFORE-INIT") for n in names), names[:12])
    g.pg.wait_for_timeout(1500)
    names = g.calls()
    gr = [i for i, n in enumerate(names) if n == "sendMessage:game_ready"]
    prog = [n for n in names if n.startswith("progress:")]
    g.check(f"{tag}: game_ready sent exactly once", len(gr) == 1, gr)
    g.check(f"{tag}: loading progress 10..100, 100 right before game_ready", prog[-1:] == ["progress:100"] and "progress:10" in prog and gr and names[gr[0] - 1] == "progress:100", prog)
    ra = g.ev("window.__pgReadyAt")
    g.check(f"{tag}: game_ready only when the title screen is interactive (scene up, Play visible)", ra and ra["scene"] and ra["play"], ra)
    g.check(f"{tag}: title shows Play, no sign-in / registration form", g.visible("#pg-play") and g.ev("[...document.querySelectorAll('input')].filter(i=>i.type!=='checkbox'&&i.getClientRects().length).length") == 0)
    vt = g.visible_text()
    g.check(f"{tag}: title: no emoji / placeholder icons visible", not vt["emoji"] and not vt["placeholderIcons"], vt["emoji"][:5])
    g.shot(f"{tag}-title")
    played = g.play()
    g.check(f"{tag}: real click/tap on Play -> playing as a guest (no registration step)", played)
    if not played:
        return
    name = g.ev("document.getElementById('hud-name').textContent")
    g.check(f"{tag}: guest name is a generated safe name", re.fullmatch(r"[A-Z][a-z]+[A-Z][a-z]+\d{2,4}", name or "") is not None, name)
    g.check(f"{tag}: still no text/password inputs in the game", g.ev("[...document.querySelectorAll('input')].filter(i=>i.type!=='checkbox'&&i.getClientRects().length).length") == 0)
    g.pg.wait_for_timeout(2500)
    g.shot(f"{tag}-game")
    # real input on a plot: till + plant (fresh player has 3 carrot seeds)
    ok = g.tap_plot(0)
    planted = ok and g.until("PGNet.api('/api/farm/'+encodeURIComponent(document.getElementById('hud-name').textContent)).then(j=>!!(j.farm&&j.farm.plots[0]))", 25)
    g.check(f"{tag}: real {'tap' if mob else 'click'} on plot 0 -> crop planted on the server", planted)
    vt = g.visible_text()
    g.check(f"{tag}: game screen: no emoji / placeholder icons visible", not vt["emoji"] and not vt["placeholderIcons"], vt["emoji"][:5])
    hint = g.ev("document.getElementById('hint').hidden?'':document.getElementById('hint').textContent")
    if mob:
        g.check(f"{tag}: no keyboard/mouse wording visible on the game screen", not KEYWORDS.search(vt["text"]), KEYWORDS.findall(vt["text"])[:5])
        g.check(f"{tag}: joystick visible (touch device)", g.visible("#joy"))
    else:
        g.check(f"{tag}: joystick not shown on desktop (1.5.3)", not g.visible("#joy"))
        g.check(f"{tag}: desktop hint uses keyboard/click wording", (not hint) or bool(re.search(r"W A S D|Click", hint)), hint)
    # panels, opened with real input
    for p in ["shop", "barn", "village", "map", "friends", "chat"]:
        g.press(f"#nav button[data-panel={p}]")
        if not g.until(f"!document.getElementById('sheet').hidden && !document.querySelector('#sheet section[data-panel={p}]').hidden", 20):
            g.check(f"{tag}: panel {p} opens", False); continue
        g.pg.wait_for_timeout(700)
        vt = g.visible_text()
        bad = KEYWORDS.findall(vt["text"]) if mob else re.findall(r"\bEsc(ape)?\b", vt["text"])
        g.check(f"{tag}: panel {p}: no emoji / placeholder icons; {'no keyboard/mouse wording' if mob else 'no Esc'}", not vt["emoji"] and not vt["placeholderIcons"] and not bad, {"emoji": vt["emoji"][:4], "words": bad[:4]})
        if p == "friends":
            mk = g.ev("(()=>{const li=document.querySelector('#online li');if(!li)return null;const a=getComputedStyle(li),b=getComputedStyle(li,'::before');return {type:a.listStyleType,before:b.content,bg:b.backgroundColor,w:b.width}})()")
            g.check(f"{tag}: online list: no emoji list marker, a drawn CSS dot instead (review F1)", mk and mk["type"] == "none" and mk["before"] in ('""', "''") and mk["bg"] != "rgba(0, 0, 0, 0)", mk)
        if p == "chat":
            g.check(f"{tag}: chat has preset phrase buttons and no free-text input", g.ev("document.querySelectorAll('#pg-phrases button').length") == 8 and not g.ev("!!document.getElementById('chatin')"))
        if mob:
            g.check(f"{tag}: panel {p}: joystick hidden while a panel is open", not g.visible("#joy"))
        if p == "shop":
            g.shot(f"{tag}-shop")
            g.pg.keyboard.press("Escape")
            g.pg.wait_for_timeout(400)
            g.check(f"{tag}: Esc does nothing (panel stays open, key swallowed)", not g.ev("document.getElementById('sheet').hidden") and "esc-ignored" in g.log())
        g.press("#sheet-close")
        g.until("document.getElementById('sheet').hidden", 10)
    # settings menu (emote button) incl. privacy & credits dialog
    g.press("#btn-emote")
    g.pg.wait_for_timeout(300)
    g.press("#emotes [data-pg-privacy]")
    g.pg.wait_for_timeout(400)
    vt = g.visible_text()
    g.check(f"{tag}: privacy & credits dialog opens, names the API host and the CC BY credit", g.visible("#pg-privacy") and "127.0.0.1" in vt["text"] and "Oculus" in vt["text"] and not vt["emoji"], vt["text"][-300:])
    g.shot(f"{tag}-privacy")
    g.press("#pg-privacy-close")
    # audio: recorded files only
    g.pg.wait_for_timeout(1500)
    au = g.ev("({ctx:!!(window.PGAudio&&PGAudio.ctx),loaded:__pgAudio.loaded.slice(),failed:__pgAudio.failed.slice(),ext:__pgAudio.ext,music:__pgAudio.music,osc:window.__osc})")
    g.check(f"{tag}: recorded effects + music loaded from audio/, no OscillatorNode", au["ctx"] and len(au["loaded"]) >= 8 and not au["failed"] and au["osc"] == 0 and au["music"] == "m_poor_but_happy", au)
    # pause / audio / hidden
    g.ev("window.__pgFire('pause_state_changed', true)")
    g.pg.wait_for_timeout(500)
    st = g.ev("({run:__farm3d.info().running,ctx:PGAudio.ctx&&PGAudio.ctx.state,r:__pgAudio.reasons})")
    g.ev("window.__pgFire('pause_state_changed', false)")
    g.pg.wait_for_timeout(500)
    st2 = g.ev("({run:__farm3d.info().running,ctx:PGAudio.ctx&&PGAudio.ctx.state})")
    g.check(f"{tag}: PAUSE_STATE_CHANGED true -> 3D stopped + audio suspended; false -> running again", not st["run"] and st["ctx"] == "suspended" and st2["run"] and st2["ctx"] == "running", [st, st2])
    g.ev("window.__pgFire('audio_state_changed', false)")
    g.pg.wait_for_timeout(500)
    st = g.ev("({run:__farm3d.info().running,ctx:PGAudio.ctx.state,r:__pgAudio.reasons})")
    g.ev("window.__pgFire('audio_state_changed', true)")
    g.pg.wait_for_timeout(500)
    st2 = g.ev("({run:__farm3d.info().running,ctx:PGAudio.ctx.state})")
    g.check(f"{tag}: AUDIO_STATE_CHANGED false -> silent but still playing; true -> sound back", st["run"] and st["ctx"] == "suspended" and "audio" in st["r"] and st2["ctx"] == "running", [st, st2])
    g.ev("Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>'hidden'});Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});document.dispatchEvent(new Event('visibilitychange'))")
    g.pg.wait_for_timeout(500)
    st = g.ev("({run:__farm3d.info().running,ctx:PGAudio.ctx.state})")
    g.ev("Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>'visible'});Object.defineProperty(document,'hidden',{configurable:true,get:()=>false});document.dispatchEvent(new Event('visibilitychange'))")
    g.pg.wait_for_timeout(500)
    st2 = g.ev("({run:__farm3d.info().running,ctx:PGAudio.ctx.state})")
    g.check(f"{tag}: hidden tab (simulated) -> 3D stopped + audio suspended; visible -> back", not st["run"] and st["ctx"] == "suspended" and st2["run"] and st2["ctx"] == "running", [st, st2])
    g.check(f"{tag}: no page scrolling (content fits the viewport)", g.ev("document.scrollingElement.scrollHeight<=innerHeight+1&&document.scrollingElement.scrollWidth<=innerWidth+1"), g.ev("[document.scrollingElement.scrollWidth,document.scrollingElement.scrollHeight,innerWidth,innerHeight]"))
    g.check(f"{tag}: no Web Storage call by the page", g.ev("window.__webStorage.length") == 0, g.ev("window.__webStorage.slice(0,5)"))
    g.check(f"{tag}: only the archive and the game API were contacted", not g.violations, g.violations[:5])


NO_WEBGL = "(()=>{const o=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(t){return /webgl/i.test(t)?null:o.apply(this,arguments)}})()"


def run_2d(g):
    """No WebGL: the game falls back to its 2D grid; same title / guest / real-input / icon rules."""
    g.new_ctx(1280, 720, init=NO_WEBGL)
    g.open()
    g.until("window.__pgReadyAt", 60)
    g.pg.wait_for_timeout(800)
    ra = g.ev("window.__pgReadyAt")
    tt = g.visible_text()["text"]
    g.check("2d: no WebGL / engine warning on the start screen (1.4.6, review F3)", not re.search(r"WebGL|can't run 3D|3D view|2D view", tt) and not g.visible("#loader"), tt[:200])
    g.shot("2d-title")
    g.check("2d: game_ready once with the 2D fallback (no WebGL)", ra and ra["scene"] and g.calls().count("sendMessage:game_ready") == 1 and g.ev("document.body.classList.contains('no3d')"), ra)
    g.check("2d: real click on Play -> guest game", g.play())
    g.pg.wait_for_timeout(1500)
    g.press("#farm2d .plot:nth-child(1)")
    g.check("2d: real click on the first 2D plot plants on the server", g.until("PGNet.api('/api/me').then(j=>!!j.state.plots[0])", 20))
    g.pg.wait_for_timeout(1200)
    vt = g.visible_text()
    g.check("2d: no WebGL / engine warning in the game either", not re.search(r"WebGL|can't run 3D", vt["text"]))
    g.check("2d: no emoji / placeholder icons in the 2D grid and HUD", not vt["emoji"] and not vt["placeholderIcons"], vt["emoji"][:5])
    g.shot("2d-game")


LONG = ["GoldenTomato9999", "CheeryRadish4567", "MellowKitten3456", "BreezyFarmer9921"]


def run_narrow(g):
    """Small phones (review F6): the player's own name is never cut off, even the widest generated names next to a
    5-digit coin count; the HUD does not overflow."""
    for w, h in [(320, 568), (360, 640)]:
        g.new_ctx(w, h, mob=True)
        g.open("pgdev=mobile")
        g.play()
        g.pg.wait_for_timeout(1200)
        own = g.ev("(()=>{const b=document.getElementById('hud-name');return [b.textContent,b.scrollWidth,b.clientWidth]})()")
        worst = g.ev("""(names)=>{const b=document.getElementById('hud-name'),c=document.getElementById('hud-coins'),o=[b.textContent,c.textContent],r=[];
          c.textContent='99999';for(const n of names){b.textContent=n;r.push([n,b.scrollWidth,b.clientWidth])}
          const hud=document.querySelector('.hud');const ov=hud.scrollWidth>innerWidth+1;b.textContent=o[0];c.textContent=o[1];return {r,ov}}""", LONG)
        g.check(f"{w}x{h}: own name fully visible ({own[0]})", own[1] <= own[2], own)
        g.check(f"{w}x{h}: widest guest names fully visible next to 99999 coins, HUD not overflowing", all(x[1] <= x[2] for x in worst["r"]) and not worst["ov"], worst)
        g.shot(f"narrow-{w}")
        g.press("#nav button[data-panel=shop]")
        g.until("!document.getElementById('sheet').hidden && !document.querySelector('#sheet section[data-panel=shop]').hidden", 20)
        g.check(f"{w}x{h}: the 'Watch ad' offer is at the top of the Shop (HUD button hidden on small phones)", g.visible("#shop-reward-btn") and not g.visible("#btn-reward"))
        g.press("#sheet-close")


def run_audio(g):
    """3.3.4: platform audio off at start -> silent (even after the player's own sound button); 3.3.3: the HUD mute
    button (real click) silences and restores the sound."""
    g.new_ctx(1280, 720)
    g.open("pgaudio=0")
    g.play()
    g.until("window.__pgLog.includes('interstitial:closed')", 20)
    g.pg.wait_for_timeout(500)
    a = g.ev("({ctx:PGAudio.ctx&&PGAudio.ctx.state,r:__pgAudio.reasons.slice()})")
    g.press("#btn-sound"); g.pg.wait_for_timeout(300); g.press("#btn-sound"); g.pg.wait_for_timeout(600)
    b = g.ev("({ctx:PGAudio.ctx&&PGAudio.ctx.state,r:__pgAudio.reasons.slice(),user:__pgAudio.user})")
    g.check("audio: isAudioEnabled=false at start -> silent, stays silent after toggling the game's own sound button", a["ctx"] == "suspended" and "audio" in a["r"] and b["ctx"] == "suspended" and not b["user"], [a, b])
    g.new_ctx(1280, 720)
    g.open()
    g.play()
    g.until("window.__pgLog.includes('interstitial:closed') && !__pgAudio.reasons.length && PGAudio.ctx && PGAudio.ctx.state==='running'", 20)  # game-start ad over
    on = g.ev("PGAudio.ctx.state")
    g.press("#btn-sound"); g.pg.wait_for_timeout(600)
    off = g.ev("({ctx:PGAudio.ctx.state,user:__pgAudio.user,pressed:document.getElementById('btn-sound').getAttribute('aria-pressed')})")
    g.press("#btn-sound"); g.pg.wait_for_timeout(600)
    back = g.ev("PGAudio.ctx.state")
    g.check("audio: HUD mute button (real click) -> silent; again -> sound back", on == "running" and off["ctx"] == "suspended" and off["user"] and off["pressed"] == "false" and back == "running", [on, off, back])


def main():
    build_test_package()
    srv = Server()
    g = PG("smoke")
    try:
        for d in DEVICES:
            run_device(g, srv, *d)
        run_2d(g)
        run_narrow(g)
        run_audio(g)
    finally:
        rc = g.finish()
        srv.stop()
    sys.exit(rc)


if __name__ == "__main__":
    main()
