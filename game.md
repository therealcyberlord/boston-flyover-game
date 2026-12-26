# game.md

Browser/game runtime (`src/`, `index.html`, `style.css`, `test/`). Read root `AGENTS.md` first.

Flow: input (`main.js`) -> `flight.js` -> camera/rings/HUD -> `render.js` + `shaders.js`; audio `sound.js`; wake `wake.js`.

## Modules
- `main.js`: keys/pointer/touch input, camera/menu, rings/score/timer, notes, `localStorage` `flyover-*`, loading, music element playback/routing. Browser-only.
- `flight.js`: pure movement/steering/speed/skim/crash/respawn; no DOM/WebGL.
- `render.js`: `loadCity(canvas, onProgress, light)` loads manifest/tiles/photos/sky/water/trees/trims/streets/traffic/boats; WebGL2 drawing, shadows, haze, water, night lighting, `heightAt()`. Browser-only.
- `shaders.js`: GLSL ES 3.00 shaders (walls/windows, water, trees, haze, shadows, film curve, night).
- `models.js`: procedural meshes (seaplane, propeller, rings, cars, people, boats, trains).
- `sound.js`: Web Audio effects only (engine, wind, water/splash). Music control lives in `main.js`.
- `wake.js`: foam/spray data + math. `smooth.js`: `newSmooth()` adaptive resolution from frame times.
- `landmarks.js`: ten ring definitions (name, year, x/y, fact). `math.js`: matrix/vector helpers + seeded `random(n)`.
- `people.js`, `traffic.js`, `trains.js`, `boats.js`: clock/route-derived placement near the plane, no per-agent simulation; pure.
- `lamps.js`: street lamp placement from street geometry (rows as in `data/streets.bin`); pure.
- `test/*.test.js`: Node tests for flight, models, smooth, lamps, people, traffic, trains.

## Notes
- No build/transpile; `index.html` loads `src/main.js` directly.
- Metres, x east, y north, z up; origin at tile `H_4` centre. Tiles 1524 m; cols `F`–`K` west->east, rows `2`–`6` north->south. Formats in `tools/` exporter headers (see `tools.md`).
- Cheap frames: no per-frame allocations, cache uniforms/geometry, 60 Hz rhythm on faster displays, adaptive resolution, near-plane drawing.
- Ring scoring: `CATCH` 42 m; ring height from nearby roofs. Don't change ring-area collision buildings/heights casually or regenerate `data/` for source-only changes.
- Visual/render/input/sound changes need a browser check; Node tests don't cover WebGL/DOM.
