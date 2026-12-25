"""Cars, read out of the aerial photos by car_finder.py, into data/cars.bin. Run after export_city.py:
  Blender -b boston_park.blend --python-exit-code 1 -P tools/export_cars.py -- <project folder>

12 bytes per car: x y uint16 (value * 0.15 - 3810) | z uint16 (value * 0.01 - 10) | heading (value * pi / 256) r g b | size (0 car, 1 van) 0
Sorted by 190.5 m map cells.
"""
import bpy, sys, os, json, math, time
from concurrent.futures import ThreadPoolExecutor
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import outskirts as O, scanned, car_finder as F
from car_finder import T, M, X0, Y0, photo

DATA = os.path.join(sys.argv[sys.argv.index('--') + 1], 'data')
SURE = 2.0                                    # score a car needs away from streets and car parks; there 0 will do. Beside another car 2 less
WIDTH = {'residential': 8, 'unclassified': 8, 'tertiary': 12, 'secondary': 14, 'primary': 20, 'living_street': 8}
HAND = [(540, 2900, 790, 3060), (760, 2700, 1130, 3010), (3007, 1870, 3085, 1965)]   # auto terminal, East Boston dealer lot
PAINTS = np.array([(228, 228, 228), (172, 174, 177), (105, 108, 112), (35, 35, 38), (150, 40, 38), (45, 70, 125)])
W, PAD, CORE = 1024, 64, 896                  # finder window, its margin and middle part (pixels)
t0 = time.time()

# ---------------- where cars can be: 1 m cells, 1 street, 2 hand-made area, 3 car park, 4 anywhere else, 5 garage roof or raised road ----------------
area = np.full((10000, 10000), 4, np.uint8)     # [y, x] from X0, Y0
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
    kind = e.get('tags', {}).get('parking')
    if kind == 'underground' or len(e.get('geometry', ())) < 4: continue
    ring = O.scene_xy(e['geometry']); s, p = cells(ring.min(0), ring.max(0))
    area[s][O.inside(p.reshape(-1, 2), ring).reshape(p.shape[:2])] = 5 if kind in ('multi-storey', 'rooftop') else 3
n = scanned.scan()['n'][:, :, 5] > 0; area[:n.shape[0], :n.shape[1]][n] = 5
s, p = cells(np.min(O.AIRPORT, 0), np.max(O.AIRPORT, 0))
area[s][O.inside(p.reshape(-1, 2), O.AIRPORT).reshape(p.shape[:2]) & (area[s] != 3)] = 0

big = [(*q, turn, *(long or [14])) for x0, y0, x1, y1, n, turn, *long in O.spots()['trailers'] for q in np.linspace((x0, y0), (x1, y1), n)]
for x, y, turn, long in big + [t[:4] for t in O.trucks()]:       # not where a truck or trailer (2.6 m wide) stands
    u = np.array([math.cos(math.radians(turn)), math.sin(math.radians(turn))]); q = np.array([x, y]); s, p = cells(q - 10, q + 10)
    area[s][(np.abs((p - q) @ u) < long / 2 + 1) & (np.abs((p - q) @ (-u[1], u[0])) < 2.2)] = 0

# ---------------- what a car must not be on: the finished buildings, water ----------------
manifest = json.load(open(DATA + '/manifest.json'))
soups, wide = {}, manifest.get('stride', 12) // 2                    # uint16s per corner
for t, entry in manifest['tiles'].items():
    raw = open(f'{DATA}/tiles/{t}.bin', 'rb').read()
    for c in entry['chunks']:
        q = np.frombuffer(raw, np.uint16, c['nv'] * wide, c['v']).reshape(-1, wide)[:, :3]
        co = np.array(c['lo']) + q / 65535 * np.array(c['span'])
        soups.setdefault(t, []).append((co, np.frombuffer(raw, np.uint16, c['ni'], c['i']).reshape(-1, 3).astype(int), None, [0]))
built = O.occupancy(soups, 2, 1)
for row in range(7620):                       # no need to look at roofs
    on = O.on(built, np.column_stack([np.arange(9144) + X0 + .5, np.full(9144, row + Y0 + .5)]), 2); area[row, :9144][on & (area[row, :9144] != 5)] = 0
corners = []                                  # what faces up on garages and raised roads
for parts in soups.values():
    for co, tv, *_ in parts:
        p = co[tv]; n = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]); i = np.floor(p.mean(1)[:, :2] - (X0, Y0)).astype(int).clip(0, 9999)
        keep = p[(np.abs(n[:, 2]) > .9 * np.linalg.norm(n, axis=1)) & (area[i[:, 1], i[:, 0]] == 5)]
        corners += keep.reshape(-1, 3).tolist()
tops = BVHTree.FromPolygons(corners, np.arange(len(corners)).reshape(-1, 3).tolist())
def top(x, y): return tops.ray_cast(Vector((x, y, 1500)), Vector((0, 0, -1)))[0]
ground = O.Ground({o.name.split('_', 1)[1]: o for o in bpy.data.objects if o.name.startswith('Terrain_')})

def detect(job):
    """Cars in the middle of a window: (score, mosaic y, mosaic x, angle)."""
    (i, j), img = job
    x0, y0 = i * CORE - PAD, j * CORE - PAD; at = lambda n: np.floor((np.arange(W) + n + .5) * M).astype(int).clip(0, 9999)
    ok = np.zeros((W, W), bool); mid = slice(PAD, PAD + CORE); ok[mid, mid] = area[np.ix_(at(y0), at(x0))][mid, mid] > 0
    L = F.layers(img); y, x, th = F.propose(L, ok); return np.column_stack([F.judge(L, y, x, th), y + y0, x + x0, th])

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

def accept(peak):
    """Keep this peak if a car can be there."""
    score, y, x, th = peak
    wx, wy = X0 + (x + .5) * M, Y0 + (y + .5) * M
    kind = area[int(wy - Y0), int(wx - X0)] if X0 <= wx < X0 + 10000 and Y0 <= wy < Y0 + 10000 else 0
    if not kind or score <= (SURE if kind == 4 else 0) - 2 * beside(wx, wy, th): return False
    Y, X = spots(x, y, th, U, V)
    if Y.min() < 0 or X.min() < 0 or Y.max() >= 25000 or X.max() >= 30000 or taken[Y, X].mean() > .1: return False
    under = [(wx + d * math.cos(th), wy + d * math.sin(th)) for d in (-1.8, 0, 1.8)]
    if O.on(built, np.array(under), 2).any():
        h = [top(*p) for p in under]
        if kind != 5 or None in h or np.ptp([p.z for p in h]) > .5: return False
        z = h[1].z
    else: z = ground.z(wx, wy, f"{'FGHIJK'[int(x) // 5000]}_{6 - int(y) // 5000}")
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

F.kernels(W)                                  # once, not once per thread
with ThreadPoolExecutor(6) as pool:
    for (c, r), todo in sorted(windows.items()):
        peaks = np.concatenate(list(pool.map(detect, [(w, F.window(w[0] * CORE - PAD, w[1] * CORE - PAD, W)) for w in todo])))
        peaks = peaks[np.lexsort((peaks[:, 2], peaks[:, 1], -peaks[:, 0]))].tolist()
        tile, before = f"{'FGHIJK'[c]}_{6 - r}", len(cars)
        weak, n = [p for p in peaks if p[0] > -2 and not accept(p)], -1
        while n != len(cars):                  # rows grow car by car
            n = len(cars); weak = [p for p in weak if not accept(p)]
        print(f"{tile}: {len(cars) - before} cars ({time.time() - t0:.0f}s)", flush=True)
        for key in [k for k in F.photos if k[1] < r - 1]: del F.photos[key]

# ---------------- write ----------------
cars = np.array(cars)
q = np.round((cars[:, :2] - (-3810)) / 0.15).astype(np.uint16)
order = np.lexsort((q[:, 0] // 1270, q[:, 1] // 1270))   # 1270 steps = 190.5 m
out = np.zeros(len(cars), [('at', '<u2', 3), ('look', 'u1', 4), ('size', 'u1', 2)])
out['at'] = np.column_stack([q, np.round((cars[:, 2] + 10) / 0.01)])[order]
out['look'] = np.column_stack([np.round(cars[:, 3] / math.pi * 256) % 256, cars[:, 4:]])[order]
out['size'][:, 0] = np.random.default_rng(5).random(len(cars)) > 0.7
open(DATA + '/cars.bin', 'wb').write(out.tobytes())
n = np.bincount(kinds, minlength=6)
n_box = ((cars[:, :2] > O.BOX[:2]) & (cars[:, :2] < O.BOX[2:])).all(1).sum()
print(f'CARS_OK {len(cars)} cars, {n_box} between the rings (streets {n[1]}, car parks {n[2] + n[3]}, garage roofs and raised roads {n[5]}, elsewhere {n[4]}), {out.nbytes / 1e3:.0f} kB ({time.time() - t0:.0f}s)')
