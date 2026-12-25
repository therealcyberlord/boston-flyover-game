"""Streets, sidewalks and painted lines from OpenStreetMap, into data/streets.bin, and the outlines of parking garages,
into tools/garages.json, and the streets on bridges, into tools/bridges.json, both for detail_buildings.js. Needs only Python:
  python3 tools/export_streets.py <project folder> [saved answer.json]

Sorted south to north. 24 bytes per piece, float32: from x y | to x y | half width | kind (0 road, 1 sidewalk, 2 white paint, 3 yellow paint)
The map says how many lanes a street has, not how wide it is, so the widths are lanes + parking + bike lanes.
"""
import json, math, os, struct, sys, urllib.parse, urllib.request
from collections import defaultdict

ROAD, WALK, WHITE, YELLOW = range(4)
LANE, PARK, BIKE, LINE = 3.2, 2.2, 1.6, 0.12      # metres; LINE is half a painted line, wider than real so it stays whole at 0.23 m a pixel
FT = 0.3048006096012192
REACH = 40                                         # metres; render.js counts on it
EAST, NORTH = 773600.0, 2955400.0                  # the game's 0, 0 in Massachusetts state plane feet
BOX = (-3810, -3810, 5334, 3810)
QUERY = """[out:json][timeout:120][bbox:42.320,-71.115,42.395,-70.990];
(way[highway~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link|service|pedestrian)$"];
way[highway=footway][footway=crossing];
way[parking~"^(multi-storey|rooftop)$"];way[building=parking];);out tags geom;"""

def lcc():
    """Latitude, longitude -> game metres (Lambert conic, NAD83 Massachusetts Mainland)."""
    a, f, rad = 6378137.0, 1 / 298.257222101, math.radians
    e = math.sqrt(2 * f - f * f)
    m = lambda p: math.cos(p) / math.sqrt(1 - (e * math.sin(p)) ** 2)
    t = lambda p: math.tan(math.pi / 4 - p / 2) / ((1 - e * math.sin(p)) / (1 + e * math.sin(p))) ** (e / 2)
    p1, p2 = rad(41 + 43 / 60), rad(42 + 41 / 60)
    n = math.log(m(p1) / m(p2)) / math.log(t(p1) / t(p2)); F = a * m(p1) / (n * t(p1) ** n); r0 = F * t(rad(41)) ** n
    def xy(lat, lon):
        r, th = F * t(rad(lat)) ** n, n * rad(lon + 71.5)
        return 200000 + r * math.sin(th) - EAST * FT, 750000 + r0 - r * math.cos(th) - NORTH * FT
    return xy

def number(tag, other):
    try: return max(1, int(tag))
    except (TypeError, ValueError): return other

def side_tag(t, key, side): return t.get(f'{key}:{side}') or t.get(f'{key}:both') or t.get(key)

def shift(line, by):
    """The line moved to its left by so many metres, with mitred corners."""
    out = []
    for i, (x, y) in enumerate(line):
        ns = [(-(b[1] - a[1]) / l, (b[0] - a[0]) / l) for a, b in zip(line[max(i - 1, 0):i + 1], line[max(i, 1) if i else 1:i + 2]) if (l := math.dist(a, b)) > 1e-6]
        if not ns: return []
        nx, ny = sum(n[0] for n in ns), sum(n[1] for n in ns); k = len(ns) / max(nx * nx + ny * ny, 1)
        out.append((x + nx * k * by, y + ny * k * by))
    return out

def cut(line, start, end):
    """The line without its first `start` and last `end` metres."""
    total = sum(map(math.dist, line, line[1:])); lo, hi, at, out = start, total - end, 0, []
    if hi - lo < 0.2: return []
    for a, b in zip(line, line[1:]):
        l = math.dist(a, b)
        if l > 1e-6 and at + l > lo and at < hi:
            p = lambda s: (a[0] + (b[0] - a[0]) * s / l, a[1] + (b[1] - a[1]) * s / l)
            if not out: out.append(p(max(lo - at, 0)))
            out.append(p(min(hi - at, l)))
        at += l
    return out

def dashes(line, on=3.0, off=9.0):
    total = sum(map(math.dist, line, line[1:])); at = off / 2
    while at + on < total: yield cut(line, at, total - at - on); at += on + off

def straight(line):
    """The line in parts, split at corners over 40 degrees: some crossings are mapped as one ring round the junction."""
    parts = [line[:1]]
    for i in range(1, len(line)):
        parts[-1].append(line[i])
        if i + 1 < len(line):
            a, b = (math.atan2(q[1] - p[1], q[0] - p[0]) for p, q in (line[i - 1:i + 1], line[i:i + 2]))
            if abs(math.remainder(a - b, math.tau)) > 0.7: parts.append([line[i]])
    return parts

def street(t):
    """-> half width, then where the parts lie, measured to the left of the middle: painted lines (offset, colour, dashed)."""
    kind = t['highway']; big = kind.startswith(('motorway', 'trunk')); oneway = t.get('oneway') == 'yes' or kind.startswith('motorway')
    if kind == 'service': return 2.0 if t.get('service') in ('parking_aisle', 'driveway') else 2.4, []
    lanes = number(t.get('lanes'), 1 if oneway or kind.endswith('_link') or kind in ('residential', 'living_street') else 2)
    edge = []
    for side in ('left', 'right'):
        parked = side_tag(t, 'parking', side)
        w = 1.0 if big else 0.4 if parked in ('no', 'separate') else PARK          # most streets here have parked cars, tagged or not
        if side_tag(t, 'cycleway', side) == 'lane': w += BIKE
        edge.append(w)
    drive = lanes * LANE if lanes > 1 or oneway else 5.5; half = (drive + sum(edge)) / 2
    left = half - edge[0]; lines = []                                                # left edge of the driving lanes
    quiet = kind in ('residential', 'living_street', 'unclassified')
    back = 0 if oneway else number(t.get('lanes:backward'), lanes // 2)
    if lanes > 1:
        for i in range(1, lanes):
            y = left - i * LANE
            if i == back: lines += [] if quiet and lanes == 2 else [(y + 0.12, YELLOW, False), (y - 0.12, YELLOW, False)]
            else: lines.append((y, WHITE, True))
    if not quiet: lines += [(y, YELLOW if big and oneway and y > 0 else WHITE, False) for y, w in ((left, edge[0]), (left - drive, edge[1])) if w > 0.9]
    return half, lines

def build(ways, raised=False):
    """Pieces of the streets on the ground, or of those on bridges."""
    xy = lcc(); out = []; arms = defaultdict(list); roads = []; crossings = []
    def put(line, half, kind):
        for a, b in zip(line, line[1:]):
            if max(a[0], b[0]) > BOX[0] - 30 and min(a[0], b[0]) < BOX[2] + 30 and max(a[1], b[1]) > BOX[1] - 30 and min(a[1], b[1]) < BOX[3] + 30:
                out.append((*a, *b, half, kind))
    for w in ways:
        t = w['tags']; line = [xy(p['lat'], p['lon']) for p in w['geometry']]; kind = t['highway']
        if t.get('tunnel', 'no') != 'no' or t.get('covered', 'no') != 'no' or t.get('indoor') == 'yes' or t.get('layer', '0').startswith('-'): continue
        if (t.get('bridge', 'no') != 'no' or t.get('layer', '0') != '0') != raised: continue
        if kind == 'footway': crossings.append((t, line)); continue
        if kind == 'pedestrian':
            if t.get('area') != 'yes' and line[0] != line[-1]: put(line, 4.0, WALK)
            continue
        half, lines = street(t); roads.append((t, line, half, lines)); put(line, half, ROAD)
        if kind == 'service': continue
        if not kind.startswith('motorway'): put(line, half + (2.5 if kind.startswith('trunk') else 3.2), WALK)
        for i, p in enumerate(line): arms[p] += [half] * (1 if i in (0, len(line) - 1) else 2)
    cells = defaultdict(list)                       # on bridges: which roads pass through each 50 m cell
    for k, (_, line, half, _) in enumerate(roads if raised else ()):
        for a, b in zip(line, line[1:]):
            for i in range(int(min(a[0], b[0]) - 20) // 50, int(max(a[0], b[0]) + 20) // 50 + 1):
                for j in range(int(min(a[1], b[1]) - 20) // 50, int(max(a[1], b[1]) + 20) // 50 + 1): cells[i, j].append((k, a, b, half))
    def crosses(k, a, b):
        """Does this paint of road k run over another road? Where ramps merge, both have edge lines."""
        x, y = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
        for other, (x0, y0), (x1, y1), half in cells[int(x // 50), int(y // 50)]:
            dx, dy = x1 - x0, y1 - y0; l = math.hypot(dx, dy)
            if other != k and l > 0 and 0 < (x - x0) * dx + (y - y0) * dy < l * l and abs((x - x0) * dy - (y - y0) * dx) / l < half - 0.8: return True
        return False
    for n, (t, line, half, lines) in enumerate(roads):              # paint stops short of a junction, where the crossings are
        if not lines: continue
        stops = [i for i, p in enumerate(line) if i in (0, len(line) - 1) or len(arms[p]) > 2]
        for i, j in zip(stops, stops[1:]):
            ends = [max(arms[line[k]]) + 5.5 if len(arms[line[k]]) > 2 else 0 for k in (i, j)]
            for y, colour, dashed in lines:
                part = cut(shift(line[i:j + 1], y), *ends)
                for p in dashes(part) if dashed and part else [part]:
                    for a, b in zip(p, p[1:]):
                        m = max(1, math.ceil(math.dist(a, b) / 6)) if raised else 1; at = lambda f: (a[0] + (b[0] - a[0]) * f / m, a[1] + (b[1] - a[1]) * f / m)
                        for f in range(m):
                            if not crosses(n, at(f), at(f + 1)): put([at(f), at(f + 1)], LINE, colour)
    near = defaultdict(list)                        # road pieces by 50 m cell, to keep the crossing bars on the road
    for x0, y0, x1, y1, half, kind in out:
        if kind == ROAD:
            for i in range(int(min(x0, x1) - 20) // 50, int(max(x0, x1) + 20) // 50 + 1):
                for j in range(int(min(y0, y1) - 20) // 50, int(max(y0, y1) + 20) // 50 + 1): near[i, j].append((x0, y0, x1, y1, half))
    def on_road(x, y):
        for x0, y0, x1, y1, half in near[int(x // 50), int(y // 50)]:
            dx, dy = x1 - x0, y1 - y0; k = max(0, min(1, ((x - x0) * dx + (y - y0) * dy) / max(dx * dx + dy * dy, 1e-9)))
            if math.hypot(x - x0 - k * dx, y - y0 - k * dy) < half - 0.4: return True
        return False
    for t, line in crossings:
        style = t.get('crossing:markings') or t.get('crossing') or ''
        if style in ('', 'no', 'unmarked', 'surface'): continue
        bars = style.startswith(('ladder', 'zebra', 'yes'))
        for side in (-1.5, 1.5):
            if style.startswith(('ladder', 'lines', 'traffic', 'marked', 'uncontrolled')):
                for p in dashes(shift(line, side), 1.0, 0.0):
                    if on_road(*p[0]) and on_road(*p[-1]): put(p, 0.15, WHITE)
        for run in straight(line) if bars else ():               # all bars of one crossing point the same way, even where it bends a little
            l = math.dist(run[0], run[-1])
            if l < 2: continue
            nx, ny = (run[0][1] - run[-1][1]) / l * 1.5, (run[-1][0] - run[0][0]) / l * 1.5
            for part in dashes(run, 0.6, 0.6):
                x, y = part[0]; p, q = (x - nx, y - ny), (x + nx, y + ny)
                if on_road(*p) and on_road(*q): put([p, q], 0.28, WHITE)
    short = []                                      # at most REACH long and sorted south to north, so the game can draw just a band of them
    for x0, y0, x1, y1, half, kind in out:
        n = math.ceil(max(math.hypot(x1 - x0, y1 - y0), 1e-3) / REACH); at = lambda k: (x0 + (x1 - x0) * k / n, y0 + (y1 - y0) * k / n)
        short += [(*at(k), *at(k + 1), half, kind) for k in range(n)]
    return sorted(short, key=lambda s: s[1])

if __name__ == '__main__':
    if len(sys.argv) > 2: answer = json.load(open(sys.argv[2]))
    else:
        r = urllib.request.Request('https://overpass-api.de/api/interpreter', urllib.parse.urlencode({'data': QUERY}).encode(), {'User-Agent': 'osm-street-export/1.0'})
        answer = json.load(urllib.request.urlopen(r, timeout=180))
    assert 'remark' not in answer, answer.get('remark')          # the server stopped half way
    assert [round(v, 6) for p in cut(shift([(0, 0), (10, 0), (10, 10)], 1), 1, 1) for v in p] == [1, 1, 9, 1, 9, 9]
    assert len(straight([(0, 0), (5, 0), (10, 1), (10, 9), (0, 9), (0, 0)])) == 4
    ways = answer['elements']; garages = [w for w in ways if 'highway' not in w['tags']]; xy = lcc()
    pieces = build([w for w in ways if 'highway' in w['tags']]); counts = [sum(p[5] == k for p in pieces) for k in range(4)]
    assert min(counts) > 1000, counts
    with open(os.path.join(sys.argv[1], 'data/streets.bin'), 'wb') as f:
        for p in pieces: f.write(struct.pack('<6f', *p))
    assert len(garages) > 50, len(garages)
    with open(os.path.join(sys.argv[1], 'tools/garages.json'), 'w') as f:
        json.dump([[[round(v, 1) for v in xy(p['lat'], p['lon'])] for p in w['geometry']] for w in garages], f, separators=(',', ':'))
    decks = [p for p in build([w for w in ways if 'highway' in w['tags']], True) if p[5] != WALK]
    with open(os.path.join(sys.argv[1], 'tools/bridges.json'), 'w') as f: json.dump([[round(v, 1 if i < 4 else 2) for i, v in enumerate(p)] for p in decks], f, separators=(',', ':'))
    print('STREETS_OK road, sidewalk, white, yellow:', counts, f'{len(pieces) * 24 / 1e6:.1f} MB')
