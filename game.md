# game.md

Browser/game runtime (`src/`, `index.html`, `style.css`, `test/`). Read root `AGENTS.md` first.

Flow: input (`main.js`) -> `flight.js` -> camera/rings/HUD -> `render.js` + `shaders.js`; audio `sound.js`; wake `wake.js`.

## Modules
- `main.js`: keys/pointer/touch input, camera/menu, rings/score/timer, notes, `localStorage` `flyover-*`, loading, music playback. Browser-only.
- `flight.js`: pure movement/steering/speed/skim/crash/respawn; no DOM/WebGL.
- `render.js`: `loadCity(canvas, onProgress, light)` loads manifest/tiles/photos/sky/water/trees/trims/streets/traffic/boats; WebGL2 drawing, shadows, haze, water, night lighting. Returns `draw`, `heightAt`, `isBuilt`, `isWater`. `light` (touch devices): smaller shadow maps, fewer cars and people. Browser-only.
- `shaders.js`: GLSL ES 3.00 shaders (walls/windows, water, trees, haze, shadows, film curve, night).
- `models.js`: procedural meshes (seaplane, propeller, rings, cars, people, boats, trains).
- `sound.js`: Web Audio effects only (engine, wind, water, splash, crash, ring chime). Music control lives in `main.js`.
- `wake.js`: foam/spray data + math; no DOM/WebGL. `smooth.js`: `newSmooth()` adaptive resolution from frame times; no DOM/WebGL.
- `landmarks.js`: ten ring definitions (name, year, x/y, fact). `math.js`: matrix/vector helpers + seeded `random(n)`.
- `people.js`, `traffic.js`, `trains.js`, `boats.js`: placement worked out from the clock and a route, no per-agent simulation; pure. People and cars only where they can be seen near the plane; all trains and river boats every frame. `CYCLE` in `traffic.js` must equal the one in `tools/export_traffic.py`.
- `lamps.js`: street lamp placement from rows as in `data/streets.bin`; `render.js` passes it the streets, the roads on bridges (`bridges()` in `traffic.js`) and the park paths (`PARK` in `people.js`); pure.
- `test/*.test.js`: Node tests for flight, models, smooth, lamps, people, traffic, trains.

## Notes
- No build/transpile; `index.html` loads `src/main.js` directly.
- Metres, x east, y north, z up; origin at tile `H_4` centre. Tiles 1524 m; cols `F`–`K` west->east, rows `2`–`6` north->south, no `F_2` or `F_3`. Formats in `tools/` exporter headers (see `tools.md`).
- Cheap frames: few and small per-frame allocations (reuse buffers, as `newPeople` and `newTraffic` do), cache uniforms/geometry, 60 Hz rhythm on faster displays unless "Uncapped frame rate" is on, adaptive resolution, near-plane drawing.
- Ring scoring: `CATCH` 42 m; ring height from nearby roofs. Crash heights are read back at load from the city tiles only: trim, monuments, trees, cars, people, trains and moving boats cannot be hit. Don't change ring-area collision buildings/heights casually or regenerate `data/` for source-only changes.
- Visual/render/input/sound changes need a browser check; Node tests don't cover WebGL/DOM.
