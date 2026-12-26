# Boston Flyover

Fly a seaplane over a 3D model of downtown Boston and pass through ten rings, one above each landmark.
It runs in the browser. [What changed in each version](CHANGELOG.md)

![The welcome screen: a seaplane flying over downtown Boston, with golden rings above the landmarks](docs/welcome.jpg)

## How to play

Press **Fly** and you take over the plane on the welcome screen, starting over Boston Common.
Visit the ten rings in any order, or just wander.
Each ring tells you about its landmark, and your best time for all ten is saved in your browser.

## Controls

| Keyboard | Does |
| --- | --- |
| W / S or up / down | climb, dive |
| A / D or left / right | turn |
| Space, Shift | fast, slow |
| Drag with the mouse | look around |
| Esc | pause |
| C, M, R | pilot's view, sound, start over |

On a phone or tablet, steer with the left stick, hold **Fast** or **Slow**, and drag to look around.
The buttons at the top start over, turn sound on or off, change the view and pause.

**Settings**, on the first screen and when paused, can turn day into night, or hide the rings so you can just wander.

## Run it

You need Python 3 and npm. There is nothing to install for the game itself.

```bash
npm start
```

Open http://localhost:8770 in a current Chrome, Edge, Firefox or Safari.
It loads about 140 MB at first, then sharper ground photos as you fly.
While it runs, another device on the same Wi-Fi can open `http://<this computer's address>:8770`.

## Tests

```bash
npm test
```

## For developers

```mermaid
flowchart TD
  subgraph build["Building the city, done once"]
    A["Boston 3D model, aerial photos, OpenStreetMap"] --> B["Blender scene"]
    B --> C["tools/ export"]
    C --> D["data/"]
  end
  subgraph frame["Every frame"]
    E["Keys or touch"] --> F["flight.js: move the plane"]
    F --> G["main.js: camera and rings"]
    G --> H["render.js: draw"]
    G --> J["sound.js"]
    H --> I["Screen"]
  end
  D --> H
```

### Decisions

- **Plain JavaScript and WebGL2, no libraries, no build step.** There is nothing to install, and any static web host can serve this folder.
- **Open data for the city.** Boston's public 3D model and aerial photos, plus OpenStreetMap, may be reused with credit.
- **Small ground photos first, sharp ones only near the plane.** The first load is about 140 MB, two thirds of it buildings. The four tiles nearest you then get photos about twice as sharp.
- **Ready-made graphics-chip photos where the chip can read them.** Unpacking a normal photo froze the picture. With ASTC files (others get WebP), the longest freeze in a simulated iPad fell from 0.72 s to 0.09 s (0.07 s with no sharp photos at all).
- **A steady 60 frames a second.** On 120 Hz screens the game draws every second refresh, because an even rhythm looks smoother than a faster, uneven one. When it cannot keep up it lowers its resolution, and raises it again where there is room. A switch in the settings lifts the cap for faster screens.
- **New solid things only outside the ring area.** Docks, tanks, parked trains and boats fill the outer areas. What was added between the rings, such as cars, people, monuments and cornices, a plane cannot hit. Buildings and crash heights there stay as they were, so old race times still count.
- **People, cars, trains and boats follow the clock.** Where someone walks or drives is worked out from the time and a route, and only near the plane. Nobody is simulated: all lights share one 48-second cycle, so the queues are worked out once, when the game loads. A plane cannot hit them.
- **Cars are read from the aerial photos.** A small network learned what a car looks like from 350 cars marked by hand. They are drawn only near the plane and sink into the photo, which shows them too, farther away.
- **Streets drawn from map lines, not from the photo.** The photo has its own shadows, burnt in nearly black. So the game draws the streets from above into a small picture that follows the plane, and the ground looks up road, sidewalk and paint there. That costs a few texture reads and no extra 3D shapes.
- **Building detail is painted on, trim is real.** Window frames, sills, bricks and doors are worked out per pixel, and only near the plane. Cornices, chimneys and roof boxes are real shapes, but only within 1 km and between the rings. You cannot crash into them, so old race times still count.
- **Night is the same city with other light.** No map lists the street lamps, so the game sets one every 27 m along the streets, and draws their light once, from above, into a picture of the whole city. The ground, walls, trees and cars look their light up there, and the water its reflections, so some 25,000 lamps cost little. Moon shadows are left out: nobody sees them between the lamps. The finished picture is sharpened once, because small lights look soft when the resolution goes down, and bright lights get their glare in the same step. Rooms behind the glass are worked out from the angle you look in at, not built. Glass towers find their neighbours in the picture of the lamps, which also holds heights, so what they mirror is a soft shape and not a true image.
- **Trees are mostly solid.** Each crown is a round body with leaves painted on, and only its ragged edge is see-through. Many see-through layers looked a little better close up but cost two to three times as much to draw.
- **Sound effects made in code.** No files or licences to manage, and engine, wind and water follow your flying.
- **Flight has no drawing or browser code.** It can be tested alone, and so can the resolution control and the places of people, cars, trains and street lamps. The tests cover those, and that the cars and boats are whole shapes. What is drawn has to be checked in a browser.

### Other files

| File | Job |
| --- | --- |
| `src/shaders.js` | the look: walls, water, trees, haze, film colours |
| `src/wake.js` | foam and spray when the plane skims the water |
| `src/models.js` | the seaplane, rings, cars, people, boats and trains |
| `src/people.js` | where people walk |
| `src/traffic.js` | where cars drive |
| `src/lamps.js` | where street lamps stand |
| `src/trains.js` | where the T runs |
| `src/boats.js` | where boats go on the Charles |
| `src/landmarks.js` | the ten places |
| `src/math.js` | small matrix helpers |
| `data/cars.bin` | 96,000 parked cars, 12 bytes each |
| `data/boats.json` | the boats in the marinas: x, y, direction, length, the same list as in `tools/spots.json` |
| `data/traffic.bin` | the routes of the moving cars |
| `data/trim-*.bin` | cornices, chimneys, roof boxes, monuments and the roads on bridges, made by `tools/detail_buildings.js` |
| `tools/monuments.js` | the monuments on Boston Common, used by `tools/detail_buildings.js` |
| `tools/garages.json`, `tools/bridges.json` | outlines of parking garages, so they are drawn as open decks, and the roads on bridges |
| `data/photos/` | small ground photos, sky and water mask |
| `data/sharp/` | sharp ground photos, 3072 px: `.ktx` for chips that read ASTC, `.webp` for the rest |
| `tools/outskirts.py` | the extra detail outside the ring area, used by `export_city.py` |
| `tools/plant_islands.js` | trees for the islands off the Hatch Shell: run it once after every `export_city.py` |
| `tools/scanned.py` | ground, roof heights, missing buildings, raised roads and trees from a 2021 laser scan |
| `tools/trucks.json` | trucks, trailers, buses and containers, found on the photos and checked by eye |
| `tools/car_finder.py` | finds cars in the photos, used by `export_cars.py`; it learned from the cars marked in `tools/cars.json` |
| `tools/spots.json` | trains, trucks, boats, jets and some containers, outlines of fields that must stay free of trees, and corrections to the scan: read off the photos by eye, but most boats in the marinas are made up |

## Exporting the city again

Only needed if the Blender scene changes. Run the cars after the city, because no car may stand in a building. `$SCENE` is the folder with `city/boston_park.blend`, `bpda/` and `mapdata/`.
That folder is not in this repo. The photo steps use `sips`, so they need a Mac.
The export also reads `$SCENE/mapdata/scan.npz`; `python3 tools/read_scan.py $SCENE` makes it from the public laser scan.

```bash
blender -b $SCENE/city/boston_park.blend --python-exit-code 1 -P tools/export_city.py -- "$PWD"
blender -b $SCENE/city/boston_park.blend --python-exit-code 1 -P tools/export_cars.py -- "$PWD"
blender -b $SCENE/city/boston_park.blend --python-exit-code 1 -P tools/export_sky.py -- "$PWD"
blender -b --factory-startup --python-exit-code 1 -P tools/export_photos.py -- "$PWD" $SCENE $SCENE/city/boston_park.blend 0 1
blender -b --factory-startup --python-exit-code 1 -P tools/export_photos.py -- "$PWD" $SCENE x merge
```

The streets need only Python and the internet, not the scene. This asks OpenStreetMap for the newest map and writes `data/streets.bin`, `tools/garages.json` and `tools/bridges.json`:

```bash
python3 tools/export_streets.py "$PWD"
```

The moving cars need the same map as a saved file, the answer to the `QUERY` in `export_streets.py`. This writes `data/traffic.bin` and takes the parked cars that stand in a lane out of `data/cars.bin`:

```bash
python3 tools/export_traffic.py "$PWD" answer.json
```

Run this last, after every new export of the city, the cars or the streets. It fits windows to the walls and builds the trim:

```bash
node tools/detail_buildings.js
```

After new sharp photos, remake the `.ktx` files from the `.webp` files. This needs Xcode's TextureConverter.

```bash
sh tools/export_ktx.sh
```

## License

The code is under the [Apache License 2.0](LICENSE): use it, change it, sell it, but keep the credit in [NOTICE](NOTICE).
The map data, the aerial photos, the music and one colour formula are not. They keep the terms of their makers, which [NOTICE](NOTICE) lists file by file.

## Credits

- Music: 'Clear Skies' by Scott Buckley – released under CC-BY 4.0. www.scottbuckley.com.au
- Sound effects: made by the game itself
- Buildings, terrain, aerial photos and street trees: City of Boston 3D model, 2023 orthophotos and tree list (PDDL)
- Ground, roof heights, raised roads and trees outside the ring area: USGS 3D Elevation Program, 2021 lidar (public domain)
- Streets, buildings outside Boston, land outline, park trees, tanks, ships and car parks: © OpenStreetMap contributors (ODbL), https://www.openstreetmap.org/copyright
