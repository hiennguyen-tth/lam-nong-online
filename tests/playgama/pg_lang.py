"""Language (3.4): the UI language comes ONLY from bridge.platform.language (ISO 639-1), English by default/fallback.
For each of the 12 languages: the title card and the game (HUD, menu, every panel) are in that language, no raw
dictionary key and no emoji is visible. The browser language is ignored (browser de-DE + platform en -> English;
platform 'xx' -> English); ISO 639-1 codes map to the regional dictionaries (pt -> pt-BR, zh -> zh-CN)."""
import json, re, sys
from pglib import PG, Server, build_test_package, TESTBUILD

LANGS = ["en", "vi", "es", "pt-BR", "id", "fr", "de", "ru", "ja", "ko", "zh-CN", "th"]
RAW = re.compile(r"\b(pg|err|hint|title|nav|silo|map|board|lbl|fx|ev|coop|visit|shop|barn)_[a-z0-9_]+\b")


def main():
    build_test_package()
    dicts = {l: json.loads((TESTBUILD / "i18n" / f"{l}.json").read_text()) for l in LANGS}
    srv = Server()
    g = PG("lang")
    try:
        for lang in LANGS:
            iso = lang.split("-")[0]          # what Bridge reports (ISO 639-1)
            d = dicts[lang]
            g.new_ctx(1280, 720)
            g.open(f"pglang={iso}")
            g.until("window.__pgReadyAt", 60)
            g.pg.wait_for_timeout(800)
            hl = g.ev("document.documentElement.lang")
            play = g.ev("document.getElementById('pg-play').textContent").replace("▶", "").strip()
            g.check(f"{lang}: platform.language '{iso}' -> UI language {lang} on the title", hl == lang and play == d["pg_play"].replace("▶", "").strip(), [hl, play])
            g.play()
            g.pg.wait_for_timeout(1500)
            bad, emo = [], []
            for p in ["shop", "barn", "village", "map", "friends", "chat"]:
                g.press(f"#nav button[data-panel={p}]")
                g.until(f"!document.getElementById('sheet').hidden && !document.querySelector('#sheet section[data-panel={p}]').hidden", 20)
                g.pg.wait_for_timeout(500)
                vt = g.visible_text()
                bad += RAW.findall(vt["text"]); emo += vt["emoji"]
                if p == "shop":
                    title = g.ev("document.getElementById('sheet-title').textContent")
                g.press("#sheet-close")
                g.pg.wait_for_timeout(300)
            g.check(f"{lang}: game panels in {lang} (shop title = dictionary), no raw keys, no emoji", title.strip() == re.sub(r"^\S+\s", "", d["title_shop"]).strip() or d["title_shop"].endswith(title.strip()), {"title": title, "raw": bad[:5], "emoji": emo[:3]})
            g.check(f"{lang}: no raw dictionary keys / emoji visible", not bad and not emo, {"raw": bad[:5], "emoji": emo[:3]})
        g.ctx.close()
        g.ctx = g.b.new_context(viewport={"width": 1280, "height": 720}, locale="de-DE", extra_http_headers={"X-Forwarded-For": "10.55.0.1"})
        g.pg = g.ctx.new_page()
        from pglib import MOCK, BRIDGE_PATH, INIT
        g.pg.route(g.base + BRIDGE_PATH, lambda r: r.fulfill(status=200, content_type="application/javascript", body=MOCK))
        g.pg.add_init_script(INIT)
        g.pg.goto(g.base + "index.html?pglang=en")
        g.until("window.__pgReadyAt", 60)
        g.pg.wait_for_timeout(800)
        g.check("browser language de-DE + platform en -> English (browser language ignored)", g.ev("navigator.language") == "de-DE" and g.ev("document.documentElement.lang") == "en")
        g.pg.goto(g.base + "index.html?pglang=xx")
        g.until("window.__pgReadyAt", 60)
        g.pg.wait_for_timeout(800)
        g.check("unknown platform language -> English", g.ev("document.documentElement.lang") == "en")
        g.check("language choice is not written into the URL or Web Storage", "lang=" not in g.ev("location.search.replace('pglang','')") and g.ev("window.__webStorage.length") == 0)
    finally:
        rc = g.finish()
        srv.stop()
    sys.exit(rc)


if __name__ == "__main__":
    main()
