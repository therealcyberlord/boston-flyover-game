# Boston Flyover

Fly a seaplane over a 3D model of downtown Boston and pass through ten rings, one above each landmark.
It uses the same city, sun and sky as the Boston fly-over film, drawn live in the browser.

## Play

```bash
npm start
```

Then open http://localhost:8770. It works with a keyboard or a touch screen in a current Chrome, Edge, Firefox or Safari, and loads about 100 MB, then sharper ground photos as you fly.
Tablets and phones get smaller sharp photos and on-screen controls (stick, Slow, Fast, and buttons at the top).
While `npm start` is running, another device on the same Wi-Fi can open `http://<this computer's address>:8770`.

| Key | Does |
| --- | --- |
| W / S or up / down | climb, dive |
| A / D or left / right | turn |
| Space, Shift | fast, slow |
| Drag | look around |
| C, M, R, Esc | pilot's view, sound, start over, pause |

## How it is put together

Plain JavaScript and WebGL2: no libraries, no build step. Any static web host can serve this folder.

| File | Job |
| --- | --- |
| `src/main.js` | keys, camera, rings, numbers on screen |
| `src/flight.js` | how the plane moves and crashes (`npm test` covers this) |
| `src/render.js` | loads the city and draws each frame |
| `src/shaders.js` | the look: walls, water, trees, haze, film colours |
| `src/wake.js` | foam and spray when the plane skims the water |
| `src/sound.js` | engine, wind, water and the other sound effects |
| `src/models.js` | the seaplane and rings |
| `src/landmarks.js` | the ten places and the starting point |
| `src/math.js` | small matrix helpers |
| `data/` | the exported city: small ground photos in `photos/`, sharp ones in `sharp/` |

## Exporting the city again

Only needed if the Blender scene changes. `$SCENE` is the folder with `city/boston_park.blend` and `bpda/`.
That folder is not in this repo.

```bash
blender -b $SCENE/city/boston_park.blend --python-exit-code 1 -P tools/export_city.py -- "$PWD"
blender -b $SCENE/city/boston_park.blend --python-exit-code 1 -P tools/export_sky.py -- "$PWD"
blender -b --factory-startup --python-exit-code 1 -P tools/export_photos.py -- "$PWD" $SCENE $SCENE/city/boston_park.blend 0 1
blender -b --factory-startup --python-exit-code 1 -P tools/export_photos.py -- "$PWD" $SCENE x merge
```

## Credits

- Music: 'Clear Skies' by Scott Buckley – released under CC-BY 4.0. www.scottbuckley.com.au
- Sound effects: made by the game itself
- Buildings, terrain and aerial photos: City of Boston 3D model and 2023 orthophotos (PDDL)
- Cambridge buildings, land outline, park trees: © OpenStreetMap contributors (ODbL), https://www.openstreetmap.org/copyright
