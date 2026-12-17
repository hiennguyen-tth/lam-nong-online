# Farm Village Online – Playgama build (`playgama` target)

Branch `playgama-port` (from `4134c84`). Builds `dist/farm-village-playgama.zip` for playgama.com. Requirement numbers
refer to the Playgama wiki (`wiki.playgama.com/playgama/game-requirements/*` and `bridge-sdk/*`, read 2026-12-17).
Item-by-item evidence: `docs/compliance/ACCEPTANCE_PLAYGAMA.md`.

**The website and the other portal builds are unchanged.** Every Playgama change happens in the build output
(`scripts/build-playgama.js`, called by `scripts/build-portal.js playgama`); `public/` is byte-identical to `4134c84` and
the gamemonetize / gamedistribution / crazygames / generic zips are file-by-file identical
(`tests/playgama/targets_unchanged.py`). The only change outside the build layer is a new, additive server endpoint
(`POST /api/guest`, see "Server" below) – **not deployed**.

## Branch `playgama-port-v2` (merge with the owner's main `ced01a6`)

`playgama-port-v2` = `playgama-port` merged with `ced01a6` ("Sửa theo QA Playgama", on GitHub main, probably live on
Render). `public/` is exactly `ced01a6`'s; the other portal zips are identical to `ced01a6`'s output
(`targets_unchanged.py` now compares with `ced01a6`). Server: `ced01a6`'s `adReward` action and chat profanity filter
work together with this branch's guest accounts, limits, pruning and save interval. How the Playgama build adapts
`ced01a6`'s portal features: rewarded offer kept (only on a completed ad, server-limited; 🎬 drawn as an icon);
interstitial after pressing Play kept (Bridge decides frequency); `ced01a6`'s portal storage sync replaced by the single
debounced PGStore writer; `ced01a6`'s `playgama-bridge-config.json` kept.

## Tóm tắt cho chủ game (Vietnamese summary for the owner)

* Bản Playgama chơi ngay không cần đăng ký: bấm **Chơi** là vào, game tự tạo tài khoản khách với tên an toàn
  (vd `SunnyCarrot4821`). Không còn ô tên/mật khẩu, không còn nút đăng xuất.
* Máy chủ đang ngủ (Render free): màn hình đầu báo "đang kết nối / máy chủ đang khởi động (tới 1 phút)", sau 8 giây có
  nút **Chơi ngoại tuyến**; nếu sau 90 giây vẫn không có máy chủ thì tự chuyển sang chơi ngoại tuyến. Chế độ ngoại tuyến
  dùng đúng luật của máy chủ (engine.js), nông trại riêng lưu trong bộ nhớ Playgama; có nút **Kết nối với làng** để vào lại
  bản online.
* Bản này đã gộp bản sửa theo QA Playgama của anh/chị (ced01a6): giữ nút **xem quảng cáo +20 xu** (chỉ cộng xu khi xem
  hết, máy chủ giới hạn 5 lần/ngày), giữ quảng cáo xen kẽ ngay sau khi bấm Chơi, giữ tệp `playgama-bridge-config.json`;
  phần đồng bộ lưu trữ của ced01a6 được thay bằng một đường lưu duy nhất qua Bridge (tránh ghi hai lần).
* Chat chỉ dùng 8 câu có sẵn (dịch 12 thứ tiếng). Tên người chơi khác (đặt trên website) bị che thành "Nông dân #1234"
  nếu không phải tên khách an toàn. Chat tự do từ website không hiện trong bản Playgama.
* Âm thanh là file thu sẵn (CC0 / CC BY 4.0) + nhạc nền; biểu tượng emoji thay bằng icon SVG (Lucide, ISC).
* **Việc anh/chị cần làm:** (1) deploy nhánh này lên Render để có `/api/guest` (không bắt buộc nhưng nên, xem dưới);
  (2) giữ `TRUST_PROXY=1` (đã có trong render.yaml) và Upstash: máy chủ live dùng Upstash từ 17:48 ngày 2026-12-17 (log `store: upstash`); dữ liệu trước giờ đó nằm trên đĩa tạm của Render và đã mất, không cần chuyển dữ liệu;
  (3) **không cần** đặt `FRAME_ANCESTORS` cho bản zip; (4) cân nhắc gói trả phí của Render (xem "Độ tin cậy máy chủ");
  (5) tải zip lên Playgama, khai báo 12 ngôn ngữ nhưng **không** tick "multiplayer"/leaderboard/sign-in của Bridge
  (làng chung chạy trên máy chủ riêng, không phải module multiplayer của Bridge – mục tự kiểm 10 sẽ đánh trượt nếu khai
  báo); ghi rõ trong phần mô tả rằng game kết nối máy chủ riêng cho làng chung và có chế độ chơi một mình ngoại tuyến
  (mẫu câu ở mục "Upload"); rồi thử trong sandbox của Playgama.

## Build

```
bash scripts/build-portal.sh playgama        # -> dist/playgama/ and dist/farm-village-playgama.zip (~1.9 MB, 55 files)
node scripts/pg-scan.js dist/farm-village-playgama.zip     # static Playgama scan (also runs inside every build)
API_BASE=https://my-server.example bash scripts/build-portal.sh playgama   # another API server
bash tests/playgama/run_all.sh               # full QC (~35 min): build, scan, npm test, Playwright suites; exit 1 on any failure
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
* `initialize()` failing or slow: retried (3 attempts: now, +3 s, +10 s). If it has not succeeded after 20 s (or all
  attempts failed) the game starts anyway and keeps progress in memory; if it succeeds later, the platform values are
  applied, the save is read and merged (this session's keys win), writing starts, the ad/pause/audio events are hooked
  and `game_ready` is sent then (once). Tested in `pg_bridge_init.py`.
* No WebGL: the game silently uses its 2D view – the website's "This device can't run 3D (WebGL)…" notice is removed
  in this build (1.4.6).
* Small phones: the HUD is rearranged below 560/420/340 px wide so the player's own name is never cut off (tested at
  320 and 360 px with the widest generated names and a 5-digit coin count).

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
  2–4 server-generated digits; a unit test checks all 576 combinations against a list of offensive substrings). Digit
  groups used as hate / sexual / drug codes (14, 18, 28, 69, 88, 109, 311, 420, 666, 911, 1312, so also 1488) are never
  generated, and a name containing them is masked. After the server update, the website refuses names in the guest
  format, so an unmasked name was made by the generator (names registered on the website before that, in the guest
  format and without a blocked number, would still show). Any other name (chosen on
  the website) is displayed as "Farmer #1234" (translated, stable per name) in every place a name appears: 3D name tags,
  farm signs, online list, leaderboard, silo contributors, chat, visit bar, event toasts. Server free-text event
  messages are never shown (only known event codes, translated).
* This is stronger than a word filter: no player-written text is displayed at all, so nothing can slip through in any of
  the 12 languages.

### Ads (2.1.x, 2.2.x) – `portal/playgama/pg-ads.js`
* Interstitial at the game's breaks: once right after the player pressed Play (`game_start`, added by the owner in
  ced01a6 after Playgama QA), level up, every 3rd sale, coming back home from a neighbour's farm. No ad on the title
  screen before any input. game.js (ced01a6) skips its own cooldown when the adapter says `selfThrottle` – pg-ads.js
  does, so the Bridge controls frequency (Required step 7; `playgama-bridge-config.json` from ced01a6 sets the Bridge's
  `minimumDelayBetweenInterstitial: 60`). Bridge storage is flushed before each interstitial.
* Pause/mute controller with reasons `ad`, `platform` (PAUSE_STATE_CHANGED), `hidden` (visibilitychange) and `audio`
  (isAudioEnabled at start / AUDIO_STATE_CHANGED, mute only): the 3D loop stops and all audio is suspended until the last
  reason clears.
* Rewarded (ced01a6): a "Watch ad · +20 coins" offer (HUD button, and a row at the top of the Shop; on phones ≤420 px only
  the Shop row, to keep the player's name readable). The adapter returns true only when `rewarded` arrived and the ad
  ended `closed`; only then does game.js ask the server for the reward (`adReward`, server-limited to 5 per day, ≥20 s
  apart, +20 coins). Skipped / failed ads: nothing, a "no reward" notice. Hidden when `isRewardedSupported` is false
  (Required step 8). The reward is a bonus, never needed to progress (2.2). Offline mode applies the same rule locally.
  The server cannot verify that an ad was watched; the 5/day limit bounds that (owner's decision in ced01a6). No banners.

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
* CSS cannot be fixed at runtime, so the build patches the one emoji in the website's CSS (`ul.list{list-style:"🟢 "}`,
  the online-list marker) to `list-style:none`, and `pg.css` draws a green dot instead. `pg-scan` fails the build on any
  emoji/symbol in shipped CSS (comments excluded) or a list-style set from JS; the browser scans check `::before`,
  `::after`, `::marker` content and computed `list-style-type`/`list-style-image` of every visible element.

### Storage (3.2.x, Required step 4)
* The game's `localStorage` is rewritten to `PGStore`: one Bridge key `fvo` (JSON), one `storage.get` at start, writes
  at most every 20 s (first change at once), at once on hidden tab / page leave / before an interstitial / after the
  guest account was created. ced01a6's own portal storage sync (`PortalAds.save/load`, restore at boot, saving the
  language) is removed in this build so PGStore is the **only** writer; its progress snapshot `ln_progress` (written when
  coins/level change) goes through PGStore, i.e. at most one Bridge write per 20 s. Limits checked: ≤ 4 writes per 60 s
  of steady play online and offline (`pg_storage`).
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
| `POST /api/guest` (this branch, `src/app.js`, `src/limits.js`, `src/game/names.js`) | Recommended | Deploy this branch's server code. Without it the build still works via `/api/register`, but limited to **5 new players per IP per day** (schools, mobile carriers and Playgama's reviewers often share an IP); after that players get offline mode. Limits on `/api/guest` (all env vars, defaults in `src/game/config.js`): `GUEST_PER_IP_DAY` 30 per IPv4 / IPv6 /64, `GUEST_PER_NET_DAY` 100 per IPv4 /24 / IPv6 /48, `GUEST_GLOBAL_PER_MIN` 30 and `GUEST_GLOBAL_PER_DAY` 1500 for the whole server, plus the existing 10/min auth limit. Limits are checked in RAM; only the global daily counter is also counted in Upstash (it survives restarts) – see the command budget below. IPv6 addresses are expanded before grouping, so every textual form of one /64 or /48 counts as one. Website registration may no longer use a name in the guest format (`SunnyCarrot1234`), so such names always come from the generator. Unit tests: `test/guest.test.js`, `test/guest-abuse.test.js`. |
| `TRUST_PROXY=1` | Keep (already in render.yaml) | Otherwise all players share Render's proxy IP and the per-IP limits hit everyone at once. |
| Upstash (`UPSTASH_REDIS_REST_URL/TOKEN`) | **Configured on the live server since 2026-12-17 17:48** (owner; the server log shows `store: upstash`) | Accounts are now kept across restarts. Everything saved **before 17:48** went to the file store on Render's ephemeral disk and is gone (it was lost at the restart anyway); no migration is needed now. Upstash Free allows 500,000 commands per month – see the command budget below. |
| Guest pruning + `MAX_PLAYERS` (5000) | Automatic after deploy | The server deletes guest accounts (`guest: true`) that never changed anything (no purchase, planting, tilling, watering, sale, donation, expansion or help; 0 XP, start coins and seeds) and were not seen (any authenticated request) for `GUEST_PRUNE_DAYS` (7) days – at start and every 6 h – and, when the server is full, those idle for more than `GUEST_PRUNE_FULL_HOURS` (1) before refusing a new player. Website accounts, guests with progress and online players are never pruned (`test/guest-abuse.test.js`). **This deletes data in the live database once deployed** – change the env vars if you want other thresholds. With the global daily cap (1500) a flood cannot fill 5000 places in one day; a determined attacker can still use up the daily cap, after which new players get offline mode until the next day. |

### Upstash command budget (Free: 500,000 commands / month)

What the server sends to Upstash with this branch's code (counted with a fake Upstash in `test/guest-abuse.test.js`):

| Source | Commands | Worst case / month |
|---|---|---|
| New guest (`POST /api/guest`) | 1 `INCR` on the global daily counter (+1 `PEXPIRE` for the first guest of the day). Per-IP, per-network and per-minute limits are checked **in RAM first**; a refused request sends **0** commands, and once Redis reports the daily cap is reached the refusals are answered from RAM too. | at the global cap of 1,500 guests/day: ~1,501/day ≈ **45k** |
| Saving progress | Only changed players, in one `HSET` **per 50 changed players** every **30 s** while anyone changes something (was every 5 s; `SAVE_INTERVAL_MS` to change; the file store keeps 5 s). Last-seen is kept in RAM and written with those saves, or on its own at most once a day per player. | ≤ 50 players active at the same time, 24/7: 2,880/day ≈ **86k**; scales with ceil(active players / 50) per 30 s (the old 5 s interval: ≈ 518k for one player) |
| Start-up | 1 `HGETALL` per (re)start | negligible |
| Guest pruning | 1 `HDEL` per 50 deleted guests, every 6 h at most | negligible |
| Logins | a login issues a token, so the player is saved once in the next batched `HSET` (no extra command if others are saved in the same 30 s) | included above |
| Game actions, chat, positions, SSE | no command of their own (changes go into the batched save) | 0 |

Worst case total ≈ **131k/month** (about a quarter of the Free quota) with an attacker saturating the guest cap and
continuous play by **up to 50 simultaneously active players**; every further 50 simultaneously active players add up to
86k/month. `HGETALL` at every Render spin-up loads all accounts (one command, but its size grows with the accounts). Trade-off: a crash (not a normal stop/redeploy, which saves at once) can lose up to 30 s of progress.
If Upstash ever answers "max requests limit exceeded", saves fail for everyone until the next month: watch the usage
page in the Upstash console. Estimates were not measured against the real Upstash service.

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
   build); languages: the 12 (en, vi, es, pt-BR, id, fr, de, ru, ja, ko, zh-CN, th); mobile + desktop; both
   orientations. **Do not tick / declare the Bridge features multiplayer, leaderboards, in-app purchases or sign-in.**
   Self-check item 10 flags a declared feature that is "not built on the Bridge"; the shared village is the game's own
   server, not the Bridge `multiplayer` module, so declaring "multiplayer" would invite exactly that rejection.
   (If you want to declare multiplayer anyway, ask Playgama support first and keep their written answer.)
3. Say it honestly in the **description / notes for moderators** instead, e.g.: "Farm Village Online is a farming game.
   It connects to its own game server (lam-nong-online.onrender.com) for a shared village: other players' farms, help
   watering, a village silo, a village ranking and chat with preset phrases only (no free text; player names are
   generated or masked). No account or sign-in is needed (automatic guest farm). If the platform does not allow
   external calls, or the server is unreachable, the game runs as an offline single-player farm saved with Bridge
   storage." Do not call it a Bridge multiplayer/leaderboard feature.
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
| `pg_bridge_init.py` | initialize() rejects once (retry), resolves after 25 s (game starts at 20 s, late game_ready/storage/events), never resolves, fails 3 times |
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
