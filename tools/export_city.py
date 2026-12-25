"""Turn the Blender city into small binary files the game can load.
  Blender -b boston_park.blend --python-exit-code 1 -P tools/export_city.py -- <project folder>

Coordinates stay as in Blender: metres, x east, y north, z up, origin at the centre of tile H_4.
Vertex, 12 bytes: x y z uint16 (inside the chunk's box) | normal 2 x int8 (octahedral) | class seed base bh uint8
Every face-level value is read from the triangle's FIRST vertex (flat shading), so walls can share corners.
"""
import bpy, sys, os, json, math, time
import numpy as np
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import outskirts, scanned
from outskirts import tile_box

OUT = os.path.join(sys.argv[sys.argv.index('--') + 1], 'data')
os.makedirs(OUT + '/tiles', exist_ok=True)
CLASSES = ['glass', 'office', 'brick', 'brownstone', 'limestone', 'mirror', 'pru', 'granite', 'gold', 'concrete', 'wood']
SOLID = 11                                    # class ids from here on are plain colours, listed in the manifest
FT = 0.3048006096012192
MAX_TREES = 46036                             # as many as before the scan
CELL = 381.0                                  # chunk size in metres: a quarter of a photo tile
TERRAIN_KEEP = 0.16                           # share of terrain triangles kept
BASE0 = -8.0                                  # base height is stored as (base - BASE0) * 4
t0 = time.time()
rng = np.random.default_rng(7)
dg = bpy.context.evaluated_depsgraph_get()
D = bpy.data

def oct8(n):
    """Unit normals -> 2 signed bytes."""
    n = n / np.maximum(np.abs(n).sum(1, keepdims=True), 1e-9)
    xy = n[:, :2].copy(); neg = n[:, 2] < 0
    s = np.where(xy >= 0, 1.0, -1.0)
    xy[neg] = ((1 - np.abs(n[:, 1::-1])) * s)[neg]
    return np.clip(np.round(xy * 127), -127, 127).astype(np.int8)

def get(coll, name, typ, width=1):
    a = np.zeros(len(coll) * width, dtype=typ); coll.foreach_get(name, a)
    return a.reshape(-1, width) if width > 1 else a

def triangles(me):
    me.calc_loop_triangles(); lt = me.loop_triangles
    co = get(me.vertices, 'co', np.float32, 3)
    return co, get(lt, 'vertices', np.int32, 3), get(lt, 'loops', np.int32, 3), get(lt, 'polygon_index', np.int32), get(lt, 'normal', np.float32, 3)

solids = []                                   # [name, linear rgb, roughness, metallic]
def solid(name, rgb, rough=0.8, metal=0.0):
    solids.append([name, [round(float(c), 4) for c in rgb[:3]], rough, metal]); return SOLID + len(solids) - 1
def lin(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c]

# ---------------- buildings: gather every triangle with its face values ----------------
def building_soup(o):
    me = o.data; co, tv, tl, tp, tn = triangles(me)
    slot = np.array([CLASSES.index(s.material['cls']) for s in o.material_slots])
    cls = slot[get(me.polygons, 'material_index', np.int32)][tp].astype(np.uint8)
    val = lambda n: get(me.attributes[n].data, 'value', np.float32)[tp] if n in me.attributes else np.zeros(len(tp), np.float32)
    seed, bh = val('seed'), val('bh')
    if 'facade' in me.uv_layers:
        uv = get(me.uv_layers['facade'].data, 'uv', np.float32, 2)
        base = co[tv[:, 0], 2] - uv[tl[:, 0], 1]
        base = np.where(np.abs(tn[:, 2]) < 0.5, base, 0.0)
    else: base = np.zeros(len(tp), np.float32)
    return co, tv, tn, cls, seed, base, bh, get(me.vertices, 'normal', np.float32, 3)

def solid_soup(o, class_of_face):
    me = o.data; co, tv, _, tp, tn = triangles(me)
    R = np.array(o.matrix_world.to_3x3()); cls = class_of_face[tp]
    z = np.zeros(len(tp), np.float32)
    return co @ R.T + np.array(o.matrix_world.translation), tv, tn @ R.T, cls.astype(np.uint8), z, z, z, get(me.vertices, 'normal', np.float32, 3) @ R.T

def pack_chunk(co, tv, nrm8, attrs, vertex_nrm8):
    """Share vertices, then give each triangle a first vertex that carries its own face values."""
    used, inv = np.unique(tv.ravel(), return_inverse=True)
    tri = inv.reshape(-1, 3); p = co[used]
    lo, hi = p.min(0), p.max(0); span = np.maximum(hi - lo, 0.01)
    face = np.concatenate([nrm8.view(np.uint8), attrs], 1)             # 6 bytes per triangle
    key = np.zeros(len(tri), np.int64)
    for k in range(6): key = key * 256 + face[:, k]
    owner = [-1] * len(p); src = list(range(len(p))); vface = [0] * len(p)
    out = np.empty_like(tri); T, K = tri.tolist(), key.tolist()
    copies = {}
    for f, ((a, b, c), k) in enumerate(zip(T, K)):
        if owner[a] == k or owner[a] == -1: v = a; r = (a, b, c)
        elif owner[b] == k or owner[b] == -1: v = b; r = (b, c, a)
        elif owner[c] == k or owner[c] == -1: v = c; r = (c, a, b)
        else:
            v = copies.get((a, k))
            if v is None: v = len(src); src.append(a); owner.append(k); vface.append(f); copies[(a, k)] = v
            r = (v, b, c)
        if owner[v] == -1: owner[v] = k; vface[v] = f
        out[f] = r
    buf = np.zeros((len(src), 12), np.uint8)
    q = np.round((p[src] - lo) / span * 65535).astype(np.uint16)
    buf[:, 0:6] = q.view(np.uint8).reshape(-1, 6); buf[:, 6:12] = face[vface]
    gold = buf[:, 8] == CLASSES.index('gold')                           # the State House dome is the one smooth surface
    buf[gold, 6:8] = vertex_nrm8[used][src][gold].view(np.uint8)
    return buf, out, lo, span

def chunks_of(tri_xy):
    """Split triangles into grid cells, then halve any cell too big for 16-bit indices."""
    cx, cy = np.floor(tri_xy / CELL).astype(int).T
    _, g = np.unique(cx * 10007 + cy, return_inverse=True)
    todo = [np.flatnonzero(g == i) for i in range(g.max() + 1)]
    while todo:
        idx = todo.pop()
        if len(idx) > 60000:
            xy = tri_xy[idx]; ax = int(np.ptp(xy[:, 1]) > np.ptp(xy[:, 0])); m = np.median(xy[:, ax]); a = xy[:, ax] <= m
            todo += [idx[a], idx[~a]]
        else: yield np.sort(idx)

def terrain_chunks(co, tv, normals):
    """Ground-like meshes: the aerial photo lies on them."""
    vn = oct8(normals)
    for idx in chunks_of(co[tv].mean(1)[:, :2]):
        used, inv = np.unique(tv[idx].ravel(), return_inverse=True)
        p = co[used]; lo, hi = p.min(0), p.max(0); span = np.maximum(hi - lo, 0.01)
        buf = np.zeros((len(used), 8), np.uint8)
        buf[:, :6] = np.round((p - lo) / span * 65535).astype(np.uint16).view(np.uint8).reshape(-1, 6); buf[:, 6:8] = vn[used].view(np.uint8)
        assert len(buf) <= 65535
        yield buf, inv.astype(np.uint16), {'lo': [round(float(x), 3) for x in lo], 'span': [round(float(x), 3) for x in span]}

manifest = {'tiles': {}, 'classes': CLASSES, 'base0': BASE0}
C = {}
for n in ('SwanWhite', 'SwanBench', 'Granite', 'Bronze'):
    b = next(x for x in D.materials[n].node_tree.nodes if x.bl_idname == 'ShaderNodeBsdfPrincipled')
    C[n] = solid(n, b.inputs['Base Color'].default_value, round(b.inputs['Roughness'].default_value, 3), round(b.inputs['Metallic'].default_value, 3))
C['PoolWater'] = solid('PoolWater', lin('#4c9fb0'), 0.05)
FLOWERS = [solid(f'Flower{i}', lin(h)) for i, h in enumerate(('#c3303a', '#e27aa6', '#f0c540', '#f3efe6', '#e2672e', '#9b4fb0'))]
manifest['solids'] = solids

soups, city = {}, set()                       # city: tile and place in it of the model's own detailed buildings, which keep their heights
def tile_of(x, y):
    return f"{chr(ord('H') + math.floor((x / FT + 2500) / 5000))}_{4 - math.floor((y / FT + 2500) / 5000)}"
def add_solid(s): soups.setdefault(tile_of(*s[0][:, :2].mean(0)), []).append(s)
for o in D.objects:
    if o.name.startswith(('Buildings_', 'BuildingsOSM_')):
        t = o.name.split('_', 1)[1]; soups.setdefault(t, []).append(building_soup(o))
        if o.name.startswith('Buildings_'): city.add((t, len(soups[t]) - 1))
    elif o.name in ('PruMast', 'StateHouseDome'):
        soups[o.material_slots[0].name.split('_', 1)[1]].append(building_soup(o))
    elif o.name in ('SwanBoat0', 'SwanBoat1', 'SwanBoat2', 'WashingtonStatue', 'FrogPond'):
        add_solid(solid_soup(o, np.array([C[m.material.name] for m in o.material_slots])[get(o.data.polygons, 'material_index', np.int32)]))
    elif o.name == 'FlowerBeds':
        bed = get(o.data.attributes['bed'].data, 'value', np.float32)
        add_solid(solid_soup(o, np.array(FLOWERS)[np.searchsorted((0.2, 0.4, 0.55, 0.7, 0.85), bed, side='right')]))

n_tri = n_bytes = 0
terrain = {o.name.split('_', 1)[1]: o for o in D.objects if o.name.startswith('Terrain_')}
tiles = set(soups) | set(terrain)
assert len(tiles) == 28
ground = outskirts.Ground(terrain)
outskirts.reclass(soups, CLASSES, tile_of)
outskirts.buildings(soups, ground, tiles, CLASSES, tile_of)
outskirts.landmarks(ground, solid, lin, C['Granite'], add_solid, tile_of)
def tree_points(o, attrs=('variant', 'scale', 'rot')):
    me = o.data; co = get(me.vertices, 'co', np.float32, 3)
    var, sc, rot = (get(me.attributes[a].data, 'value', np.int32 if a == 'variant' else np.float32) for a in attrs)
    ok = sc > 0.01; return co[ok], var[ok], sc[ok], rot[ok]
pc, pv, ps, pr = tree_points(D.objects['Trees']); wc, wv, ws, wr = tree_points(D.objects['Willows'])
pk, wk = rng.random(len(pc)), rng.random(len(wc))      # drawn before adding trees, so the old ones and the filler city keep theirs
extra = outskirts.missing(soups, ground, tiles, CLASSES, tile_of)
for s in extra: add_solid(s)
spent = sum(len(m[2]) for m in ground.meshes) + scanned.correct(soups, city, ground, CLASSES, tile_of, add_solid)
colour = {s[0]: SOLID + i for i, s in enumerate(solids)}
more = outskirts.harbour(soups, ground, tiles, CLASSES, tile_of, solid, lin, colour)
for s in more: add_solid(s)
fixes = outskirts.landmark_fixes(soups, ground, tile_of, CLASSES, colour)
fixes += outskirts.vehicles(ground, tile_of, colour)
for s in fixes: add_solid(s)
more += fixes
heaps, outlines = outskirts.heaps(ground, tile_of)
for s in scanned.add(soups, ground, tiles, outlines, spent, CLASSES, tile_of): add_solid(s)
assert set(tiles) >= set(soups)
names, parts, home, off = sorted(tiles), [], [], 0
for i, t in enumerate(names):
    for p in soups.get(t, []): parts.append((p[0], p[1] + off) + p[2:]); off += len(p[0]); home.append(np.full(len(p[1]), i))
co_b, tv_b, nr, cls, seed, base, bh, vn = (np.concatenate([p[i] for p in parts]) for i in range(8))
home = np.concatenate(home)
x0, y0, x1, y1 = outskirts.BOX
# a roof over a tile edge would smear the next tile's photo: split it there
for axis in (0, 1):
    for k in range(-5, 7):
        at = (5000 * k - 2500) * FT
        d = co_b[tv_b][:, :, axis] - at; lo, hi = co_b[tv_b][:, :, :2].min(1), co_b[tv_b][:, :, :2].max(1)
        box = (lo[:, 0] <= x1) & (hi[:, 0] >= x0) & (lo[:, 1] <= y1) & (hi[:, 1] >= y0)
        hit = np.flatnonzero((d.min(1) < -0.01) & (d.max(1) > 0.01) & (np.abs(nr[:, 2]) > 0.5) & ~box)
        if not len(hit): continue
        co, v, tris, src, n = [], [], [], [], len(co_b)
        for t in hit:
            ring = []
            for i, j in ((0, 1), (1, 2), (2, 0)):
                a, b = tv_b[t, i], tv_b[t, j]; da, db = d[t, i], d[t, j]
                ring.append((co_b[a], vn[a], da))
                if da * db < 0: f = da / (da - db); ring.append((co_b[a] + (co_b[b] - co_b[a]) * f, vn[a] + (vn[b] - vn[a]) * f, 0))
            for side in (-1, 1):
                q = [r for r in ring if r[2] * side >= 0]; m = n + len(co)
                co += [r[0] for r in q]; v += [r[1] for r in q]
                tris += [(m, m + i, m + i + 1) for i in range(1, len(q) - 1)]; src += [t] * (len(q) - 2)
        keep = np.ones(len(tv_b), bool); keep[hit] = False
        co_b, vn = np.concatenate([co_b, np.array(co, co_b.dtype)]), np.concatenate([vn, np.array(v, vn.dtype)])
        tv_b = np.concatenate([tv_b[keep], np.array(tris, tv_b.dtype)])
        nr, cls, seed, base, bh, home = (np.concatenate([a[keep], a[src]]) for a in (nr, cls, seed, base, bh, home))
cen = co_b[tv_b].mean(1)
col, row = np.floor((cen[:, :2] / FT + 2500) / 5000).astype(int).T
outside = ~((cen[:, 0] >= x0) & (cen[:, 0] <= x1) & (cen[:, 1] >= y0) & (cen[:, 1] <= y1))
for i, t in enumerate(names): home[outside & (col == ord(t[0]) - ord('H')) & (row == 4 - int(t[2:]))] = i
keep = np.linalg.norm(np.cross(co_b[tv_b[:, 1]] - co_b[tv_b[:, 0]], co_b[tv_b[:, 2]] - co_b[tv_b[:, 0]]), axis=1) > 1e-4
n8, vn8 = oct8(nr), oct8(vn)
at = np.stack([cls, np.round(seed * 255).astype(np.uint8), np.clip(np.round((base - BASE0) * 4), 0, 255).astype(np.uint8), np.clip(np.round(bh), 0, 255).astype(np.uint8)], 1)
for t in sorted(tiles):
    data = bytearray()
    def put(arr):                             # append, padded to 4 bytes; returns where it starts
        at = len(data); data.extend(arr.tobytes()); data.extend(b'\0' * (-len(data) % 4)); return at
    entry = {'box': [round(v, 3) for v in tile_box(t)], 'chunks': [], 'terrain': []}
    mine = np.flatnonzero(keep & (home == names.index(t)))
    if len(mine):
        for idx in chunks_of(cen[mine, :2]):
            j = mine[idx]
            buf, tri, lo, span = pack_chunk(co_b, tv_b[j], n8[j], at[j], vn8)
            assert len(buf) <= 65535, len(buf)
            entry['chunks'].append({'v': put(buf), 'nv': len(buf), 'i': put(tri.astype(np.uint16)), 'ni': tri.size,
                                    'lo': [round(float(x), 3) for x in lo], 'span': [round(float(x), 3) for x in span]})
            n_tri += len(tri)
    ground_meshes = [h[1:] for h in heaps + ground.meshes if h[0] == t]
    if t in terrain:
        o = terrain[t]
        m = o.modifiers.new('thin', 'DECIMATE'); m.ratio = TERRAIN_KEEP
        dg.update(); ev = o.evaluated_get(dg); me = ev.to_mesh()
        co, tv = triangles(me)[:2]
        ground_meshes.insert(0, (co, tv, get(me.vertices, 'normal', np.float32, 3)))
        ev.to_mesh_clear(); o.modifiers.remove(m)
    for mesh in ground_meshes:
        for buf, idx, frame in terrain_chunks(*mesh):
            entry['terrain'].append({'v': put(buf), 'nv': len(buf), 'i': put(idx), 'ni': len(idx), **frame})
            n_tri += len(idx) // 3
    open(f'{OUT}/tiles/{t}.bin', 'wb').write(data); n_bytes += len(data); manifest['tiles'][t] = entry
    print(f"{t}: {len(entry['chunks'])} building chunks, {len(entry['terrain'])} terrain chunks, {len(data) / 1e6:.1f} MB ({time.time() - t0:.0f}s)", flush=True)

# ---------------- flat layers: land (per photo tile) and rivers ----------------
blob = b''; land = {}
me = D.objects['Land'].data; co, tv, _, tp, _ = triangles(me)
mi = get(me.polygons, 'material_index', np.int32)[tp]; far, rings = None, outskirts.shore()
land_far = outskirts.far_land(rings, tiles, tile_of)                 # Blender's own fill spills over the sea
# the photos stop inside the airfield: east of them it takes the neighbouring tile's photo, mirrored by the texture
EDGE = 17500 * FT; mid = land_far.mean(1)
field = (mid[:, 0] > EDGE) & outskirts.inside(mid, outskirts.aerodrome())
west = np.array([tile_of(2 * EDGE - x, y) if f else '' for (x, y), f in zip(mid.tolist(), field)])
assert set(west[field]) <= {s.material.name[7:] for s in D.objects['Land'].material_slots}
for i, s in enumerate(D.objects['Land'].material_slots):
    sel = tv[mi == i]
    if not len(sel): continue
    name = 'far' if s.material.name == 'FarLand' else s.material.name[7:]
    b = co[sel.ravel(), :2].astype(np.float32)
    if name == 'far': far, b = sel, land_far[~field].reshape(-1, 2)
    else: b = np.concatenate([b, land_far[west == name].reshape(-1, 2)])
    land[name] = [len(blob) // 8, len(b)]; blob += b.tobytes()
rco, rtv, *_ = triangles(D.objects['Rivers'].data)
manifest['flat'] = {'land': land, 'rivers': [len(blob) // 8, rtv.size], 'zLand': 0.4, 'zRivers': 0.45, 'zSea': 0.3}
open(f'{OUT}/flat.bin', 'wb').write(blob + rco[rtv.ravel(), :2].astype(np.float32).tobytes())

# ---------------- trees: positions, plus the tree models ----------------
def by_cell(c, v):
    cell = np.floor(c[:, 0] / 190.5).astype(int) * 10007 + np.floor(c[:, 1] / 190.5).astype(int)
    return np.lexsort((v, cell)), cell
order = by_cell(pc, pv)[0]; pc, pv, ps, pr = (a[order] for a in (pc, pv, ps, pr))
rec = lambda c, s, r, k: np.column_stack([c, s, r, k]).astype(np.float32)
# outside the race area the scan's trees replace the model's, except beyond the photos
mine = ((pc[:, :2] >= outskirts.BOX[:2]) & (pc[:, :2] <= outskirts.BOX[2:])).all(1) | np.array([tile_of(*p) not in tiles for p in pc[:, :2]])
pc, pv, ps, pr, pk = (a[mine] for a in (pc, pv, ps, pr, pk))
new = scanned.trees(soups, ground, tiles, outlines, MAX_TREES - len(pc) - len(outskirts.BUSHES), tile_of)
new += (outskirts.rng.random(len(new[0])),)
pc, pv, ps, pr, pk = (np.concatenate(a) for a in zip((pc, pv, ps, pr, pk), new))
i = np.arange(len(outskirts.BUSHES))                                                          # small trees, no random draws
pc, pv, ps, pr, pk = (np.concatenate(a) for a in zip((pc, pv, ps, pr, pk), (outskirts.BUSHES, i % 4, 0.4 + i % 3 * 0.08, i * 2.4, i * 0.618 % 1)))
stays = ~np.any([outskirts.inside(pc[:, :2], r) for r in outskirts.BARE], axis=0)          # after every random draw, so the others keep theirs
stays |= ((pc[:, :2] >= outskirts.BOX[:2]) & (pc[:, :2] <= outskirts.BOX[2:])).all(1)       # the race area keeps every tree
print(f'trees off piers and pitches: {(~stays).sum()}')
pc, pv, ps, pr, pk = (a[stays] for a in (pc, pv, ps, pr, pk))
order, cell = by_cell(pc, pv); pc, pv, ps, pr, pk, cell = (a[order] for a in (pc, pv, ps, pr, pk, cell))
groups = []
for c in np.unique(cell):                      # one record per map cell: start, count per variant, box centre
    i = np.flatnonzero(cell == c); p = pc[i]; mid = (p.min(0) + p.max(0)) / 2
    groups.append([int(i[0]), [int((pv[i] == k).sum()) for k in range(4)], [round(float(x), 1) for x in mid], round(float(np.linalg.norm(p - mid, axis=1).max() + 14), 1)])
worder = np.argsort(wv, kind='stable')
open(f'{OUT}/trees.bin', 'wb').write(rec(pc, ps, pr, pk).tobytes() + rec(wc, ws, wr, wk)[worder].tobytes())
models = []; blob = b''
for name in [f'TreeVariants{i}' for i in range(4)] + [f'WillowVariants{i}' for i in range(2)]:
    me = D.objects[name].data; co, tv, _, tp, _ = triangles(me); vn = get(me.vertices, 'normal', np.float32, 3)
    kind = np.array([{'Bark': 1, 'Leaves': 0, 'WillowLeaves': 2}[m.name] for m in me.materials])[get(me.polygons, 'material_index', np.int32)][tp]
    v = tv.ravel(); b = np.column_stack([co[v], vn[v], np.repeat(kind, 3)]).astype(np.float32)
    models.append([len(blob) // 28, len(b)]); blob += b.tobytes()
open(f'{OUT}/treemodels.bin', 'wb').write(blob)
manifest['trees'] = {'count': len(pc), 'groups': groups, 'willows': [int((wv == k).sum()) for k in range(2)], 'models': models}

# ---------------- distant filler city: simple boxes on the land around the modelled tiles ----------------
lco = get(D.objects['Land'].data.vertices, 'co', np.float32, 3)[:, :2]
A, B, Cc = lco[far[:, 0]], lco[far[:, 1]], lco[far[:, 2]]
area = np.abs((B[:, 0] - A[:, 0]) * (Cc[:, 1] - A[:, 1]) - (B[:, 1] - A[:, 1]) * (Cc[:, 0] - A[:, 0])) / 2
N = 700000; f = rng.choice(len(far), N, p=area / area.sum()); r1, r2 = np.sqrt(rng.random(N)), rng.random(N)
p = A[f] * (1 - r1)[:, None] + B[f] * (r1 * (1 - r2))[:, None] + Cc[f] * (r1 * r2)[:, None]
d = np.maximum(np.maximum(-3810 - p[:, 0], p[:, 0] - 5334), np.maximum(-3810 - p[:, 1], p[:, 1] - 3810))   # metres outside the tiles
dens = N / area.sum(); want = 0.0011 * np.exp(-np.maximum(d, 0) / 1500)
p, d = p[rng.random(N) < want / dens], None
n = len(p); yaw = np.round((np.sin(p[:, 0] / 1700) + np.cos(p[:, 1] / 1300)) * 2) * 0.4
tall = rng.random(n) > 0.96; h = np.where(tall, rng.uniform(18, 45, n), rng.uniform(5, 14, n))
shut = np.any([outskirts.inside(p, r) for r in [outskirts.aerodrome()] + outskirts.parks()], axis=0)      # no houses on the airfield or in parks
boxes = np.column_stack([p, yaw, rng.uniform(10, 26, n), rng.uniform(10, 26, n), h, rng.random(n)])[outskirts.on_land(rings[:1], p) & ~shut]          # the islands are parks
open(f'{OUT}/sprawl.bin', 'wb').write(boxes.astype(np.float32).tobytes())
manifest['sprawl'] = n = len(boxes)

json.dump(manifest, open(f'{OUT}/manifest.json', 'w'), separators=(',', ':'))
print(f'EXPORT_OK {n_tri} triangles, tiles {n_bytes / 1e6:.0f} MB, {len(pc)} trees, {len(wc)} willows, {n} filler boxes ({time.time() - t0:.0f}s)')
