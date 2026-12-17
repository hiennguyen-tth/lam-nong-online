# Farm Village Online – Playgama build (`playgama` target)

Branch `playgama-port` (from `4134c84`). Builds `dist/farm-village-playgama.zip` for playgama.com. Requirement numbers
refer to the Playgama wiki (`wiki.playgama.com/playgama/game-requirements/*` and `bridge-sdk/*`, read 2026-12-17).
Item-by-item evidence: `docs/compliance/ACCEPTANCE_PLAYGAMA.md`.

**The website and the other portal builds are unchanged.** Every Playgama change happens in the build output
(`scripts/build-playgama.js`, called by `scripts/build-portal.js playgama`); `public/` is byte-identical to `4134c84` and
the gamemonetize / gamedistribution / crazygames / generic zips are file-by-file identical
(`tests/playgama/targets_unchanged.py`). The only change outside the build layer is a new, additive server endpoint
(`POST /api/guest`, see "Server" below) – **not deployed**.

## Tóm tắt cho chủ game (Vietnamese summary for the owner)

* Bản Playgama chơi ngay không cần đăng ký: bấm **Chơi** là vào, game tự tạo tài khoản khách với tên an toàn
  (vd `SunnyCarrot4821`). Không còn ô tên/mật khẩu, không còn nút đăng xuất.
* Máy chủ đang ngủ (Render free): màn hình đầu báo "đang kết nối / máy chủ đang khởi động (tới 1 phút)", sau 8 giây có
  nút **Chơi ngoại tuyến**; nếu sau 90 giây vẫn không có máy chủ thì tự chuyển sang chơi ngoại tuyến. Chế độ ngoại tuyến
  dùng đúng luật của máy chủ (engine.js), nông trại riêng lưu trong bộ nhớ Playgama; có nút **Kết nối với làng** để vào lại
  bản online.
* Chat chỉ dùng 8 câu có sẵn (dịch 12 thứ tiếng). Tên người chơi khác (đặt trên website) bị che thành "Nông dân #1234"
  nếu không phải tên khách an toàn. Chat tự do từ website không hiện trong bản Playgama.
* Âm thanh là file thu sẵn (CC0 / CC BY 4.0) + nhạc nền; biểu tượng emoji thay bằng icon SVG (Lucide, ISC).
* **Việc anh/chị cần làm:** (1) deploy nhánh này lên Render để có `/api/guest` (không bắt buộc nhưng nên, xem dưới);
  (2) giữ `TRUST_PROXY=1` (đã có trong render.yaml) và đặt Upstash (đã có) để tài khoản khách không mất;
  (3) **không cần** đặt `FRAME_ANCESTORS` cho bản zip; (4) cân nhắc gói trả phí của Render (xem "Độ tin cậy máy chủ");
  (5) tải zip lên Playgama, khai báo multiplayer + 12 ngôn ngữ, thử trong sandbox của Playgama (mục "Upload").

## Build

```
bash scripts/build-portal.sh playgama        # -> dist/playgama/ and dist/farm-village-playgama.zip (~1.9 MB, 55 files)
node scripts/pg-scan.js dist/farm-village-playgama.zip     # static Playgama scan (also runs inside every build)
API_BASE=https://my-server.example bash scripts/build-portal.sh playgama   # another API server
bash tests/playgama/run_all.sh               # full QC (~30 min): build, scan, npm test, Playwright suites
```

No npm install is needed: the Bridge SDK file is vendored in `portal/playgama/vendor/` (npm `@playgama/bridge` 2.5.3,
`dist/playgama-bridge.js`, unmodified, SHA-256 checked by the build and the scan; LGPL-3.0-or-later licence shipped).
The Playwright tests need `pip install playwright` and Chromium (`python3 -m playwright install chromium`).

## What the playgama build does

### Bridge SDK and boot (Required steps 1–6; 1.2.5)
* `vendor/playgama-bridge/playgama-bridge.js` is the first `<script>` in `<head>`, synchronous, inside the archive;
  `playgama-bridge-config.json` (`{"advertisement": {}}`) sits next to `index.html`.
* The inline boot (`portal/playgama/boot.js`) awaits `bridge.initialize()` and ONE `storage.get(['fvo'])`. CSS, fonts,
  three.js, game code and sounds are requested only after that (an inline spinner shows meanwhile) – tested by comparing
  every resource's start time with the moment `initialize` resolved.
* Loading progress 10 (initialized) → 30 (save read) → 40 (CSS) → 60 (code) → 100; `game_ready` is sent **once**, when
  the title screen is interactive (3D scene or 2D fallback up, Play button visible).
* `platform.language` is the only source of the UI language (3.4); English is default and fallback. The in-game
  language picker (globe icon, native names) changes the language for the session; it is not saved and not put in the
  URL. `pt` → pt-BR, `zh` → zh-CN.
* `device.type` decides touch vs desktop (html class `pg-touch` / `pg-desktop`): joystick only on touch devices,
  device-specific hint texts ("Click a plot" / "W A S D or the arrow keys" on desktop, touch wording on phones/tablets).
* Esc is swallowed before any game handler (the website closes panels with Esc; that handler is removed in this build).

### No registration (1.2.1–1.2.3) – guest accounts
* The sign-in form, password field and log-out button are removed. The title card has **Play**, a status line,
  "No sign-up needed", "Privacy & credits", and (when the server is slow) **Play offline**.
* On start `pg-net.js` connects in the background: `GET /api/config`, then the saved guest (`{name, password, token}` in
  Bridge storage) → `GET /api/me`; expired token → `POST /api/login`; unknown account → new guest.
  New guest: `POST /api/guest` (server makes a safe name + random password) when `GET /api/config` says `guest: true`
  (this branch's server). On the **current live server**, which has neither, the build uses `POST /api/register` with a
  client-generated safe name and a random password (the live server allows only 5 registrations per IP per day; after
  that the player gets offline mode with "The village can't take new farmers from your network right now…").
  Tested against the base commit's server code in `pg_oldserver.py`.
* Credentials are written to Bridge storage immediately (one write) so the same farm comes back next time.

### Server asleep / unreachable (never a dead screen)
* Title status: "Connecting to the village…", then "The village server is waking up – this can take up to a minute…";
  retries every 4 s (10 s timeout each) for up to 90 s. Pressing Play while connecting waits and then enters the
  game by itself; **Play offline** appears after 8 s; after 90 s the status says the server can't be reached and Play
  enters offline mode.
* `bridge.platform.isExternalCallsSupported === false` → offline mode at once, the API host is never contacted.
* **Offline mode**: `src/game/config.js` + `engine.js` + `names.js` bundled as `fvo-engine.js` (same rules as the server,
  unit-tested for identical results); a separate local farm saved in Bridge storage; neighbours, map, chat and the
  shared silo show only the player's own data; badge "Offline mode – your own farm only" with **Connect to the village**
  (switches to the online farm without reloading).
* During the game, if the server drops, the existing reconnect toast/retry of the website code applies.

### Player-written content (4.1.12)
* **Chat**: free text is disabled. The chat panel has 8 preset phrase buttons (Hello!, Thanks for the help!, Nice farm!,
  Let's fill the silo!, Come visit my farm!, Good luck!, See you later!, Need help watering?). The server receives the
  fixed English phrase (website players see that text); the Playgama client shows a chat line **only** if its text is
  exactly one of these phrases, translated into the UI language. Free text written on the website never appears.
* **Names**: guest names are built only from the fixed word lists in `src/game/names.js` (24 adjectives × 24 nouns +
  2–4 digits; a unit test checks all 576 combinations against a list of offensive substrings). Any other name (chosen on
  the website) is displayed as "Farmer #1234" (translated, stable per name) in every place a name appears: 3D name tags,
  farm signs, online list, leaderboard, silo contributors, chat, visit bar, event toasts. Server free-text event
  messages are never shown (only known event codes, translated).
* This is stronger than a word filter: no player-written text is displayed at all, so nothing can slip through in any of
  the 12 languages.

### Ads (2.1.x, 2.2.x) – `portal/playgama/pg-ads.js`
* Interstitial at the game's natural breaks only: level up, every 3rd sale, coming back home from a neighbour's farm.
  The website's own rules (none in the first 60 s, at most one per 3 min) are **removed** in this build (Required step 7:
  the Bridge controls frequency). Bridge storage is flushed before each interstitial.
* Pause/mute controller with reasons `ad`, `platform` (PAUSE_STATE_CHANGED), `hidden` (visibilitychange) and `audio`
  (isAudioEnabled at start / AUDIO_STATE_CHANGED, mute only): the 3D loop stops and all audio is suspended until the last
  reason clears.
* Rewarded: the adapter grants only when `rewarded` arrived and the ad ended `closed` (tested for all outcomes), but the
  game has **no rewarded offer** (coins are server-authoritative; an unverifiable "+coins" endpoint would be a cheat
  vector). No "Watch ad" button exists. No banners.

### Audio (3.3.x) – `portal/playgama/pg-audio.js`
* The website's Web Audio synthesizer (`sfx()` with oscillators) is replaced by a sample player for recorded files:
  click, land_grass (plant/till), bubbles (water), pop (harvest), coin (sell), coin_drop (buy), error, lvl_mallet
  (level up); music loops: `m_quiet_village_1` (title), `m_poor_but_happy` (farm). Ogg, MP3 where Ogg is unsupported.
* Files copied unchanged from the CozyPlay playgama build (same pinned public sources, SHA-256 in
  `portal/playgama/audio/manifest.json`, checked by the build). Sources re-verified 2026-12-17 for 4 of the 10 files by
  downloading the pinned GitHub originals and comparing SHA-256 (click, land_grass, coin, m_quiet_village_1: match).
* Licences: Kenney (CC0), "Oculus Audio Pack 01" by Oculus VR, LLC (**CC BY 4.0, attribution required**), Holizna (CC0,
  OpenGameArt). Proofs in `portal/playgama/licenses/`; `CREDITS.txt` in the zip; credits line in the in-game
  "Privacy & credits" dialog (title card and settings menu).
* Mute button: the existing HUD speaker button (saved in Bridge storage). Platform mute / ads / hidden tab always win.

### Icons (4.3.2) – `portal/playgama/pg-ui.js`
* Every emoji/pictographic symbol shown in the HTML UI (dictionaries, crop symbols from the server config, 3D labels,
  toasts, map tiles, 2D fallback grid) is drawn as an inline SVG: 49 Lucide icons (lucide-static 1.92.0, ISC, licence
  in `vendor/lucide/LICENSE`) + 3 crop icons drawn for this project (tomato, corn, pumpkin). Mapping:
  `portal/playgama/icon-map.json` → `icons.json` (`node portal/playgama/make-icons.js <lucide-static dir>`).
* Emoji in `title` / `aria-label` / `placeholder` attributes are removed. The game draws no canvas text.

### Storage (3.2.x, Required step 4)
* The game's `localStorage` is rewritten to `PGStore`: one Bridge key `fvo` (JSON), one `storage.get` at start, writes
  at most every 20 s (first change at once), at once on hidden tab / page leave / before an interstitial / after the
  guest account was created. Measured (final run): 30 actions in 60 s offline → 3 writes; 20 actions online → 1 write.
* Online progress lives on the game server (server-authoritative, as on the website); Bridge storage keeps the guest
  credentials, settings, and the offline farm.

### Removed from this build
Sign-in form, log-out, free-text chat, Esc handler, service worker, AdSense / ads.txt, SEO guide/footer, contact page,
privacy HTML page (privacy is shown as in-game text instead), favicon/app icons, all `<a href>` links (there are no
external links, so `isExternalLinksAllowed` never needs to be consulted), the CDN-loading `portal-ads.js`.

## Server (what the owner must do – nothing is deployed by this branch)

| Item | Needed? | What |
|---|---|---|
| CORS for the zip (hosted on Playgama's domain) | **No change** | `/api/*`, `/api/stream` (SSE) and `/healthz` already send `Access-Control-Allow-Origin: *` and answer preflights (`Content-Type, Authorization`). Tested cross-origin (archive and API on different origins) in Chromium. |
| `FRAME_ANCESTORS` | **Not needed for the zip** | The zip's page is served by Playgama, not by our server; our server only answers API/SSE calls, and `frame-ancestors` / `X-Frame-Options` on API responses do not affect `fetch`/`EventSource`. Only set it if you ever embed the *website URL* in an iframe on a portal. |
| `POST /api/guest` (this branch, `src/app.js`, `src/game/names.js`) | Recommended | Deploy this branch's server code. Without it the build still works via `/api/register`, but limited to **5 new players per IP per day** (schools, mobile carriers and Playgama's reviewers often share an IP); after that players get offline mode. `/api/guest` allows `GUEST_PER_IP_DAY` (default 30, env var) plus the existing 10/min auth limit. Unit tests: `test/guest.test.js`. |
| `TRUST_PROXY=1` | Keep (already in render.yaml) | Otherwise all players share Render's proxy IP and the per-IP limits hit everyone at once. |
| Upstash (`UPSTASH_REDIS_REST_URL/TOKEN`) | Keep (already set per DEPLOY.md) | Without it, Render's ephemeral disk loses accounts on every restart/spin-down; the client then silently creates a new guest (farm progress lost). |
| `MAX_PLAYERS` (5000, `src/game/config.js`) | Watch | Every new Playgama player is a new account. If Playgama brings traffic, 5000 can fill up; then new guests get `server_full` → offline mode. Consider raising it and/or pruning inactive guest accounts (accounts have `guest: true`) – not implemented here because it deletes live data. |

## Server reliability (honest recommendation)

Facts from Render's documentation (render.com/docs/free, read 2026-12-17): a Free web service spins down after 15
minutes without inbound traffic and takes about one minute to spin up; the filesystem is ephemeral; Render may restart a
Free service at any time; each workspace has 750 Free instance hours per month and **all** Free services are suspended
when they run out; Render says Free instances are not for production.

* The existing keep-alive (GitHub Actions every 10 min, plus optionally UptimeRobot every 5 min) keeps one service awake
  most of the time, but GitHub's schedule can be delayed and is disabled after 60 days without repository activity, and
  one always-on service uses ~744 of the 750 hours – a second always-on Free service in the same workspace suspends both
  mid-month (DEPLOY.md already warns about this).
* During a spin-up, API calls fail or get Render's loading page; the build handles that (waking message, retries,
  offline mode), but the browser console shows the failed/blocked requests while it happens.
* **Recommendation:** for a portal launch, move the game server to a paid always-on instance (Render paid instance type
  or another host with no sleep). If you stay on Free: keep exactly one always-on Free service per workspace, add an
  external 5-minute pinger, and accept that some players will see the waking message or offline mode.

## Upload (what the owner does)

1. `bash scripts/build-portal.sh playgama` (optionally `bash tests/playgama/run_all.sh`; summary in
   `dist/qc/playgama/logs/summary.txt`). Upload `dist/farm-village-playgama.zip` in the Playgama developer cabinet.
2. Publication request: title **Farm Village Online** (the in-game logo shows this title in every language in this
   build); **multiplayer: yes** (shared village, visiting/helping, preset chat) – the feature is in the game and easy to
   find; languages: the 12 (en, vi, es, pt-BR, id, fr, de, ru, ja, ko, zh-CN, th); mobile + desktop; both orientations;
   no in-app purchases, no leaderboards via Bridge (the game's own Friends panel shows a village ranking from its own
   server – mention it; see risks), no sign-in.
3. Mention in the request that the game talks to **its own game server** (`lam-nong-online.onrender.com`) for
   multiplayer and falls back to an offline single-player mode when external calls are not allowed or the server is
   unreachable.
4. In the cabinet's sandbox, on a phone and a desktop: press Play (online), plant/water/harvest, sell 3 times or visit
   a neighbour and come back (interstitial), switch tabs (sound stops), mute from the platform. These real-platform
   checks could not be done here.

## QC (tests/playgama/, logs in dist/qc/playgama/)

| Test | What |
|---|---|
| `scripts/pg-scan.js` (in every build) | layout, Latin names, size, Bridge file = pinned 2.5.3, first sync `<script>`, nothing else in `<head>`, config JSON, no URL except the API host, no ad/analytics/social tokens, no Web Storage / cookies / IndexedDB / OscillatorNode / service worker / WebSocket, no `<a href>` / new windows, no "Esc" in player-visible text, 12 complete dictionaries, audio present |
| `npm test` (`test/playgama.test.js`, `test/guest.test.js` + existing) | build + scan, patched code, offline engine = server engine, dictionaries/placeholders; guest endpoint, name lists, limits |
| `targets_unchanged.py` | `public/` identical to base, 4 other portal targets identical |
| `equivalence.py` | the browser tests' package equals the shipped one except the API address string |
| `pg_smoke.py` | desktop mouse, phone portrait + landscape touch, no-WebGL 2D, platform audio off at start, HUD mute button: Bridge before any file, one storage.get, game_ready once after title interactive, progress, guest play, real input plants on the server, Esc, emoji/hint/joystick scans on title + all panels + privacy dialog, recorded audio, pause/audio/hidden, no scrolling, no Web Storage, only archive + API requests |
| `pg_offline.py` | server down → waiting UI → Play offline → playable, progress survives reload; `isExternalCallsSupported=false`; server waking up after 12 s → online by itself; offline → Connect to the village; 90 s window → offline by itself |
| `pg_ads.py` | no ad in plain play; natural break with real input → one interstitial, paused/muted during, resumed after; no own cooldown; failed ad; rewarded outcomes; unsupported rewarded; visit bar not covered by the side panel |
| `pg_storage.py` | write frequency offline and online, hidden-tab flush, stored = shown |
| `pg_names_chat.py` | website player with an unsafe name + free text: never shown (all panels, 3D labels, Vietnamese UI), phrases both ways |
| `pg_lang.py` | 12 languages from `platform.language`, browser language ignored, unknown → English, no raw keys/emoji |
| `pg_real_bridge.py` | unmodified Bridge 2.5.3 (its mock platform): init first, game_ready once, one storage.get, guest play, farm back after reload, hidden tab |
| `pg_oldserver.py` | against the base commit's server (live today, no `/api/guest`): register fallback, safe name, farm back after reload, 6th player from one IP → offline with the right message |

## Known limits / not verified
* Not run on playgama.com: the real platform's ad flow, real pause events, cloud storage, its CSP / iframe sandbox and
  whether it allows our API host. The sandbox here cannot reach playgama.com or onrender.com.
* The live server was not contacted; online tests ran against a local `node server.js` with this branch's code and,
  in `pg_oldserver.py`, with the base commit's code (= what is live today, without `/api/guest`).
* Only Chromium (desktop + mobile emulation). Firefox, Safari/iOS, Edge, Opera and real Android devices are not tested.
* Hidden tab is simulated (headless Chromium cannot hide a page).
* Nobody listened to the audio (no speakers here); output levels/mute are checked by AudioContext state only.
* Translations of the new strings (~35 keys × 11 languages) were written for this build and not reviewed by native
  speakers.
