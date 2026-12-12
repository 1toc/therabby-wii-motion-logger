# Therabby Tennis — design specification

Reference: `tennis-concept.png`, generated with built-in Image Gen. Full primary screen 1536×1024. Original art, no Nintendo assets. Accepted implementation direction: bright sunny mint court, navy typography, teal primary action, compact white scoreboard, left start panel, bottom instruction strip. During play the start panel disappears.

Tokens: navy #102b4b, teal #009c95, mint court #66cbb6, white #ffffff, muted #52667a. Font: Segoe UI / Yu Gothic UI / Meiryo sans-serif. Wordmark 30px bold; scoreboard 30px bold; menu heading 42px; primary controls 24px bold; body 20px. Panel radius 24px, button radius 16px, scoreboard 32px. Main frame fills viewport; no application dashboard toolbar.

Initial visible copy: THERABBY TENNIS / YOU 0 : 0 COM / テニス / 移動は自動。ボールに合わせて振ろう。 / 実機で遊ぶ / デモで試す / デモはスペースキーでスイング / ボールに合わせてリモコンを振る. Settings are behind a gear button. LIVE/DEMO and connection/recording failures must remain legible and truthful.

Intentional renderer adaptations: the interactive court, ball, markings, net and shadows are Three.js geometry rather than a baked screenshot. Players use Image Gen sprite-sheet poses in the 3D court instead of skeletal 3D meshes, preserving the art direction with a fixed camera. This is a 2.5D presentation. Ball arcs are scripted gameplay trajectories, so no general-purpose physics engine is required.

Assets: `public/tennis/players.png` (six transparent character poses), `public/tennis/park.png` (park backdrop). Generated with the built-in tool. Prompt set: full primary tennis UI; transparent 3×2 male rear/female front idle-strike-follow-through atlas; clear-sky faceted summer park without court/UI. Assets stay inside the workspace. Normalize sprite anchoring in UV metadata without altering the raster.

Verification: use Playwright/Edge because Browser/IAB is unavailable/reliably unusable in this workspace. Inspect the reference and rendered screenshots through view_image, including desktop 1536×1024 and mobile 390×844. Record copy, layout, typography, palette and art/spacing comparisons in a fidelity ledger before handoff.
