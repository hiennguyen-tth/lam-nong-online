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

---

# Re-review of 8448d65/cb779db (2026-12-17)

Same reviewer, same rules: I trusted nothing in the builder's report, changed no builder code, and pushed or deployed
nothing. New reviewer tests:

* `tests/playgama-review/server_review.test.js` (8 node tests): pruning, Upstash command counts, IPv6 keys, names,
  migration.
* `review_pw.py` was extended:
  * new `lateinit` scenario (F8);
  * F1 checks now cover the `::marker` and `list-style` of the online list;
  * F5 checks look-alike and guest-format website names;
  * F4 expectations were updated to the new caps.

Evidence files are named `evidence/rereview_*`.

## Verdict

* **Playgama zip (`dist/farm-village-playgama.zip`): ACCEPTED.** F1, F2, F3, F5, F6, F7, F8 and F9 are fixed and I
  verified each one myself. I found no regressions in the rest of the Playgama requirements.
* **Server code on this branch, if deployed with Upstash Free (500k commands/month): NOT ACCEPTED as-is.** See R1:
  one script on one IP can use most of the monthly quota. Once the quota is gone, every save fails for every
  player. Fix R1 before the owner deploys this server code onto the Upstash Free database. R2 also has to be
  understood before switching from the file store to Upstash.
* **Overall: NOT ACCEPTED until R1 is fixed.** The zip itself needs no further change. R1 is server-side only, and
  the zip keeps working against the current live server.

## Fix verification (my own evidence)

| Old | Status | Evidence |
|---|---|---|
| F1 emoji list marker | **FIXED** | The build rewrites the rule to `ul.list{list-style:none}`, and `#online li::before` draws a CSS dot. rv:fresh (desktop + phone) and rv:inject emoji scans, including `::marker` and `list-style-type`: PASS. Screenshot `evidence/rereview_online_list_dot.png`. `pg-scan` now rejects emoji in CSS. |
| F2 multiplayer declaration | **FIXED (docs)** | `docs/playgama/README.md:27-28,191-200` now says not to declare the Bridge multiplayer, leaderboards, IAP or sign-in, and to ask Playgama support first if you want to. |
| F3 WebGL notice | **FIXED** | rv:nowebgl: no WebGL text on the start screen or in the game. `game_ready` is sent once, and the 2D game works with real taps. The build asserts that `T('no3d')` is gone. |
| F4 guest flood | **MITIGATED** | Caps now apply per IP or /64 (30/day), per /24 or /48 (100/day), globally (30/min, 1500/day), and also on Redis. The 10/min limit is unchanged. rv:guest: 40 rapid requests from 40 /64s → at most 30 accounts, the rest 503/429. Idle 0-XP guests are pruned (7 days; 1 h when the server is full). The new problems are R1 and R3–R6. |
| F5 free digits | **FIXED** | `BAD_NUM` (14, 18, 28, 69, 88, 109, 311, 420, 666, 911, 1312) is never generated and always masked. `/api/register` refuses guest-format names (`HappyPony1488` and `HappyPony2345` → 400). The look-alike `happypony1488` is masked in the client (rv:inject). |
| F6 HUD name ellipsis | **FIXED** | rv:lang at 360×640: own name shown in full. rv:square at 320×568: HUD inside the screen, no overlap. |
| F7 flaky harness | **FIXED** | `pglib.Server.stop` waits 15 s, then kills. The server's `close()` now calls `closeAllConnections()`. My full `run_all.sh`: overall PASS. |
| F8 Bridge init fail/slow | **FIXED** | rv:lateinit: one rejected `initialize()` → retried, `game_ready` once, one `storage.get`. With `initialize()` taking 26 s, the game stays hidden at 0 s and at 10 s and is shown after the 20 s limit, with no Bridge call before init. `game_ready` is sent once after the late init, the session's save is written after it, and the platform language (de) is applied. 0 page errors. |
| F9 manifest proof paths | **FIXED** | All `proof` paths in `portal/playgama/audio/manifest.json` exist. |

Other checks, all done by me:

* The rebuilt zip is content-identical to `dist/farm-village-playgama.zip` (55 files).
* The Bridge file is still npm 2.5.3 (`8b96f22e…`). The audio files are unchanged from the first review (provenance
  stays valid).
* The only URLs are the API host and the SVG namespace.
* No oscillator, localStorage or Esc usage.
* `public/` is unchanged versus `4134c84`, and the other 4 portal targets are identical (`targets_unchanged`).

## New findings (server code)

| # | Severity | Finding | Evidence | Location |
|---|---|---|---|---|
| R1 | **HIGH** | **`/api/guest` turns unauthenticated requests into Upstash commands, with no in-memory gate.** `Counters.hit` always sends `INCR` (plus `PEXPIRE` on the first hit of a window) to Redis, even after the in-memory count is already over the limit. `take()` checks the per-IP rule first, so a rejected request still costs one command. **Measured:** 8 commands for a successful guest and 1 for a request rejected at the per-IP rule. **Estimate:** one IPv4 address looping at the 10/min auth limit gives about 10 `INCR`/min = 14,400/day ≈ **432k/month** after its first 30 guests, which is 86% of the 500k Free quota from a single trivial script. Two such IPs (or rotating /64s, which each get their own 10/min) exceed it. When the quota is exceeded, Upstash answers `ERR max requests limit exceeded` (upstash.com troubleshooting page, read 2026-12-17). `store.save` then fails for **all** players: progress stays only in RAM and is lost at the next Render restart. Legitimate volume at the global cap (1500 guests/day × up to 8 commands) can also reach about 360k/month. **Fix:** consult Redis only while the local count is under `max`, check global caps in memory first, and do not count rejected requests remotely. | `server_review.test.js` "Upstash: commands per…" (fake Upstash counting commands) | `src/limits.js:7-17`, `src/store.js:38-42`, `src/app.js:244-249` |
| R2 | MEDIUM (deployment) | **Switching the live server from the file store to Upstash does not migrate any data.** `makeStore` uses Upstash as soon as its env vars are set, and `load()` reads only the Upstash hash. Nothing imports an existing `players.json` (tested). A Render deploy also starts on a fresh ephemeral disk, so any website accounts and the village silo on the current live server (since its last restart) are gone after this deploy either way. Also, `docs/playgama/README.md:25,165` says Upstash is "already set", which the coordinator reports is not true for the live server. The owner should be told, and if the accounts matter, export `data/players.json` from the running instance first and import it with HSET (no script is provided). The baseline write load is pre-existing: about one `HSET` per 5 s while anyone is acting, so 24/7 activity alone would be about 518k/month. It counts against the same quota as R1. | `server_review.test.js` "migration…" | `src/store.js:55-57`, `docs/playgama/README.md:25,165` |
| R3 | LOW | **Pruning treats only XP as "progress".** A guest who bought seeds and planted (coins spent, crops in the ground) but has 0 XP is deleted after 7 idle days, or after 1 idle hour when the server is full. Website accounts (no `guest` flag), guests with XP > 0 and guests with an open event stream were never pruned in my tests (including a year idle and `pruneGuests(0)`/`(-1)`). | `server_review.test.js` (observation: pruned = true) | `src/app.js:193-209` |
| R4 | LOW | **In server-full mode, an active guest can be pruned.** If the guest has no event stream, it can be deleted seconds after its last action, because `seen` is only refreshed when it is more than 1 h old and the full-mode threshold is also 1 h. Normal Playgama clients hold a stream, which protects them. | `server_review.test.js` (observation: pruned = true) | `src/app.js:131`, `:240` |
| R5 | LOW | **IPv6 keys use the textual form, not the expanded address.** Each address in `2001:db8::x` (a /64 whose 3rd and 4th groups are 0) gets its own per-IP key: 40 addresses → 40 keys, which bypasses both the 10/min and the 30/day per-/64 limits. One /64 of `2001:db8:abcd:0::` maps to 2 keys, and one /48 maps to 2 net keys. The global caps still bounded it (30 created). Fix: expand the address before grouping. | `server_review.test.js` IPv6 test | `src/auth.js:50` (`ipKey`), `src/limits.js:25-28` (`netKey`) |
| R6 | INFO | **The global guest caps (30/min, 1500/day) can be used up by an attacker.** New Playgama players then get `busy` and go to offline mode for the rest of the window. This is a bounded, deliberate trade-off; the website is not affected. Note also that the `/api/register` refusal of guest-format names shows website users the generic "invalid name" message. | code | `src/app.js:222,244-249` |
| R7 | INFO | **When the Bridge never answers, the game starts without it after 20 s.** This is deliberate and only happens on failure (self-check 12 "appears before the Bridge" is a moderator call in that case). | rv:lateinit | `portal/playgama/boot.js` |

## Real counts (this re-review)

* Builder `bash tests/playgama/run_all.sh`: **overall PASS**.
  * Browser suites: pg_smoke 123, pg_offline 20, pg_ads 15, pg_storage 7, pg_names_chat 12, pg_lang 39,
    pg_real_bridge 20, pg_oldserver 7, pg_bridge_init 16. Total **259 passed / 0 failed**.
  * `npm test` inside it: **68 passed / 0 failed**. This is the builder's 60 plus my 8 `server_review` tests, because
    `node --test` also picks up `tests/playgama-review/*.test.js`.
  * The run was started before a session restart. I checked that it was still running and making progress, and let
    it finish rather than start a second copy.
  * Summary: `evidence/rereview_builder_run_all_summary.txt`.
* My `review_pw.py` (13 scenarios, Chromium, real input, package and API on different origins): **159 passed /
  0 failed**.
  * It ran in 5 foreground groups. Two harness bugs of mine were fixed and those scenarios re-run: the `lateinit`
    visibility check, and the guest expectations updated to the new caps.
  * Files: `evidence/rereview_pw_results.json`, `evidence/rereview_pw_run_raw.txt`. The raw log also contains the
    pre-fix harness failures.
* `server_review.test.js`: **8 passed / 0 failed**. 4 of them document observations (R1, R3, R4, R5).

## Still not verified

* The real Playgama platform, real devices and non-Chromium browsers.
* The real Upstash service: I counted commands against my own REST stand-in, not real Upstash.
* The actual live data or traffic volume: the estimates above are worst cases and per-attacker figures.
* Hidden-tab audio, translation quality, and the music mirror's byte identity (unchanged from the first review).

---

# Re-review of 07377f5 (server fixes for R1–R5) – 2026-12-17

Scope: `07377f5` (server code) and `7433b9f` (docs), on top of `96cabd4`. I trusted nothing in the builder's report.
I did not edit builder code, push, or deploy. My tests: `tests/playgama-review/server_review.test.js`, now 16 tests.
They were rewritten and extended for this round. In particular, the "refused request" test now drives a real per-IP
refusal instead of pre-filling a Redis counter. Evidence: `evidence/rereview2_*`.

## Verdict: **ACCEPTED for deploying the server branch** (with the follow-ups below)

* R1, R3 and R5 are fixed, and I verified each one myself. R4 is fixed for the live case; a narrow residual remains
  (N3).
* The Upstash command budget now fits Upstash Free with a large margin.
* No path deletes website accounts, guests with progress, or online/active guests.
* The branch reads the data the current live server writes to Upstash. The only key added next to the `players`
  hash is the `lim:*` counter.
* There is one new MEDIUM finding (N1, a concurrency race in the guest limits). It does not block the deploy: the
  persisted daily cap still bounds it, and it costs no extra Upstash commands beyond one per guest created.
* Deploying soon is actually advisable. The live server (code `4134c84`, Upstash since 17:48) still saves every 5 s,
  which is about 518k commands/month under 24/7 activity, above the Free quota. This branch saves every 30 s.

The zip and the website are unchanged:

* The `dist/farm-village-playgama.zip` content is identical to the zip accepted in the previous round (`diff -r`).
* `portal/`, `scripts/` and `public/` have no changes since `8448d65`. `public/` has no diff versus `4134c84`.
* The other 4 portal targets are identical (`targets_unchanged` PASS).
* `src/game/engine.js` has no diff versus `4134c84`.

## Fix verification (my measurements, fake Upstash REST that counts commands)

| Old | Status | Evidence (`server_review.test.js`) |
|---|---|---|
| R1 command amplification | **FIXED** | 1st guest of the day = `INCR` + `PEXPIRE`; each further guest = 1 `INCR`. A request genuinely refused by the per-IP cap (3rd guest from one IP, `GUEST_PER_IP_DAY=2`) sends **0** commands. The request that hits the global daily cap sends 0 (the RAM count already reached it). 5 more refusals send 0 counter commands. After a restart, the daily cap still holds (1 `INCR`, then refused). Per-IP, per-net and per-minute rules live in RAM only (reset on restart; the daily total on Redis bounds them). |
| R3 prune "progress" | **FIXED** | Adversarial run with `pruneGuests(0)` after 400 days. Never pruned: the untouched website account; guests who only bought, only tilled, or planted; the guest helped by another player (`helpTill` on its plot); the helper. Pruned: only the untouched idle guest, the login-only guest, and the chat-only guest (chat saves no farm state; see N4). Older tests also pass (year-idle website account; XP > 0; open event stream; `pruneGuests(-1)`). |
| R4 active guest pruned | **FIXED (live)**, residual N3 | `seen` is updated on every authenticated request. A guest active 2 min ago with no stream is not pruned in full mode (1 h). |
| R5 IPv6 keys | **FIXED** | One key per /64 for 6 spellings: compressed, upper case, zero-padded, `[..]`, embedded IPv4 tail. One key per /48 across compressed forms. `::ffff:1.2.3.4` and `::ffff:0102:0304` both map to `1.2.3.4` (/24 for the net key). Invalid strings fall back to the raw string. With `TRUST_PROXY_HOPS=1` that is the address Render's proxy appends, so clients cannot choose it. |

## Saving / data-loss review (30 s Upstash interval, dirty-only `HSET`)

* **SIGTERM (Render deploy, spin-down):**
  * `server.js` runs `app.close()`, which ends the streams, closes the connections and flushes.
  * Measured: the stop produced one `HSET`, and after a restart the owner's plot equals what the helper left.
* **Changes made by other players:** `helpWater`, `helpTill`, `helpHarvest`, coop partners and the silo
  (`metaDirty`) mark the affected player or the village dirty (code `src/app.js:363,373,400`). The helper test above
  confirms the owner's record is saved.
* **Crash, OOM or kill (no SIGTERM):** changes since the last save are lost — up to 30 s now, against 5 s before.
  Measured: a `till` was lost when the server "crashed" inside the window. The trade-off is documented in the README.
  Render normally stops services with SIGTERM.
* **Concurrent writers (N2):** the server assumes it is the only writer.
  * If a deploy runs the old and the new instance at the same time, the new instance loads `HGETALL` at start.
  * Anything the old instance saves after that (its final SIGTERM flush included) lands in Redis but not in the new
    instance's RAM. The next save of the same player from the new instance overwrites it.
  * This existed before this branch. The 30 s interval widens the window from about 5 s to about 30 s plus the
    overlap.
  * Whether and how long Render overlaps instances on this service was NOT verified here.
* **A flush in flight at shutdown:** `close()` resets `saving` and flushes again, so two `HSET`s can race. If the
  earlier one fails, its names are re-added to `dirty` after the final flush and are lost. This also existed before
  the branch and needs Upstash to fail exactly at shutdown.

## New findings

| # | Severity | Finding | Evidence | Location |
|---|---|---|---|---|
| N1 | MEDIUM (non-blocking) | **Race in `Counters.take()` with Upstash.** All RAM rules are checked first, then the code awaits `INCR` before incrementing the RAM counters. Concurrent requests therefore all pass the per-IP, per-net and per-minute checks. Unit test: 80 concurrent `take()` calls with a 40 ms Redis → **80/80 allowed** (per-minute max 30). Over HTTP: 80 concurrent requests from 80 IPs → 30 and 52 created in two runs. The `hashing >= 4` guard is bypassed the same way, which queues many scrypt hashes (CPU spike, not memory: libuv runs 4 at a time). Bounded by the Redis daily cap (1500) and the 10/min per-IP auth limit. Commands stay at 1 `INCR` per allowed request. **Fix:** increment or reserve the RAM counters synchronously before the `await`, and release on refusal. With the file store there is no `await`, so no race. | `server_review.test.js` "R1 race…" | `src/limits.js` `take()`, `src/app.js:243-254` |
| N2 | LOW / NVH | **Two instances during a deploy can overwrite each other** (see above). Existed before; the 30 s interval widens it. If Render overlaps instances on deploy, consider a version check or a final re-read. | code review | `src/app.js:483-490` |
| N3 | LOW | **After a restart, `seen` comes from storage.** For an untouched guest that is written at most once a day (`seenSaved`), and `close()` does not persist the in-RAM value. So right after a restart, in server-full mode, an untouched guest active minutes before can be pruned. Only guests with no progress are affected: they lose just their generated name, and the client creates a new guest. | `server_review.test.js` "R4 residual" (pruned = true) | `src/app.js:131-132` |
| N4 | INFO | **Chat-only guests count as untouched.** They are pruned like idle guests. Their name can later be issued to a new guest while the old chat lines (RAM, last 50) still show it. | test R3 | `src/app.js:383-390` |
| N5 | INFO | **README budget caveats.** One `HSET` covers at most 50 changed players, so the "someone playing 24/7" figure (86k/month) scales with ceil(active players/50) per 30 s. A login marks the player dirty (one `HSET` within 30 s, batched), so it is not 0 as the table says. With Render spin-ups, `HGETALL` loads all players each time (fine on commands, larger on bandwidth as accounts grow). The worst case of about 131k/month still holds for ≤ 50 concurrently active players. | code review | `docs/playgama/README.md` budget table |

**Live compatibility check:**

* Key names, hash layout, `__meta` and the player JSON written by `4134c84` are unchanged.
* The branch only adds the fields `guest`, `seen`, `seenSaved` and `touched`, plus `lim:*` counter keys with a TTL.
* Old records load. Records without `guest` are never pruned (test "compat").
* A rollback to `4134c84` would ignore the new fields. Guests would remain normal accounts on the old server.

## Real counts (this round)

* `npm test`: **79 passed / 0 failed**. That is the builder's `test/` with 63 tests (run alone: 63/63) plus my 16.
* Builder `bash tests/playgama/run_all.sh`: **overall PASS**. Browser suites total **259 passed / 0 failed**:
  smoke 123, offline 20, ads 15, storage 7, names_chat 12, lang 39, real_bridge 20, oldserver 7, bridge_init 16.
  Build, scan, `targets_unchanged` and `equivalence` OK. It ran in the background while I polled in the foreground,
  because it takes longer than the 10-minute foreground limit.
* My `server_review.test.js`: **16 passed / 0 failed** (observations N1, N3, N4 and the crash trade-off printed).
* My `review_pw.py` `guest`, `inject`, `mid` and `down` scenarios against this server: **28 passed / 0 failed**.

## Not verified

* The real Upstash service and the live command counts: I counted against my own REST stand-in. Watch the Upstash
  usage page after the deploy.
* Render's shutdown grace period and any instance overlap during a deploy (N2).
* The live data contents. Compatibility was checked against `4134c84`'s code, not against a dump of the live
  database.

---

# Review of playgama-port-v2 (19fad79: a9458ca merge of `ced01a6` + fixes) – 2026-12-18

Base: `origin/main` = `ced01a6`, which is what the live Render server runs. I trusted nothing in the builder's report.
I did not edit builder code, push, or deploy.

My tests were adapted to this base:

* `server_review.test.js` has 21 tests: the earlier ones plus N1 under concurrency, adReward, N3, and ced01a6 data
  compatibility.
* `review_pw.py` has a new `rewarded` scenario. The ads, down and storage scenarios account for the interstitial
  after Play. The 3D-freeze checks now count WebGL draw calls instead of comparing screenshots, because the reward
  button's CSS pulse keeps animating during an ad.
* `mock_bridge.js` records placements and auto-closes interstitials unless a test sets `adMode='manual'`.

Evidence: `evidence/v2_*`.

## Verdicts

* **Server deploy (branch over live `ced01a6` data in Upstash): ACCEPTED.**
* **New zip: NOT ACCEPTED, because of V1.** V1 is a small fix in the Playgama build layer. V2 must be confirmed with
  Playgama. V3 and V4 are low.
* **Website: unchanged.** `git diff ced01a6 playgama-port-v2 -- public` is empty. I built gamemonetize,
  gamedistribution, crazygames and generic from a `ced01a6` worktree and from v2, and each pair is `diff -r`
  identical.

## Server (my evidence)

* **Data compatibility:**
  * `src/store.js` is unchanged between `4134c84` and `ced01a6`, and v2 only adds `incr`/`remove`.
  * Same `players` hash and `__meta` layout.
  * A record as written by live `ced01a6`, including `ads:{day,n,last}`, loads with its adReward state intact
    (`adsLeft` 0), keeps the village, and is never pruned (test "v2 compat").
* **adReward together with guests and pruning:**
  * The server limits hold: 5 per day, then `ad_limit`; 20 s gap; +100 coins in total.
  * adReward marks the guest as touched, so it is never pruned.
  * It sends no Upstash command of its own (0 commands for 8 calls; the change rides on the next 30 s `HSET`).
* **N1 fixed:**
  * 80 concurrent `Counters.take()` with a 40 ms Redis → exactly 30 allowed and 30 `INCR`.
  * When Redis reports the day as full, the RAM reservations are released.
  * Over HTTP, 80 concurrent `/api/guest` → 30 created.
* **N3 fixed:** an untouched guest active 5 min before a normal stop and restart is not pruned in server-full mode.
* **Earlier results re-run (all pass):**
  * R1 command counts: guest = `INCR`(+`PEXPIRE`), refused = 0, cap survives a restart.
  * R3 adversarial prune: website account, buy, till, plant, helped and helper are kept; only untouched guests go.
  * R5 IPv6 keys.
  * SIGTERM-style close writes one `HSET` that includes another player's help.
  * A crash loses at most 30 s (documented).
* **Upstash budget:** adReward adds nothing beyond the batched saves. Guests cost about 1 command each. The 30 s
  interval replaces live `ced01a6`'s 5 s interval (about 518k/month under 24/7 activity). Deploying v2 lowers the
  live command use.
* **INFO (owner design in ced01a6, already live):** the server cannot verify that an ad was watched. Anyone can call
  `adReward` directly for up to 100 coins/day; this is bounded by the server limits.

## New zip against the Playgama requirements (my evidence)

* **Rebuild:** the content equals `dist/farm-village-playgama.zip`. 22 of 55 files differ from the zip accepted on
  `d24e5ca`, which matches the builder's claim. `pg-scan` reports 0 errors. Bridge 2.5.3 is unchanged. The config
  file is the owner's (`minimumDelayBetweenInterstitial` 60, rewarded placement `coins`, banners disabled).
* **Storage (Required step 4):**
  * ced01a6's own portal sync (`PA.save`/`PA.load`, language save) is removed. PGStore is the only writer, and the
    page touches no Web Storage.
  * Heavy play: 72 real actions in 60 s offline → **2** `storage.set`; 74 online → **1**.
  * The offline farm comes back after a reload.
* **Rewarded (2.2):**
  * The Shop row says "Watch ad · +20 coins" plus the number left today.
  * While the ad is open the game pauses (0 WebGL draws) and mutes (audio reason `ad`), and no coins are added.
  * +20 coins arrive only after `rewarded` + `closed`.
  * `closed` without reward, `rewarded` then `failed`, and `failed` → no coins.
  * If `isRewardedSupported` is false, there is no reward button anywhere.
  * After 5 a day the button is disabled.
* **Interstitials:** after the start ad, 25 s of plain play and every panel → no further ad. "Back to my farm" → one
  interstitial, 3D loop stopped and muted, resumed afterwards. No cooldown of the game's own.
* **Everything else re-run:** emoji scans (the 🎬 icon is drawn as an SVG), Esc, device hints, language for 10
  codes (no overflow at 360×640), late or failed Bridge start, no-WebGL, square window and 320 px, free-text
  injection, server down at start and mid-session. All PASS.

| # | Severity | Finding | Evidence | Location |
|---|---|---|---|---|
| V1 | **MEDIUM (blocks the zip)** | **The HUD rewarded button is an icon only.** On screens wider than 420 px, the HUD shows a clapperboard icon (`#btn-reward`). One click starts a rewarded ad. Its visible content does not say that an ad will play or what the reward is; that is only in `aria-label`. This fails 2.2.1 ("button that states an ad will play and what the reward is") and self-check 6 ("the ad must be labeled as an ad"). The Shop row is fine. **Fix:** hide `#btn-reward` in the Playgama build (as `pg.css` already does at ≤ 420 px), or give it a visible text label. | rv:rewarded FAIL. Measured: `{text:'🎬', aria:'Watch an ad for +20 coins'}` | `public/index.html` `#btn-reward` (ced01a6); `portal/playgama/pg.css` hides it only at `max-width:420px` |
| V2 | MEDIUM RISK (NVH) | **An interstitial is requested 1.2 s after Play** (`adBreak('game_start')`, once per session). Playgama's interstitial page lists natural pauses as "between levels, on game over, or when returning to the menu", and 2.1.3 says "never mid-play". The ced01a6 commit message says this was requested by Playgama QA, but I cannot see that QA text. The Bridge may skip such an early call (initial delay or minimum delay); then the state becomes `failed` and the game simply continues. Pause and mute during it work (rv:ads, rv:down). Keep Playgama's written request, or move the ad to the title screen before the farm appears. | rv:rewarded and rv:ads observation: one `showInterstitial` right after Play | `public/game.js` (ced01a6) `setTimeout(() => adBreak('game_start'), 1200)` |
| V3 | LOW | **A fully watched rewarded ad can pay nothing.** If two rewarded ads finish less than 20 s apart (short ads), the server answers `rate_limited` and the toast says "going too fast", which can contradict 2.2.5 ("rewards … must match the button's promise"). Real rewarded ads are usually longer than 20 s including loading, so this is unlikely. **Fix:** disable the button for 20 s after a claim. | rv:rewarded with a 1.5 s mock ad: 70 → 90 → 90 | `src/game/config.js` `AD_REWARD_GAP_MS`; `public/game.js` `watchReward` |
| V4 | LOW | **`showRewarded()` is called without the placement `coins`** that the owner's config declares, and the config has no `placementFallback`, so the Bridge uses its default. Pass `'coins'` from `pg-ads.js`. | rv:rewarded: `showRewarded` argument `null` | `portal/playgama/pg-ads.js` `rewarded()` |

## Real counts (this review)

* `npm test` (inside `run_all`): **88 passed / 0 failed**. That is the builder's `test/` with 67 tests (run alone:
  67/67) plus my 21.
* Builder `bash tests/playgama/run_all.sh`: **overall PASS**. Browser suites total **267 passed / 0 failed**:
  smoke 125, offline 20, ads 21, storage 7, names_chat 12, lang 39, real_bridge 20, oldserver 7, bridge_init 16.
  It ran in the background with foreground polling.
* My `server_review.test.js`: **21 passed / 0 failed**.
* My `review_pw.py` (14 scenarios, run in 5 foreground groups): **169 passed / 3 failed**. The failures are V1, V3
  and V4.
  * Three harness issues of mine were fixed and those scenarios re-run: the screenshot freeze check (replaced by
    draw counts), the start interstitial in the ads scenario, and the tap timing in the down scenario.
  * Raw logs, including the pre-fix runs: `evidence/v2_pw_run_raw.txt`.

## Not verified

* The real Playgama platform: whether the start interstitial is shown or skipped, real ad lengths, and the QA
  request behind V2.
* Real Upstash and real devices; non-Chromium browsers.
* Render's deploy overlap (N2 from the previous round still applies).
