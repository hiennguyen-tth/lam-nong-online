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

## Test run (final, `bash tests/playgama/run_all.sh`)

Final run on commit after `pg_storage` fix (2026-12-17, Chromium 158 via Playwright, local `node server.js`):

| Step | Result |
|---|---|
| build + zip | OK, `dist/farm-village-playgama.zip` 1.9 MB, 55 files, SHA-256 `9362e338…df39fc2a` (zip bytes differ per build: timestamps) |
| `pg-scan` (zip) | 0 errors |
| `npm test` | **54 passed, 0 failed** (45 existing + 4 `guest.test.js` + 5 `playgama.test.js`) |
| `targets_unchanged.py` | PASS: `public/` no diff; gamemonetize, gamedistribution, crazygames, generic: 30 files each, identical |
| `equivalence.py` | PASS: 55 files, no difference beyond the API address |
| `pg_smoke` | **114 passed, 0 failed**, 0 console errors, 0 requests outside archive + API |
| `pg_offline` | **20 passed, 0 failed**, 0 console errors (+38 expected network messages, see below) |
| `pg_ads` | **15 passed, 0 failed** |
| `pg_storage` | **7 passed, 0 failed** (30 actions/60 s offline → 3 writes; 20 actions/60 s online → 1 write) |
| `pg_names_chat` | **12 passed, 0 failed** |
| `pg_lang` | **39 passed, 0 failed** |
| `pg_real_bridge` | **20 passed, 0 failed** |
| `pg_oldserver` | **7 passed, 0 failed** (+1 expected console message, see below) |
| **Playwright total** | **234 passed, 0 failed, 0 N/A**; `run_all.sh` overall PASS |

The run before this one (same code except the test fix) had `pg_storage` crash on the phone part: the test tapped a
shop button before the farmer had walked to the shop and the panel had opened (Playwright timeout). Fixed in the test
(wait for the panel); all other suites passed in that run with the same counts.

Notes on the counts:
* `pg_offline`: the 38 "Failed to load resource: net::ERR_CONNECTION_REFUSED" console messages are Chromium's own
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
| 1.1.3 declared features present (multiplayer) | PASS / RISK | multiplayer = shared village on the game's own server (visit, help, preset chat, silo, ranking): `pg_ads` (visit a neighbour), `pg_names_chat`. RISK: Playgama's self-check item 10 mentions "not built on the Bridge"; this multiplayer is the game's own backend, not a Bridge module. Declare it and explain (README "Upload"). |
| 1.2.1 no registration needed | PASS | no sign-in form; Play → guest game: `pg_smoke` (3 devices + 2D), `pg_real_bridge`, `pg_oldserver` |
| 1.2.2 no forced / automatic sign-in prompt | PASS | nothing to sign in to; guest account created silently |
| 1.2.3 sign-in failure never blocks | PASS | failure → re-login / new guest / offline: `pg_offline`, `pg_oldserver` (register limit → offline) |
| 1.2.4 no third-party analytics | PASS (static) | `pg-scan` tokens; requests only to archive + API: all suites `network_violations: 0` |
| 1.2.5 no external resources | PASS / RISK | all code, fonts, audio, icons, Bridge SDK inside the zip (`pg-scan`, `pg_smoke` request log). The only outside host is the game's own API server (`lam-nong-online.onrender.com`), needed for multiplayer; `isExternalCallsSupported === false` → never contacted (`pg_offline` B). RISK: moderators may still object to any external call. |
| 1.2.6 external links only if allowed | PASS (static) | no `<a href>` / `window.open` in the package (`pg-scan`); so `isExternalLinksAllowed` is never needed |
| 1.3.1 size < 300 MB | PASS | ~2 MB zip, ~3 MB unpacked (`pg-scan`) |
| 1.3.2 index.html at root, Latin names | PASS | `build-portal.sh` + `pg-scan` |
| 1.3.3 memory < 2 GB at start | NOT VERIFIED | not measured (three.js scene with ~10 draw calls; expected far below) |
| 1.4.1–1.4.6 mobile: full screen, gestures | PASS (Chromium emulation) | phone portrait + landscape touch: Play, panels, plots by real taps; no scrolling (`pg_smoke`) |
| 1.4.7 no keyboard/mouse hints on mobile | PASS | `pg_smoke` phone: title, game, every panel, privacy dialog scanned for WASD/arrow keys/keyboard/mouse/click/Shift/Esc |
| 1.5.1 desktop fully controllable | PASS | mouse: Play, plots, panels, visit/return (`pg_smoke`, `pg_ads`); keyboard WASD/arrows/Shift unchanged |
| 1.5.2 no Esc | PASS | Esc swallowed in capture phase, website's Esc handler removed, "Esc" not in visible text (`pg_smoke`, `pg-scan`) |
| 1.5.3 no touch controls on desktop | PASS | joystick hidden by `device.type` (`pg_smoke` desktop) |
| 1.5.4 controls by device type, not width | PASS | `html.pg-touch/pg-desktop` from `device.type`; phone landscape 844 px wide still touch (`pg_smoke`) |
| 1.6.x display, no scrolling / overlap | PASS (Chromium, 4 sizes) | 1280×720, 390×844, 844×390, scroll check; side panel no longer covers the visit bar (`pg_ads`). NOT VERIFIED: square window, very small phones |
| 1.7.1–1.7.2 no crashes, 0 errors | PASS | 0 page errors / console errors in all suites (see note on `pg_offline`) |
| 1.7.3 browsers | NOT VERIFIED | only Chromium here; Firefox, Safari/iOS, Edge, Opera, Android devices not tested |
| 1.8 video | N/A | no video |

## 2. Advertising

| Req | Verdict | Evidence |
|---|---|---|
| 2.1 only Bridge ads | PASS (static) | AdSense / other SDKs removed (`pg-scan`) |
| 2.1 interstitial at logical pauses only | PASS | level up, every 3rd sale, back home from a neighbour; none during 15 s of plain play (`pg_ads` 1–2) |
| 2.1 pause game + sound during ads | PASS | `pg_ads` 2 (3D loop stopped, AudioContext suspended while `opened`, resumed after `closed`) |
| 2.1 ad failure: game continues | PASS | `pg_ads` 4 |
| Required step 7: no own cooldown | PASS | website's 60 s / 3 min rules removed; second break 10 s later calls the Bridge again (`pg_ads` 3) |
| 2.2 rewarded | PASS (adapter) / N/A (game) | no rewarded offer in the game (no "Watch ad" button, `pg_ads` 6); adapter grants only on complete (`pg_ads` 5) |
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
| 4.1.12 chat + nicknames filtered | PASS | free chat disabled, 8 preset phrases; non-guest names masked; `pg_names_chat` (unsafe website name + free text never visible: panels, 3D labels, Vietnamese UI); name lists checked by `test/guest.test.js` |
| 4.2 rights | PASS (licences) | Bridge LGPL (unmodified, licence shipped), three.js MIT, Baloo 2 OFL, Lucide ISC, audio CC0 / CC BY 4.0 with attribution in `CREDITS.txt` and in-game credits |
| 4.3.1 generative AI | RISK | game code is AI-assisted; visuals are procedural three.js geometry (no generated images) |
| 4.3.2 no emoji as icons | PASS | every visible emoji replaced by SVG (Lucide + 3 own crop icons): `pg_smoke` (title, game, all panels, privacy, 2D), `pg_lang` (12 languages), placeholder-icon check |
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

## Not verified / open risks (summary)
1. Real Playgama platform (ads, pause events, cloud storage, CSP/iframe rules, whether calls to our API host are
   allowed) – needs the cabinet sandbox.
2. The live server (`onrender.com`) was never contacted; online behaviour was tested against this branch's server and
   against the base commit's server code (`pg_oldserver`).
3. Browsers other than Chromium; real devices.
4. Render Free sleeps (≈1 min wake-up) and can be suspended when free hours run out: the build degrades to a waiting
   message and offline mode, but multiplayer is then unavailable.
5. Multiplayer is the game's own server, not a Bridge module; external calls – moderator judgement.
6. Translation quality of the new strings; AI-assistance judgement (4.3.1).
7. Guests accumulate accounts on the server (`MAX_PLAYERS` 5000); no pruning implemented.
