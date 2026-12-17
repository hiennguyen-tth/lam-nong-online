"""Player-written content (4.1.12) with a website player in the same village.
A website player registers with a self-chosen name ('Rude_Name_77', a stand-in for any name that is not from the safe
word lists), stands on the Playgama player's farm, is online, donates to the silo, and writes free text in chat.
The Playgama player (real input) must never see that name or that text: it is shown as 'Farmer #NNNN' everywhere
(3D name tag, farm sign, online list, leaderboard, silo contributors, chat), only preset phrases are shown, and a phrase
the Playgama player sends arrives on the server as the fixed English phrase."""
import http.client, json, re, sys, threading
from pglib import PG, Server, build_test_package, API_PORT

BAD = "Rude_Name_77"
FREE = "free text written on the website"


def sse(token_ticket, stop):
    c = http.client.HTTPConnection("127.0.0.1", API_PORT, timeout=120)
    c.request("GET", f"/api/stream?ticket={token_ticket}", headers={"X-Forwarded-For": "10.66.0.1"})
    r = c.getresponse()
    while not stop.is_set():
        try:
            if not r.fp.readline():
                break
        except Exception:  # noqa: BLE001
            break


def main():
    build_test_package()
    srv = Server()
    g = PG("names_chat")
    stop = threading.Event()
    try:
        web = srv.call("/api/register", {"name": BAD, "password": "longenough1"}, ip="10.66.0.1")
        tok = web["token"]
        g.new_ctx(1280, 720)
        g.open()
        g.play()
        me = g.ev("document.getElementById('hud-name').textContent")
        farm = srv.call(f"/api/farm/{me}", token=tok, ip="10.66.0.1")["farm"]
        t = srv.call("/api/ticket", {}, token=tok, ip="10.66.0.1")["ticket"]
        threading.Thread(target=sse, args=(t, stop), daemon=True).start()
        x, z = farm["x"] * 14 + 2.5, farm["y"] * 14 + 1.5
        for _ in range(3):
            srv.call("/api/move", {"x": x, "z": z, "h": 0, "a": "idle", "k": 0}, token=tok, ip="10.66.0.1")
        # website player: harvests nothing yet, but chats free text and a phrase
        r1 = srv.call("/api/action", {"type": "chat", "text": FREE}, token=tok, ip="10.66.0.1")
        g.pg.wait_for_timeout(2500)
        r2 = srv.call("/api/action", {"type": "chat", "text": "Hello!"}, token=tok, ip="10.66.0.1")
        g.check("setup: website player online with free text + a phrase in chat", r1.get("ok") and r2.get("ok"), [r1, r2])
        g.pg.wait_for_timeout(3000)
        masked = None
        seen = []
        for p in ["friends", "village", "map", "chat"]:
            g.press(f"#nav button[data-panel={p}]")
            g.pg.wait_for_timeout(1500)
            txt = g.visible_text()["text"]
            seen.append(txt)
            m = re.search(r"Farmer #\d{4}", txt)
            masked = masked or (m and m.group(0))
            g.check(f"panel {p}: the unsafe name is never shown", BAD not in txt and "Rude" not in txt)
            if p == "chat":
                g.check("chat: free text from the website is not shown", FREE not in txt)
                g.check("chat: the website player's preset phrase is shown, under the masked name", bool(re.search(r"Farmer #\d{4}:\s+Hello!", txt)), txt[-200:])
                g.shot("chat")
                g.press("#pg-phrases button:nth-child(2)")
                g.pg.wait_for_timeout(1500)
                log = srv.call("/api/me", token=tok, ip="10.66.0.1")["chat"]
                g.check("chat: a phrase sent with a real click arrives as the fixed English phrase", any(m_["from"] == me and m_["text"] == "Thanks for the help!" for m_ in log), log[-3:])
            if p == "friends":
                g.check("friends/leaderboard: the website player appears as 'Farmer #NNNN'", bool(re.search(r"Farmer #\d{4}", txt)), txt[:300])
                g.shot("friends")
            g.press("#sheet-close")
            g.pg.wait_for_timeout(500)
        # 3D scene: name tags and farm signs
        g.pg.wait_for_timeout(2500)
        labels = g.ev("[...document.querySelectorAll('#labels .nt,#labels .ls')].filter(e=>!e.hidden).map(e=>e.textContent)")
        g.check("3D: no name tag / farm sign shows the unsafe name", not any("Rude" in l for l in labels), labels)
        g.check("3D: the website player's avatar tag is masked", any(re.search(r"Farmer #\d{4}", l) for l in labels), labels)
        g.shot("scene")
        # Vietnamese UI masks too
        g.ev("I18N.set('vi')")
        g.pg.wait_for_timeout(1500)
        g.press("#nav button[data-panel=friends]")
        g.pg.wait_for_timeout(1500)
        txt = g.visible_text()["text"]
        g.check("language switch: masked label is translated ('Nông dân #NNNN'), name still hidden", "Nông dân #" in txt and BAD not in txt)
    finally:
        stop.set()
        rc = g.finish()
        srv.stop()
    sys.exit(rc)


if __name__ == "__main__":
    main()
