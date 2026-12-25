"""What the 2021 laser scan shows and the map data does not, added by export_city.py: missing ground, true roof heights,
missing buildings, raised roads and trees. Nothing here touches the race box.
mapdata/scan.npz comes from read_scan.py: 1 m cells [row, col] counted from (-3810, -3810), heights in centimetres.
"""
import os, math, functools
import numpy as np
from mathutils import Vector, geometry
import outskirts as O

W = 3810                                      # col = floor(x + W), row = floor(y + W)
T = 1524.003; S = T / 120                     # photo tile; grid of the added ground
MAX_NEW = 60000                               # triangles for all that is added
PORT, TORN = (3130, -2000, 4300, -1690), (2483, -1940, 2557, -1830)
NOT_DECKS = [(370, 1420), (354, 1455)]
AIR_DOME = (-1578, 1775)                      # over a sports pitch: no windows

def fill(g, bad):
    """Holes filled from coarser and coarser averages."""
    v = np.where(bad, 0, g).astype(np.float32); w = (~bad).astype(np.float32); levels = []
    while min(v.shape) > 1:
        levels.append((v, w)); pad = [(0, v.shape[0] % 2), (0, v.shape[1] % 2)]; a, b = np.pad(v * w, pad), np.pad(w, pad)
        four = lambda a: a[::2, ::2] + a[1::2, ::2] + a[::2, 1::2] + a[1::2, 1::2]
        n = four(b); v, w = four(a) / np.maximum(n, 1e-9), np.minimum(n, 1)
    f = v
    for v, w in levels[::-1]: f = np.where(w > 0, v, np.repeat(np.repeat(f, 2, 0), 2, 1)[:v.shape[0], :v.shape[1]])
    return f.astype(np.float32)

@functools.cache
def scan():
    z = np.load(f'{O.SCENE}/mapdata/scan.npz'); n = z['n']
    m = lambda k: z[k].astype(np.float32) / 100
    return dict(n=n, ground=fill(m('ground'), n[:, :, 0] == 0), building=m('building'), plants=m('plants'), bridge=m('bridge'))

def height_of(kind):
    """Height over the scanned ground of the points of one kind, 0 where it has none."""
    s = scan(); c = dict(plants=1, building=2, bridge=5)[kind]
    return np.where(s['n'][:, :, c] > 0, s[kind] - s['ground'], 0).astype(np.float32)

def grow(m, r):
    """Widen a mask by r cells each way."""
    for axis in (0, 1):
        out = m.copy()
        for k in range(1, r + 1):
            a, b = [slice(None)] * 2, [slice(None)] * 2; a[axis], b[axis] = slice(k, None), slice(None, -k)
            out[tuple(a)] |= m[tuple(b)]; out[tuple(b)] |= m[tuple(a)]
        m = out
    return m

def shrink(m, r): return ~grow(~np.pad(m, r), r)[r:-r, r:-r]

def connected(n, a, b):
    """A label per node of the graph with edges a - b."""
    p = np.arange(n)
    while True:
        q = p.copy(); low = np.minimum(p[a], p[b])
        np.minimum.at(q, p[a], low); np.minimum.at(q, p[b], low)
        while (q != q[q]).any(): q = q[q]
        if (q == p).all(): return p
        p = q

def areas(m, z=None, least=1):
    """(rows, cols) of each 4-connected part of a mask; with z, neighbours more than 1.5 m apart are not connected."""
    at = np.flatnonzero(m.ravel()); w = m.shape[1]; a, b = [], []
    for step in (1, w):
        j = np.minimum(np.searchsorted(at, at + step), len(at) - 1)
        ok = (at[j] == at + step) & ((step > 1) | (at % w < w - 1))
        if z is not None: ok &= np.abs(z.ravel()[at[j]] - z.ravel()[at]) <= 1.5
        a.append(np.flatnonzero(ok)); b.append(j[ok])
    if not len(at): return
    lab = connected(len(at), np.concatenate(a), np.concatenate(b)); order = np.argsort(lab, kind='stable')
    for q in np.split(at[order], np.flatnonzero(np.diff(lab[order])) + 1):
        if len(q) >= least: yield q // w, q % w

def window(rows, cols, pad):
    """The part's own little mask and its south-west cell."""
    r0, c0 = rows.min() - pad, cols.min() - pad
    m = np.zeros((rows.max() - r0 + pad + 1, cols.max() - c0 + pad + 1), bool); m[rows - r0, cols - c0] = True
    return m, r0, c0

def cut(a, r0, c0, shape):
    """That window of a whole-map array; cells off the map repeat its edge."""
    return a[np.ix_(np.arange(r0, r0 + shape[0]).clip(0, a.shape[0] - 1), np.arange(c0, c0 + shape[1]).clip(0, a.shape[1] - 1))]

def trace(m):
    """Boundary loops of a mask in cell corners (x, y): outlines counter-clockwise, holes clockwise."""
    q = np.pad(m, 1); edges = {}
    for side, a, b in (((-1, 0), (0, 0), (1, 0)), ((0, 1), (1, 0), (1, 1)), ((1, 0), (1, 1), (0, 1)), ((0, -1), (0, 1), (0, 0))):
        for y, x in zip(*(v.tolist() for v in np.nonzero(m & ~np.roll(q, (-side[0], -side[1]), (0, 1))[1:-1, 1:-1]))):
            edges.setdefault((x + a[0], y + a[1]), []).append((x + b[0], y + b[1]))
    loops = []
    while edges:
        start = p = next(iter(edges)); loop = []
        while True:
            loop.append(p); to = edges[p].pop()
            if not edges[p]: del edges[p]
            p = to
            if p == start: break
        loops.append(np.array(loop, float))
    return loops

def polygons(m, r0, c0, tol, smooth=1, hole=100):
    """Clean outline and holes of a mask, in scene metres."""
    out = []
    for p in trace(m):
        a = O.area_of(p)
        if a < 0 and -a < hole: continue
        p = sum(np.roll(p, k, 0) for k in range(-smooth, smooth + 1)) / (2 * smooth + 1) if len(p) > 4 * smooth + 4 else p      # no staircases
        p = O.outline(p + (c0 - W, r0 - W), a < 0, tol)
        if len(p) > 2: out.append(p)
    return sorted(out, key=lambda p: -O.area_of(p))

# ---------------- ground where the city's terrain ends ----------------
def terrain(ground):
    """(tile, corners, triangles, vertex normals) of the land that has a photo but no terrain."""
    s = scan(); has, water = s['n'][:, :, 0] > 0, s['n'][:, :, 4] > 0
    NI, NJ, x0 = 720, 600, -2.5 * T
    ei, ej = (np.searchsorted(np.arange(n) - W + .5, x0 + np.arange(k) * S) for n, k in ((has.shape[1], NI), (has.shape[0], NJ)))
    total = lambda a: np.add.reduceat(np.add.reduceat(a, ej, 0, np.float32), ei, 1)
    count = total(np.ones(has.shape, np.float32))
    mean = total(s['ground']) / count
    tile = lambda i, j: f"{'FGHIJK'[i // 120]}_{6 - j // 120}"
    hit = functools.cache(lambda i, j, x, y: ground.hit(ground.terrain.get(tile(i, j)), x, y))
    centre = lambda i, j: hit(i, j, x0 + (i + .5) * S, x0 + (j + .5) * S)
    photographed = functools.cache(lambda t: os.path.exists(f'{O.SCENE}/bpda/x/BOS_{t}_Orthophoto_2023'))
    need = np.zeros((NJ, NI), bool)
    for j, i in zip(*(v.tolist() for v in np.nonzero((total(has) > .1 * count) & (total(water) < .4 * count)))):
        x, y = x0 + i * S, x0 + j * S
        need[j, i] = (photographed(tile(i, j)) and not O.near_box((x - S, y - S), (x + 2 * S, y + 2 * S))
                      and centre(i, j) is None and ground.hit(ground.water, x + S / 2, y + S / 2) is None)
    for rows, cols in list(areas(need)):
        if len(rows) < 10 or np.median(mean[rows, cols]) < 1.2: need[rows, cols] = False        # the flat plate does there
    mesh = need.copy()                          # and one cell under the neighbouring terrain
    for j, i in zip(*(v.tolist() for v in np.nonzero(grow(need, 1) & ~need))): mesh[j, i] = photographed(tile(i, j)) and centre(i, j) is not None
    q = np.pad(mesh, 1)
    @functools.cache
    def corner(i, j):
        h = hit(min(i, NI - 1), min(j, NJ - 1), x0 + i * S, x0 + j * S)
        if h is not None: return h - .5
        if not q[j:j + 2, i:i + 2].all(): return .3          # open edge: down to the sea
        return max(float(mean[j - 1:j + 1, i - 1:i + 1].mean()), .6)
    cells = {}
    for j, i in zip(*(v.tolist() for v in np.nonzero(mesh))): cells.setdefault(tile(i, j), []).append((i, j))
    out = []
    for t, list_ in sorted(cells.items()):
        ids, co, tv = {}, [], []
        def vertex(i, j):
            if (i, j) not in ids: ids[i, j] = len(co); co.append((x0 + i * S, x0 + j * S, corner(i, j)))
            return ids[i, j]
        for i, j in list_:
            a, b, c, d = vertex(i, j), vertex(i + 1, j), vertex(i + 1, j + 1), vertex(i, j + 1)
            tv += [(a, b, c), (a, c, d)]
        co, tv = np.array(co, np.float32), np.array(tv)
        fn = np.cross(co[tv[:, 1]] - co[tv[:, 0]], co[tv[:, 2]] - co[tv[:, 0]]); vn = np.zeros_like(co); np.add.at(vn, tv, fn[:, None])
        out.append((t, co, tv, vn / np.maximum(np.linalg.norm(vn, axis=1, keepdims=True), 1e-9)))
    print(f'added ground: {need.sum() * S * S / 1e4:.0f} ha, {sum(len(h[2]) for h in out)} triangles')
    return out

# ---------------- what stands: true heights, and away with what was never built ----------------
def buildings_in(part):
    """Triangle numbers of each building in a soup: joined corners, or the same seed and overlapping."""
    co, tv, seed = part[0], part[1], part[4]
    lab = connected(len(co), tv[:, [0, 1]].ravel(), tv[:, [1, 2]].ravel())[tv[:, 0]]
    order = np.argsort(lab, kind='stable'); groups = np.split(order, np.flatnonzero(np.diff(lab[order])) + 1)
    by_seed, out = {}, []
    for j in groups:
        p = co[tv[j].ravel(), :2]; lo, hi = p.min(0), p.max(0)
        rest = []
        for g in by_seed.get(float(seed[j[0]]), []):
            if (g[0] <= hi).all() and (g[1] >= lo).all(): j = np.concatenate([g[2], j]); lo, hi = np.minimum(lo, g[0]), np.maximum(hi, g[1])
            else: rest.append(g)
        by_seed[float(seed[j[0]])] = rest + [(lo, hi, j)]
    return [g for v in by_seed.values() for g in v]

def footprint(t):
    """Rows, cols and top height of the 1 m cells under the triangles t (n x 3 x 3)."""
    top = {}
    for p in t:
        a, b, c = p[:, :2] + W - .5
        d = (b - a)[0] * (c - a)[1] - (b - a)[1] * (c - a)[0]
        if abs(d) < 1e-6: continue
        lo, hi = np.ceil(p[:, :2].min(0) + W - .5).astype(int), np.floor(p[:, :2].max(0) + W - .5).astype(int)
        if (hi < lo).any(): continue
        x, y = np.meshgrid(np.arange(lo[0], hi[0] + 1), np.arange(lo[1], hi[1] + 1))
        u = ((x - a[0]) * (c - a)[1] - (y - a[1]) * (c - a)[0]) / d; v = ((b - a)[0] * (y - a[1]) - (b - a)[1] * (x - a[0])) / d
        ok = (u >= -1e-3) & (v >= -1e-3) & (u + v <= 1.001)
        z = p[0, 2] + u * (p[1, 2] - p[0, 2]) + v * (p[2, 2] - p[0, 2])
        for k, h in zip(zip(y[ok].tolist(), x[ok].tolist()), z[ok].tolist()): top[k] = max(h, top.get(k, -1e9))
    if not top: return (np.zeros(0, int),) * 2 + (np.zeros(0),)
    k = np.array(list(top)); v = np.array(list(top.values()))
    ok = ((k >= 0) & (k < scan()['ground'].shape)).all(1)        # a footprint may run off the map
    return k[ok, 0], k[ok, 1], v[ok]

def blocks(m, roof, z, low=-2, depth=0):
    """(mask, height, bottom) of a block on the ground z and of the higher parts on top of it."""
    h = float(np.percentile(roof[m], 30)) - z
    yield m, h, low
    if depth == 2: return
    up = m & (roof >= z + h + 3)
    for rows, cols in areas(grow(shrink(up, 1), 1) & up, least=41):
        q = np.zeros_like(m); q[rows, cols] = True
        yield from blocks(q, roof, z, h - .5, depth + 1)

def plain(ring, h, upper):
    """Too narrow to have windows: plant on a roof, a chimney, a bridge tower."""
    box = O.smallest_box(ring)[0]; w = math.dist(box[1], box[2])
    return upper and w < 14 or w < 24 and h > max(2 * w, 25)

def kind_of(area, h): return (area < 320 and h < 15, h > 37, h > 107)

def correct(soups, city, ground, CLASSES, tile_of, add_solid):
    """Lift old buildings onto the added ground, clear never-built ones, and set OpenStreetMap heights by the scan.
    Returns the number of triangles added."""
    s = scan(); seen_all = s['n'][:, :, 2] > 0
    seen_new = np.array(O.spots()['scan']['new'])
    planned = []
    for text in O.spots()['scan']['planned']:
        p = np.array([v.split(',') for v in text.split()], float); d = p - p.mean(0)
        planned.append(p + 2 * d / np.maximum(np.linalg.norm(d, axis=1, keepdims=True), 1e-9))
    razed = raised = stepped = lifted = added = 0
    steps = []
    for tile, parts in soups.items():
        for i, part in enumerate(parts):
            co, tv, n, cls, seed, base, bh, _ = part
            if not len(tv): continue
            gone = np.zeros(len(tv), bool)
            for lo, hi, j in buildings_in(part):
                if O.near_box(lo, hi): continue
                p = co[tv[j]]; mid = (lo + hi) / 2
                over = [O.inside(p.mean(1)[:, :2], r) for r in planned if (r.min(0) <= hi).all() and (r.max(0) >= lo).all()]
                if over and np.any(over, 0).mean() > .5:
                    gone[j] = True; razed += 1; continue
                if (tile, i) in city or cls[j[0]] >= len(CLASSES) or math.dist(mid, O.MONUMENT) < 15: continue
                wall = j[np.abs(n[j, 2]) < .5]
                if not len(wall): continue
                z, v = float(base[wall].max()), np.unique(tv[j])
                t = tile_of(*mid)
                if z < 1.5 and ground.hit(ground.terrain.get(t), *mid) is None and ground.hit(ground.patch, *mid) is not None:
                    d = (ground.z(*mid, t) or z) - z; co[v, 2] += d; base[wall] += d; z += d; lifted += 1; p = co[tv[j]]
                rows, cols, top = footprint(p[np.abs(n[j, 2]) > .3])      # some tiles have their roofs facing down
                if not len(rows): continue
                area = len(rows)
                new = seen_new[((seen_new >= lo - 25) & (seen_new <= hi + 25)).all(1)]
                if len(new) and (np.linalg.norm(new - mid, axis=1).min() < 25 or len({*zip(rows.tolist(), cols.tolist())} & {(int(y + W), int(x + W)) for x, y in new})): continue
                seen = seen_all[rows, cols]
                if seen.mean() < .6: continue
                roof = s['building'][rows, cols]; was = float(np.percentile(top[seen], 70)) - z; now = float(np.percentile(roof[seen], 70)) - z
                upper = []
                if area > 1500:
                    m, r0, c0 = window(rows, cols, 2)
                    grid = np.zeros(m.shape, np.float32); bad = np.ones(m.shape, bool); grid[rows[seen] - r0, cols[seen] - c0] = roof[seen]; bad[rows[seen] - r0, cols[seen] - c0] = False
                    low, *upper = list(blocks(m, fill(grid, bad), z))
                    upper = [u for u in upper if u[0].sum() > 150]
                    if any(u[1] - low[1] > 4 for u in upper): now = low[1]; stepped += 1
                    else: upper = []
                if was < .5 or now < 2.5 or not upper and abs(now - was) <= 1.2: continue
                f = now / was; up = v[co[v, 2] > z]
                co[up, 2] = z + (co[up, 2] - z) * f
                fn = np.cross(co[tv[j, 1]] - co[tv[j, 0]], co[tv[j, 2]] - co[tv[j, 0]]); n[j] = fn / np.maximum(np.linalg.norm(fn, axis=1, keepdims=True), 1e-9)
                tall = j[bh[j] > 1]; bh[tall] = np.minimum(bh[tall] * f, 255); raised += 1
                top_h = max([now] + [u[1] for u in upper])
                if bh[wall[0]] != 1 and kind_of(area, was) != kind_of(area, top_h): cls[j] = CLASSES.index(O.wall_class(area, top_h))
                steps += [(u, r0, c0, z, int(cls[wall[0]]), float(seed[j[0]]), int(bh[wall[0]] == 1)) for u in upper]
            if gone.any(): parts[i] = (co,) + tuple(a[~gone] for a in part[1:7]) + (part[7],)
    for (m, h, low), r0, c0, z, c, seed, blank in steps:
        rings = polygons(m, r0, c0, 1.5)
        if not rings: continue
        bare = plain(rings[0], h, True)
        b = O.house(rings[0], z, h, CLASSES.index('concrete') if bare else c, False, rings[1:], low=low, seed=seed)
        if blank or bare: b = b[:5] + (1,)
        add_solid(O.pack([b])); added += len(b[1])
    print(f'scan: {razed} planned buildings gone, {lifted} lifted, {raised} heights set, {stepped} of them stepped (+{added} triangles)')
    return added

# ---------------- raised roads ----------------
def deck(m, zs, r0, c0, concrete):
    """A 1.4 m slab over the mask, its top following the heights zs."""
    rings = polygons(m, r0, c0, 1.2, smooth=4, hole=150)
    if not rings: return None
    pts, edges = [], []
    for p in rings:
        at = len(pts)
        for a, b in zip(p, np.roll(p, -1, 0)):
            k = max(1, math.ceil(math.dist(a, b) / 10)); pts += [a + (b - a) * i / k for i in range(k)]
        edges += [(i, i + 1) for i in range(at, len(pts) - 1)] + [(len(pts) - 1, at)]
    rows, cols = np.nonzero(shrink(m, 4)); mid = (rows % 10 == 0) & (cols % 10 == 0)
    pts += list(np.column_stack([cols[mid] + c0 - W + .5, rows[mid] + r0 - W + .5]))
    co, _, tris = geometry.delaunay_2d_cdt([Vector(p) for p in pts], edges, [], 0, .01)[:3]
    co = np.array(co); tv = np.array(tris)
    a, b, c = co[tv].transpose(1, 0, 2); flip = (b - a)[:, 0] * (c - a)[:, 1] - (b - a)[:, 1] * (c - a)[:, 0]
    tv = np.where((flip < 0)[:, None], tv[:, ::-1], tv)
    centres = co[tv].mean(1); keep = O.inside(centres, rings[0]) & (np.abs(flip) > .1)
    for hole in rings[1:]: keep &= ~O.inside(centres, hole)
    tv = tv[keep]; n = len(co)
    if not len(tv): return None
    half = {(a, b) for t in tv.tolist() for a, b in zip(t, t[1:] + t[:1])}
    sides = [t for a, b in half if (b, a) not in half for t in ((n + a, n + b, b), (n + a, b, a))]
    i = np.floor(co + W - (c0, r0)).astype(int); z = zs[i[:, 1].clip(0, m.shape[0] - 1), i[:, 0].clip(0, m.shape[1] - 1)] + .05
    xyz = np.concatenate([np.column_stack([co, z]), np.column_stack([co, z - 1.4])])
    return O.soup(xyz, np.concatenate([tv, n + tv[:, ::-1], np.array(sides)]), concrete, seed=.5, bh=1)

def decks(used, ground, tile_of, concrete):
    """Raised roads and rails that the game only has printed on the ground."""
    s = scan(); over = height_of('bridge'); gl, raw = s['ground'], s['bridge']
    used = used.copy(); x0, y0, x1, y1 = O.BOX
    used[y0 + W - 5:y1 + W + 5, x0 + W - 5:x1 + W + 5] = True      # decks stop short of the race area
    m = (s['n'][:, :, 5] > 0) & (over > .5) & ~used
    m = shrink(grow(m, 3), 3) & ~used
    for x, y in NOT_DECKS: m[y + W - 40:y + W + 40, x + W - 40:x + W + 40] = False
    zs = np.zeros(m.shape, np.float32)          # filled heights, in 512 m blocks
    for r in range(0, m.shape[0], 512):
        for c in range(0, m.shape[1], 512):
            q = slice(r, r + 512), slice(c, c + 512)
            if m[q].any(): zs[q] = fill(raw[q], (s['n'][q][:, :, 5] == 0) | (over[q] <= .5))
    out, pillars = [], []
    for rows, cols in list(areas(m, zs, least=30)):
        w, r0, c0 = window(rows, cols, 14)
        h = cut(over, r0, c0, w.shape)
        if (w & (h >= 2.2)).sum() < 30 or not (grow(shrink(w, 1), 1) & w).any(): continue
        w = grow(shrink(w, 1), 1) & w
        rows, cols = np.nonzero(w)
        if not len(rows): continue
        own = cut(zs, r0, c0, w.shape); level = fill(own, ~w)
        k = np.linspace(0, len(rows) - 1, 25).astype(int)
        on = [ground.z(c + c0 - W + .5, r + r0 - W + .5, tile_of(c + c0 - W, r + r0 - W)) or .4 for r, c in zip(rows[k], cols[k])]
        if np.median(own[rows[k], cols[k]] - on) < 1.5: continue                # the terrain has it already
        higher = cut(s['n'], r0, c0, w.shape)[:, :, 5] > 0
        w = w | shrink(grow(w, 12), 12) & higher & (cut(raw, r0, c0, w.shape) > level + 3)      # runs on under a crossing
        near = np.abs(cut(gl, r0, c0, w.shape) - level) < 1.5
        near |= cut(m, r0, c0, w.shape) & (np.abs(own - level) < 1.5)
        w = (w | grow(w, 2) & near) & ~cut(used, r0, c0, w.shape) | w & cut(m, r0, c0, w.shape)      # into the bank or next deck
        level = fill(own, ~(w & cut(m, r0, c0, w.shape) & (np.abs(own - level) < 2.5)))
        for _ in range(2):
            total, weight = (sum_box(a, 4) for a in (np.where(w, level, 0), w.astype(np.float32)))
            level = fill(total / np.maximum(weight, 1), ~w)
        part = deck(w, level, r0, c0, concrete)
        if part is None or O.near_box(part[0].min(0), part[0].max(0)): continue
        out.append(part)
        core, depth = w, np.zeros(w.shape, int)
        for _ in range(12): core = shrink(core, 1); depth += core
        rows, cols = np.nonzero(w & (level - cut(gl, r0, c0, w.shape) > 4))
        done = []
        for k in np.lexsort((cols, rows, -depth[rows, cols])).tolist():
            x, y = float(cols[k] + c0 - W + .5), float(rows[k] + r0 - W + .5)
            if depth[rows[k], cols[k]] < 1 or any((x - a) ** 2 + (y - b) ** 2 < 28 ** 2 for a, b in done): continue
            done.append((x, y))
            foot = ground.z(x, y, tile_of(x, y))
            pillars.append(O.box((x, y), 1.8, 1.8, -1 if foot is None else foot - .5, float(level[rows[k], cols[k]]) - 1.3, concrete, bh=1))
    print(f'decks: {len(out)}, {sum(len(q[1]) for q in out)} triangles; pillars: {len(pillars)}')
    return out + pillars

def sum_box(a, r):
    """Sum over the (2r + 1)-square around every cell."""
    q = np.pad(a, ((r + 1, r), (r + 1, r))).cumsum(0, np.float64).cumsum(1); k = 2 * r + 1
    return (q[k:, k:] - q[:-k, k:] - q[k:, :-k] + q[:-k, :-k]).astype(np.float32)

# ---------------- missing buildings ----------------
@functools.cache
def on_photo(tiles):
    """Where the 2023 photo is dark, and where it is painted as water, per 1 m cell."""
    out = np.zeros((2, *scan()['ground'].shape), bool); n = 1524
    for t in tiles:
        rgb = O.photo(t, n); x0, y0, size = O.tile_box(t)
        cols, rows = (np.arange(max(math.ceil(v + W - .5), 0), min(int(v + size + W - .5) + 1, k)) for v, k in ((x0, out.shape[2]), (y0, out.shape[1])))
        pick = lambda i, v: ((i - W + .5 - v) / size * n).astype(int).clip(0, n - 1)
        rgb = rgb[np.ix_(pick(rows, y0), pick(cols, x0))]
        out[0][np.ix_(rows, cols)] = rgb @ np.array([.3, .59, .11], np.float32) < 110 / 255       # tried on areas checked by eye: shadows here, not pitch black
        out[1][np.ix_(rows, cols)] = np.abs(rgb - np.array([144, 176, 199]) / 255).max(2) < .05   # the photos' flat water colour
    return out

def missing(used, ground, tiles, heaps, budget, CLASSES, tile_of):
    """Blocks for the buildings the scan shows where the game has nothing, largest first."""
    s = scan(); hb, hv = height_of('building'), height_of('plants'); dark = on_photo(tuple(tiles))[0]; hall = O.halls()
    m = (hb >= 2.5) & ~used
    m &= grow(shrink(m, 2), 2)                   # not the thin strips left along existing buildings
    listed = O.spots()['scan']
    for x, y in listed['standing']:              # build these even where thin parts of the model cross them
        q = slice(int(y + W) - 12, int(y + W) + 13), slice(int(x + W) - 12, int(x + W) + 13); m[q] = hb[q] >= 2.5
    field = O.aerodrome(); found = []; gone = 0
    for rows, cols in areas(m, least=45):
        x, y = cols - W + .5, rows - W + .5; mid = np.array([x.mean(), y.mean()])
        has = lambda pts: any((np.abs(x - a) + np.abs(y - b)).min() < 4 for a, b in pts)
        t = tile_of(*mid)
        if t not in tiles or O.near_box((x.min(), y.min()), (x.max(), y.max())) or has(listed['gone']): continue
        if any(a <= mid[0] <= c and b <= mid[1] <= d for a, b, c, d in (PORT, TORN)): continue
        if O.inside(mid[None], field)[0] or any(O.inside(mid[None], r)[0] for r in heaps): continue
        q, r0, c0 = window(rows, cols, 2); roof = cut(s['building'], r0, c0, q.shape); z = ground.z(*mid, t) or 0.4
        h = float(np.percentile(roof[q], 30)) - z
        if h < 2.5: continue
        if not has(listed['standing']):         # its shadow falls just east of north
            d = np.array([.3, .5, .7])[:, None] * .4 * h
            v, u = (rows + d * math.cos(math.radians(5))).astype(int).clip(0, m.shape[0] - 1), (cols + d * math.sin(math.radians(5))).astype(int).clip(0, m.shape[1] - 1)
            own = q[(v - r0).clip(0, q.shape[0] - 1), (u - c0).clip(0, q.shape[1] - 1)]
            free = (hb[v, u] < 1.5) & (hv[v, u] < 1.5) & ~own
            if free.sum() > 20 and dark[v[free], u[free]].mean() < .45: gone += 1; continue
        found.append((len(rows) * h, len(found), q, r0, c0, roof, z, mid))
    out, total, kept = {}, 0, 0
    for _, _, q, r0, c0, roof, z, mid in sorted(found, key=lambda f: (-f[0], f[1])):
        made, seed, name = [], None, None
        for part, h, low in blocks(q, roof, z):
            rings = polygons(part, r0, c0, 1.5)
            if not rings: continue
            box, box_area = O.smallest_box(rings[0])
            if len(rings) == 1 and abs(O.area_of(rings[0])) > .85 * box_area: rings = [box]
            if seed is None:
                seed, area = float(O.rng.random()), float(q.sum()); name = O.wall_class(area, h)
                blank = hall(None, mid, area, h) or math.dist(mid, AIR_DOME) < 20
            bare = blank or plain(rings[0], h, low > -2)
            b = O.house(rings[0], z, h, CLASSES.index('concrete' if bare else name), False, rings[1:], low=low, seed=seed)
            made.append(b[:5] + (1,) if bare else b)
        n = sum(len(b[1]) for b in made)
        if not made or total + n > budget: continue
        if any(O.near_box(np.min(b[0], 0), np.max(b[0], 0)) for b in made): continue
        total += n; kept += 1; out.setdefault(tile_of(*mid), []).extend(made)
    print(f'missing buildings: {kept} of {len(found)} built ({gone} more gone by their shadows), {total} triangles')
    return [O.pack(b) for _, b in sorted(out.items())]

def add(soups, ground, tiles, heaps, spent, CLASSES, tile_of):
    """Decks and missing buildings, as solids."""
    g = O.occupancy(soups, 1, 256); s = scan(); at = 6000 - W
    used = grow(g[at:at + s['ground'].shape[1], at:at + s['ground'].shape[0]].T, 2); del g
    out = decks(used, ground, tile_of, CLASSES.index('concrete'))
    out = [q for q in out if tile_of(*q[0][:, :2].mean(0)) in tiles]      # there is no photo to lie on a deck elsewhere
    budget = MAX_NEW - spent - sum(len(q[1]) for q in out)
    return out + missing(used, ground, tiles, heaps, budget, CLASSES, tile_of)

# ---------------- trees ----------------
def trees(soups, ground, tiles, heaps, budget, tile_of):
    """Tree tops of the scan outside the race area: positions, variants, scales, turns."""
    s = scan(); hv = height_of('plants'); tall = hv >= 4
    top = np.maximum.reduce([np.roll(hv, (dy, dx), (0, 1)) for dy in range(-2, 3) for dx in range(-2, 3)])
    rows, cols = np.nonzero(tall & (hv == top) & (sum_box(tall.astype(np.float32), 3) >= 10) & (s['n'][:, :, 4] == 0)
                           & ~grow(s['n'][:, :, 5] > 0, 2))          # what grows on a bridge is mostly signs and noise
    h = hv[rows, cols]; order = np.argsort(-h, kind='stable')
    near = O.occupancy(soups, 2, 256)
    for axis in (0, 1): near |= np.roll(near, 1, axis) | np.roll(near, -1, axis)
    xy = np.column_stack([cols - W + .5, rows - W + .5])
    ok = ~grow(on_photo(tuple(tiles))[1], 1)[rows, cols] & ~((xy >= O.BOX[:2]) & (xy <= O.BOX[2:])).all(1) & ~O.on(near, xy, 2)
    for ring in heaps + O.BARE: ok &= ~O.inside(xy, ring)
    spots, out = {}, []
    for k in order[ok[order]].tolist():
        x, y = xy[k].tolist(); v = float(h[k]); r = 2.5 + .2 * v; i, j = int(x // 16), int(y // 16)
        if any((x - a) ** 2 + (y - b) ** 2 < r * r for di in (-1, 0, 1) for dj in (-1, 0, 1) for a, b in spots.get((i + di, j + dj), ())): continue
        spots.setdefault((i, j), []).append((x, y))
        t = tile_of(x, y)
        z = ground.z(x, y, t) if t in tiles else None
        if z is not None: out.append((x, y, z - .2, v))
    out = np.array(out, np.float32)
    cell = (out[:, :2] // 100).astype(int) @ (10007, 1)          # thin evenly: the same share of every 100 m square, tallest first
    by = np.lexsort((-out[:, 3], cell)); _, first, count = np.unique(cell[by], return_index=True, return_counts=True)
    share = np.zeros(len(out)); share[by] = (np.arange(len(out)) - np.repeat(first, count) + .5) / np.repeat(count, count)
    keep = np.sort(np.argsort(share, kind='stable')[:budget])
    print(f'trees from the scan: {len(keep)} of {len(out)} tree tops')
    out = out[keep]
    return out[:, :3], O.rng.integers(0, 4, len(out)).astype(np.int32), np.clip(out[:, 3] / 12.2, .4, 1.7), O.rng.uniform(0, 6.283, len(out)).astype(np.float32)
