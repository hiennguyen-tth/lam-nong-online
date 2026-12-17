# Music licence verification (playgama build)

The music files were downloaded from GitHub mirrors of OpenGameArt.org (`zuujis-cc0/opengameart-music-3`, `-17`, `-22`,
pinned commits in `tools/portal/playgama/make_audio.py`), because opengameart.org itself cannot be reached from the
build sandbox. A mirror's own CC0 claim is not treated as proof. The licence was checked on each track's **original
OpenGameArt page** (read 2026-12-15 through a web-fetch tool that serves a stored copy of the page; the page text is
paraphrased by that tool):

| OpenGameArt page | What the page says (as read) | Files used |
|---|---|---|
| https://opengameart.org/content/cozy-puzzle-in-game-1 | Author: MintoDog. License: CC0. Files: cozy_puzzle_in-game_1_bpm118.mp3 (5.2 MB), cozy_puzzle_in-game_1_bpm118.ogg (4 MB) | the .ogg (mirror: 4,036,007 bytes, `cozy_puzzle_in-game_1_bpm118_0.ogg`) |
| https://opengameart.org/content/peaceful-theme | Author: pebonius. License: CC0. Attribution not required. File: peaceful-theme.ogg (2.4 MB) | peaceful-theme.ogg (mirror: 2,370,964 bytes) |
| https://opengameart.org/content/quiet-village-collection | Author: Holizna. License: CC0 ("This music is Public Domain CC0"). File: quiet_village.zip (56.9 MB) | Quiet Village 1-4 (.ogg from the zip; the file names themselves say "HoliznaCC0") |
| https://opengameart.org/content/happy-lo-fi-lofi-collection | Author: Holizna. License: CC0 (public domain, "use it freely"). File: happy_lo-fi_lofi_collection.zip (82.1 MB) | Poor, But Happy; Blue Skies; Letting Go Of The Past; Puppy Love; Clouds; Happy, but a little off; New Shoes (.ogg from the zip, named "HoliznaCC0 - ...") |

The mirror's `MANIFEST.tsv` lines for these files (path, size, SHA-256, original OpenGameArt file URL) are kept in
`oga-mirror-*_MANIFEST-excerpt.tsv`; the build records the SHA-256 of every downloaded file in
`tools/portal/playgama/audio/manifest.json`.

Not used because the licence could NOT be confirmed on the original page (page not retrievable, or the licence field
was empty in the stored copy): MintoDog "Cozy Puzzle" title / stage select / in-game 2-3 / jingles, "Feel Good Island
Loop", "Cheerful Christmas Time", "Hot Springs Town", "Snowing Time!!", "Port Town Loop", "Magician Village Loop",
"calm theme", "Happy Ukelele Island Surfing Theme", and other Holizna collections.

**Residual risk (owner):** the byte-identity of the mirror files with the files on opengameart.org could not be checked
(opengameart.org is blocked here). Sizes match the page where the page lists them. Downloading the same files from
opengameart.org on a normal connection and comparing SHA-256 with `manifest.json` closes this.
