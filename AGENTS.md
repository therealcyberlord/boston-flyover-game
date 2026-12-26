# AGENTS.md

Main branch only. Human docs: `README.md`; release notes: `CHANGELOG.md`.

Read on demand:
- `src/`, `index.html`, `style.css` work -> `game.md`
- `tools/`, `data/` work -> `tools.md`

## Run and test
- `npm start` -> http://localhost:8770 (`python3 -m http.server 8770`)
- `npm test` -> `node --test` (`test/*.test.js`; one file: `node --test test/flight.test.js`)
- No build, lint, or typecheck; runtime is dependency-free ESM JS + WebGL2 + CSS.

## Layout
- `src/` game runtime; `data/` prebuilt assets (never hand-edit); `tools/` offline pipeline (needs external `$SCENE`); `test/` Node tests; `index.html` + `style.css` UI.

## Always
- No npm deps, bundlers, frameworks, TypeScript, or CDN scripts.
- Keep pure logic DOM/WebGL-free for `npm test`; test logic changes, browser-check UI/render/sound changes.
- 60 fps target: near-plane detail, no per-frame allocations, keep adaptive resolution working.
- Race-area invariant: ring-area buildings and crash heights stay unchanged (old times stay valid); static export extras stay outside the ring box.
- Public repo: never commit `.env`, keys, or personal data; avoid large binaries and history rewrites; keep credits in `README.md` + `index.html`.
- Style: 2-space indent, single quotes, semicolons, why-comments. Commits: Conventional Commits, lowercase imperative, no scope or trailing period.
