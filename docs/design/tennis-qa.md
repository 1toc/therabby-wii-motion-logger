# Therabby Tennis — visual and interaction verification

Checked 2026-12-06 against [the generated primary concept](tennis-concept.png), native **1536×1024**, plus **390×844** mobile. The concept and the latest screenshots were opened together through `view_image`. Browser/IAB was unavailable or unusable in this environment, so screenshots and interactions used headless Microsoft Edge through Playwright. The final real-Hub smoke check used the running app at `http://127.0.0.1:8768/tennis/` without mocking its connection.

Screenshot outputs are temporary, outside the repository: `C:/TEMP/therabby-tennis-desktop.png`, `therabby-tennis-mobile.png`, `therabby-tennis-playing.png`, and `therabby-tennis-live-menu.png`. The persistent design reference is `docs/design/tennis-concept.png`.

## Fidelity ledger

| Comparison | Concept evidence | Render evidence and resolution |
| --- | --- | --- |
| Copy and actions | THERABBY TENNIS, テニス, auto-movement instruction, 実機で遊ぶ / デモで試す | Same copy, action order and bottom instruction. Above-the-fold copy diff: no accidental new marketing copy. LIVE/source and actionable loading/error messages are intentional status additions. During play, pause/save and timing cues replace the menu. |
| Main composition | Wordmark left, centered white scoreboard, gear right, left white start card | Same anchors. Card starts at x28/y174 on native desktop, roughly matching the reference. The menu disappears during the match, protecting the playfield. Mobile stacks the scoreboard and start card and keeps both actions within the viewport. |
| Typography | Heavy navy wordmark and score, large Japanese heading, teal action text | Native font stack uses Segoe UI / Yu Gothic UI / Meiryo. Desktop wordmark32, score30, primary controls24; no unreadable image-generated UI text is baked into the scene. Font glyphs and small copy wrapping intentionally follow the installed fonts. |
| Palette, surfaces and spacing | Mint court, white rounded panels, teal primary action, navy text | Corrected the initially overly bright ground and weak backdrop. Final court uses unlit mint materials, white lines, navy text, teal controls, 24px panel corners. Menu padding and button widths preserve the reference hierarchy. |
| Art and depth | Cartoon near player in navy, far player in coral, green park, net and yellow ball | Generated atlas preserves those colors and views. Fixed transparent sprite anchors, shared pose scale, backdrop lawn crop and aspect ratio. Three.js court/net/ball are interactive geometry. Broader court view, flatter ground shading, simpler shadows, repeated park backdrop and idle menu pose are intentional runtime adaptations; this is not a pixel-identical baked illustration. |
| Responsive behavior | Primary concept is desktop landscape | Checked 390×844: no horizontal overflow, reachable start controls, legible status/cue, and a portrait camera. The start card covers some of the scene until play begins. This is intentional, since the menu is the task at that point. |

The implementation was checked for fidelity to the concept's copy, hierarchy, palette and composition. The listed runtime adaptations remain explicit. There are no known unintended copy changes or blocked core controls. The concept's detailed painted lighting and close cinematic camera are not claimed as reproduced exactly.

## Functional evidence

- `npm run build`: passed; local art, no CDN. Vite reports the existing shared Three.js chunk above its 500kB advisory threshold.
- `npm test`: **66 passed**, including tennis input, timing, scoring, pauses, source restrictions, settings and CSV/metadata validation.
- `npm run test:ui`: **12 passed**, including existing Logger, target and balance games. After the final connection-control refinement, the three tennis UI tests were rerun and passed.
- LIVE-format test input: timed swing hits once; Space cannot create a LIVE hit; silent data pauses; same-controller reconnect is available while paused; manual resume and correlated result CSV work.
- Other active recordings disable match start and connection changes. No unrelated recording is stopped.
- Real test Hub: demo Space produces raw simulated acceleration, then a hit marker and source-tagged `swing-tennis` summary. A no-swing game ends at COM 4–0 and saves.
- Final app smoke: `/tennis/` returned200, title correct, `LIVE · 受信中`, start enabled, no browser errors. Restored the previous remote `00191d5a71a5`; observed196 valid accelerometer frames over2 seconds, with no stale flag. The prior balance CSV/JSON remain on disk and its end timestamp is present.

The live smoke check establishes reception and screen readiness. Actual swing comfort, thresholds across physical controllers, and measurement accuracy still require physical playtesting. No live match was started by the automated smoke check.

## Assets and implementation choices

Built-in Image Gen produced the concept, full transparent 3×2 player atlas, and park background. Production raster files are `apps/motion-logger/public/tennis/players.png` and `park.png`. UV bounds and foot anchors are in `apps/tennis/atlas.ts`; the raster is not cut into inconsistent independent frames.

Intentional code-drawn game art: court surface/markings, net/posts, ball/seams and contact shadows. These stay native Three.js geometry so their position agrees with gameplay. Players are 2D poses on that 3D court (**2.5D**), rather than animated skeletal meshes. Gameplay uses scripted bounce arcs and acceleration-derived swing timing, rather than measured racket/ball collisions. See [the design specification](tennis-design.md) and [operation guide](../TENNIS.md).
