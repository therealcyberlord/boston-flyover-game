"""More detail away from downtown, added by export_city.py: wall classes, OSM buildings, parked planes, a monument, trees.
Map data lives next to the scene. Nothing here touches the race box.
"""
import bpy, sys, os, csv, json, math, re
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
def reclass(soups, CLASSES, tile_of):
    cid = CLASSES.index
    ribbon = [[v for v in range(256) if 0.82 < v / 255 * 7.1 % 1 < 0.98 and lo <= v / 255 < hi][::3] for lo, hi in ((0, .34), (.34, .67), (.67, 1.01))]
    old = [cid(n) for n in ('brick', 'brownstone', 'limestone')]
    count = {}
    for t, parts in soups.items():
        for co, tv, _, cls, seed, _, bh, _ in parts:
            if cls[0] >= len(CLASSES): continue
            key, first, inv = np.unique(seed, return_index=True, return_inverse=True)
            lo, hi = np.full((len(key), 3), np.inf), np.full((len(key), 3), -np.inf)
            np.minimum.at(lo, np.repeat(inv, 3), co[tv.ravel()]); np.maximum.at(hi, np.repeat(inv, 3), co[tv.ravel()])
            mid = (lo + hi) / 2; airport = inside(mid[:, :2], AIRPORT); area = np.prod(hi[:, :2] - lo[:, :2], axis=1)
            new_c, new_s = cls[first].copy(), key.copy()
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
                if c != new_c[i]:
                    assert not in_box(x, y)
                    new_c[i] = c; count[CLASSES[c]] = count.get(CLASSES[c], 0) + 1
            changed = (new_c != cls[first])[inv]       # elsewhere a building may mix classes: leave it alone
            cls[changed] = new_c[inv][changed]; seed[:] = new_s[inv]
    print('re-classed buildings:', count)

# ---------------- occupancy ----------------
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

def house(p, z, h, cls, gable):
    """Walls and roof on a counter-clockwise outline p; with gable, p is a rectangle, long side first."""
    n, top, seed = len(p), z + h, rng.random()
    co = [(x, y, zz) for zz in (z - 2, top) for x, y in p]
    walls = [t for i in range(n) for j in [(i + 1) % n] for t in ((i, j, n + j), (i, n + j, n + i))]
    if gable:                                  # ridge points 8 and 9 sit over the middle of the short sides
        rise = rng.uniform(2.2, 3.2)
        co += [(*(p[i] + p[j]) / 2, top + rise) for i, j in ((1, 2), (3, 0))]
        walls += [(5, 6, 8), (7, 4, 9)]
        roof = [(4, 5, 8), (4, 8, 9), (6, 7, 9), (6, 9, 8)]
    else:
        roof = []
        for t in geometry.tessellate_polygon([[Vector((*q, 0)) for q in p]]):
            a, b, c = (p[i] for i in t)
            up = (b - a)[0] * (c - a)[1] - (b - a)[1] * (c - a)[0] > 0
            roof.append(tuple(n + i for i in (t if up else t[::-1])))
    return co, walls + roof, cls, seed, [z] * len(walls) + [0.0] * len(roof), h

def buildings(soups, ground, tiles, CLASSES, tile_of):
    built = occupancy(soups, 4, len(CLASSES)); found = []
    for e in osm('buildings'):
        if e['type'] != 'way' or len(e['geometry']) < 4: continue     # the download has no outlines for relations
        ring = e['geometry']
        p = scene_xy(ring[:-1] if ring[0] == ring[-1] else ring)
        if near_box(p.min(0), p.max(0)): continue
        mid = p.mean(0); t = tile_of(*mid)
        if math.dist(mid, MONUMENT) < 15: continue                    # landmarks() builds it as an obelisk
        if t not in tiles or on(built, mid, 4) or on(built, p, 4).mean() >= 0.25: continue
        far = int(np.hypot(*(p - p[0]).T).argmax())
        p = np.vstack([simplify(p[:far + 1])[:-1], simplify(np.vstack([p[far:], p[:1]]))[:-1]])
        area = abs(area_of(p))
        if len(p) < 3 or area < 45: continue
        if area_of(p) < 0: p = p[::-1]
        tags = e.get('tags', {}); h = height(tags) * rng.uniform(0.85, 1.15)
        box, box_area = smallest_box(p)
        gable = area < 300 and area > 0.85 * box_area and tags.get('building') in ('yes', 'house', 'detached', 'semidetached_house', 'terrace', 'residential')
        if gable: p = box
        z = ground.z(*mid, t) or 0.4
        found.append((area, len(found), t, house(p, z, h, CLASSES.index(wall_class(area, h)), gable)))
    total, per_tile = 0, {}
    for area, i, t, b in sorted(found, key=lambda f: (-f[0], f[1])):
        if total + len(b[1]) > MAX_TRIS: break
        total += len(b[1]); per_tile.setdefault(t, []).append(b)
    for t, blds in sorted(per_tile.items()):
        co, tris, cls, seed, base, bh = [], [], [], [], [], []
        for c, f, k, s, z, h in blds:
            tris += [[len(co) + i for i in tri] for tri in f]; co += c
            cls += [k] * len(f); seed += [s] * len(f); base += z; bh += [h] * len(f)
        soups.setdefault(t, []).append(soup(co, tris, cls, seed, base, bh))
    n = sum(map(len, per_tile.values()))
    print(f'new buildings: {n} of {len(found)} candidates, {total} triangles')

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

def busy(p, t, tile_box):
    """Local contrast of the aerial photo: bare winter branches are busy, grass is smooth."""
    img = bpy.data.images.load(f'{SCENE}/bpda/x/BOS_{t}_Orthophoto_2023/BOS_{t}_Orthophoto_2023.jpg')
    img.scale(1250, 1250); a = np.empty(1250 * 1250 * 4, np.float32); img.pixels.foreach_get(a); bpy.data.images.remove(img)
    lum = a.reshape(1250, 1250, 4)[:, :, :3].mean(2); x0, y0, size = tile_box(t)
    q = ((p - (x0, y0)) / size * 1250).astype(int); d = np.arange(-3, 4)
    return lum[(q[:, 1, None, None] + d[:, None]).clip(0, 1249), (q[:, 0, None, None] + d[None, :]).clip(0, 1249)].std((1, 2))

def candidates(ground, tiles, tile_of, tile_box):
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
        keep[names == t] = busy(pts[names == t], t, tile_box) > 0.045
    print(f'groves: {(~keep).sum()} of {len(pts)} spots are smooth ground or off the map')
    yield 'groves', pts[keep], .75, 1.25

def trees(soups, ground, tiles, existing, n_classes, tile_of, tile_box):
    """New trees: positions, variants, scales, turns."""
    g = occupancy(soups, 2, n_classes); near = g.copy()
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1): near |= np.roll(g, (dx, dy), (0, 1))     # on a building or within 2 m of one
    spots = {}
    def cell(x, y): return int(x // 7), int(y // 7)
    for x, y in existing: spots.setdefault(cell(x, y), []).append((x, y))
    out, source = [], []
    for name, p, s0, s1 in candidates(ground, tiles, tile_of, tile_box):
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
