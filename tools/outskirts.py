"""More detail away from downtown, added by export_city.py: wall classes, OSM buildings, parked planes, a monument, trees.
Map data lives next to the scene. Nothing here touches the race box.
"""
import bpy, bmesh, sys, os, csv, json, math, re, colorsys, functools
import numpy as np
from mathutils import Vector, noise, geometry
from mathutils.bvhtree import BVHTree

SCENE = os.path.dirname(os.path.dirname(bpy.data.filepath))
sys.path.insert(0, SCENE + '/scripts')
import bos

rng = np.random.default_rng(11)
BOX = (-1900, -1500, 1500, 1400)              # the race area: x0 y0 x1 y1
AIRPORT = [(3080, 180), (3220, 900), (3330, 960), (3000, 1150), (2760, 1250), (2960, 1450), (3150, 1750), (3500, 1800), (5334, 1800), (5334, -900), (3300, -100)]
WOOD = {'J_2': .8, 'J_3': .8, 'K_2': .85, 'J_5': .75, 'J_6': .75, 'I_6': .7, 'F_6': .6, 'G_6': .5, 'H_6': .5, 'I_2': .5, 'H_2': .5, 'H_3': .45, 'F_5': .3}
MAX_TRIS, MAX_TREES = 180000, 16000
MONUMENT = (386, 2160)                        # Bunker Hill
# nose x,y  tail x,y  [colour]
PLANES = """3361,878 3411,875;3499,930 3469,938;3507,899 3481,894;3505,854 3480,848;3523,820 3497,809;3597,782 3567,766;3704,794 3728,779
3771,649 3746,657;3599,541 3573,547;3777,471 3750,467;3763,433 3736,423;3829,406 3811,386;4053,574 4092,589;3984,414 4025,404
3977,367 4024,326;4144,537 4131,501;3926,1257 3955,1273;4118,1232 4082,1265;4235,1213 4293,1183;4130,1168 4140,1135;4020,998 4031,957
3970,962 4007,940;3928,893 3960,870 yellow;4228,977 4247,948;4242,1005 4273,990;3728,1610 3763,1665;3784,1566 3816,1623 blue
3906,1504 3935,1557;3418,1520 3456,1563;3375,1565 3400,1594;3963,1457 4020,1441;3370,565 3412,561;3489,304 3515,350 purple
3551,262 3575,312 purple"""

def in_box(x, y): return BOX[0] <= x <= BOX[2] and BOX[1] <= y <= BOX[3]
def near_box(lo, hi): return lo[0] <= BOX[2] and hi[0] >= BOX[0] and lo[1] <= BOX[3] and hi[1] >= BOX[1]

def inside(p, ring):
    """Which of the points p (n x 2) lie in the polygon."""
    a = np.asarray(ring, float); b = np.roll(a, 1, 0); x, y = p[:, :1], p[:, 1:]
    cross = (a[:, 1] > y) != (b[:, 1] > y)
    dy = np.where(b[:, 1] == a[:, 1], 1, b[:, 1] - a[:, 1])
    return (cross & (x < (b[:, 0] - a[:, 0]) * (y - a[:, 1]) / dy + a[:, 0])).sum(1) % 2 == 1

def soup(co, tris, cls, seed=0.0, base=0.0, bh=0.0):
    """A list of triangles in the exporter's soup format."""
    tv = np.asarray(tris, np.int32); co = np.asarray(co, np.float32)
    n = np.cross(co[tv[:, 1]] - co[tv[:, 0]], co[tv[:, 2]] - co[tv[:, 0]])
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
    f = lambda v, t: np.broadcast_to(np.asarray(v, t), len(tv)).copy()
    return co, tv, n, f(cls, np.uint8), f(seed, np.float32), f(base, np.float32), f(bh, np.float32), np.zeros_like(co)

HALLS = ('warehouse', 'industrial', 'hangar', 'retail', 'supermarket', 'roof', 'garages')
LIVED_IN = ('office', 'residential', 'apartments', 'commercial', 'hotel', 'school', 'university')
ROUND = ('storage_tank', 'silo', 'chimney', 'water_tower', 'cooling')
# heaps: ridge height, outline
HEAPS = [(8, '2532,3305 2576,3297 2616,3289 2612,3274 2592,3267 2579,3244 2532,3256'),       # salt under a black tarp
         (17, '548,2826 560,2880 590,2896 640,2888 652,2872 700,2852 722,2846 735,2826 762,2820 760,2812 700,2816 650,2821 600,2827'),
         (15, '2168,3342 2166,3395 2195,3425 2235,3437 2285,3425 2330,3412 2395,3372 2402,3345 2380,3322 2300,3330 2230,3345 2200,3337'),
         (12, '92,3640 85,3690 100,3760 130,3780 150,3750 145,3715 195,3690 198,3640 160,3608 120,3612'),
         (8, '246,3590 241,3603 228,3608 215,3603 210,3590 215,3577 228,3572 241,3577'),
         (9, '565,3680 556,3698 535,3705 514,3698 505,3680 514,3662 535,3655 556,3662')]

def aerodrome(): return scene_xy(next(e for e in osm('rest') if e.get('tags', {}).get('aeroway') == 'aerodrome')['geometry'])

def parks(): return [scene_xy(e['geometry']) for e in things() + osm('rest') if e['type'] == 'way' and e.get('tags', {}).get('leisure') == 'park']

BUSHES = []                                   # brush on East Boston's rail slope, filled by landmark_fixes

def circle(x, y, r, n=16):
    a = np.arange(n) * 2 * math.pi / n
    return np.column_stack([x + r * np.cos(a), y + r * np.sin(a)])

# Boston Sand & Gravel's heaps and a road salt pile
HEAPS += [(7, circle(-95, 1500, 16)), (7, circle(-70, 1475, 14)), (6, circle(-150, 1530, 11)),
          (13, '268,-1915 288,-1918 293,-1935 280,-1950 262,-1945 264,-1928')]
def square(x0, y0, x1, y1): return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
def spots(): return json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'spots.json')))
# outlines of piers, courts and pitches (the map has no pitches): no trees on them
BARE = spots()['bare']
FENWAY = [(-2654, -1101), (-2580, -1101), (-2510, -1119), (-2495, -1162), (-2495, -1222), (-2555, -1250), (-2645, -1279),
          (-2715, -1282), (-2748, -1205), (-2735, -1145), (-2677, -1130), (-2655, -1105)]
MIT = ('1', '2', '3', '4', '5', '6', '6C', '7', '8', '9', '10', '11', '14', '18')

def mesh_tree(o):                             # the bare mesh: Land's modifier would add Blender's own filler city
    me = o.data; me.calc_loop_triangles()
    return BVHTree.FromPolygons([v.co for v in me.vertices], [t.vertices for t in me.loop_triangles])

class Ground:
    def __init__(self, terrain):
        self.terrain = {t: mesh_tree(o) for t, o in terrain.items()}
        self.land, self.water = (mesh_tree(bpy.data.objects[n]) for n in ('Land', 'Rivers'))
    def hit(self, tree, x, y):
        h = tree and tree.ray_cast(Vector((x, y, 1500)), Vector((0, 0, -1)))[0]
        return None if h is None else h.z
    def z(self, x, y, t):
        """Ground height, or None over water."""
        if self.hit(self.water, x, y) is not None: return None
        h = self.hit(self.terrain.get(t), x, y)
        if h is None: h = self.hit(self.land, x, y)
        return h if h is not None and h > 0.35 else None

# ---------------- wall classes ----------------
@functools.cache
def things(): return json.load(open(f'{SCENE}/mapdata/more/things.json'))['elements']

def halls():
    """Predicate: is this a big low shed with blank walls? Tagged so or on industrial land; up to 32 m in the port."""
    def zones(kinds):
        z = [scene_xy(e['geometry']) for e in things() if e['type'] == 'way' and e.get('tags', {}).get('landuse') in kinds]
        return z, np.array([q.min(0) for q in z]), np.array([q.max(0) for q in z])
    works, rail = zones(('industrial', 'port')), zones(('railway',))
    on_works = lambda mid, *z: any(inside(mid[None], q[i])[0] for q, lo, hi in z for i in np.flatnonzero(((mid >= lo) & (mid <= hi)).all(1)))
    return lambda tag, mid, area, h: area > 900 and tag not in LIVED_IN and (
        h < 16 and (tag in HALLS or on_works(mid, works, rail)) or h < 32 and on_works(mid, works))

def reclass(soups, CLASSES, tile_of):
    cid = CLASSES.index
    hall = halls()
    tagged = np.array([scene_xy(e['geometry']).mean(0) for e in osm('buildings') if e['type'] == 'way' and e.get('tags', {}).get('building') in HALLS])
    lived = np.array([scene_xy(e['geometry']).mean(0) for e in osm('buildings') if e['type'] == 'way' and e.get('tags', {}).get('building') in LIVED_IN])
    has = lambda pts, lo, hi: ((pts >= lo) & (pts <= hi)).all(1).any()
    ribbon = [[v for v in range(256) if 0.82 < v / 255 * 7.1 % 1 < 0.98 and lo <= v / 255 < hi][::3] for lo, hi in ((0, .34), (.34, .67), (.67, 1.01))]
    old = [cid(n) for n in ('brick', 'brownstone', 'limestone')]
    count = {}
    for t, parts in soups.items():
        for co, tv, n, cls, seed, _, bh, _ in parts:
            if cls[0] >= len(CLASSES): continue
            key, first, inv = np.unique(seed, return_index=True, return_inverse=True)
            lo, hi = np.full((len(key), 3), np.inf), np.full((len(key), 3), -np.inf)
            np.minimum.at(lo, np.repeat(inv, 3), co[tv.ravel()]); np.maximum.at(hi, np.repeat(inv, 3), co[tv.ravel()])
            mid = (lo + hi) / 2; airport = inside(mid[:, :2], AIRPORT); area = np.prod(hi[:, :2] - lo[:, :2], axis=1)
            new_c, new_s = cls[first].copy(), key.copy()
            a, b = co[tv[:, 1]] - co[tv[:, 0]], co[tv[:, 2]] - co[tv[:, 0]]
            roof = np.bincount(inv, np.where(n[:, 2] > 0.5, np.abs(a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0]) / 2, 0))
            blank = np.zeros(len(key), bool)
            for i, (s, f) in enumerate(zip(key.tolist(), first)):
                x, y = mid[i, :2]; c, h = new_c[i], bh[f]
                if near_box(lo[i], hi[i]): continue
                if airport[i]:
                    tower = math.dist((x, y), (3873, 1000)) < 60 and h > 60
                    plant = min(math.dist((x, y), (3607, 1307)), math.dist((x, y), (3318, 461))) < 70
                    shed = c in old + [cid('office')] and area[i] > 2500 and h < 18 and y < 480
                    if tower or plant or shed: c = cid('concrete')
                    elif c in old:
                        c = cid('office'); r = int(s * 9973)
                        new_s[i] = ribbon[r % 3][r // 3 % len(ribbon[r % 3])] / 255
                elif c in old + [cid('office')] and h < 15 and area[i] < 320:
                    name = tile_of(x, y)
                    if (name == 'H_3' and y <= 1500) or (name == 'F_5' and x >= -2400): continue
                    if s * 1013 % 1 < WOOD.get(name, 0): c = cid('wood')
                tag = 'warehouse' if has(tagged, lo[i, :2], hi[i, :2]) else 'office' if has(lived, lo[i, :2], hi[i, :2]) else None
                if c != cid('pru') and hall(tag, mid[i, :2], roof[i], h) and math.dist((x, y), (-2044, -2120)) > 40:      # not a shed
                    c, blank[i] = cid('concrete'), True
                if c != new_c[i]:
                    assert not in_box(x, y)
                    new_c[i] = c; count[CLASSES[c]] = count.get(CLASSES[c], 0) + 1
            size = np.hypot(*(hi - lo)[:, :2].T)
            for i in np.flatnonzero((cls[first] == cid('concrete')) & (new_c == cid('concrete')) & ~blank & (size > 30) & (roof < 2.5 * size) & (hi[:, 2] - lo[:, 2] >= 4)):
                if not near_box(lo[i], hi[i]) and not airport[i]: new_c[i] = cid('granite'); bh[inv == i] = 0; count['granite'] = count.get('granite', 0) + 1
            changed = (new_c != cls[first])[inv]       # elsewhere a building may mix classes: leave it alone
            cls[changed] = new_c[inv][changed]; seed[:] = new_s[inv]; bh[blank[inv]] = 1
    print('re-classed buildings:', count)

# ---------------- occupancy ----------------
YARD = [(3130, -1870), (3960, -1870), (3960, -1700), (3130, -1700)]          # Conley's stacking yard

def misplaced(p, t, ground):
    """A mapped footprint that would stand in the water (piers excepted) or among the containers."""
    if inside(p.mean(0)[None], YARD)[0]: return True
    q = fill([p], 2)                                  # the land mesh spills over the sea, so ask the coast as well
    if np.mean(~on_land(shore(), q) | np.array([ground.z(*v, t) is None for v in q])) <= 0.5: return False
    piers = [open_ring(e) for e in things() if e['type'] == 'way' and e.get('tags', {}).get('man_made') == 'pier' and len(e['geometry']) >= 4]
    return not any(inside(p.mean(0)[None], r)[0] for r in piers)

def occupancy(soups, cell, n_classes):
    """Grid of the cells that building triangles cover, seen from above."""
    g = np.zeros((int(12000 / cell), int(12000 / cell)), bool)
    for parts in soups.values():
        for s in parts:
            if s[3][0] >= n_classes: continue
            p = s[0][s[1]][:, :, :2]
            steps = np.ceil(np.linalg.norm(p - np.roll(p, 1, 1), axis=2).max(1) / (0.7 * cell)).astype(int).clip(1)
            for n in np.unique(steps):
                w = np.array([(i, j, n - i - j) for i in range(n + 1) for j in range(n + 1 - i)]) / n
                q = np.floor((w @ p[steps == n] + 6000) / cell).astype(int).reshape(-1, 2)
                g[q[:, 0], q[:, 1]] = True
    return g

def on(g, p, cell):
    q = np.floor((np.asarray(p) + 6000) / cell).astype(int)
    return g[q[..., 0], q[..., 1]]

# ---------------- OSM buildings ----------------
def scene_xy(points): return np.array([bos.scene(p['lat'], p['lon'])[:2] for p in points])
@functools.cache
def osm(name): return json.load(open(f'{SCENE}/mapdata/osm/{name}.json'))['elements']

def simplify(p, tol=0.8):
    """Douglas-Peucker on an open line."""
    if len(p) < 3: return p
    d, v = p - p[0], p[-1] - p[0]; L = math.hypot(*v)
    off = np.abs(d[:, 0] * v[1] - d[:, 1] * v[0]) / L if L > 1e-6 else np.hypot(*d.T)
    i = int(off.argmax())
    return np.vstack([simplify(p[:i + 1], tol)[:-1], simplify(p[i:], tol)]) if off[i] > tol else p[[0, -1]]

def area_of(p): return float(np.dot(p[:, 0], np.roll(p[:, 1], -1)) - np.dot(p[:, 1], np.roll(p[:, 0], -1))) / 2

def smallest_box(p):
    """Corners, counter-clockwise with the long side first, and area."""
    best = None
    for e in np.roll(p, -1, 0) - p:
        u = e / max(math.hypot(*e), 1e-9); R = np.array([u, (-u[1], u[0])]); q = p @ R.T
        lo, hi = q.min(0), q.max(0); a = np.prod(hi - lo)
        if best is None or a < best[1]:
            c = np.array([lo, (hi[0], lo[1]), hi, (lo[0], hi[1])])
            if hi[0] - lo[0] < hi[1] - lo[1]: c = np.roll(c, -1, 0)
            best = c @ R, a
    return best

def height(tags):
    num = lambda k: (m := re.match(r'\s*(\d+\.?\d*)', tags.get(k, ''))) and float(m[1])
    if num('height'): return num('height')
    if num('building:levels'): return num('building:levels') * 3.2 + 1
    for h, types in ((8.5, 'house detached semidetached_house terrace'), (10.5, 'residential apartments'), (15, 'university hospital office'),
                     (7, 'retail commercial industrial warehouse'), (3.5, 'garage garages roof')):
        if tags['building'] in types.split(): return h
    return 8.5

def wall_class(area, h):
    r = rng.random()
    if area < 320 and h < 15: return 'wood' if r < 0.75 else 'brick' if r < 0.92 else 'brownstone'
    if h > 107: return 'glass' if r < 0.55 else 'office'
    if h > 37: return (['glass'] * 5 + ['office'] * 8 + ['limestone'] * 4 + ['brick'] * 3)[int(r * 20)]
    return (['brick'] * 11 + ['brownstone'] * 5 + ['limestone'] * 2 + ['office'] * 2)[int(r * 20)]

def house(p, z, h, cls, gable, holes=(), low=-2, seed=None, rise=None, apex=0):
    """Walls and roof on a counter-clockwise outline p (holes clockwise); with gable, p is a rectangle, long side first."""
    rings = [p, *holes]; q = np.concatenate(rings); n, top = len(q), z + h
    if seed is None: seed = rng.random()
    co = [(x, y, zz) for zz in (z + low, top) for x, y in q]
    walls, at = [], 0
    for m in map(len, rings):
        walls += [t for i in range(m) for j in [(i + 1) % m] for t in ((at + i, at + j, n + at + j), (at + i, n + at + j, n + at + i))]
        at += m
    if gable:                                  # ridge points 8 and 9 sit over the middle of the short sides
        rise = rise or rng.uniform(2.2, 3.2)
        co += [(*(p[i] + p[j]) / 2, top + rise) for i, j in ((1, 2), (3, 0))]
        walls += [(5, 6, 8), (7, 4, 9)]
        roof = [(4, 5, 8), (4, 8, 9), (6, 7, 9), (6, 9, 8)]
    elif apex:
        co.append((*p.mean(0), top + apex))
        roof = [(n + i, n + (i + 1) % n, 2 * n) for i in range(n)]
    else:
        roof = []
        for t in geometry.tessellate_polygon([[Vector((*v, 0)) for v in r] for r in rings]):
            a, b, c = (q[i] for i in t)
            up = (b - a)[0] * (c - a)[1] - (b - a)[1] * (c - a)[0] > 0
            roof.append(tuple(n + i for i in (t if up else t[::-1])))
    return co, walls + roof, cls, seed, [z] * len(walls) + [0.0] * len(roof), h

def outline(p, clockwise=False):
    """A closed ring without its repeated end, thinned and turned the way house() wants it."""
    far = int(np.hypot(*(p - p[0]).T).argmax())
    p = np.vstack([simplify(p[:far + 1])[:-1], simplify(np.vstack([p[far:], p[:1]]))[:-1]])
    return p[::-1] if (area_of(p) > 0) == clockwise else p

def open_ring(e):
    p = scene_xy(e['geometry'])
    return p[:-1] if (p[0] == p[-1]).all() else p

def pack(blds):
    """One soup from a list of house() results."""
    co, tris, cls, seed, base, bh = [], [], [], [], [], []
    for c, f, k, s, z, h in blds:
        tris += [[len(co) + i for i in tri] for tri in f]; co += c
        cls += [k] * len(f); seed += [s] * len(f); base += z; bh += [h] * len(f)
    return soup(co, tris, cls, seed, base, bh)

def gabled(p, tags, box, box_area):
    area = abs(area_of(p))
    return area < 300 and area > 0.85 * box_area and tags.get('building') in ('yes', 'house', 'detached', 'semidetached_house', 'terrace', 'residential')

def buildings(soups, ground, tiles, CLASSES, tile_of):
    built = occupancy(soups, 4, len(CLASSES)); found = []; hall = halls()
    for e in osm('buildings'):
        if e['type'] != 'way' or len(e['geometry']) < 4: continue     # relations are added by missing()
        p = open_ring(e)
        if near_box(p.min(0), p.max(0)): continue
        mid = p.mean(0); t = tile_of(*mid)
        if math.dist(mid, MONUMENT) < 15: continue                    # landmarks() builds it as an obelisk
        if t not in tiles or on(built, mid, 4) or on(built, p, 4).mean() >= 0.25: continue
        p = outline(p); area = abs(area_of(p))
        if len(p) < 3 or area < 45: continue
        tags = e.get('tags', {}); h = height(tags) * rng.uniform(0.85, 1.15)
        box, box_area = smallest_box(p)
        gable = gabled(p, tags, box, box_area)
        if gable: p = box
        z = ground.z(*mid, t) or 0.4
        b = house(p, z, h, CLASSES.index(wall_class(area, h)), gable)
        if hall(tags.get('building'), mid, area, h): b = b[:2] + (CLASSES.index('concrete'), b[3], b[4], 1)
        if tags.get('man_made') not in ROUND and not misplaced(p, t, ground): found.append((area, len(found), t, b))      # more() makes the round things
    total, per_tile = 0, {}
    for area, i, t, b in sorted(found, key=lambda f: (-f[0], f[1])):
        if total + len(b[1]) > MAX_TRIS: break
        total += len(b[1]); per_tile.setdefault(t, []).append(b)
    for t, blds in sorted(per_tile.items()): soups.setdefault(t, []).append(pack(blds))
    n = sum(map(len, per_tile.values()))
    print(f'new buildings: {n} of {len(found)} candidates, {total} triangles')

# ---------------- what the first pass left flat ----------------
def join(lines):
    """Closed rings from the member ways of a relation."""
    rings = []
    while lines:
        r = lines.pop(0)
        while math.dist(r[0], r[-1]) > 0.01:
            for i, l in enumerate(lines):
                ends = math.dist(r[-1], l[0]), math.dist(r[-1], l[-1])
                if min(ends) < 0.01: r = np.vstack([r, lines.pop(i)[::1 if ends[0] < 0.01 else -1][1:]]); break
            else: break
        if len(r) > 3 and math.dist(r[0], r[-1]) <= 0.01: rings.append(r[:-1])
    return rings

def fill(rings, step):
    """Points about `step` apart inside the outline and outside its holes."""
    lo, hi = rings[0].min(0), rings[0].max(0)
    g = np.stack(np.meshgrid(*(np.arange(a + step / 2, max(b, a + step), step) for a, b in zip(lo, hi))), -1).reshape(-1, 2)
    keep = inside(g, rings[0])
    for r in rings[1:]: keep &= ~inside(g, r)
    return g[keep] if keep.any() else rings[0].mean(0)[None]

def number(tags, key):
    m = re.match(r'\s*(\d+\.?\d*)', tags.get(key, ''))
    return float(m[1]) if m else 0

def part(p, tags, z, cls, seed):
    """One building:part, or None if the map gives no height."""
    h = number(tags, 'height') or (number(tags, 'building:levels') and number(tags, 'building:levels') * 3.2 + 1)
    low = number(tags, 'min_height') or number(tags, 'building:min_level') * 3.2
    if h <= low + 0.5: return None
    shape, area = tags.get('roof:shape'), abs(area_of(p))
    box, box_area = smallest_box(p)
    gable = shape == 'gabled' and area > 0.85 * box_area
    point = shape in ('pyramidal', 'dome', 'hipped', 'round', 'onion')
    rh = min(number(tags, 'roof:height') or min(0.3 * math.sqrt(area), 6), (h - low) * 0.6) if gable or point else 0
    return house(box if gable else p, z, h - rh, cls, gable, low=low or -2, seed=seed, rise=rh, apex=rh if point else 0)

def missing(soups, ground, tiles, CLASSES, tile_of):
    g = occupancy(soups, 2, len(CLASSES)); hall = halls()
    more = lambda name: json.load(open(f'{SCENE}/mapdata/more/{name}.json'))['elements']
    todo = []
    for e in more('relations'):
        lines = lambda role: [scene_xy(m['geometry']) for m in e['members'] if m.get('role') == role and m.get('geometry')]
        holes = join(lines('inner'))
        todo += [(e.get('tags', {}), r, [h for h in holes if inside(h[:1], r)[0]]) for r in join(lines('outer'))]
    todo += [(e.get('tags', {}), open_ring(e), []) for e in osm('buildings') if e['type'] == 'way' and len(e['geometry']) >= 4]
    pieces = [(scene_xy(e['geometry'][:-1]), e['tags']) for e in more('parts') if e['type'] == 'way' and 'building:part' in e.get('tags', {}) and len(e['geometry']) >= 4]
    mids = np.array([p.mean(0) for p, _ in pieces])
    material = {'brick': 'brick', 'glass': 'glass', 'stone': 'limestone', 'limestone': 'limestone', 'metal': 'concrete', 'concrete': 'concrete'}
    out, n, n_parts = {}, 0, 0
    for tags, p, holes in todo:
        if near_box(p.min(0), p.max(0)) or tags.get('man_made') in ROUND or tags.get('historic') == 'ship' or tags.get('building') == 'ship': continue
        mid = p.mean(0); t = tile_of(*mid)
        if t not in tiles or math.dist(mid, MONUMENT) < 15: continue
        p = outline(p); holes = [h for h in (outline(h, True) for h in holes) if len(h) > 2 and area_of(h) < -20]
        area = abs(area_of(p)) - sum(abs(area_of(h)) for h in holes) if len(p) > 2 else 0
        if area < 45: continue
        spots = fill([p, *holes], 3)
        if on(g, spots, 2).mean() > 0.45: continue
        q = np.floor((spots + 6000) / 2).astype(int); g[q[:, 0], q[:, 1]] = True
        h = height({'building': 'yes', **tags}) * (1 if 'height' in tags or 'building:levels' in tags else rng.uniform(0.85, 1.15))
        z = ground.z(*mid, t) or 0.4; seed = rng.random()
        name = material.get(tags.get('building:material')) or wall_class(area, h)
        cls = CLASSES.index(name)
        made, covered = [], np.zeros(len(spots), bool)
        for i in np.flatnonzero(inside(mids, p)):
            ring, sub = pieces[i]
            if any(inside(mids[i:i + 1], hole)[0] for hole in holes): continue
            ring = outline(ring)
            if len(ring) < 3: continue
            b = part(ring, sub, z, CLASSES.index(material.get(sub.get('building:material'), name)), seed)
            if b: made.append(b); covered |= inside(spots, ring)
        n_parts += len(made)
        if covered.mean() < 0.6:
            box, box_area = smallest_box(p)
            gable = not holes and gabled(p, tags, box, box_area)
            b = house(box if gable else p, z, h, cls, gable, holes, seed=seed)
            if hall(tags.get('building'), mid, area, h): b = b[:2] + (CLASSES.index('concrete'), seed, b[4], 1)
            made.append(b)
        if not misplaced(p, t, ground): out.setdefault(t, []).extend(made); n += 1     # after the draws, so the rest keep theirs
    out = [pack(b) for _, b in sorted(out.items())]
    print(f'flat buildings raised: {n} ({n_parts} parts), {sum(len(s[1]) for s in out)} triangles')
    return out

# ---------------- tanks, silos, chimneys ----------------
def ring(c, r, z, n=20):
    a = np.arange(n) * 2 * math.pi / n
    return np.column_stack([c[0] + r * np.cos(a), c[1] + r * np.sin(a), np.full(n, z)])

def tube(stations, c, cls, n=20):
    """A round solid through (height, radius) stations."""
    return soup(*loft([ring(c, r, h, n) for h, r in stations]), cls)

def round_things(soups, ground, tiles, tile_of, white, grey, dark, concrete):
    """Cylinders for the mapped tanks, silos and chimneys. A tank replaces what the city model has there."""
    todo = []
    for e in osm('buildings') + things():
        tags = e.get('tags', {}); kind = tags.get('man_made')
        if kind not in ROUND: kind = tags.get('building')
        if kind not in ROUND: continue
        if e['type'] == 'way':
            p = open_ring(e); todo.append((kind, tags, p.mean(0), math.sqrt(abs(area_of(p)) / math.pi)))
        else: todo.append((kind, tags, scene_xy([e])[0], 1.8 if kind == 'chimney' else 3.0))
    todo += [('storage_tank', {'height': '12', 'dome': '1'}, np.array((415, y)), 7) for y in (-2262, -2283)]
    todo += [('storage_tank', {}, np.array(c), r) for *c, r in ((-87, 3669, 16), (-96, 3623, 16), (-225, 3630, 8), (-207, 3624, 8), (-190, 3618, 8), (803, 3705, 19),
                                                                 (1645, 3297, 9), (1679, 3253, 9), (1683, 3228, 9), (1722, 3244, 18), (1674, 3281, 9))]
    kept = []
    for kind, tags, c, r in todo:
        if tile_of(*c) in tiles and not near_box(c - r, c + r) and all(math.dist(c, k[2]) >= 0.7 * r for k in kept): kept.append((kind, tags, c, r))
    tanks = [k for k in kept if k[0] in ('storage_tank', 'silo', 'water_tower')]
    C, R = np.array([k[2] for k in tanks]), np.array([k[3] for k in tanks])
    tops = np.zeros(len(tanks))
    cell = lambda p: np.floor(p / 100).astype(int) @ (10007, 1)
    close = cell(np.array([c + (dx, dy) for c in C for dx in (-100, 0, 100) for dy in (-100, 0, 100)]))    # pairs only near a tank
    for parts in soups.values():
        for i, part in enumerate(parts):
            co, tv, seed = part[0], part[1], part[4]
            m = co[tv].mean(1)[:, :2]; k = np.flatnonzero(np.isin(cell(m), close))
            within = np.zeros((len(tv), len(C)), bool); within[k] = np.linalg.norm(m[k, None] - C, axis=2) < 1.1 * R + 2
            key, inv = np.unique(seed, return_inverse=True)
            gone = (np.bincount(inv, within.any(1)) > 0.6 * np.bincount(inv))[inv]        # whole buildings only
            if not gone.any(): continue
            np.maximum.at(tops, np.nonzero(within[gone])[1], co[tv[gone], 2].max(1)[np.nonzero(within[gone])[0]])
            parts[i] = (co,) + tuple(a[~gone] for a in part[1:7]) + (part[7],)
    out, count = [], {}
    close = cell(np.array([k[2] + (dx, dy) for k in kept if k[0] in ('chimney', 'cooling') for dx in (-100, 0, 100) for dy in (-100, 0, 100)]))
    have = []
    for parts in soups.values():
        for s in parts:
            m = s[0][s[1]].mean(1); i = np.flatnonzero(np.isin(cell(m[:, :2]), close))
            have.append((s, i, m[i, :2]))
    g = occupancy({0: [(s[0], s[1][i], s[2][i], s[3][i]) for s, i, _ in have if len(i)]}, 2, concrete + 2)
    for kind, tags, c, r in kept:
        z = ground.z(*c, tile_of(*c)) or 0.4; chimney, tank = kind == 'chimney', kind in ('storage_tank', 'water_tower')
        h = number(tags, 'height') or (40 if chimney else 30 if kind == 'silo' else min(max(1.1 * r, 6), 14))
        if kind in ('chimney', 'cooling'):
            top = 0
            if on(g, fill([ring(c, r, 0)[:, :2]], 2), 2).mean() > 0.6:        # it stands already: only take its windows
                for (co, tv, _, cls, _, _, bh, _), near, m in have:
                    i = near[np.hypot(*(m - c).T) < r + 1]
                    i = i[(np.hypot(*(co[tv[i], :2] - c).transpose(2, 0, 1)) < 1.1 * r + 2).all(1)]
                    if len(i): cls[i] = concrete; bh[i] = 0; top = max(top, co[tv[i], 2].max() - z)
            if kind == 'cooling' or top >= 0.7 * h:
                if top > 60: out += [tube([(z + top - a, r + 0.3), (z + top - a + 3, r + 0.3)], c, dark, 12) for a in (7, 15)]
                continue
            out.append(tube([(z - 2, r), (z + h, r / 2)], c, grey, 12))
            if h > 60: out += [tube([(z + h - a, r * (0.5 + 0.5 * a / h) + 0.25), (z + h - a + 3, r * (0.5 + 0.5 * (a - 3) / h) + 0.25)], c, dark, 12) for a in (7, 15)]
        else:
            top = tops[[math.dist(c, q) < 0.1 for q in C]].max() - z
            if not number(tags, 'height') and top > 3: h = top
            domed = 'dome' in tags or (kind == 'silo' and r > 4.5 and math.dist(c, (-900, 3500)) < 60)     # the other wide silos are tall
            if domed:
                h = 12; out.append(tube([(z - 2, r), (z + h, r), (z + h + 0.3 * r, 0.8 * r), (z + h + 0.45 * r, 0.45 * r), (z + h + 0.5 * r, 0)], c, white))
            else: out.append(tube([(z - 2, r), (z + h, r), (z + h + 0.08 * r, 0)], c, white) if tank else tube([(z - 2, r), (z + h, r)], c, grey))
        count[kind] = count.get(kind, 0) + 1
    print('round things:', count)
    return out

# ---------------- heaps of salt and scrap: extra terrain, so the aerial photo lies on them ----------------
def heaps(ground, tile_of):
    """(tile, corners, triangles, vertex normals) per heap, and their outlines."""
    out, rings = [], []
    for ridge, text in HEAPS:
        p = np.array([v.split(',') for v in text.split()], float) if isinstance(text, str) else text; rings.append(p)
        x, y = (np.arange(lo - 4, hi + 9, 5) for lo, hi in zip(p.min(0), p.max(0)))
        v = np.stack(np.meshgrid(x, y), -1).reshape(-1, 2)
        a, e = p, np.roll(p, -1, 0) - p
        near = a + e * np.clip(((v[:, None] - a) * e).sum(2) / (e * e).sum(1), 0, 1)[:, :, None]
        d = np.linalg.norm(v[:, None] - near, axis=2); near = near[np.arange(len(v)), d.argmin(1)]; d = d.min(1)
        ins = inside(v, p)
        v = np.where(ins[:, None], v, near); d = np.where(ins, d, 0)
        h = ridge * np.tanh(d * 0.65 / ridge)
        h *= 1 + np.array([0.18 * noise.noise(Vector((*q / 11, 0.5))) for q in v])
        if ridge == 15: h *= 1 - 0.8 * np.exp(-((v[:, 0] - 2285) / 9) ** 2)           # the haul road through the Chelsea salt
        z = np.array([ground.z(*q, tile_of(*q)) or 0.4 for q in v])
        co = np.column_stack([v, z + h]).astype(np.float32)
        k = np.arange(len(v)).reshape(len(y), len(x))
        i, j, l, m = (q.ravel() for q in (k[:-1, :-1], k[:-1, 1:], k[1:, 1:], k[1:, :-1]))
        tv = np.concatenate([np.column_stack([i, j, l]), np.column_stack([i, l, m])])
        fn = np.cross(co[tv[:, 1]] - co[tv[:, 0]], co[tv[:, 2]] - co[tv[:, 0]])
        keep = ins[tv].any(1) & (fn[:, 2] > 0.01); tv, fn = tv[keep], fn[keep]
        vn = np.zeros_like(co); np.add.at(vn, tv, fn[:, None])
        out.append((tile_of(*p.mean(0)), co, tv, vn / np.maximum(np.linalg.norm(vn, axis=1, keepdims=True), 1e-9)))
    print(f'heaps: {len(out)}, {sum(len(h[2]) for h in out)} triangles')
    return out, rings

# ---------------- port and navy yard ----------------
def beam(a, b, w, cls):
    """A square bar from a to b."""
    a, b = np.array(a, float), np.array(b, float)
    d = (b - a) / np.linalg.norm(b - a)
    s = np.cross(d, (0, 0, 1) if abs(d[2]) < 0.9 else (1, 0, 0)); s *= w / 2 / np.linalg.norm(s); u = np.cross(d, s)
    return soup(*loft([[q + s + u, q - s + u, q - s - u, q + s - u] for q in (a, b)]), cls)

def containers(soups, ground, n_classes, tile_of, colours):
    """Stacks at Conley terminal, read off the aerial photo: rows are found per 60 m, boxes along each at 1 m steps.
    What that misses is listed in spots.json: x, y, length (below 0: lying north-south), colour, height (below 0: nothing stands there)."""
    size = 2500; tiles = {t: photo(t, size) for t in ('J_5', 'K_5')}
    def look(q):
        rgb = np.zeros(q.shape[:-1] + (3,), np.float32)
        for t, a in tiles.items():
            x0, y0, side = tile_box(t); ij = np.floor((q - (x0, y0)) / side * size).astype(int)
            m = ((ij >= 0) & (ij < size)).all(-1); rgb[m] = a[ij[m][:, 1], ij[m][:, 0]]
        return rgb
    turn = math.radians(1.2); R = np.array([[math.cos(turn), math.sin(turn)], [-math.sin(turn), math.cos(turn)]])      # rows -> along, across
    lo, hi = np.array([3130, -1890]), np.array([4290, -1695])
    ground_colour = np.array([[np.median(look(np.stack(np.meshgrid(x + np.arange(1, 40, 2), y + np.arange(1, 40, 2)), -1)).reshape(-1, 3), 0)
                               for y in range(lo[1], hi[1], 40)] for x in range(lo[0], hi[0], 40)])
    corners = np.array([lo, (hi[0], lo[1]), hi, (lo[0], hi[1])]) @ R.T
    u, v = (np.arange(a, b, d) for a, b, d in zip(corners.min(0), corners.max(0), (1, 0.3)))
    xy = np.stack(np.meshgrid(u, v, indexing='ij'), -1) @ R; rgb = look(xy)
    k = np.clip(((xy - lo) // 40).astype(int), 0, np.array(ground_colour.shape[:2]) - 1); bg = ground_colour[k[..., 0], k[..., 1]]
    sat, lum, off = np.ptp(rgb, axis=-1), rgb.mean(-1), np.linalg.norm(rgb - bg, axis=-1)
    r, g, b = (rgb[..., i] for i in range(3))
    coloured = ((sat > 0.22) & (off > 0.18)) | ((r - b > 0.15) & (off > 0.12))                # red, brown, orange, cream
    coloured |= ((g - r > 0.05) | (b - r > 0.1)) & (off > 0.08) & (lum > 0.46) | (r - b > 0.07) & (lum < 0.45)   # teal, blue; dark brown
    white = ~coloured & (lum > 0.8) & (lum - bg.mean(-1) > 0.22)
    for j in range(len(v)):                                             # white lines longer than 3 boxes are crane lanes
        edge = np.flatnonzero(np.diff(np.r_[0, white[:, j], 0]))
        for a, b in edge.reshape(-1, 2):
            if b - a > 37: white[a:b, j] = False
    mask = coloured | white
    for keep in (np.all, np.any):                                       # drop what is narrower than 1.5 m: the painted lines
        mask = keep([np.roll(mask, k, 1) for k in range(-2, 3)], axis=0)
    lane = ((lum > 0.78) & (xy[..., 1] > -1815)).sum(0) > 0.72 * np.maximum((xy[..., 1] > -1815).sum(0), 1)      # painted lane edges
    hit = mask & ~lane & ((xy >= lo) & (xy <= hi)).all(-1) & ~on(occupancy({t: soups.get(t, []) for t in tiles}, 2, n_classes), xy, 2)

    def shade(c):
        r, gr, b = c.tolist(); h, s, val = colorsys.rgb_to_hsv(r, gr, b)
        if s < (0.09 if gr > r + 0.05 else 0.18): return 6 if val > 0.72 else 7     # pale teal is not white
        if h < 0.045 or h > 0.9: return 0
        if h < 0.11: return 1 if val > 0.72 and s > 0.45 else 0
        return 2 if h < 0.19 else 5 if h < 0.5 else 4 if val > 0.62 else 3

    found = []                                                          # u0, u1, v, colour
    for at in range(0, len(u), 60):
        part = slice(at, at + 60); left = hit[part].mean(0)              # what no row has taken yet
        while True:
            smooth = np.convolve(left, np.ones(8) / 8, 'same'); j = int(smooth.argmax())
            if smooth[j] <= 0.06: break
            left[max(j - 4, 0):j + 5] = 0
            if not 2 <= j < len(v) - 2: continue
            row = hit[part][:, [j - 2, j, j + 2]].sum(1) >= 2
            code = np.array([shade(rgb[at + i, j - 2:j + 3][hit[at + i, j - 2:j + 3]].mean(0)) if row[i] else -1 for i in range(len(row))])
            code = np.array([np.bincount(code[max(i - 2, 0):i + 3] + 1).argmax() - 1 if row[i] else -1 for i in range(len(row))])
            edge = np.r_[0, np.flatnonzero(np.diff(code)) + 1, len(code)]
            for a, b in zip(edge, edge[1:]):
                if code[a] < 0 or b - a < 5: continue
                n = math.ceil((b - a) / 12.6); w = (b - a) / n
                found += [(u[at] + a + i * w, u[at] + a + (i + 1) * w - 0.2, v[j], int(code[a])) for i in range(n)]
    vivid = np.array([(a, b, c) for a, b, c, col in found if col < 6])
    found = [f for f in found if f[3] < 6 or ((np.abs(vivid[:, 2] - f[2]) < 3.5) & (vivid[:, 0] < f[1] + 13) & (vivid[:, 1] > f[0] - 13)).any()]

    boxes = []                                                          # u0, u1, v0, v1, colour, height
    for x, y, long, col, tall in spots()['containers']:
        (a, c), du, dv = np.array([x, y]) @ R.T, long / 2 if long > 0 else 1.2, 1.2 if long > 0 else -long / 2
        boxes.append((a - du, a + du, c - dv, c + dv, col, tall))
    boxes += [(a, b, c - 1.2, c + 1.2, col, 0) for a, b, c, col in found
              if not any(h[0] < (a + b) / 2 < h[1] and h[2] < c < h[3] for h in boxes)]

    out, done = [], []
    for a, b, c0, c1, col, listed in sorted((f for f in boxes if f[5] >= 0), key=lambda f: -f[2]):        # north first: it casts the shadow that shows
        c = (c0 + c1) / 2
        north = [t for x0, x1, y, t in done if 1 < y - c < 3.8 and min(b, x1) - max(a, x0) > 0.5 * (b - a)]
        if listed: tall = listed
        elif north: tall = north[0]
        else:
            i = (np.clip(np.array([0.3, 0.5, 0.7]) * (b - a) + a - u[0], 0, len(u) - 1)).astype(int); j = int((c + 1.3 - v[0]) / 0.3)
            dark = np.median(lum[i, j:j + 34], 0) < 0.3; start = int(dark[:7].argmax()) if dark[:7].any() else len(dark)
            L = 0.3 * (np.argmin(np.r_[dark[start:], False]) if start < len(dark) else 0)
            tall = 1 + int(L > 2.2) + int(L > 4.4) + int(L > 6.6)
        done.append((a, b, c, tall))
        p = np.array([(a, c0), (b, c0), (b, c1), (a, c1)]) @ R
        mid = p.mean(0); z = ground.z(*mid, tile_of(*mid)) or 0.4
        out.append(soup(*house(p, z, 2.6 * tall, 0, False, low=0, seed=0)[:2], colours[col]))
    print(f'containers: {len(out)} boxes, {sum(len(s[1]) for s in out)} triangles')
    return out

def quay_crane(x, y, s, steel):
    """Ship-to-shore crane: legs at y (front) and y - 26, boom reaching north over the water."""
    at = lambda dx, dy, h: (x + dx * s, y + dy * s, 2 + h * s)
    out = [beam(at(dx, dy, -2), at(dx, dy, 38), 1.6 * s, steel) for dx in (-9, 9) for dy in (0, -26)]
    out += [beam(at(0, 50, 39), at(0, -48, 39), 4 * s, steel), beam(at(0, -20, 42), at(0, -34, 42), 7 * s, steel)]
    for dx in (-8, 8): out.append(beam(at(dx, 0, 38), at(0, -5, 60), 1.2 * s, steel))
    return out + [beam(at(0, -5, 60), at(0, 40, 40), 0.6 * s, steel), beam(at(0, -5, 60), at(0, -40, 40), 0.6 * s, steel)]

def portal_crane(x, y, z, steel, house_cls):
    legs = [beam((x + dx, y + dy, z - 1), (x + dx, y + dy, z + 12), 0.9, steel) for dx in (-4, 4) for dy in (-4, 4)]
    return legs + [beam((x, y, z + 12), (x, y, z + 16), 7, house_cls), beam((x + 2, y, z + 15), (x + 27, y, z + 32), 1.3, steel)]

def ships(white, grey, black, red, deck):
    """Museum ships from their mapped outlines: hull bands, then masts and yards along the long axis."""
    found = {e['tags'].get('name'): open_ring(e) for e in things() if e.get('tags', {}).get('historic') == 'ship'}
    out = []
    def hull(name, bow, bands):
        p = outline(found[name]); c = p.mean(0)
        axis = np.linalg.svd(p - c)[2][0]
        if axis @ np.array(bow) < 0: axis = -axis
        along = (p - c) @ axis; a, L = along.min(), np.ptp(along)
        for z0, z1, cls in bands:
            co, tris = house(p, 0, z1, 0, False, low=z0, seed=0)[:2]; out.append(soup(co, tris, cls))
        out.append(soup(*house(p, 0, bands[-1][1] + 0.05, 0, False, low=bands[-1][1], seed=0)[:2], deck))
        return lambda t, side=0, h=0: (*(c + axis * (a + t * L) + np.array([-axis[1], axis[0]]) * side), h)
    def mast(at, t, top, yards=()):
        out.append(beam(at(t, 0, 3), at(t, 0, top), 0.8, deck))
        for share, span in yards: out.append(beam(at(t, -span / 2, top * share), at(t, span / 2, top * share), 0.45, deck))
    at = hull('USS Constitution', (1, -1), ((-0.5, 3.6, black), (3.6, 4.8, white), (4.8, 6, black)))
    for t, top in ((0.22, 52), (0.48, 67), (0.72, 60)): mast(at, t, top, ((0.38, 24), (0.62, 18), (0.83, 12)))
    out.append(beam(at(0.93, 0, 6), at(1.22, 0, 13), 0.7, deck))
    at = hull('USS Cassin Young', (-1, 1), ((-0.5, 5, grey),))
    out.append(beam(at(0.63, 0, 7), at(0.73, 0, 7), 5, grey)); out.append(beam(at(0.66, 0, 9), at(0.7, 0, 9), 4, grey))
    for t in (0.36, 0.52): out.append(tube([(5, 1.8), (12, 1.6)], at(t)[:2], grey, 8))
    mast(at, 0.6, 28, ((0.8, 8),))
    at = hull('Lightship Nantucket (LV-112)', (1, -1), ((-0.5, 4, red),))
    out.append(beam(at(0.4, 0, 5), at(0.6, 0, 5), 4, white))
    for t in (0.25, 0.75): mast(at, t, 22)
    at = hull('The Tall Ship', (-1, -1), ((-0.5, 3.5, black),))
    for t in (0.35, 0.68): mast(at, t, 24, ((0.7, 10),))
    return out

def harbour(soups, ground, tiles, CLASSES, tile_of, solid, lin, colour):
    """Everything that is not a plain building."""
    concrete = CLASSES.index('concrete')
    for n, rgb, r, m in (('Limestone', lin('#cfc8b8'), 0.7, 0), ('FenwayGreen', (0.03, 0.09, 0.06), 0.8, 0), ('RailSilver', lin('#c4c8cc'), 0.35, 0.6), ('Freight', lin('#6e6259'), 0.8, 0), ('BusWhite', lin('#e9e4c4'), 0.5, 0), ('Earth', lin('#6b5d3e'), 0.95, 0)):
        colour[n] = solid(n, rgb, r, m)
    steel, hull, rust, orange, green, stack = (solid(n, lin(h), r) for n, h, r in (('CraneSteel', '#7d93a8', 0.5), ('HullBlack', '#1d1e20', 0.6),
        ('BoxRust', '#8e4535', 0.6), ('BoxOrange', '#c8682c', 0.6), ('BoxGreen', '#2f7d5c', 0.6), ('StackGrey', '#b9b7b0', 0.9)))
    colour |= {'CraneSteel': steel, 'HullBlack': hull, 'StackGrey': stack}
    white, grey, navy, red, blue, yellow = (colour[n] for n in ('JetWhite', 'JetGrey', 'TailNavy', 'TailRed', 'TailBlue', 'TailYellow'))
    out = {'round': round_things(soups, ground, tiles, tile_of, white, stack, hull, concrete)}
    raze(soups, np.array(YARD), len(CLASSES))                     # the city model took some container stacks for houses
    out['containers'] = containers(soups, ground, len(CLASSES), tile_of, (rust, orange, yellow, navy, blue, green, white, grey))
    out['quay cranes'] = [s for x in (3355, 3410, 3590, 3755, 3815, 3875) for s in quay_crane(x, -1656, 1, steel)]
    out['quay cranes'] += [s for x, y in ((3130, -1715), (3205, -1725)) for s in quay_crane(x, y + 10, 0.75, steel)]
    out['ships'] = ships(white, grey, hull, red, stack)
    out['portal cranes'] = [s for x, y in ((859, 1889), (851, 1733)) for s in portal_crane(x, y, ground.z(x, y, tile_of(x, y)) or 2, hull, grey)]
    for name, parts in out.items():
        if name != 'containers': print(f'{name}: {sum(len(s[1]) for s in parts)} triangles')
    return [s for parts in out.values() for s in parts]

# ---------------- parked planes and the Bunker Hill Monument ----------------
def loft(rings):
    """Triangles skinning a row of equal-length rings, capped, facing outward. Each piece must be convex."""
    co, tris = [], []
    for a, b in zip(rings, rings[1:]):
        v = np.array(list(a) + list(b)); k, mid = len(a), v.mean(0)
        faces = [t for i in range(k) for j in [(i + 1) % k] for t in ((i, j, k + j), (i, k + j, k + i))]
        if a is rings[0]: faces += [(0, i, i + 1) for i in range(1, k - 1)]
        if b is rings[-1]: faces += [(k, k + i, k + i + 1) for i in range(1, k - 1)]
        for f in faces:
            p = v[list(f)]; n = np.cross(p[1] - p[0], p[2] - p[0])
            if np.linalg.norm(n) < 1e-4: continue
            if n @ (p.mean(0) - mid) < 0: f = f[::-1]
            tris.append([len(co) + i for i in f])
        co += list(v)
    return co, tris

def airliner(nose, tail, z, paint, grey, fin):
    """Low-poly airliner standing on the ground at height z."""
    L = math.dist(nose, tail); R = 0.05 * L
    fwd = np.array([nose[0] - tail[0], nose[1] - tail[1], 0]) / L
    side, up, origin = np.array([-fwd[1], fwd[0], 0]), np.array([0, 0, 1]), np.array([*nose, z])
    at = lambda back, s, h: origin - fwd * back + side * s + up * h
    axis = R + 0.035 * L                       # fuselage centre above the ground
    def tube(stations, k=8, s=0.0):
        return loft([[at(t, s + r * math.cos(a), h + r * math.sin(a)) for a in np.arange(k) * 2 * math.pi / k] for t, r, h in stations])
    def slab(root, tip, thick):                # root, tip: (leading edge, trailing edge, sideways, height)
        return loft([[at(a, s, h), at(b, s, h), at(b, s, h + thick), at(a, s, h + thick)] for a, b, s, h in (root, tip)])
    parts = [(tube([(0, 0, axis - .2 * R), (.05 * L, .65 * R, axis - .1 * R), (.14 * L, R, axis), (.7 * L, R, axis), (L, .15 * R, axis + .6 * R)]), paint),
             (slab((.66 * L, .9 * L, 0, axis + .7 * R), (.93 * L, L, 0, axis + 4.2 * R), 0.004 * L), fin)]
    for d in (-1, 1):
        parts += [(slab((.36 * L, .56 * L, d * .7 * R, axis - .5 * R), (.6 * L, .66 * L, d * .46 * L, axis), .008 * L), grey),
                  (slab((.84 * L, .93 * L, d * .5 * R, axis + .3 * R), (.95 * L, .99 * L, d * .17 * L, axis + .5 * R), .005 * L), grey),
                  (tube([(.35 * L, .022 * L, axis - 1.2 * R), (.47 * L, .018 * L, axis - 1.2 * R)], 8, d * .16 * L), grey)]
    for back, s in ((.13 * L, 0), (.5 * L, -1.1 * R), (.5 * L, 1.1 * R)):
        parts.append((slab((back, back + .025 * L, s - .15 * R, 0), (back, back + .025 * L, s + .15 * R, 0), axis - .8 * R), grey))
    co, tris, cls = [], [], []
    for (c, f), colour in parts:
        tris += [[len(co) + i for i in t] for t in f]; co += c; cls += [colour] * len(f)
    return soup(co, tris, cls)

def landmarks(ground, solid, lin, granite, add_solid, tile_of):
    white, grey, navy, red, blue, yellow, purple = (solid(n, lin(h), 0.35) for n, h in (('JetWhite', '#e8e8e4'), ('JetGrey', '#8d9298'),
        ('TailNavy', '#1f3f77'), ('TailRed', '#b3262e'), ('TailBlue', '#2f7fc0'), ('TailYellow', '#e2c21c'), ('TailPurple', '#4d2a7a')))
    named, rest, n_tri = {'blue': blue, 'yellow': yellow, 'purple': purple}, 0, 0
    lines = re.split('[;\n]', PLANES)
    for line in lines:
        nose, tail, *colour = line.split(); nose, tail = (tuple(map(float, p.split(','))) for p in (nose, tail))
        x, y = (nose[0] + tail[0]) / 2, (nose[1] + tail[1]) / 2
        assert not in_box(x, y)
        if colour: fin = named[colour[0]]
        else: fin = (navy, red, blue)[rest % 3]; rest += 1
        s = airliner(nose, tail, ground.z(x, y, tile_of(x, y)) or 0.4, fin if colour in (['yellow'], ['blue']) else white, grey, fin)
        add_solid(s); n_tri += len(s[1])
    print(f'planes: {len(lines)}, {n_tri} triangles')
    x, y = MONUMENT; z = ground.z(x, y, tile_of(x, y))
    square = lambda half, h: [(x + half * math.sqrt(2) * math.cos(a), y + half * math.sqrt(2) * math.sin(a), z + h) for a in np.radians([65, 155, 245, 335])]
    add_solid(soup(*loft([square(4.6, 0), square(2.3, 62), square(0, 67)]), granite))

# ---------------- trees ----------------
def rest_ways(rest, keys):
    return [(e.get('tags', {}), scene_xy(e['geometry'])) for e in rest if e['type'] == 'way' and any(e.get('tags', {}).get(k) in v for k, v in keys)]

def photo(t, n):
    """A tile's aerial photo, n x n, first row south."""
    img = bpy.data.images.load(f'{SCENE}/bpda/x/BOS_{t}_Orthophoto_2023/BOS_{t}_Orthophoto_2023.jpg')
    img.scale(n, n); a = np.empty(n * n * 4, np.float32); img.pixels.foreach_get(a); bpy.data.images.remove(img)
    return a.reshape(n, n, 4)[:, :, :3]

def tile_box(t):                              # scene metres: x0, y0, size
    col, row = t.split('_')
    ft = 0.3048006096012192
    return ((40000 + (ord(col) - ord('H')) * 5000 - 42500) * ft, (50000 - (int(row) - 4) * 5000 - 52500) * ft, 5000 * ft)

def busy(p, t):
    """Local contrast of the aerial photo: bare winter branches are busy, grass is smooth."""
    lum = photo(t, 1250).mean(2); x0, y0, size = tile_box(t)
    q = ((p - (x0, y0)) / size * 1250).astype(int); d = np.arange(-3, 4)
    return lum[(q[:, 1, None, None] + d[:, None]).clip(0, 1249), (q[:, 0, None, None] + d[None, :]).clip(0, 1249)].std((1, 2))

def candidates(ground, tiles, tile_of):
    """(source, points n x 2, smallest scale, largest scale), in order of priority."""
    rows = csv.DictReader(open(f'{SCENE}/mapdata/trees/bprd_trees.csv', encoding='utf-8-sig'))
    ok = re.compile(r'-?\d+\.?\d*$')
    yield 'boston', scene_xy([{'lat': float(r['y_latitude']), 'lon': float(r['x_longitude'])} for r in rows
                              if ok.match(r['x_longitude'] or '') and ok.match(r['y_latitude'] or '')]), .55, .85
    rest = osm('rest')
    yield 'osm nodes', scene_xy([e for e in rest if e['type'] == 'node']), .55, .85
    width = {'residential': 8, 'unclassified': 8, 'tertiary': 12, 'secondary': 14}; pts = []
    for tags, line in rest_ways(rest, [('highway', width)]):
        w = width[tags['highway']]
        for a, b in zip(line, line[1:]):
            L = math.dist(a, b)
            if L < 1: continue
            u = (b - a) / L; nrm = np.array([-u[1], u[0]]); d = rng.uniform(3, 9)
            while d < L - 3:
                for side in (-1, 1):
                    if rng.random() < 0.8: pts.append(a + u * d + nrm * side * (w / 2 + 1.8))
                d += rng.uniform(8, 11)
    # the city's terrain covers Boston only, so no terrain means another town
    yield 'streets', np.array([p for p in pts if ground.hit(ground.terrain.get(tile_of(*p)), *p) is None]), .55, .85
    pts = []
    for _, ring in rest_ways(rest, [('leisure', ['park']), ('landuse', ['cemetery', 'forest']), ('natural', ['wood'])]):
        g = np.stack(np.meshgrid(*(np.arange(lo, hi, 10.5) for lo, hi in zip(ring.min(0), ring.max(0))), indexing='ij'), -1).reshape(-1, 2)
        if not len(g): continue
        g = g + rng.uniform(-4, 4, g.shape); g = g[inside(g, ring)]
        pts += [(x, y) for x, y in g if noise.noise(Vector((x * 0.014, y * 0.014, 0.5))) + rng.uniform(-0.25, 0.25) >= -0.05]
    pts = np.array(pts); names = np.array([tile_of(*p) for p in pts]); keep = np.zeros(len(pts), bool)
    for t in sorted(set(names) & tiles):
        keep[names == t] = busy(pts[names == t], t) > 0.045
    print(f'groves: {(~keep).sum()} of {len(pts)} spots are smooth ground or off the map')
    yield 'groves', pts[keep], .75, 1.25

def trees(soups, ground, tiles, existing, n_classes, tile_of):
    """New trees: positions, variants, scales, turns."""
    g = occupancy(soups, 2, n_classes); near = g.copy()
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1): near |= np.roll(g, (dx, dy), (0, 1))     # on a building or within 2 m of one
    spots = {}
    def cell(x, y): return int(x // 7), int(y // 7)
    for x, y in existing: spots.setdefault(cell(x, y), []).append((x, y))
    out, source = [], []
    for name, p, s0, s1 in candidates(ground, tiles, tile_of):
        ok = ~inside(p, AIRPORT) & ~((p >= BOX[:2]) & (p <= BOX[2:])).all(1)
        p = p[ok]; p = p[~on(near, p, 2)]
        for x, y in p.tolist():
            t = tile_of(x, y)
            if t not in tiles: continue
            i, j = cell(x, y)
            if any((x - a) ** 2 + (y - b) ** 2 < 49 for di in (-1, 0, 1) for dj in (-1, 0, 1) for a, b in spots.get((i + di, j + dj), ())): continue
            z = ground.z(x, y, t)
            if z is None: continue
            spots.setdefault((i, j), []).append((x, y))
            out.append((x, y, z - 0.2, rng.uniform(s0, s1))); source.append(name)
    print(f'tree spots: {len(out)}')
    keep = np.linspace(0, len(out) - 1, min(len(out), MAX_TREES)).astype(int)
    out = np.array(out, np.float32)[keep]
    assert not any(in_box(x, y) for x, y in out[:, :2])
    names, counts = np.unique(np.array(source)[keep], return_counts=True)
    print('new trees:', len(out), dict(zip(names.tolist(), counts.tolist())))
    return out[:, :3], rng.integers(0, 4, len(out)).astype(np.int32), out[:, 3], rng.uniform(0, 6.283, len(out)).astype(np.float32)

# ---------------- single landmarks: repaint or reshape what the city model has, then add to it ----------------
def faces(have, ring, margin=1.0):
    """(soup, triangle numbers, their centres) for triangles centred in the outline or within `margin` of it."""
    ring = np.asarray(ring, float); e = np.roll(ring, -1, 0) - ring; lo, hi = ring.min(0) - margin, ring.max(0) + margin
    for s, c in have:
        j = np.flatnonzero(((c[:, :2] >= lo) & (c[:, :2] <= hi)).all(1))
        if not len(j): continue
        p = c[j, :2]
        t = np.clip(((p[:, None] - ring) * e).sum(2) / (e * e).sum(1).clip(1e-9), 0, 1)
        near = np.linalg.norm(p[:, None] - ring - e * t[:, :, None], axis=2).min(1) < margin
        j = j[inside(p, ring) | near]
        if len(j): yield s, j, c[j]

def paint(have, ring, cls, margin=1.0, bh=None, steep=0.5):
    for s, j, _ in faces(have, ring, margin):
        j = j[np.abs(s[2][j, 2]) < steep]
        s[3][j] = cls
        if bh is not None: s[6][j] = bh

def box(c, w, d, z0, z1, cls, turn=0.0, **face):
    """A closed block, w along the `turn` direction (degrees from east)."""
    a = math.radians(turn); u, v = np.array([math.cos(a), math.sin(a)]) * w / 2, np.array([-math.sin(a), math.cos(a)]) * d / 2
    q = [np.asarray(c, float) + i * u + j * v for i, j in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    return soup(*loft([[(*p, z) for p in q] for z in (z0, z1)]), cls, **face)

def raze(soups, ring, classes=256):
    """Take away the buildings (classes below `classes`) that stand mostly inside the outline."""
    for parts in soups.values():
        for i, part in enumerate(parts):
            co, tv, seed = part[0], part[1], part[4]
            m = co[tv].mean(1)[:, :2]; within = ((m >= ring.min(0)) & (m <= ring.max(0))).all(1)
            if not within.any() or part[3][0] >= classes: continue
            within[within] = inside(m[within], ring)
            key, inv = np.unique(seed, return_inverse=True)
            gone = (np.bincount(inv, within) > 0.5 * np.bincount(inv))[inv]
            if gone.any(): parts[i] = (co,) + tuple(a[~gone] for a in part[1:7]) + (part[7],)

def stata(soups, ground, tile_of, brick, colour):
    """Gehry's building by hand: a brick base and two brick towers, then leaning metal, white and yellow volumes."""
    e = next(e for e in osm('buildings') if 'Stata' in e.get('tags', {}).get('name', '') and e['type'] == 'way')
    p = outline(open_ring(e)); raze(soups, p)
    z = ground.z(*p.mean(0), tile_of(*p.mean(0))) or 0.4
    silver, white, yellow = (colour[n] for n in ('RailSilver', 'JetWhite', 'TailYellow'))
    out = [soup(*house(simplify(np.vstack([p, p[:1]]), 2.5)[:-1], z, 14, brick, False, seed=0.3)[:2], brick, 0.3, z, 14)]
    for x, y, w, d, top, turn in ((-2081, 471, 18, 20, 18, 5), (-2105, 479, 14, 11, 16, -30)):       # the lower brick blocks south
        out.append(box((x, y), w, d, z + 12, z + top, brick, turn, seed=0.3, base=z, bh=top))
    for x, y, top, turn in ((-2108, 511, 43, 35), (-2045, 537, 38, -15)):
        out.append(box((x, y), 26, 22, z + 14, z + top, brick, turn, seed=0.3, base=z, bh=top))
    def lean(x, y, w, d, top, cls, turn, dx, dy):
        a = math.radians(turn); i, j = np.array([math.cos(a), math.sin(a)]) * w / 2, np.array([-math.sin(a), math.cos(a)]) * d / 2
        q = [(x, y) + s * i + t * j for s, t in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        return soup(*loft([[(*v, z + 13) for v in q], [(v[0] + dx, v[1] + dy, z + top) for v in q]]), cls)
    out += [lean(*v) for v in (
        (-2071, 530, 9, 9, 30, silver, 20, 2, 1), (-2059, 531, 12, 10, 28, silver, -30, -1, 2), (-2063, 550, 12, 10, 26, white, 10, 1, -1),
        (-2046, 521, 14, 10, 24, white, 35, -2, -1), (-2033, 517, 12, 10, 22, white, -20, 2, 0), (-2037, 506, 10, 9, 18, silver, 50, 1, -2),
        (-2059, 489, 10, 16, 22, silver, -35, -2, 1), (-2052, 497, 9, 12, 26, silver, 15, 1, 2), (-2084, 499, 12, 12, 27, white, 40, -1, -2),
        (-2069, 497, 9, 14, 20, white, -10, 2, -1), (-2066, 519, 10, 10, 24, yellow, 25, -2, 2), (-2094, 521, 10, 10, 34, white, -40, 1, 1),
        (-2086, 513, 8, 8, 31, yellow, 5, 3, 0), (-2021, 546, 11, 11, 30, silver, 30, 0, -2), (-2075, 548, 10, 9, 24, white, -25, 1, 2),
        (-2069, 541, 9, 9, 29, silver, 45, -2, 0), (-2053, 543, 12, 11, 27, white, -40, 2, -1), (-2039, 553, 13, 11, 22, white, 20, -1, -2),
        (-2045, 528, 10, 10, 32, silver, 10, 1, 1), (-2030, 528, 11, 9, 24, silver, -30, -2, 1), (-2024, 540, 9, 12, 20, white, 15, 2, 0),
        (-2056, 508, 9, 12, 25, silver, 55, -1, 2), (-2048, 513, 10, 9, 21, white, -15, 2, 1), (-2077, 521, 9, 10, 28, white, 30, 1, -2),
        (-2076, 505, 10, 9, 23, silver, -50, -2, -1), (-2091, 503, 8, 9, 25, yellow, 20, 1, 2), (-2105, 496, 9, 12, 22, silver, 40, 2, -1),
        (-2096, 533, 9, 10, 20, white, -20, -1, -1))]
    return out + [tube([(z + 13, r), (z + top, r - 0.5)], c, silver, 8)
                  for c, r, top in (((-2099, 535), 6, 27), ((-2087, 541), 6, 31), ((-2020, 550), 4.5, 28), ((-2073, 534), 5, 24), ((-2098, 489), 5, 20))]

def substation(ground, tile_of, grey, steel):
    """Rows of steel portal frames at the Seaport substation, with transformers between."""
    z_at = lambda x, y: ground.z(x, y, tile_of(x, y)) or 0.4
    spots = [(x, y, -12) for y in (-1728, -1744, -1760, -1776, -1792) for x in (2269, 2284, 2299, 2313)]
    spots += [(x, y, 0) for y in range(-1855, -1975, -13) for x in (2262, 2276, 2290)]
    out = []
    for n, (x, y, turn) in enumerate(spots):
        z = z_at(x, y); h = 10 + n % 4
        d = 6 * np.array([math.cos(math.radians(turn)), math.sin(math.radians(turn))])
        a, b = np.array((x, y)) - d, np.array((x, y)) + d
        out += [beam((*a, z - 1), (*a, z + h), 0.5, steel), beam((*b, z - 1), (*b, z + h), 0.5, steel), beam((*a, z + h), (*b, z + h), 0.5, steel)]
        if n % 4 == 1: out.append(box((x, y - 6), 5, 4, z - 0.5, z + 5, grey))
    return out

def landmark_fixes(soups, ground, tile_of, CLASSES, colour):
    out = {'Stata': stata(soups, ground, tile_of, CLASSES.index('brick'), colour)}
    raze(soups, np.array(square(1560, 3190, 1600, 3225)))                  # the city model has a house in the Mystic here
    for gone in (square(-2802, -2698, -2755, -2645), square(2652, 3232, 2722, 3282)):      # posts in a playground; the domes' drums
        raze(soups, np.array(gone), len(CLASSES))
    have = [(s, s[0][s[1]].mean(1)) for parts in soups.values() for s in parts if len(s[3]) and s[3][0] < len(CLASSES)]
    brick, granite, concrete, glass, limestone = (CLASSES.index(n) for n in ('brick', 'granite', 'concrete', 'glass', 'limestone'))
    white, grey, stone, green, red = (colour[n] for n in ('JetWhite', 'JetGrey', 'Limestone', 'FenwayGreen', 'TailRed'))
    steel = colour['CraneSteel']
    z_at = lambda x, y: ground.z(x, y, tile_of(x, y)) or 0.4
    top_at = lambda ring: max((s[0][s[1][j], 2].max() for s, j, _ in faces(have, ring)), default=0)
    # the Seaport's long terminal buildings are pale concrete
    for x0, y0, x1, y1 in ((2540, -1420, 3140, -1355), (2500, -1510, 3170, -1420)):
        paint(have, square(x0, y0, x1, y1), limestone, 0)
    out['substation'] = substation(ground, tile_of, grey, steel)
    # bleachers beside the track, and the scrap yard's conveyor and cranes
    out['bleachers'] = [box((x + side * i * 3, -3665), 3, 60, z_at(x, -3665) - 1, z_at(x, -3665) + h, grey)
                        for x, side in ((1198, -1), (1302, 1)) for i, h in enumerate((1.7, 3.4, 5))]
    z = z_at(160, 3725)
    works = [beam((182, 3742, z + 1), (150, 3705, z + 14), 1.6, grey)]
    works += [beam((x, y, z - 1), (x, y, z + h), 0.7, steel) for x, y, h in ((171, 3729, 5), (160, 3717, 9), (151, 3706, 13))]
    for x, y, dx, dy in ((160, 3734, -16, -8), (112, 3612, 6, 17)):
        z = z_at(x, y)
        works += [box((x, y), 6, 4, z - 0.5, z + 3, colour['TailYellow']), beam((x, y, z + 3), (x + dx, y + dy, z + 15), 0.9, colour['TailYellow'])]
    out['scrap yard'] = works
    # MIT: pale stone instead of brick, the domes, the reactor
    mapped = [(e.get('tags', {}), open_ring(e)) for e in osm('buildings') if e['type'] == 'way' and len(e['geometry']) >= 4]
    for tags, edge in mapped:
        c = edge.mean(0)
        if tags.get('ref') in MIT and -2420 < c[0] < -2020 and 60 < c[1] < 420: paint(have, edge, limestone, 1.5)
        if tags.get('name') == 'Don Orione Home': paint(have, edge, brick, 3)     # not tall: it stands on a 46 m hill
        if tags.get('name') == 'Madonna Queen of the Universe Shrine':             # the statue was modelled as a 30 m block
            for s, j, _ in faces(have, edge, 3):
                v = np.unique(s[1][j]); s[0][v, 2] = np.minimum(s[0][v, 2], 44); s[6][j] = np.minimum(s[6][j], 44)
    for c, r in (((-2188, 302), 19.5), ((-2277.5, 238), 12.5)):               # the lidar's mound under each dome goes
        for (co, *_), _ in have: co[(np.hypot(*(co[:, :2] - c).T) < r) & (co[:, 2] > 41), 2] = 41
    z = z_at(-2561, 349)
    out['MIT'] = [tube([(40, 18), (42, 18), (42, 17.5), (44, 17.5), (44, 17), (46.5, 17), (46.5, 16), (49.2, 14.3), (51.2, 11), (52.4, 6.5), (52.9, 0)], (-2188, 302), stone, 24),
                  tube([(40, 12.3), (42.5, 12.3), (42.5, 11.8), (43.5, 11.8), (43.5, 11), (45.5, 9.8), (46.9, 7.6), (47.7, 4.5), (48, 0)], (-2277.5, 238), stone, 24),
                  tube([(z - 2, 12), (z + 17, 12), (z + 20, 10.5), (z + 22, 7), (z + 23, 0)], (-2561, 349), white)]
    # mapped heights the city model missed
    for tags, edge in mapped:
        ref, c = tags.get('ref'), edge.mean(0)
        if ref not in ('76', 'E52', 'E40', '46') or near_box(edge.min(0), edge.max(0)): continue
        mine = []
        for s, j, _ in faces(have, edge, 1.5):
            for seed in np.unique(s[4][j]):
                tri = np.flatnonzero(s[4] == seed)
                if np.isin(tri, j).mean() > 0.9: mine.append((s, tri))
        if not mine: continue
        g = z_at(*c); tall = max(s[0][s[1][tri], 2].max() for s, tri in mine) - g
        f = height(tags) / max(tall, 1)
        if f < 1.15: continue
        for s, tri in mine:
            v = np.unique(s[1][tri]); v = v[s[0][v, 2] > g]
            s[0][v, 2] = g + (s[0][v, 2] - g) * f; s[6][tri] *= f
        print(f'raised {ref} by {f:.2f}')
    # Fenway Park: green walls round the field, plain brick outside, light towers
    # (panels and sign are 2.4 m deep so that the 2.2 m cells of the crash height map catch them)
    field = np.array([-2620, -1170])
    for s, j, c in faces(have, FENWAY, 2):
        wall = np.abs(s[2][j, 2]) < 0.5; j, c = j[wall], c[wall]
        inward = (s[2][j, :2] * (field - c[:, :2])).sum(1) > 0
        s[3][j] = np.where(inward, green, brick); s[6][j] = 0
    for s, j, _ in faces(have, square(-2740, -1156, -2655, -1104), 0):         # the corner outside the outline that stayed beige
        j = j[(s[3][j] == limestone) & (np.abs(s[2][j, 2]) < 0.5)]; s[3][j] = brick; s[6][j] = 0
    # East Boston's rail cut is a slope with brush, not a concrete wall: earth, its foot 5 m out towards the tracks
    a, along = np.array([4060, 2681]), np.array([1, 1]) / math.sqrt(2)           # the tracks' axis (the map data has no rails)
    slope = []
    for s, j, _ in faces(have, square(4060, 2720, 4300, 2900), 0):
        j = j[(s[3][j] == granite) & (np.abs(s[2][j, 2]) < 0.5) & (np.abs(s[2][j, :2] @ along) < 0.5)]
        h = s[0][s[1][j], 2]
        for v in np.unique(s[1][j][h < h.max(1, keepdims=True) - 1]):
            p = s[0][v, :2]
            to = a + along * ((p - a) @ along) - p; d = np.linalg.norm(to)
            if 2 < d < 20: s[0][v, :2] = p + to / d * min(5, d - 2)
        t = s[0][s[1][j]]; n = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
        s[2][j] = n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
        s[7][s[1][j]] = s[2][j][:, None]; s[3][j] = colour['Earth']
        t = s[0][s[1][j]]; slope += list(t[((a - t.mean(1)[:, :2]) * s[2][j, :2]).sum(1) > 0])        # the faces the tracks see
    t = np.array(slope); area = np.cumsum(np.linalg.norm(np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]), axis=1))
    i = np.arange(30); q = t[np.searchsorted(area, (i + 0.5) / 30 * area[-1])]
    r, v = np.sqrt(i * 0.618 % 1), i * 0.414 % 1
    BUSHES[:] = q[:, 0] * (1 - r)[:, None] + q[:, 1] * (r * (1 - v))[:, None] + q[:, 2] * (r * v)[:, None] - (0, 0, 0.6)
    z = z_at(*field); out['Fenway'] = []
    for x, y in ((-2660, -1102), (-2580, -1102), (-2515, -1126), (-2503, -1190), (-2565, -1237), (-2645, -1256), (-2699, -1205), (-2699, -1143)):
        turn = math.degrees(math.atan2(field[1] - y, field[0] - x)) + 90
        out['Fenway'] += [beam((x, y, z), (x, y, z + 38), 1.4, steel), box((x, y), 14, 2.4, z + 38, z + 45, white, turn)]
    # the Citgo sign
    c = np.array([-2500, -940]); z = top_at(circle(*c, 14)); u = np.array([-1, 1]) / math.sqrt(2); n = np.array([1, 1]) / math.sqrt(2)
    out['Citgo'] = [box(c, 18, 2.4, z + 3, z + 21, white, 135)]
    out['Citgo'] += [beam((*(c + u * a), z - 1), (*(c + u * a), z + 4), 0.6, steel) for a in (-7, 7)]
    for side in (1, -1):
        at = lambda a, h: (*(c + u * a * side + n * 1.25 * side), z + h)
        out['Citgo'].append(soup([at(-7, 7), at(0, 19), at(7, 7)], [(0, 2, 1)], red))
    # the lattice domes by Chelsea's creek
    out['domes'] = []
    for x, y, r in ((2700, 3246, 13), (2673, 3249, 8), (2701, 3266, 8.5)):
        bm = bmesh.new(); bmesh.ops.create_icosphere(bm, subdivisions=2, radius=r); c = np.array([x, y, z_at(x, y)])
        out['domes'] += [beam(c + e.verts[0].co, c + e.verts[1].co, 0.3, steel) for e in bm.edges if min(v.co.z for v in e.verts) > -0.1]
        bm.free()
    # Conley's yard cranes, parked
    out['yard cranes'] = []
    for x, y in ((3883, -1940), (3915, -1936), (3941, -1932), (3955, -1931)):
        z = z_at(x, y)
        out['yard cranes'] += [beam((x + i, y + j, z - 0.5), (x + i, y + j, z + 20), 1.1, white) for i in (-4, 4) for j in (-12, 12)]
        out['yard cranes'] += [beam((x + i, y - 12.5, z + 20), (x + i, y + 12.5, z + 20), 1.4, white) for i in (-4, 4)]
    # Logan control tower
    for s, j, _ in faces(have, circle(3875, 1000, 24), 0):
        j = j[(s[3][j] == concrete) & (s[6][j] >= 80)]; s[1][j] = s[1][j, :1]                # collapsed triangles are not written
    z = z_at(3875, 1000); at = lambda dx: (3875 + dx, 1000)
    out['tower'] = [box(at(d), 7, 12, z - 2, 62, concrete) for d in (-8, 8)] + [box(at(0), 9, 7, h, h + 3, concrete) for h in (20, 38, 54)]
    out['tower'] += [box(at(0), 24, 16, 62, 74, concrete),
                     soup(*loft([ring(at(0), r, h, 8) for h, r in ((74, 6), (82, 7))]), glass, base=z, bh=90),
                     tube([(82, 7.3), (83, 3), (84, 0.4), (87, 0.3)], at(0), white, 8)]
    # fort, pavilion, hill-top statue
    paint(have, circle(4470, -2040, 120, 24), granite, 0, bh=0)
    paint(have, circle(2413, -920, 48, 24), white, 0, bh=0, steep=0.75)      # the tent's sides lean in
    c = (4913, 3673); z = 44                                                    # on the shrine's tower, as the photo's shadow shows
    out['statue'] = [box(c, 7, 7, z - 2, z + 5, stone), tube([(z + 5, 2.2), (z + 12, 1.1), (z + 13.5, 0.5)], c, white, 8),
                     tube([(z + 13.5, 0.4), (z + 14.2, 0.9), (z + 15.3, 0.8), (z + 16, 0.2)], c, white, 8),
                     beam((*c, z + 11), (4910, 3673, z + 14.5), 0.6, white)]
    # Boston Sand & Gravel
    z = z_at(-205, 1600); u = np.array([1, -1]) / math.sqrt(2); n = np.array([1, 1]) / math.sqrt(2)
    out['gravel'] = [box((-205, 1600), 18, 14, z - 2, z + 24, grey, -45)]
    out['gravel'] += [tube([(z - 2, 2.5), (z + 20, 2.5), (z + 22, 0)], np.array([-205, 1600]) + n * 10 + u * a, concrete, 12) for a in (-8, -2.7, 2.7, 8)]
    a, b = np.array([-165, 1575, z + 18]), np.array([-65, 1475, z + 8])
    out['gravel'].append(beam(a, b, 2.2, grey))
    for t in (0.05, 0.35, 0.65, 0.95):
        q = a + (b - a) * t; out['gravel'].append(beam((q[0], q[1], z - 1), q, 0.8, steel))
    # a ship in Dry Dock 3
    hull = [(2968, -1249), (3055, -1248), (3068, -1261), (3055, -1274), (2968, -1273)]
    out['dry dock'] = [soup(*loft([[(*p, h) for p in hull] for h in (-4, 7.8)]), colour['HullBlack']),
                       soup(*loft([[(*p, h) for p in hull] for h in (7.8, 8)]), grey),
                       box((3030, -1261), 50, 22, 8, 19, white), box((3043, -1261), 14, 16, 19, 22, white)]
    for name, parts in out.items(): print(f'{name}: {sum(len(q[1]) for q in parts)} triangles')
    return [q for parts in out.values() for q in parts]

# ---------------- trains, trailers, boats and jets, spotted on the aerial photos (spots.json) ----------------
def prism(at, profile, width, skip=()):
    """A side view (along, up), counter-clockwise, drawn out to `width`; `at(along, side, up)` places it. Edges in `skip` stay open."""
    n = len(profile); co = [at(a, side, h) for side in (-width / 2, width / 2) for a, h in profile]
    tris = [t for i in range(n) if i not in skip for j in [(i + 1) % n] for t in ((i, j, n + j), (i, n + j, n + i))]
    tris += [t for i in range(1, n - 1) for t in ((0, i + 1, i), (n, n + i, n + i + 1))]
    return co, tris

def frame(x, y, z, heading):
    """(along, side, up) -> scene, along the heading, side to its right."""
    c, s = math.cos(heading), math.sin(heading)
    return lambda a, side, h: (x + c * a + s * side, y + s * a - c * side, z + h)

def vehicles(ground, tile_of, colour):
    seen = spots()
    white, grey, red, purple, silver, freight, stack = (colour[n] for n in ('JetWhite', 'JetGrey', 'TailRed', 'TailPurple', 'RailSilver', 'Freight', 'StackGrey'))
    busses = colour['BusWhite']
    z_at = lambda x, y: ground.z(x, y, tile_of(x, y)) or 0.4
    out = {k: [] for k in ('trains', 'trailers', 'boats', 'jets')}
    def put(kind, shape, cls): out[kind].append(soup(*shape, cls))
    for x0, y0, x1, y1, n in seen['trains']:
        a, b = np.array([x0, y0]), np.array([x1, y1]); step = math.dist(a, b) / n
        if near_box(np.minimum(a, b), np.maximum(a, b)): continue
        heading = math.atan2(y1 - y0, x1 - x0)
        single = n == 1 and math.dist(a, (-240, 1545)) < 80           # short freight cars, spotted end to end
        L = step if single else step - 1
        body = purple if abs(step - 26) < 2.5 else red if abs(step - 20) < 2.5 else None
        for i in range(n):
            x, y = a + (b - a) * (i + 0.5) / n; at = frame(x, y, z_at(x, y) + 0.3, heading)
            car = prism(at, [(-L / 2, 0), (L / 2, 0), (L / 2, 4.4), (-L / 2, 4.4)], 3.1, skip=(0,))
            put('trains', car, freight if body is None else silver)
            if body is not None:                   # a band along both long sides
                for side in (-1.57, 1.57):
                    q = [at(-L / 2, side, 1.4), at(L / 2, side, 1.4), at(L / 2, side, 2.3), at(-L / 2, side, 2.3)]
                    put('trains', (q, [(0, 1, 2), (0, 2, 3)] if side > 0 else [(0, 2, 1), (0, 3, 2)]), body)
    count = 0
    for x0, y0, x1, y1, n, heading, *length in seen['trailers']:
        bus = (-30 < x0 < 170 and -1870 < y0 < -1690) or math.dist((x0, y0), (20, -2650)) < 80      # parked buses
        L = length[0] if length else 12 if bus else 13.6
        nose_to_tail = n > 1 and abs(math.cos(math.atan2(y1 - y0, x1 - x0) - math.radians(heading))) > 0.7
        if nose_to_tail: L = min(L, math.dist((x0, y0), (x1, y1)) / n - 1)
        for i in range(n):
            x, y = x0 + (x1 - x0) * (i + 0.5) / n, y0 + (y1 - y0) * (i + 0.5) / n
            if near_box((x - 8, y - 8), (x + 8, y + 8)): continue
            at = frame(x, y, z_at(x, y), math.radians(heading)); count += 1; h = L / 2
            cab = not bus and not nose_to_tail and count % 3 == 0
            floor, top = (0.4, 3.4) if bus else (1.1, 4)
            nose = [(h, 3.2), (h - 2, top)] if cab else [(h, top)]
            put('trailers', prism(at, [(-h, floor), (h, floor), *nose, (-h, top)], 2.6, skip=(0,)), busses if bus else white if count * 7 % 5 else stack)
    for i, (x, y, heading, L) in enumerate(seen['boats']):
        if near_box((x - L, y - L), (x + L, y + L)): continue
        dry = ground.z(x, y, tile_of(x, y)); at = frame(x, y, 0.3 if dry is None else dry + 0.8, math.radians(heading)); w = 0.3 * L
        hull = [(-0.5, -0.45), (0.15, -0.5), (0.5, 0), (0.15, 0.5), (-0.5, 0.45)]
        co = [at(a * L, b * w, h) for h in (0, 1.3) for a, b in hull]
        put('boats', (co, [t for k in range(5) for j in [(k + 1) % 5] for t in ((k, j, 5 + j), (k, 5 + j, 5 + k))] + [(5, 6, 7), (5, 7, 8), (5, 8, 9)]), white)
        put('boats', prism(at, [(-0.3 * L, 1.3), (0.12 * L, 1.3), (-0.22 * L, 2.6)], 0.6 * w, skip=(0,)), grey if L < 15 else white)
        if L >= 15: put('boats', prism(at, [(-0.27 * L, 2.6), (-0.1 * L, 2.6), (-0.22 * L, 3.9)], 0.4 * w, skip=(0,)), grey)
        elif i % 2 and dry is None:
            q = [at(0.05 * L, -0.12, 1.3), at(0.05 * L, 0.12, 1.3), at(0.05 * L, 0, 1.3 + 1.2 * L)]
            put('boats', (q, [(0, 1, 2), (0, 2, 1)]), grey)
    fins = {'blue': colour['TailBlue'], 'yellow': colour['TailYellow'], 'purple': purple, 'red': red, 'navy': colour['TailNavy']}
    for nx, ny, tx, ty, name in seen['jets']:
        x, y = (nx + tx) / 2, (ny + ty) / 2
        if near_box((min(nx, tx) - 30, min(ny, ty) - 30), (max(nx, tx) + 30, max(ny, ty) + 30)): continue
        fin = fins.get(name, colour['TailNavy'])
        out['jets'].append(airliner((nx, ny), (tx, ty), z_at(x, y), fin if name in ('yellow', 'blue') else white, grey, fin))
    for name, parts in out.items():
        print(f'{name}: {sum(len(q[1]) for q in parts)} triangles')
    return [q for parts in out.values() for q in parts]

# ---------------- the land beyond the photo tiles ----------------
QUINCY = """42.25,-70.90 42.255,-70.950 42.264,-70.956 42.268,-70.995 42.280,-71.012 42.292,-71.004 42.300,-71.005
42.299,-71.031 42.290,-71.030 42.287,-71.043"""

@functools.cache
def shore():
    """Coast rings in scene metres. The mapped mainland is cut off straight in the south: give it Quincy's shore."""
    d = json.load(open(f'{SCENE}/osm/scene.json')); lat0, lon0 = d['origin']; k = math.cos(math.radians(lat0)) * 111320
    quincy = [((float(lon) - lon0) * k, (float(lat) - lat0) * 110540) for lat, lon in (v.split(',') for v in QUINCY.split())]
    main = d['land'][0]; cut = [i for i, (x, y) in enumerate(main) if abs(x - 1023.6) < 1 and y < -39000]
    assert len(cut) == 1
    main[cut[0]:cut[0] + 1] = [(quincy[0][0], -40000)] + quincy
    return [scene_xy([{'lat': y / 110540 + lat0, 'lon': x / k + lon0} for x, y in r]) for r in d['land']]

def far_land(rings, tiles, tile_of):
    """Triangles (n x 3 x 2, counter-clockwise) of the land outside the photo tiles, cut along the tile edges."""
    pts, polys = [], []
    for r in rings:
        r = r[np.linalg.norm(r - np.roll(r, 1, 0), axis=1) > 0.05]
        if len(r) < 3: continue
        polys.append(list(range(len(pts), len(pts) + len(r)))); pts += [Vector(p) for p in r.tolist()]
    co, _, tris = geometry.delaunay_2d_cdt(pts, [], polys, 1, 0.01)[:3]
    bm = bmesh.new(); v = [bm.verts.new((*p, 0)) for p in co]
    for t in tris: bm.faces.new([v[i] for i in t])
    for axis in ((1, 0, 0), (0, 1, 0)):
        for k in range(-5, 7):
            at = (5000 * k - 2500) * 0.3048006096012192
            bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(at * axis[0], at * axis[1], 0), plane_no=axis)
    out = []
    for f in bm.faces:
        if tile_of(*f.calc_center_median().xy) in tiles: continue
        q = [l.vert.co.xy for l in f.loops]
        for b, c in zip(q[1:], q[2:]):
            area = (b - q[0]).cross(c - q[0])
            if abs(area) > 1e-3: out.append((q[0], b, c) if area > 0 else (q[0], c, b))
    bm.free()
    return np.array(out, np.float32)

def on_land(rings, p):
    """Even-odd test of many points against all coast rings."""
    out = np.zeros(len(p), bool)
    for at in range(0, len(p), 4000):
        for r in rings: out[at:at + 4000] ^= inside(p[at:at + 4000], r)
    return out
