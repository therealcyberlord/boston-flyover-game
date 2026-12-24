"""Parked cars, read out of the aerial photos, into data/cars.bin. Run after export_city.py:
  Blender -b boston_park.blend --python-exit-code 1 -P tools/export_cars.py -- <project folder>

12 bytes per car: x y uint16 (value * 0.15 - 3810) | z uint16 (value * 0.01 - 10) | heading (value * pi / 256) r g b | size (0 car, 1 van) 0
Sorted by 190.5 m map cells.
"""
import bpy, sys, os, json, math, time
from concurrent.futures import ThreadPoolExecutor
import numpy as np
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import outskirts as O

DATA = os.path.join(sys.argv[sys.argv.index('--') + 1], 'data')
CUT = 0.12                                    # score below this is not a car
WEAK = 0.075                                  # unless, off the streets, it stands beside a car already found
SOUTH = 0.7                                   # the finder locks on to the shadow, which falls north
T = 1524.003; M = T / 5000                    # tile size, metres per photo pixel
X0 = Y0 = -2 * T - T / 2                      # south-west corner of tile F_6: origin of the mosaic's pixels
WIDTH = {'residential': 8, 'unclassified': 8, 'tertiary': 12, 'secondary': 14}   # as in outskirts.py
HAND = [(540, 2900, 790, 3060), (760, 2700, 1130, 3010), (3007, 1870, 3085, 1965)]   # auto terminal, East Boston dealer lot
PAINTS = np.array([(228, 228, 228), (172, 174, 177), (105, 108, 112), (35, 35, 38), (150, 40, 38), (45, 70, 125)])
W, PAD, CORE, TURNS = 1024, 64, 896, 12       # finder window, its margin and middle part (pixels), angles tried
t0 = time.time()

# ---------------- where cars can be: 1 m cells, 1 street, 2 hand-made area, 3 car park ----------------
area = np.zeros((10000, 10000), np.uint8)     # [y, x] from X0, Y0
def cells(lo, hi):
    """Slices and cell centres of the box lo..hi."""
    a, b = (np.floor(np.subtract(v, (X0, Y0))).astype(int).clip(0, 9999) for v in (lo, hi))
    x, y = np.meshgrid(np.arange(a[0], b[0] + 1) + X0 + 0.5, np.arange(a[1], b[1] + 1) + Y0 + 0.5)
    return (slice(a[1], b[1] + 1), slice(a[0], b[0] + 1)), np.stack([x, y], -1)

for tags, line in O.rest_ways(O.osm('rest'), [('highway', WIDTH)]):
    if 'bridge' in tags or 'tunnel' in tags: continue
    reach = WIDTH[tags['highway']] / 2 + 1.5
    for a, b in zip(line, line[1:]):
        s, p = cells(np.minimum(a, b) - reach, np.maximum(a, b) + reach)
        d = b - a; k = ((p - a) @ d / max(d @ d, 1e-9)).clip(0, 1)
        area[s][np.linalg.norm(p - a - k[..., None] * d, axis=-1) <= reach] = 1
for x0, y0, x1, y1 in HAND: area[cells((x0, y0), (x1 - 1, y1 - 1))[0]] = 2
for e in json.load(open(f'{O.SCENE}/mapdata/more/parking.json'))['elements']:
    if e.get('tags', {}).get('parking') in ('multi-storey', 'underground', 'rooftop') or len(e.get('geometry', ())) < 4: continue
    ring = O.scene_xy(e['geometry']); s, p = cells(ring.min(0), ring.max(0))
    area[s][O.inside(p.reshape(-1, 2), ring).reshape(p.shape[:2])] = 3
area[cells((O.BOX[0] - 5, O.BOX[1] - 5), (O.BOX[2] + 5, O.BOX[3] + 5))[0]] = 0
s, p = cells(np.min(O.AIRPORT, 0), np.max(O.AIRPORT, 0))
area[s][O.inside(p.reshape(-1, 2), O.AIRPORT).reshape(p.shape[:2]) & (area[s] < 3)] = 0

for x0, y0, x1, y1, n, turn, *long in json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'spots.json')))['trailers']:
    u = np.array([math.cos(math.radians(turn)), math.sin(math.radians(turn))])
    for q in np.linspace((x0, y0), (x1, y1), n):               # not where a truck or trailer (2.6 m wide, 14 m unless told) stands
        s, p = cells(q - 10, q + 10)
        area[s][(np.abs((p - q) @ u) < (long or [14])[0] / 2 + 1) & (np.abs((p - q) @ (-u[1], u[0])) < 2.2)] = 0

# ---------------- what a car must not be on: the finished buildings, water ----------------
manifest = json.load(open(DATA + '/manifest.json'))
soups = {}
for t, entry in manifest['tiles'].items():
    raw = open(f'{DATA}/tiles/{t}.bin', 'rb').read()
    for c in entry['chunks']:
        q = np.frombuffer(raw, np.uint16, c['nv'] * 6, c['v']).reshape(-1, 6)[:, :3]
        co = np.array(c['lo']) + q / 65535 * np.array(c['span'])
        soups.setdefault(t, []).append((co, np.frombuffer(raw, np.uint16, c['ni'], c['i']).reshape(-1, 3).astype(int), None, [0]))
built = O.occupancy(soups, 2, 1)
ground = O.Ground({o.name.split('_', 1)[1]: o for o in bpy.data.objects if o.name.startswith('Terrain_')})

# ---------------- the finder: a car is a 4.3 x 1.7 m patch that stands out from the pavement around it ----------------
def kernel(th):
    y, x = np.mgrid[-20:21, -20:21] * M; u = x * np.cos(th) + y * np.sin(th); v = -x * np.sin(th) + y * np.cos(th)
    box = lambda l, w: np.clip((l / 2 - abs(u)) / M + .5, 0, 1) * np.clip((w / 2 - abs(v)) / M + .5, 0, 1)
    a, side, end = box(4.3, 1.7), box(4.0, 3.0) - box(4.0, 2.1), box(6.0, 1.6) - box(4.9, 1.6)
    return (a / a.sum() - .65 * side / side.sum() - .35 * end / end.sum()).astype(np.float32)
KERNELS = [np.conj(np.fft.rfft2(np.roll(np.pad(kernel(np.pi * i / TURNS), (0, W - 41)), (-20, -20), (0, 1)))) for i in range(TURNS)]

photos = {}
def photo(c, r):
    """Tile column c (0 = F), row r (0 = row 6, southmost), rows south to north, or None."""
    if (c, r) not in photos:
        t = f"{'FGHIJK'[c]}_{6 - r}"; path = f'{O.SCENE}/bpda/x/BOS_{t}_Orthophoto_2023/BOS_{t}_Orthophoto_2023.jpg'
        photos[c, r] = None
        if os.path.exists(path):
            img = bpy.data.images.load(path); a = np.empty(5000 * 5000 * 4, np.float32); img.pixels.foreach_get(a); bpy.data.images.remove(img)
            photos[c, r] = (a.reshape(5000, 5000, 4)[:, :, :3] * 255 + 0.5).astype(np.uint8)
    return photos[c, r]

def window(i, j):
    x0, y0 = i * CORE - PAD, j * CORE - PAD; out = np.zeros((W, W, 3), np.uint8)
    for c in range(max(x0 // 5000, 0), min((x0 + W - 1) // 5000, 5) + 1):
        for r in range(max(y0 // 5000, 0), min((y0 + W - 1) // 5000, 4) + 1):
            a = photo(c, r)
            if a is None: continue
            ax, ay, bx, by = max(x0, c * 5000), max(y0, r * 5000), min(x0 + W, c * 5000 + 5000), min(y0 + W, r * 5000 + 5000)
            out[ay - y0:by - y0, ax - x0:bx - x0] = a[ay - r * 5000:by - r * 5000, ax - c * 5000:bx - c * 5000]
    return out

def detect(job):
    """Peaks in the middle of a window: (score, mosaic y, mosaic x, angle)."""
    (i, j), img = job
    a = img.astype(np.float32) / 255; n = W // 8
    med = np.median(a.reshape(n, 8, n, 8, 3).transpose(0, 2, 1, 3, 4).reshape(n, n, 64, 3), axis=2)
    p = np.pad(med, ((3, 3), (3, 3), (0, 0)), 'edge')
    bg = np.median(np.stack([p[y:y + n, x:x + n] for y in range(7) for x in range(7)]), axis=0)
    F = np.fft.rfft2(np.minimum(np.abs(a - bg.repeat(8, 0).repeat(8, 1)).max(2), .35))
    R = np.stack([np.fft.irfft2(F * k, (W, W)) for k in KERNELS])
    best, arg = R.max(0), R.argmax(0)
    loc = np.max([np.roll(best, d, 0) for d in range(-2, 3)], 0); loc = np.max([np.roll(loc, d, 1) for d in range(-2, 3)], 0)
    mid = slice(PAD, PAD + CORE)
    y, x = np.nonzero((best[mid, mid] >= loc[mid, mid]) & (best[mid, mid] > WEAK)); y += PAD; x += PAD
    k = arg[y, x]; l, c, r = (R[(k + d) % TURNS, y, x] for d in (-1, 0, 1))
    th = (k + np.clip((l - r) / 2 / np.minimum(l - 2 * c + r, -1e-9), -.5, .5)) * np.pi / TURNS     # between the angles tried
    return np.column_stack([c, y + j * CORE - PAD - SOUTH / M, x + i * CORE - PAD, th])

# ---------------- run it, tile by tile ----------------
taken = np.zeros((25000, 30000), bool)        # mosaic pixels under a car already kept
U, V = (g.ravel() for g in np.meshgrid(np.arange(-2.1, 2.11, .3), np.arange(-.8, .81, .3)))
RU, RV = (g.ravel() for g in np.meshgrid(np.arange(-.9, .91, .3), np.arange(-.6, .61, .3)))     # the roof
def spots(x, y, th, u, v):
    """Mosaic pixels of points u along and v across a car."""
    return (np.round(y + (u * math.sin(th) + v * math.cos(th)) / M).astype(int),
            np.round(x + (u * math.cos(th) - v * math.sin(th)) / M).astype(int))

windows = {}
for j in range(math.ceil(25000 / CORE)):
    for i in range(math.ceil(30000 / CORE)):
        s = cells((X0 + i * CORE * M, Y0 + j * CORE * M), (X0 + (i + 1) * CORE * M, Y0 + (j + 1) * CORE * M))[0]
        c, r = int((i + .5) * CORE // 5000), int((j + .5) * CORE // 5000)
        if area[s].any() and c < 6 and r < 5: windows.setdefault((c, r), []).append((i, j))
cars, kinds, near = [], [], {}                # near: 8 m cells of (x, y, heading)

def beside(wx, wy, th):
    """Is a car of nearly the same heading beside this spot?"""
    i, j = int(wx // 8), int(wy // 8)
    for x, y, a in (c for di in (-1, 0, 1) for dj in (-1, 0, 1) for c in near.get((i + di, j + dj), ())):
        if abs((th - a + math.pi / 2) % math.pi - math.pi / 2) > math.radians(12): continue
        along, side = abs((wx - x) * math.cos(a) + (wy - y) * math.sin(a)), abs((wy - y) * math.cos(a) - (wx - x) * math.sin(a))
        if 2.2 <= side <= 3.6 and along < 1.5: return True     # no in-line rule: it grew chains along kerbs and painted lines
    return False

def accept(peak, tile):
    """Keep this peak if a car can be there."""
    score, y, x, th = peak
    wx, wy = X0 + (x + .5) * M, Y0 + (y + .5) * M
    kind = area[int(wy - Y0), int(wx - X0)] if X0 <= wx < X0 + 10000 and Y0 <= wy < Y0 + 10000 else 0
    if not kind or score <= CUT and not (kind > 1 and beside(wx, wy, th)): return False
    Y, X = spots(x, y, th, U, V)
    if Y.min() < 0 or X.min() < 0 or Y.max() >= 25000 or X.max() >= 30000 or taken[Y, X].mean() > .06: return False
    if O.on(built, np.array([(wx + d * math.cos(th), wy + d * math.sin(th)) for d in (-1.8, 0, 1.8)]), 2).any(): return False
    z = ground.z(wx, wy, tile)
    if z is None: return False
    roof = [photo(px // 5000, py // 5000)[py % 5000, px % 5000] for py, px in zip(*(a.tolist() for a in spots(x, y, th, RU, RV)))
            if photo(px // 5000, py // 5000) is not None]
    if not roof: return False
    colour = np.percentile(roof, 75, axis=0)             # the upper quarter: paint, not the windows
    paint = PAINTS[((PAINTS - colour) ** 2).sum(1).argmin()]
    taken[Y, X] = True
    cars.append((wx, wy, z, th, *np.round((colour + paint) / 2))); kinds.append(kind)
    near.setdefault((int(wx // 8), int(wy // 8)), []).append((wx, wy, th))
    return True

with ThreadPoolExecutor(os.cpu_count()) as pool:
    for (c, r), todo in sorted(windows.items()):
        peaks = np.concatenate(list(pool.map(detect, [(w, window(*w)) for w in todo])))
        peaks = peaks[np.lexsort((peaks[:, 2], peaks[:, 1], -peaks[:, 0]))].tolist()
        tile, before = f"{'FGHIJK'[c]}_{6 - r}", len(cars)
        for p in peaks:
            if p[0] > CUT: accept(p, tile)
        weak, n = [p for p in peaks if p[0] <= CUT], -1
        while n != len(cars):                  # rows grow car by car
            n = len(cars); weak = [p for p in weak if not accept(p, tile)]
        print(f"{tile}: {len(cars) - before} cars ({time.time() - t0:.0f}s)", flush=True)
        for key in [k for k in photos if k[1] < r - 1]: del photos[key]

# ---------------- write ----------------
cars = np.array(cars)
q = np.round((cars[:, :2] - (-3810)) / 0.15).astype(np.uint16)
order = np.lexsort((q[:, 0] // 1270, q[:, 1] // 1270))   # 1270 steps = 190.5 m
out = np.zeros(len(cars), [('at', '<u2', 3), ('look', 'u1', 4), ('size', 'u1', 2)])
out['at'] = np.column_stack([q, np.round((cars[:, 2] + 10) / 0.01)])[order]
out['look'] = np.column_stack([np.round(cars[:, 3] / math.pi * 256) % 256, cars[:, 4:]])[order]
out['size'][:, 0] = np.random.default_rng(5).random(len(cars)) > 0.7
open(DATA + '/cars.bin', 'wb').write(out.tobytes())
n = np.bincount(kinds, minlength=4)
print(f'CARS_OK {len(cars)} cars (streets {n[1]}, car parks {n[3]}, hand areas {n[2]}), {out.nbytes / 1e3:.0f} kB ({time.time() - t0:.0f}s)')
