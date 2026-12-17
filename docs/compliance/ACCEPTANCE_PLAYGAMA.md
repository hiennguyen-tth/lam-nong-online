# Playgama acceptance – Farm Village Online (branch `playgama-port`)

Builder's self-assessment, not an independent review. Requirements read live on 2026-12-17 from
wiki.playgama.com: `game-requirements/technical-requirements.md`, `advertising-requirements.md`,
`user-experience-requirements.md`, `content-requirements.md`, `game-self-check.md`, `bridge-sdk/api.md` (Required
steps), `bridge-sdk/setup.md`, `bridge-sdk/config.md`, `bridge-sdk/api/platform.md`. Package: `dist/farm-village-playgama.zip`
built by `bash scripts/build-portal.sh playgama`. How it works: `docs/playgama/README.md`.

Verdicts: **PASS** = verified here by a test or scan named in the Evidence column; **PASS (static)** = verified by code /
scan only; **NOT VERIFIED** = could not be checked in this sandbox (reason given); **RISK** = a judgement call by
Playgama's moderators. Test logs: `dist/qc/playgama/logs/` (`summary.txt`), per-suite results
`dist/qc/playgama/<suite>/result.json`, screenshots next to them.

## Test runs (`bash tests/playgama/run_all.sh`)

Final runs after the review fixes (commit `8448d65`), 2026-12-17, Chromium 158 via Playwright, local `node server.js`.
`bash tests/playgama/run_all.sh` was run **twice in a row**; both ended `overall: PASS` with identical counts:

| Step | Run 1 | Run 2 |
|---|---|---|
| build + zip | OK | OK (`dist/farm-village-playgama.zip`, 55 files, SHA-256 `5e6025c2…32142da3`; zip bytes differ per build: timestamps) |
| `pg-scan` (zip) | 0 errors | 0 errors |
| `npm test` | **60 passed, 0 failed** | **60 passed, 0 failed** (45 existing + 4 `guest` + 5 `guest-abuse` + 6 `playgama`) |
| `targets_unchanged.py` | PASS | PASS (`public/` no diff; 4 other portal targets identical to 4134c84) |
| `equivalence.py` | PASS (55 files) | PASS |
| `pg_smoke` | 123 / 0 | 123 / 0 |
| `pg_offline` | 20 / 0 (+38 expected network messages) | 20 / 0 (+40 expected network messages) |
| `pg_ads` | 15 / 0 | 15 / 0 |
| `pg_storage` | 7 / 0 | 7 / 0 |
| `pg_names_chat` | 12 / 0 | 12 / 0 |
| `pg_lang` | 39 / 0 | 39 / 0 |
| `pg_real_bridge` | 20 / 0 | 20 / 0 |
| `pg_oldserver` | 7 / 0 (+1 expected 429 message) | 7 / 0 (+1) |
| `pg_bridge_init` (new, F8) | 16 / 0 | 16 / 0 |
| **Playwright total** | **259 passed, 0 failed, 0 N/A** | **259 passed, 0 failed, 0 N/A** |

All suites: 0 unexpected console errors, 0 page errors, 0 requests outside the archive and the API.
An earlier QC attempt on `8448d65` was killed by a session restart (not a test result); the two runs above are complete.
Before the review (commit `0318ced`): 234 browser checks / 54 unit tests; one earlier full run crashed in `pg_storage`
(test timing, fixed in the test).

Notes on the counts:
* `pg_offline`: the 38–40 "Failed to load resource: net::ERR_CONNECTION_REFUSED" console messages are Chromium's own
  network logs for the requests the test makes fail on purpose (server stopped). They are listed separately in
  `result.json` (`expected_console_messages`), not hidden; every other console message fails the test.
* Development history (not hidden): during development these suites failed and were fixed in the build, not in the
  tests' expectations: the engine bundle crashed in the browser (`Cannot access 'C' before initialization` – scoping
  fix); the joystick stayed visible over an open panel on phones and the open side panel covered the centred
  "Back to my farm" bar on desktop (both website bugs too, fixed in this build's CSS only); console 401 errors and
  wrong timings came from test probes (fixed in the tests: the probe used an unauthenticated API call / read a panel
  title before the walk to the shop finished); one run left a test server running that made a later run reuse it
  (the harness now refuses a busy port). `pg_oldserver` found two product issues, fixed in the build/server: the
  `/api/guest` probe left a 401 in the console on the live server (now `/api/config` advertises `guest: true` and the
  client goes straight to `/api/register` on an old server), and the register-limit case showed "can't be reached"
  (now its own message). The first full `run_all.sh` attempt failed only because of a log-path bug in the runner.
* `pg_oldserver`: one expected console message – Chromium logging the base server's HTTP 429 for the 6th registration
  from one IP, which the test provokes on purpose.

## 1. Technical requirements

| Req | Verdict | Evidence |
|---|---|---|
| 1.1.1 Bridge SDK integrated | PASS | `pg_smoke`, `pg_real_bridge` (unmodified 2.5.3 file, SHA-256 checked by build + `pg-scan`) |
| 1.1.3 declared features present | PASS (guidance changed after review F2) | The submission guidance no longer declares Bridge multiplayer / leaderboards (the shared village runs on the game's own server; self-check 10 flags declared features "not built on the Bridge"). The description text states honestly that the game connects to its own server for a shared village and has an offline solo mode (README "Upload"). RISK remains: moderators may still object to the external server (see 1.2.5). |
| 1.2.1 no registration needed | PASS | no sign-in form; Play → guest game: `pg_smoke` (3 devices + 2D), `pg_real_bridge`, `pg_oldserver` |
| 1.2.2 no forced / automatic sign-in prompt | PASS | nothing to sign in to; guest account created silently |
| 1.2.3 sign-in failure never blocks | PASS | failure → re-login / new guest / offline: `pg_offline`, `pg_oldserver` (register limit → offline) |
| 1.2.4 no third-party analytics | PASS (static) | `pg-scan` tokens; requests only to archive + API: all suites `network_violations: 0` |
| 1.2.5 no external resources | PASS / RISK | all code, fonts, audio, icons, Bridge SDK inside the zip (`pg-scan`, `pg_smoke` request log). The only outside host is the game's own API server (`lam-nong-online.onrender.com`), needed for multiplayer; `isExternalCallsSupported === false` → never contacted (`pg_offline` B). RISK: moderators may still object to any external call. |
| 1.2.6 external links only if allowed | PASS (static) | no `<a href>` / `window.open` in the package (`pg-scan`); so `isExternalLinksAllowed` is never needed |
| 1.3.1 size < 300 MB | PASS | ~2 MB zip, ~3 MB unpacked (`pg-scan`) |
| 1.3.2 index.html at root, Latin names | PASS | `build-portal.sh` + `pg-scan` |
| 1.3.3 memory < 2 GB at start | NOT VERIFIED | not measured (three.js scene with ~10 draw calls; expected far below) |
| 1.4.1–1.4.5 mobile: full screen, gestures | PASS (Chromium emulation) | phone portrait + landscape touch: Play, panels, plots by real taps; no scrolling (`pg_smoke`) |
| 1.4.6 no WebGL / engine warning | PASS (after review F3) | without WebGL the 2D view is used silently; `pg_smoke` 2d: no "WebGL / can't run 3D / 2D view" text on the start screen or in the game, loader hidden; `npm test` checks the notice code is gone |
| 1.4.7 no keyboard/mouse hints on mobile | PASS | `pg_smoke` phone: title, game, every panel, privacy dialog scanned for WASD/arrow keys/keyboard/mouse/click/Shift/Esc |
| 1.5.1 desktop fully controllable | PASS | mouse: Play, plots, panels, visit/return (`pg_smoke`, `pg_ads`); keyboard WASD/arrows/Shift unchanged |
| 1.5.2 no Esc | PASS | Esc swallowed in capture phase, website's Esc handler removed, "Esc" not in visible text (`pg_smoke`, `pg-scan`) |
| 1.5.3 no touch controls on desktop | PASS | joystick hidden by `device.type` (`pg_smoke` desktop) |
| 1.5.4 controls by device type, not width | PASS | `html.pg-touch/pg-desktop` from `device.type`; phone landscape 844 px wide still touch (`pg_smoke`) |
| 1.6.x display, no scrolling / overlap | PASS (Chromium, 6 sizes) | 1280×720, 390×844, 844×390, 360×640, 320×568, scroll check; side panel does not cover the visit bar (`pg_ads`); own name fully visible at 320/360 px with the widest generated names and 99999 coins (`pg_smoke` narrow, review F6). Map tile names are still shortened with an ellipsis (tiny tiles). NOT VERIFIED: square window (the reviewer checked 700×700 and 320×568: PASS) |
| 1.7.1–1.7.2 no crashes, 0 errors | PASS | 0 page errors / console errors in all suites (see note on `pg_offline`) |
| 1.7.3 browsers | NOT VERIFIED | only Chromium here; Firefox, Safari/iOS, Edge, Opera, Android devices not tested |
| 1.8 video | N/A | no video |

## 2. Advertising

| Req | Verdict | Evidence |
|---|---|---|
| 2.1 only Bridge ads | PASS (static) | AdSense / other SDKs removed (`pg-scan`) |
| 2.1 interstitial at logical pauses only | PASS / RISK | none on the title before input; one after the player pressed Play (`game_start`, ced01a6, requested by Playgama QA per the owner); then only level up, 3rd sale, back home (`pg_ads` 0–2). RISK: whether moderators count "after Play" as a logical pause |
| 2.1 pause game + sound during ads | PASS | `pg_ads` 2 (3D loop stopped, AudioContext suspended while `opened`, resumed after `closed`) |
| 2.1 ad failure: game continues | PASS | `pg_ads` 4 |
| Required step 7: no own cooldown | PASS | website's 60 s / 3 min rules removed; second break 10 s later calls the Bridge again (`pg_ads` 3) |
| 2.2 rewarded | PASS | ced01a6's "Watch ad · +20 coins" offer (opt-in button, labelled as an ad, bonus only): real clicks – skipped and failed ads give nothing, a completed ad gives exactly +20 coins from the server, game paused + muted during the ad; hidden when `isRewardedSupported` is false (`pg_ads` 5–6). Server limit 5/day, ≥ 20 s apart (ced01a6 `adReward`) |
| 2.3 banners | N/A | none |
| 2.4 / 2.5 payments, real money | N/A | none |

## 3. User experience

| Req | Verdict | Evidence |
|---|---|---|
| 3.1 gameplay, progression, onboarding | PASS (unchanged game) | levels, unlocks, hints; no new tutorial added |
| 3.2.1 saves only via Bridge storage | PASS | no Web Storage call by the page (`pg_smoke`, `pg_storage`, `pg_offline`); online progress on the game server |
| 3.2.x progress survives reload | PASS | online (`pg_real_bridge`, `pg_oldserver`), offline (`pg_offline` A) |
| Required step 4: one get, batched writes, not every action | PASS | one `storage.get` (all suites); 30 actions/60 s → 3 writes offline, 20 → 1 online (`pg_storage`) |
| 3.3.1 music + effects | PASS | 2 music loops + 8 effects loaded and played (`pg_smoke` audio check) |
| 3.3.2 recorded, not synthesized | PASS | synth removed (`pg-scan`: no `createOscillator`; runtime: 0 OscillatorNodes); files from pinned sources, SHA-256 checked; 4 of 10 re-verified against the GitHub originals on 2026-12-17 |
| 3.3.3 mute button | PASS | HUD speaker button, real click → AudioContext suspended, again → running (`pg_smoke` audio) |
| 3.3.4 isAudioEnabled at start + AUDIO_STATE_CHANGED | PASS | `pg_smoke`: start with `isAudioEnabled=false` → silent even after toggling the game's sound button; event false → silent while the game runs; true → back |
| 3.3.5 silent when hidden, resumes | PASS (simulated) | `pg_smoke`, `pg_real_bridge` (hidden tab simulated) |
| 3.3.x nobody listened | NOT VERIFIED | no speakers here |
| 3.4 language from platform.language, English default | PASS | `pg_lang` (12 languages, browser de-DE ignored, unknown → en) |
| 3.4 all text translated | PASS (keys) / RISK (quality) | dictionaries complete incl. placeholders (`npm test`, `pg-scan`, `pg_lang` raw-key scan). New strings not reviewed by native speakers. |
| 3.4 language selector | PASS | globe icon + native names (existing picker) |
| 3.5 title matches | PASS | "Farm Village Online" in every language in this build (Vietnamese logo too) (`npm test`) |

## 4. Content

| Req | Verdict | Evidence |
|---|---|---|
| 4.1.1–4.1.11 restricted content | PASS (review) | farming game; nothing restricted found |
| 4.1.12 chat + nicknames filtered | PASS | free chat disabled, 8 preset phrases; names not made by the guest generator masked; generated digits never contain blocked number codes (14, 18, 28, 69, 88, 109, 311, 420, 666, 911, 1312) and such names are masked; the website refuses guest-format names after the server update (review F5); `pg_names_chat`, `test/guest.test.js`, `test/guest-abuse.test.js`. Residual: guest-format names registered on the website before the update (without a blocked number) still show. |
| 4.2 rights | PASS (licences) | Bridge LGPL (unmodified, licence shipped), three.js MIT, Baloo 2 OFL, Lucide ISC, audio CC0 / CC BY 4.0 with attribution in `CREDITS.txt` and in-game credits |
| 4.3.1 generative AI | RISK | game code is AI-assisted; visuals are procedural three.js geometry (no generated images) |
| 4.3.2 no emoji as icons | PASS (after review F1) | every visible emoji replaced by SVG (Lucide + 3 own crop icons); the website's CSS list marker `"🟢 "` is patched to none with a drawn dot; `pg-scan` fails on emoji in shipped CSS; browser scans include `::before/::after/::marker` content and computed list-style on title, game, all panels, privacy, 2D, 12 languages (`pg_smoke`, `pg_lang`); explicit online-list marker check (`pg_smoke`). |
| 4.4.1 user data | PASS | in-game "Privacy & credits" text (12 languages): what is sent to the game server, IP only for abuse limits, no personal data, no analytics, nothing in offline mode |

## Bridge "Required steps"

| Step | Verdict | Evidence |
|---|---|---|
| 1 config file next to index.html | PASS | `playgama-bridge-config.json` (`pg-scan`) |
| 2 SDK first in head, sync; init before engine/assets | PASS | `pg_smoke`, `pg_real_bridge` (resource start times vs `initialize` resolved) |
| 3 platform.language | PASS | `pg_lang` |
| 4 storage only, one get, batched writes | PASS | `pg_storage` |
| 5 isAudioEnabled + pause/audio events | PASS | `pg_smoke` |
| 6 game_ready once, not during loading | PASS | `pg_smoke` (once, after title interactive, progress 100 first), `pg_real_bridge` (SDK log) |
| 7 interstitials at natural pauses, no own cooldown | PASS | `pg_ads` |
| 8 hide unsupported features | PASS | no rewarded button, no store, no Bridge leaderboard, no sign-in, no external links |

## Independent review (ACCEPTANCE_PLAYGAMA_REVIEW.md, verdict NOT ACCEPTED) – what was changed

| # | Finding | Fix | Evidence |
|---|---|---|---|
| F1 HIGH | emoji list marker `ul.list{list-style:"🟢 "}` inherited from the website CSS | build patches `style.css` to `list-style:none`, `pg.css` draws a CSS dot; scans extended to CSS / `::marker` / computed list-style | `npm test` (positive + negative scan), `pg_smoke` (marker check in every device) |
| F2 HIGH | README told the owner to declare "multiplayer: yes" | guidance: do not declare Bridge multiplayer / leaderboards / sign-in; honest description text provided | README "Upload" |
| F3 MEDIUM | WebGL notice on the start screen | removed in the build; 2D used silently | `pg_smoke` 2d, `npm test` |
| F4 MEDIUM | guest flood could fill `MAX_PLAYERS`; in-memory per-IP limits only | per-/24 & per-/48, global per-minute / per-day caps; counters in Upstash when configured; pruning of idle no-progress guests (start, every 6 h, before refusing when full) | `test/guest-abuse.test.js` (caps, /48, Redis counter kept across a restart via a fake Upstash, pruning incl. Redis HDEL and dead tokens, capacity) |
| F5 LOW | free digits (e.g. 1488) in "safe" names | blocked number codes never generated and masked; website refuses guest-format names | `test/guest-abuse.test.js`, `test/guest.test.js` |
| F6 LOW | own name cut off on 360/320 px | HUD rearranged on small widths | `pg_smoke` narrow (320×568, 360×640) |
| F7 LOW | test server stop timeout made `run_all.sh` flaky | stop waits 15 s then kills; `app.close()` closes all connections; `run_all.sh` still exits 1 on any failed step | two consecutive full runs below |
| F8 LOW | `initialize()` failure / slowness silent | 3 attempts, start after 20 s with in-memory progress, late hookup (merge save, events, `game_ready`) | `pg_bridge_init.py` (fail once, 25 s slow, never, all fail) |
| F9 INFO | manifest licence-proof paths | now `portal/playgama/licenses/…` (all exist) | manual check |
| F10 INFO/RISK | API host; ad after every 3rd sale | unchanged; moderator judgement (documented) | – |

## Re-review (96cabd4): zip ACCEPTED, server code NOT ACCEPTED – server fixes

Server code only (`src/limits.js`, `src/auth.js`, `src/app.js`); the zip contents are unchanged.

| # | Finding | Fix | Evidence |
|---|---|---|---|
| R1 HIGH | `/api/guest` sent Redis commands for every request, also refused ones; save traffic ~1 HSET / 5 s | all caps checked in RAM first, refused requests send 0 commands; only the global daily counter is counted in Upstash (1 `INCR` per new guest, +1 `PEXPIRE` per day); once Redis says "over", refusals stay in RAM; background save every 30 s with Upstash (dirty players only, one `HSET`); last-seen does not cause extra writes. Budget table in README (worst case ≈ 131k of 500k commands/month) | `test/guest-abuse.test.js` (command counts with a fake Upstash: 2 / 1 / 0 commands, cap kept across restart, 6 actions → 1 HSET, reads → 0) |
| R2 | README said Upstash "already set" | corrected: live server uses Upstash since 17:48 today (owner, log `store: upstash`); data from before was on the ephemeral disk and is gone; no migration needed | README |
| R3 | only XP counted as progress | any state change protects a guest (`touched` flag on every successful action, plus a state check for older accounts) | `test/guest-abuse.test.js`; reviewer test now reports "pruned: false" |
| R4 | last-seen refreshed only hourly | refreshed on every authenticated request in RAM (persisted with normal saves, alone at most once/day) | `test/guest-abuse.test.js`; reviewer test now reports "pruned: false" |
| R5 | IPv6 textual keys | addresses expanded (incl. `::ffff:` IPv4-mapped, brackets, zone ids) before /64 and /48 grouping | `test/guest-abuse.test.js`; reviewer test now reports 1 key for 40 addresses |

Full `run_all.sh` on `07377f5`: **overall PASS** – `npm test` 71 passed / 0 failed (60 builder + 3 new server tests +
8 reviewer tests picked up by `node --test`), browser suites 123 + 20 + 15 + 7 + 12 + 39 + 20 + 7 + 16 = **259 passed /
0 failed**, 0 unexpected console errors, 0 requests outside archive + API; zip unchanged in content (55 files).

Reviewer's `tests/playgama-review/server_review.test.js` (not edited): 8 passed. Its observation lines changed as
expected. One line no longer measures a refusal: it pre-fills a per-IP counter in its fake Redis, but per-IP limits are
RAM-only now, so that request is accepted (200) and costs 1 `INCR`.

## v2: merge with the owner's main (ced01a6) and review N1/N5

| Item | What was done | Evidence |
|---|---|---|
| merge | `playgama-port-v2` = `playgama-port` + `ced01a6`; one conflict (imports in `src/app.js`) | `public/` = `ced01a6` (`targets_unchanged`), other portal zips = `ced01a6` output |
| ced01a6 storage sync | removed in the playgama build (`PortalAds.save/load` no-ops, restore-at-boot and language save removed): PGStore is the only, debounced writer | `npm test` (no `PA.save/PA.load`, no `localStorage`), `pg_storage` |
| ced01a6 rewarded | kept and tested (see 2.2); 🎬 mapped to a Lucide icon; HUD button hidden ≤ 420 px, offer at the top of the Shop | `pg_ads`, `pg_smoke` |
| ced01a6 interstitial after Play | kept; no own cooldown (`selfThrottle`) | `pg_ads` 0 |
| ced01a6 `playgama-bridge-config.json` | kept as written by `build-portal.js` | `pg-scan` (valid JSON) |
| N1 race | RAM counters reserved before awaiting Redis, released on refusal | `test/guest-abuse.test.js` (80 concurrent `take()` with a slow Redis → exactly 3 allowed; HTTP 30 concurrent → ≤ cap) |
| N3 | `close()` persists in-RAM last-seen | `test/guest-abuse.test.js` |
| N5 | README budget caveats (HSET per 50 players, logins, HGETALL size) | README |
| N2, N4 | not changed (documented) | – |

### v2 test run and package (commit `a9458ca`)

`bash tests/playgama/run_all.sh` on `playgama-port-v2`: **overall PASS** – `npm test` 83 / 0 (builder 75 + reviewer 8
server tests picked up by `node --test`), `targets_unchanged` PASS against `ced01a6`, `equivalence` PASS (55 files),
browser suites smoke 125, offline 20, ads 21, storage 7, names_chat 12, lang 39, real_bridge 20, oldserver 7 (against
`ced01a6`'s server code = live), bridge_init 16 = **267 passed / 0 failed**; 0 unexpected console errors, 0 requests
outside archive + API. Storage: 28 actions / 60 s → 3 writes offline and 3 online.

`dist/farm-village-playgama.zip` (55 files, 1,950,763 bytes, SHA-256 `45d3e146…057a24e4`) **differs in content from
the accepted package built from `8448d65`** (22 of 55 files; the rest identical). Why:

| Files | Reason |
|---|---|
| `game.js`, `index.html`, `style.css`, `i18n.js`, `i18n/*.json` (12) | `ced01a6`'s website/portal code: rewarded offer (🎬 HUD button, Shop row, 7 new strings), interstitial after Play, progress snapshot, `sheet-open` class, cache versions – plus this build's patches (single storage writer) |
| `fvo-engine.js` | `ced01a6`'s `engine.adReward` / `adsLeft` and `AD_REWARD_*` config (offline mode uses the same rule) |
| `playgama-bridge-config.json` | `ced01a6`'s config (interstitial minimum delay 60 s, rewarded placement `coins`, banners off) instead of `{"advertisement": {}}` |
| `pg-ads.js` | `hasRewarded` / `selfThrottle` / no-op `save`/`load` for `ced01a6`'s game.js API |
| `pg-net.js` | offline `adReward` |
| `pg-ui.js` | 🎬 → Lucide `clapperboard` icon |
| `pg.css` | HUD 🎬 button hidden ≤ 420 px (offer stays in the Shop) |

So the zip on Playgama (from `8448d65`) is **not** this one; uploading v2 means a new upload and, ideally, a new
independent review of the rewarded flow and the interstitial after Play.

## Not verified / open risks (summary)
1. Real Playgama platform (ads, pause events, cloud storage, CSP/iframe rules, whether calls to our API host are
   allowed) – needs the cabinet sandbox.
2. The live server (`onrender.com`) was never contacted; online behaviour was tested against this branch's server and
   against the base commit's server code (`pg_oldserver`).
3. Browsers other than Chromium; real devices.
4. Render Free sleeps (≈1 min wake-up) and can be suspended when free hours run out: the build degrades to a waiting
   message and offline mode, but multiplayer is then unavailable.
5. Multiplayer is the game's own server, not a Bridge module: not declared as a Bridge feature any more (F2), but the
   external calls remain a moderator judgement; the interstitial after every 3rd sale too (F10).
6. Translation quality of the new strings; AI-assistance judgement (4.3.1).
7. Guest flooding: caps + pruning are implemented and unit-tested but not deployed; per-IP / per-network / per-minute
   counters are in RAM and reset on a restart (the global daily cap persists in Upstash); a determined attacker can still use
   up the global daily cap (new players then get offline mode until the next day). Pruning deletes live data once
   deployed (only guests without XP, idle ≥ 7 days / ≥ 1 h when full).
8. Late Bridge init (after 20 s): the game files load before `initialize()` finished in that case (Required step 2 is
   met only when init succeeds within 20 s); save keys written in this session win over the stored ones.
