"""Routes for the moving cars, from the same saved OpenStreetMap answer as export_streets.py, into data/traffic.bin.
Also takes the parked cars that stand in a driving lane out of data/cars.bin: they were on their way when the photo was taken. Needs only Python:
  python3 tools/export_traffic.py <project folder> <saved answer.json>

At every junction each road in is paired with one road out, so a car always takes the same way across. Where such ways cross, they get green in turn.
uint32: number of routes | per route: uint32 number of points, uint16 cars in 1000 cycles, uint16 number of stops | then the points of all routes,
one per second of driving, 6 bytes: x y uint16 (value * 0.15 - 3810) | lanes side by side + 16 on a bridge | 0
| then the stops of all routes, 6 bytes: uint16 point to wait at, uint16 point where the junction is behind the car, start and length of green in seconds
"""
import json, math, os, random, struct, sys
from bisect import bisect_left, bisect_right
from collections import defaultdict
from itertools import permutations
sys.dont_write_bytecode = True
from export_streets import BOX, LANE, TAPER, cut, layout, lcc, points, shift, street

SPEED = {'motorway': 24.5, 'trunk': 17, 'primary': 11.2, 'secondary': 11.2, 'tertiary': 10}  # metres a second: 55, 38 and the 25 mph of Boston's streets
BUSY = {'motorway': 0.5, 'trunk': 0.45, 'primary': 0.34, 'secondary': 0.3, 'tertiary': 0.2}  # share of the places that hold a car
CLASS = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary']
CYCLE, HEADWAY = 48, 1.9                         # seconds from green to green (also in src/traffic.js), and between two cars that pull away
JOINT = 2                                          # metres that are rounded off where one road goes on as the next
STEP = 1.5                                         # metres between the points while speeds are worked out
length = lambda line: sum(map(math.dist, line, line[1:]))
kind = lambda t: t['highway'].replace('_link', '')
rank = lambda t: CLASS.index(kind(t)) if kind(t) in CLASS else len(CLASS)

def one_way(t, line):
    """The five roads that are one way against their own direction, turned round."""
    return (dict(t, oneway='yes'), line[::-1]) if t.get('oneway') == '-1' else (t, line)

def arcs(ways, xy):
    """Every stretch of road between two junctions, once per direction: dict(line, lanes, tags, ends, raised)."""
    roads, used = [], defaultdict(int)
    for w in ways:
        t = w['tags']
        if 'highway' not in t or kind(t) in ('footway', 'pedestrian', 'service') or t.get('access') in ('no', 'private') or t.get('covered', 'no') != 'no': continue
        if t.get('tunnel', 'no') != 'no' or t.get('indoor') == 'yes' or t.get('layer', '0').startswith('-'): continue
        t, line = one_way(t, [xy(p['lat'], p['lon']) for p in w['geometry']])
        line = [p for i, p in enumerate(line) if i == 0 or p != line[i - 1]]
        if len(line) < 2: continue
        roads.append((t, line))
        for i, p in enumerate(line): used[p] += 1 if 0 < i < len(line) - 1 else 2      # so the end of any road counts as a junction
    out = []
    for t, line in roads:
        lanes, back, drive, edge = layout(t); left = (drive + sum(edge)) / 2 - edge[0]
        if lanes > 1 or t.get('oneway') == 'yes' or kind(t) == 'motorway': sides = [(1, left - back * LANE, lanes - back, (lanes - back) * LANE), (-1, left, back, back * LANE)]
        else: sides = [(1, left - drive / 2, 1, drive / 2), (-1, left, 1, drive / 2)]       # a narrow street that both directions share
        stops = [i for i, p in enumerate(line) if used[p] > 1]
        for i, j in zip(stops, stops[1:]):
            part = [p for p in line[i:j + 1] if BOX[0] < p[0] < BOX[2] and BOX[1] < p[1] < BOX[3]]
            if len(part) < 2: continue
            for way, edge_at, n, wide in sides:
                if n < 1: continue
                path = shift(part, edge_at - wide / 2)
                if len(path) < 2: continue
                out.append(dict(line=path[::way], lanes=n, tags=t, ends=(part[0], part[-1])[::way], half=street(t)[0], raised=t.get('bridge', 'no') != 'no' or t.get('layer', '0') != '0'))
    return out

def heading(a, b): return math.atan2(b[1] - a[1], b[0] - a[0])

def pair(arcs):
    """What each arc goes on as: at every junction the roads in and the roads out are matched, straight on before turning, now and then a turn."""
    into, out_of, follow = defaultdict(list), defaultdict(list), {}
    for i, a in enumerate(arcs): out_of[a['ends'][0]].append(i); into[a['ends'][1]].append(i)
    dice = random.Random(1)
    for spot, ins in into.items():
        outs = out_of.get(spot, [])
        def cost(i, o):
            if i is None or o is None: return 2.5
            a, b = arcs[i], arcs[o]; turn = abs(math.remainder(heading(*b['line'][:2]) - heading(*a['line'][-2:]), math.tau))
            back = a['tags'] is b['tags'] and a['ends'] == b['ends'][::-1]
            return turn + (4 if back else 0) + 0.35 * abs(rank(a['tags']) - rank(b['tags'])) + (0 if a['tags'].get('name') == b['tags'].get('name') else 0.3) + noise[i, o]
        noise = {(i, o): dice.random() * 0.9 for i in ins for o in outs}; n = max(len(ins), len(outs))
        ins, outs = ins + [None] * (n - len(ins)), outs + [None] * (n - len(outs))
        if n <= 5: best = min(permutations(outs), key=lambda p: sum(map(cost, ins, p)))
        else:
            best = [None] * n; free = list(range(n))
            for c, i, o in sorted((cost(ins[i], outs[o]), i, o) for i in range(n) for o in range(n)):
                if best[i] is None and o in free: best[i] = outs[o]; free.remove(o)
        for i, o in zip(ins, best):
            if i is not None and o is not None: follow[i] = o
    return follow

def bend(a, b, c, d):
    """A smooth curve from b to c, leaving in the direction a-b and arriving in the direction c-d."""
    u, v = heading(a, b), heading(c, d); k = max(0.4 * math.dist(b, c), 2.5)
    p, q = (b[0] + math.cos(u) * k, b[1] + math.sin(u) * k), (c[0] - math.cos(v) * k, c[1] - math.sin(v) * k)
    n = max(4, round(math.dist(b, c) / 2))
    return [tuple((1 - s) ** 3 * b[i] + 3 * s * (1 - s) ** 2 * p[i] + 3 * s * s * (1 - s) * q[i] + s ** 3 * c[i] for i in (0, 1)) for s in (m / n for m in range(1, n))]

def route(chain, arcs, room, spot):
    """Points one second apart along a chain of arcs, with their lanes and whether they are on a bridge, and the junctions on the way."""
    line, info, over = [], [], []
    ways = [arcs[i]['line'] for i in chain]
    gaps = [None] + [[(q - p) / 2 for p, q in zip(a[-1], b[0])] if room[arcs[i]['ends'][1]] == JOINT else None for i, a, b in zip(chain, ways, ways[1:])] + [None]
    cuts = []
    for i, way, first, last in zip(chain, ways, gaps, gaps[1:]):
        l = length(way); taper = min(TAPER, l / 2)
        if first or last:                          # where the lanes change without a junction, the cars move over along with the paint
            way = points(way, (taper, l - taper)); s, moved = 0, []
            for a, b in zip(way, way[1:] + way[-1:]):
                f, g = max(0, 1 - s / taper), max(0, 1 - (l - s) / taper); s += math.dist(a, b)
                moved.append(tuple(a[k] - f * (first or (0, 0))[k] + g * (last or (0, 0))[k] for k in (0, 1)))
            way = moved
        trims = [min(room[p], l * 0.4) for p in arcs[i]['ends']]
        cuts.append(cut(way, *trims) or way)
    for k, i in enumerate(chain):
        line += cuts[k]; info += [arcs[i]] * len(cuts[k])
        if k + 1 < len(chain):
            to = cuts[k + 1]; curve = bend(cuts[k][-2], cuts[k][-1], to[0], to[1]); a = length(line); line += curve; info += [arcs[i]] * len(curve)
            here = spot(arcs[i]['ends'][1]); b = length(line + to[:1])
            if over and over[-1][0] == here: over[-1][2] = b       # still on the same junction
            else: over.append([here, a, b])
    pts, what, rest = [], [], 0
    for a, b, w in zip(line, line[1:], info):
        l = math.dist(a, b)
        while rest < l: pts.append((a[0] + (b[0] - a[0]) * rest / l, a[1] + (b[1] - a[1]) * rest / l)); what.append(w); rest += STEP
        rest -= l
    n = len(pts); at = lambda i: min(max(i, 0), n - 1); v = []
    if n < 20: return [], []
    for i in range(n):                             # slower in bends, then nobody brakes or speeds up too hard
        a, b, c = pts[at(i - 3)], pts[i], pts[at(i + 3)]; turn = abs(math.remainder(heading(b, c) - heading(a, b), math.tau)) if a != b != c else 0
        t = what[i]['tags']; v.append(min(SPEED.get(kind(t), 8) * (0.7 if t['highway'].endswith('_link') else 1), max(3.5, math.sqrt(2.5 * 3 * STEP / max(turn, 1e-3)))))
    for order, back in ((range(1, n), -1), (range(n - 2, -1, -1), 1)):
        for i in order: v[i] = min(v[i], math.sqrt(v[i + back] ** 2 + 2 * 1.8 * STEP))
    out, way, time = [], [], 0.0
    for i in range(n):
        if time >= len(out): out.append((*pts[i], what[i]['lanes'], what[i]['raised'])); way.append(i * STEP)
        time += STEP / v[i]
    passes = []
    for here, a, b in over:
        i, j = bisect_right(way, a - 6) - 1, bisect_left(way, b + 4)   # waits with its front before the crosswalk, and is off with its back too
        if 0 < i and j < len(out) - 1: passes.append(dict(spot=here, wait=i, free=j, path=[(*p, w['lanes']) for p, w in zip(pts[int(a / STEP):int(b / STEP) + 2], what[int(a / STEP):])]))
    for p, q in zip(passes, passes[1:]):
        q['wait'] = max(q['wait'], p['wait'] + 1); p['free'] = min(p['free'], q['wait'])      # two close junctions: off the first one at the line of the second
        assert q['wait'] < q['free']
    return out, passes

def crosses(a, b):
    return any(math.dist(p[:2], q[:2]) < (p[2] + q[2]) * LANE / 2 - 1.2 for p in a['path'] for q in b['path'])

def lights(found):
    """Green for every way across a junction that crosses another one: ways that do not cross share it. Lowers the traffic to what gets through."""
    spots = defaultdict(list); dice = random.Random(2); most = 0
    for r in found:
        for p in r['passes']: p['route'] = r; spots[p['spot']].append(p)
    for ps in spots.values():
        foes = {id(p): [q for q in ps if q is not p and crosses(p, q)] for p in ps}; turns = []
        for p in sorted((p for p in ps if foes[id(p)]), key=lambda p: -len(foes[id(p)])):
            for t in turns:
                if not any(q is f for q in t for f in foes[id(p)]): t.append(p); break
            else: turns.append([p])
        if not turns: continue
        most = max(most, len(turns)); clear = [max(p['free'] - p['wait'] for p in t) + 1 for t in turns]
        want = [max(math.ceil(p['route']['cars']) for p in t) * HEADWAY for t in turns]
        spare = CYCLE - sum(clear); assert spare >= HEADWAY * len(turns), (len(turns), clear)
        start = dice.random() * CYCLE
        for t, c, w in zip(turns, clear, want):
            green = HEADWAY + (spare - HEADWAY * len(turns)) * w / sum(want)
            for p in t: p['start'], p['green'] = start % CYCLE, green
            start += green + c
    for r in found:
        r['stops'] = [p for p in r['passes'] if 'green' in p]
        r['cars'] = min([r['cars']] + [max(1, p['green'] // HEADWAY) for p in r['stops']])
    return most

def routes(ways, xy):
    roads = arcs(ways, xy); follow = pair(roads); before = set(follow.values()); room = defaultdict(float); done = set()
    arms = defaultdict(set)
    for a in roads:
        for p, q in (a['ends'], a['ends'][::-1]): arms[p].add(q)
    for a in roads:
        for p in a['ends']: room[p] = max(room[p], a['half'] + 3 if len(arms[p]) > 2 else JOINT)
    join = {}                                      # junctions too close together for a car to wait between them count as one
    def spot(p):
        while join.get(p, p) != p: p = join[p]
        return p
    for a in roads:
        if length(a['line']) < 24 and all(len(arms[p]) > 2 for p in a['ends']): join[spot(a['ends'][0])] = spot(a['ends'][1])
    out = []
    for start in [i for i in range(len(roads)) if i not in before] + list(range(len(roads))):
        if start in done: continue
        chain, i = [], start
        while i is not None and i not in done: done.add(i); chain.append(i); i = follow.get(i)
        points, passes = route(chain, roads, room, spot)
        total = sum(length(roads[k]['line']) for k in chain)
        busy = sum(length(roads[k]['line']) * BUSY.get(kind(roads[k]['tags']), 0.17) * min(roads[k]['lanes'], 3) ** 0.4 for k in chain) / total
        if len(points) >= 12: out.append(dict(points=points, passes=passes, cars=busy * CYCLE / 1.6))
    return out

def clear_lanes(found, file):
    """Leaves out the cars that stand in a lane."""
    grid = defaultdict(list)
    for r in found:
        for a, b in zip(r['points'], r['points'][1:]):
            l = math.dist(a[:2], b[:2]); u = heading(a, b); n = a[2]
            for s in range(0, int(l), 2):
                for k in range(n):
                    y = (k - (n - 1) / 2) * LANE; x = a[0] + math.cos(u) * s - math.sin(u) * y; z = a[1] + math.sin(u) * s + math.cos(u) * y
                    grid[int(x // 4), int(z // 4)].append((x, z, u))
    cars = open(file, 'rb').read(); keep = []
    for o in range(0, len(cars), 12):
        x, y, _, turn = struct.unpack_from('<3HB', cars, o); x, y, turn = x * 0.15 - 3810, y * 0.15 - 3810, turn * math.pi / 256
        near = (q for i in (-1, 0, 1) for j in (-1, 0, 1) for q in grid.get((int(x // 4) + i, int(y // 4) + j), ()))
        if not any(abs((x - a) * math.cos(u) + (y - b) * math.sin(u)) < 2 and abs((y - b) * math.cos(u) - (x - a) * math.sin(u)) < 1.5 and abs(math.sin(turn - u)) < 0.5 for a, b, u in near): keep.append(cars[o:o + 12])
    open(file, 'wb').write(b''.join(keep))
    return len(cars) // 12 - len(keep)

if __name__ == '__main__':
    assert all(abs(x) < 9 and -1e-6 <= y <= 10 for x, y in bend((-9, 0), (0, 0), (5, 5), (5, 9)))
    xy = lcc(); road = lambda **t: dict(tags=dict(highway='residential', **t), geometry=[dict(lat=42.35, lon=-71.06), dict(lat=42.351, lon=-71.06)])
    assert [len(arcs([road(**t)], xy)) for t in ({}, dict(oneway='yes'), dict(oneway='-1'), dict(oneway='yes', lanes='2'), dict(lanes='2'))] == [2, 1, 1, 1, 2]
    found = routes(json.load(open(sys.argv[2]))['elements'], xy)
    most = lights(found); q = lambda v: min(max(round((v + 3810) / 0.15), 0), 65535)
    with open(os.path.join(sys.argv[1], 'data/traffic.bin'), 'wb') as f:
        f.write(struct.pack('<I', len(found)))
        for r in found: f.write(struct.pack('<I2H', len(r['points']), round(r['cars'] * 1000), len(r['stops'])))
        for r in found:
            for x, y, lanes, raised in r['points']: f.write(struct.pack('<2H2B', q(x), q(y), min(lanes, 15) + 16 * raised, 0))
        for r in found:
            for p in r['stops']: f.write(struct.pack('<2H2B', p['wait'], p['free'], int(p['start']), int(p['green'])))
    gone = clear_lanes(found, os.path.join(sys.argv[1], 'data/cars.bin')); n = sum(len(r['points']) for r in found)
    print(f"TRAFFIC_OK {len(found)} routes, {n} points, {sum(len(r['stops']) for r in found)} stops, up to {most} turns at a junction, {n * 6 / 1e6:.2f} MB, {gone} cars taken out of lanes")
