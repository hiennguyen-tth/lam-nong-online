# Independent review – Playgama build of Farm Village Online

Reviewer: Claude Reviewer (independent; did not build this work). Date: 2026-12-17.
Scope: branch `playgama-port`, commits `bb86dc6..0318ced` on top of `4134c84`; deliverable `dist/farm-village-playgama.zip`
(SHA-256 `9362e338…df39fc2a` at review start). Nothing was pushed or deployed and no live server was contacted.
The builder's code was not changed; the reviewer's own tests are in `tests/playgama-review/`, evidence in
`tests/playgama-review/evidence/`.

## Verdict: **NOT ACCEPTED** (for now)

The build is mostly solid. Most of what the builder claims held up under my own tests: the Bridge SDK is bundled and
initialized first, players start without registering, the game works offline and reconnects, storage is batched, ads
pause and mute the game, audio is recorded and licensed, and free text never shows. Three things block acceptance:

1. **An emoji is still used as an icon in the shipped UI** (F1). The online list in the Friends panel draws "🟢 " as
   a CSS list marker. Requirement 4.3.2 / self-check 16 rejects interfaces with emoji icons, and the builder's
   acceptance doc claims "every visible emoji replaced" (PASS). This is a small fix, but it is a fail against a stated
   requirement.
2. **The submission guidance conflicts with self-check item 10** (F2). The README tells the owner to declare
   "multiplayer: yes". Self-check 10 flags a declared feature that is "not built on the Bridge", and this
   multiplayer runs on the game's own server. The Bridge 2.5.3 SDK has its own `multiplayer` module. As written,
   this is a likely moderation failure, so the guidance has to change or Playgama has to confirm it first.
3. **A WebGL warning appears on the start screen** when WebGL is missing (F3, rule 1.4.6). It only happens on devices
   without WebGL, so it is low frequency, but it is a literal match for the rule.

Once F1 and F3 are fixed and F2 is resolved (change the declaration guidance or get Playgama's written OK), I expect
to accept the build. The other findings do not block it.

## Findings

| # | Severity | Finding | Evidence | Location |
|---|---|---|---|---|
| F1 | **HIGH** (requirement fail, easy fix) | **Emoji used as an icon in the shipped UI.** `ul.list{list-style:"🟢 "}` makes every row of the Friends → Online list start with a green-circle emoji marker. `pg-ui.js` only rewrites DOM text and attributes; `pg.css` does not override this rule, and the builder's DOM text scans cannot see `::marker`. Fails 4.3.2 / self-check 16. The builder's ACCEPTANCE says PASS. | My `review_pw.py` emoji scan (text, `::before`/`::after`, `::marker`, attributes, SVG text): FAIL in `fresh` desktop and phone and in `inject`. Computed `list-style-type` = `"🟢 "` on `#online li`. Screenshot `evidence/emoji_marker_online_list.png` shows the emoji rendered. | `public/style.css:127` (inherited by the build); missing override in `portal/playgama/pg.css` |
| F2 | **HIGH** (submission risk) | **The README tells the owner to declare "multiplayer: yes", but this multiplayer is not built on the Bridge.** Self-check item 10 flags a declared feature that is "missing, hard to find or not built on the Bridge" and names multiplayer as an example. Bridge 2.5.3 has a `multiplayer` module (Playgama-hosted rooms) that this game does not use. The builder's ACCEPTANCE lists this only as "PASS / RISK", but the publication guidance follows the risky path. | wiki `game-self-check.md` item 10 (read 2026-12-17). `MULTIPLAYER_*` constants in the npm 2.5.3 `dist/constants.cjs.js`. | `docs/playgama/README.md:27`, `:171` |
| F3 | MEDIUM | **WebGL warning on the start screen without WebGL** (1.4.6: "The game shows no WebGL or engine warning when it starts"). The title screen shows "This device can't run 3D (WebGL), so the game uses a simple 2D view." The 2D fallback itself works, and real taps reach the server. | `review_pw.py nowebgl` (Chromium `--disable-webgl --disable-3d-apis`): FAIL. Screenshot `evidence/nowebgl_title_webgl_notice.png`. | `public/game.js:65`, `:486` (i18n key `no3d`); not removed in `scripts/build-playgama.js` |
| F4 | MEDIUM | **Guest-account flooding can lock out every new player, including the website.** `/api/guest` is unauthenticated and limited only per IP (10/min auth limit, 30/day; IPv6 grouped per /64). An attacker with many /64s (cheap) or IPv4 proxies can fill `MAX_PLAYERS` = 5000. After that every new guest gets `server_full` (offline mode), and website registration (shared cap) is blocked too. Accounts are never pruned. Limits are in memory and reset on every restart (Render Free restarts often). `/api/register` had the same pattern, but `/api/guest` raises the per-IP daily rate 6×. | `review_pw.py guest`: 40 accounts from 40 distinct /64s in under 2 s (all 200). | `src/app.js:211-227`, `src/game/config.js:32`, `src/auth.js:35-47` |
| F5 | LOW | **"Safe" names still allow free choice of the digits.** `isSafeName` accepts any 2–4 digits, so a website user can register e.g. `HappyPony1488` (or `…88`, `…69`). That name is shown unmasked in the Playgama client (3D tag, lists, chat). The word part is safe; the number part is player-chosen text. Fix: mask any name that was not created by `/api/guest` (server-side `guest:true` flag in views) or block a short list of digit groups. | `review_pw.py inject`: website-registered `HappyPony1488` rendered unmasked (observation). | `src/game/names.js:10`, `portal/playgama/pg-net.js:36` |
| F6 | LOW | **The player's own name is cut off on small phones.** At 360×640 the HUD shows "Brig…" / "Mell…". On a 320 px phone only 2 letters remain. Map tile names are also ellipsized. Readability concern under 1.6. Not language-specific: no translated text overflowed in any of the 10 languages tested. | `review_pw.py lang`: FAIL "own farmer name … not cut". Screenshot `evidence/hud_name_ellipsis_360px_vi.png`. | `public/style.css` (`.who>b` ellipsis, inherited) |
| F7 | LOW | **The builder's QC is flaky; "234 passed, 0 failed" was not reproduced in one run.** My `run_all.sh` ended with **overall FAIL**: `pg_offline` crashed after 15 passing checks because the local `node server.js` took more than 5 s to stop (`TimeoutExpired`). Run alone again, it passed 20/0. This is a test-harness timeout, not a product defect, but the published numbers come from a run that is not reliably repeatable. | `evidence/builder_run_all_summary.txt` | `tests/playgama/pglib.py:176` |
| F8 | LOW | **If `bridge.initialize()` fails or takes longer than 20 s, the game runs without the Bridge for the whole session.** No `game_ready` is sent, nothing is saved (storage stays read-only), and there is no retry. Defensive, but the player silently loses progress. | code review | `portal/playgama/boot.js:64-67` |
| F9 | INFO | Audio manifest `proof` paths point to `docs/playgama/licenses/…`, which does not exist in this repo; the files are in `portal/playgama/licenses/`. Documentation only. | `portal/playgama/audio/manifest.json:12` ff. | same |
| F10 | INFO / RISK | The game calls its own API host (`lam-nong-online.onrender.com`). 1.2.5 says "The game loads no external resources". API calls are arguably not "resources", and the build respects `isExternalCallsSupported`, but this is a moderator call. Also, an interstitial fires after every 3rd sale while the Barn panel is open: a natural pause is plausible, but this is also a moderator call. | code + `review_pw.py ads` | `portal/playgama/pg-net.js`, `public/game.js` (sell → `adBreak`) |

## Requirement-by-requirement verdicts (my own evidence)

Requirement texts were read live from wiki.playgama.com on 2026-12-17: `technical-requirements.md`,
`advertising-requirements.md`, `user-experience-requirements.md`, `content-requirements.md`, `game-self-check.md`,
`bridge-sdk/api.md` (Required steps), `bridge-sdk/api/platform.md`, `bridge-sdk/api/multiplayer.md`.
Status values:

* **PASS** = checked by me
* **FAIL** = fails on my evidence
* **NVH** = not verifiable here
* **RISK** = moderator judgement

"rv:x" refers to a scenario in `tests/playgama-review/review_pw.py`.

### 1. Technical

| Req | Status | My evidence |
|---|---|---|
| 1.1.1 current Bridge SDK | PASS | The vendored file and the zip copy are byte-identical to npm `@playgama/bridge@2.5.3` `dist/playgama-bridge.js` (SHA-256 `8b96f22e…cea82a`, downloaded by me). 2.5.3 is the latest npm version (published 2026-12-12). |
| 1.1.2 Required steps | PASS except see F2 | See the Bridge table below. |
| 1.1.3 declared features | **FAIL (guidance) / RISK** | F2 |
| 1.2.1–1.2.3 no registration | PASS | rv:fresh (desktop + phone): real Play → game, safe guest name, no text or password inputs. rv:down, rv:mid. |
| 1.2.4 no third-party analytics | PASS | Static grep of the zip (no gtag, GA, AdSense, Yandex, Facebook, Sentry and similar outside the official Bridge file). Every rv scenario: 0 requests outside the archive and the API. |
| 1.2.5 no external resources | PASS (assets) / RISK (API host) | All assets are in the zip. The only non-archive host is the game API. See F10. |
| 1.2.6 external links | PASS | No `<a href>`, `window.open` or `target=_blank` in the game files. |
| 1.3.1–1.3.2 size, index.html, Latin names | PASS | 1.9 MB, 55 files, `index.html` at the root, ASCII names. |
| 1.3.3 memory < 2 GB | NVH | not measured |
| 1.4.1–1.4.5 mobile full screen, gestures, long press | PASS (Chromium emulation) | rv:fresh phone 390×844, rv:square 320×568: real taps plant on the server, no scrolling. `user-select:none` and `touch-callout:none` in `pg.css`. Long press not exercised on a real device. |
| 1.4.6 no WebGL/engine warning | **FAIL** | F3 |
| 1.4.7 no keyboard/mouse hints on mobile | PASS | rv:fresh phone: no WASD, arrow-key, mouse, click, Shift or Esc words in the game, the 6 panels or the privacy dialog. |
| 1.5.1 desktop playable | PASS | rv:fresh desktop: real mouse clicks |
| 1.5.2 no Esc | PASS | rv:fresh: Esc with a panel open does nothing |
| 1.5.3–1.5.4 no touch controls on desktop; by device.type | PASS | rv:fresh: joystick hidden on desktop and shown on phone (mock `device.type`) |
| 1.5.x pointer lock | PASS (static) | No `requestPointerLock` in the game code |
| 1.6.x display, no scroll, square window | PASS / LOW F6 | rv:square 700×700 and 320×568: HUD, nav and seed bar inside the screen, no overlap, no scroll. rv:lang 360×640 in 10 languages: no translated text clipped. Own name ellipsized (F6). |
| 1.6.5 pop-ups closable | PASS | Panels and the privacy dialog have close controls (rv:fresh) |
| 1.7.1–1.7.2 no errors | PASS | 0 page errors and 0 unexpected console errors in all rv scenarios (refused connections only when I stopped the server on purpose) |
| 1.7.3 browsers | NVH | Chromium 158 only |
| 1.8 video | N/A | no video |

### 2. Advertising

| Req | Status | My evidence |
|---|---|---|
| 2.1.1 Bridge ads only | PASS | static: no other ad SDK |
| 2.1.3 natural pauses only | PASS / RISK | rv:ads: about 25 s of plain play plus all panels → 0 ads. Visit and "Back to my farm" → exactly 1 interstitial. (Ad after every 3rd sale: F10.) |
| 2.1.6 pause + mute during ads | PASS | rv:ads: 3D canvas pixel-identical over 1.2 s while the ad is open and animating again after `closed`. Audio reason `ad` set, then cleared. |
| 2.1.7 failed ad harmless | PASS (by builder test + code) | adapter resolves on `failed`. Not separately re-run by me. |
| 2.2 rewarded | PASS / N/A | rv:ads: the adapter grants only for opened → rewarded → closed (`closed` without reward, rewarded then `failed`, and `failed` → no grant). No rewarded button exists in the UI. |
| 2.3–2.5 banners, payments, real money | N/A | none |

### 3. User experience

| Req | Status | My evidence |
|---|---|---|
| 3.1 progression / onboarding | PASS (review) | Unchanged game: levels, unlocks, hints. No dedicated tutorial beyond hints (moderator call). |
| 3.2.1 Bridge storage only | PASS | rv: Storage, cookie and IndexedDB trap → 0 calls in every scenario |
| 3.2.3 survives reload | PASS | rv:storage: offline farm restored from Bridge storage after reload |
| Req. step 4 write frequency | PASS | rv:storage: 71 real actions in 60 s offline → 1 `storage.set`; 72 online → 1. Exactly one `storage.get` at start (rv:fresh, rv:realbridge). |
| 3.3.1 music + effects | PASS | rv:fresh: recorded files loaded from the archive |
| 3.3.2 not synthesized | PASS | Static: no `createOscillator`. Runtime trap: 0 OscillatorNodes. All 20 shipped files are located inside their pinned public sources by cross-correlation (≥ 0.91; `evidence/audio_provenance.txt`). All 10 source SHA-256 match the manifest (downloaded by me). |
| 3.3.3 mute button | PASS (builder) / partial (me) | HUD sound button exists. rv:audio: it cannot unmute while the platform has audio off. |
| 3.3.4 isAudioEnabled + events | PASS | rv:audio: start with audio off → muted. `AUDIO_STATE_CHANGED(true)` → unmuted. `PAUSE_STATE_CHANGED` freezes the scene and mutes, and resume clears. |
| 3.3.5 hidden page | NVH (me) | Not re-tested (headless cannot hide a page). Code listens for `visibilitychange`. |
| 3.4.1–3.4.2 English default; platform.language only | PASS | rv:lang: vi, ja, th, ru, de, ko, zh→zh-CN, pt→pt-BR all applied with the browser locale set to de-DE. `ar` and `xx` → English. |
| 3.4.3 all text translated | PASS (keys) | All 12 dictionaries have every key. No raw keys or untranslated core words seen in 7 languages. Translation quality NVH. |
| 3.4.4 language selector | PASS | globe icon (SVG) plus native names |
| 3.5 title | PASS | `logo_a` + `logo_b` = "Farm Village Online" in all 12 dictionaries |

### 4. Content

| Req | Status | My evidence |
|---|---|---|
| 4.1.12 chat + nicknames | PASS / LOW F5 | rv:inject: an account named `Shitfarmer_x` registered by HTTP and free chat "VISIT evil … buy gold" (alone and appended to a phrase). The client showed neither, in any panel, 3D label or attribute, in English or Vietnamese. The name was shown as "Farmer #nnnn" and the preset phrase "Hello!" from the same player was shown. Free digits (F5). |
| 4.2 rights | PASS | Audio: Kenney (CC0, the repo README says CC0), Oculus Audio Pack (CC BY 4.0: the pinned repo LICENSE is CC BY 4.0, and the attribution plus "trimmed/normalised" note are in `CREDITS.txt`), Holizna (CC0 on both OpenGameArt pages, read by me). Bridge LGPL licence shipped. Mirror vs opengameart.org byte identity NVH. |
| 4.3.1 generative AI | RISK | moderator call |
| 4.3.2 no emoji icons | **FAIL** | F1 |
| 4.4.1 user data | PASS (review) | In-game privacy text |

### Bridge "Required steps" (api.md)

| Step | Status | My evidence |
|---|---|---|
| 1 config file | PASS | `playgama-bridge-config.json` next to `index.html` |
| 2 SDK first, init before anything | PASS | rv:fresh: no Bridge API call before `initialize` resolved, and no game file requested before it. The game UI stays hidden while init runs. |
| 3 platform.language | PASS | rv:lang |
| 4 storage | PASS | rv:storage, rv:fresh |
| 5 audio/pause | PASS | rv:audio, rv:ads |
| 6 game_ready once, not during loading | PASS | rv:fresh (mock): once, after init, progress 100 first, title visible, loader hidden. rv:realbridge (unmodified 2.5.3): exactly once. Note: on the SDK's own mock platform the SDK's overlay disappears 5.3 s after `game_ready` (SDK behaviour on localhost, not the game). |
| 7 interstitials at pauses, no own cooldown | PASS | rv:ads. The website cooldown is removed from the build (code). |
| 8 hide unsupported | PASS | no rewarded, store, leaderboard, sign-in or external-link UI |

## Other checks

* **Rebuild = dist**: I ran `bash scripts/build-portal.sh playgama` on `0318ced`. The unzipped rebuilt zip is identical
  to the unzipped `dist/farm-village-playgama.zip` (`diff -r`, 55 files plus directory entries). Zip bytes differ only
  by timestamps. `dist/` is gitignored, so the deliverable is not in git.
* **Website and other portals unchanged**: `git diff 4134c84..HEAD -- public/` is empty. I built the gamemonetize,
  gamedistribution, crazygames and generic targets from a `4134c84` worktree and from `HEAD`, and each pair is
  `diff -r` identical (30 files each).
* **No external URLs**: the game files contain only `http://www.w3.org/2000/svg` and the API host. three.js contains
  only a doc URL in a warning string. The official Bridge file contains its own platform URLs (expected; unmodified).
* **Esc**: swallowed in the capture phase and no "Esc" in visible text (rv:fresh).
* **Server changes**: `POST /api/guest` creates the name and password server-side, ignores client-sent names
  (rv:guest), refuses `GET`, applies the 10/min limit, and does not leak the password in `/api/me` (builder unit
  test, reviewed). `/api/config` adds `guest:true` (additive). Abuse concerns: F4, F5.

## Test counts (real, this review)

* Builder `bash tests/playgama/run_all.sh`: **overall FAIL**.
  * build, scan, `npm test` (**54 passed / 0 failed**), targets_unchanged, equivalence: OK.
  * pg_smoke 114/0, pg_ads 15/0, pg_storage 7/0, pg_names_chat 12/0, pg_lang 39/0, pg_real_bridge 20/0,
    pg_oldserver 7/0.
  * **pg_offline crashed** after 15 passes (server stop timeout, F7). Rerun alone: **20/0**.
  * Combined: 234 passed when pg_offline is rerun. The builder's claimed numbers match only with that rerun.
* `npm test` run separately: **54/54 pass**.
* My `tests/playgama-review/review_pw.py` (all 12 scenarios, Chromium 158, real mouse/touch, package and API on
  different origins): **140 passed, 5 failed** (`evidence/review_pw_run.txt`, `evidence/review_pw_results.json`).
  The 5 failures are F1 (×3), F3 (×1) and F6 (×1). There are 2 extra observations (F5; SDK overlay timing).
* `audio_provenance.py`: 20/20 shipped files derived from the pinned sources. `fetch_audio_sources.sh`: 10/10 source
  hashes match.

## Not verified (honest list)

* The real Playgama platform: its ad flow, real pause/audio events, cloud storage, CSP/iframe sandbox, whether calls to
  `onrender.com` are allowed, and how the SDK's loading overlay behaves there.
* The live server (never contacted). The online tests used this branch's server locally.
* Browsers other than Chromium; real iOS/Android devices; long-press behaviour; memory peak (1.3.3).
* Hidden-tab audio stop (3.3.5) was not re-tested by me (headless). I relied on the code and the builder's simulated
  test.
* Nobody listened to the audio. Translation quality was not reviewed by native speakers.
* opengameart.org byte identity of the GitHub mirror music files (licence pages confirmed CC0; files not compared).
* Long-run behaviour: the 90 s auto-offline window (the builder's test covers it; I did not rerun it separately) and
  `GUEST_PER_IP_DAY` exhaustion (unit-tested by the builder only).
