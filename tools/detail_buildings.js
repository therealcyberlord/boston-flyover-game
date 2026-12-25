/* Makes the exported buildings less blocky. Run after export_city.py, or again at any time:
  node tools/detail_buildings.js

1. Measures every flat wall, so the shader can fit whole windows between its corners. Building vertices grow from 12 to 16 bytes:
   the last 4 say where the wall starts and how wide it is (uint16, see START and WIDE). In old houses the height byte
   becomes that of the wall itself, not of the whole building, so the top windows stay clear of the cornice.
2. Turns buildings on the outline of a parking garage (tools/garages.json, from export_streets.py) into concrete with wall info,
   which the shader draws as open parking decks. Takes away the cars that stand on a tower above such a garage.
   Corrects the material of the buildings in WRONG.
3. Builds cornices along the roof edges, chimneys, roof boxes and the roads on bridges (tools/bridges.json), into data/trim-0.bin and on. Only drawn near the plane; you cannot hit them.
*/
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { monuments } from './monuments.js';

const DATA = new URL('../data/', import.meta.url).pathname.replaceAll('%20', ' ');
const START = 32, // wall start: (metres along the wall from the chunk's corner + 1000) * 32
  WIDE = 50, // wall width: metres * 50
  HALF = 0.5, // metres per height map cell
  CELL = 190.5,
  NEAR = [-2300, -1700, 1600, 1500]; // where to build trim: the ring area and a margin. For the whole city it would be 107 MB
// Buildings the model got wrong: x0, y0, x1, y1, only below this many metres, from class, to class.
// A steeple makes it take a whole block for a glass tower.
const WRONG = [
  [-1750, -950, -430, -100, 75, 0, 2], // Back Bay
  [-420, -60, 200, 330, 60, 0, 2], // Beacon Hill
  [-660, -535, -615, -490, 75, 1, 3], // Church of the Covenant
  [238, -138, 266, -110, 75, 1, 2], // Park Street Church
  [-450, 441, -383, 484, 40, 2, 0], // Charles/MGH station
  [-450, 441, -383, 484, 40, 3, 0],
  [-540, 441, -383, 484, 40, 2, 9], // and its viaduct
  [-540, 441, -383, 484, 40, 3, 9],
  [-432, 495, -385, 530, 63, 0, 7],
  [-432, 530, -345, 606, 63, 0, 7], // Liberty Hotel, the old jail
  [-693, 20, -652, 64, 20, 2, 9], // Hatch Shell
];
const PLAIN = [ // the same, but painted in one of M.solids: x0, y0, x1, y1, name
  [-81, -174, -64, -157, 'Granite'], // Soldiers and Sailors Monument
  [-4, -298, 10, -283, 'Limestone'], // Parkman Bandstand
];
const OLD_HOUSES = ['brick', 'brownstone', 'limestone', 'granite'];
const GARAGES = JSON.parse(fs.readFileSync(new URL('garages.json', import.meta.url))).map((ring) => {
  const [xs, ys] = [0, 1].map((k) => ring.map((p) => p[k]));
  return { ring, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
});
const BRIDGES = JSON.parse(fs.readFileSync(new URL('bridges.json', import.meta.url)));
const garageAt = (x, y) =>
  GARAGES.find(
    ({ ring, box }) =>
      x > box[0] && y > box[1] && x < box[2] && y < box[3] &&
      ring.reduce((inside, [ax, ay], i) => {
        const [bx, by] = ring[(i + 1) % ring.length];
        return ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax ? !inside : inside;
      }, false),
  );
const M = JSON.parse(fs.readFileSync(DATA + 'manifest.json'));
const OLD = M.stride ?? 12;
const lin = (h) => [1, 3, 5].map((i) => +((parseInt(h.slice(i, i + 2), 16) / 255) ** 2.2).toFixed(4));
const TRIM = { TrimStone: '#c4baa6', TrimBrown: '#54413a', TrimGreen: '#64806f', TrimDark: '#3a3736', TrimBrick: '#7c4436', RoofUnit: '#93979a', DeckRoad: '#4c4b4a', DeckWhite: '#c9c7be', DeckYellow: '#c39a35', RedMarble: '#7d4a40', BrownBronze: '#704a35', Paving: '#938b80' };
M.solids = M.solids.filter(([n]) => !(n in TRIM));
const SOLID = Object.fromEntries(Object.keys(TRIM).map((n, i) => [n, 11 + M.solids.length + i]));
for (const [n, h] of Object.entries(TRIM)) M.solids.push([n, lin(h), n === 'RoofUnit' ? 0.5 : n === 'BrownBronze' ? 0.45 : 0.8, 0]);
const material = (name) => 11 + M.solids.findIndex(([n]) => n === name);
assert(M.solids.length <= 44, 'the shader has room for 44 plain colours');

/** The same steps as octa() in the shader, so both agree on the direction of a wall. */
function normal(a, b) {
  const x = Math.max(a / 127, -1),
    y = Math.max(b / 127, -1),
    z = 1 - Math.abs(x) - Math.abs(y);
  const n = z < 0 ? [(1 - Math.abs(y)) * (x >= 0 ? 1 : -1), (1 - Math.abs(x)) * (y >= 0 ? 1 : -1), z] : [x, y, z];
  const l = Math.hypot(...n);
  return n.map((v) => v / l);
}
const oct = ([x, y, z]) => {
  const s = Math.abs(x) + Math.abs(y) + Math.abs(z);
  let [a, b] = [x / s, y / s];
  if (z < 0) [a, b] = [(1 - Math.abs(b)) * (a >= 0 ? 1 : -1), (1 - Math.abs(a)) * (b >= 0 ? 1 : -1)];
  return [Math.round(a * 127), Math.round(b * 127)];
};
const random = (x, y, k) => {
  const v = Math.sin(x * 12.9898 + y * 78.233 + k * 37.719) * 43758.5453;
  return v - Math.floor(v);
};

/** Which triangles make one flat wall: those that touch, and those of the same plane that overlap or meet side by side. */
function walls(tris) {
  const up = tris.map((_, i) => i),
    root = (i) => {
      while (up[i] !== i) i = up[i] = up[up[i]];
      return i;
    };
  const corner = new Map();
  tris.forEach((t, i) => {
    for (const p of t.p) {
      const k = `${t.key} ${p.map((v) => Math.round(v * 50)).join(' ')}`;
      if (corner.has(k)) up[root(i)] = root(corner.get(k));
      else corner.set(k, i);
    }
  });
  const groups = new Map();
  tris.forEach((t, i) => {
    const r = root(i),
      us = t.p.map((p) => p[0] * t.dir[0] + p[1] * t.dir[1]);
    let g = groups.get(r);
    if (!g) groups.set(r, (g = { key: t.key, dir: t.dir, lo: Infinity, hi: -Infinity, at: t.p[0], tris: [] }));
    g.lo = Math.min(g.lo, ...us);
    g.hi = Math.max(g.hi, ...us);
    g.tris.push(t);
  });
  const byKey = Map.groupBy(groups.values(), (g) => g.key),
    out = [];
  for (const list of byKey.values()) {
    list.sort((a, b) => a.lo - b.lo);
    const open = [];
    for (const g of list) {
      const same = open.find((o) => {
        const [x, y] = [g.at[0] - o.at[0], g.at[1] - o.at[1]];
        return g.lo < o.hi + 0.05 && Math.abs(-x * g.dir[1] + y * g.dir[0]) < 0.06 + 0.009 * Math.hypot(x, y);
      });
      if (same) {
        same.hi = Math.max(same.hi, g.hi);
        same.tris.push(...g.tris);
      } else open.push(g);
    }
    out.push(...open);
  }
  return out;
}

/** One triangle's height into the map, keeping the highest. */
function raster(map, w, x0, y0, [a, b, c]) {
  const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  if (Math.abs(area) < 1e-3) return;
  const cell = (v, o) => Math.max(0, Math.min(w - 1, Math.floor((v - o) / HALF)));
  for (let j = cell(Math.min(a[1], b[1], c[1]), y0); j <= cell(Math.max(a[1], b[1], c[1]), y0); j++)
    for (let i = cell(Math.min(a[0], b[0], c[0]), x0); i <= cell(Math.max(a[0], b[0], c[0]), x0); i++) {
      const x = x0 + (i + 0.5) * HALF,
        y = y0 + (j + 0.5) * HALF;
      const s = ((b[0] - x) * (c[1] - y) - (b[1] - y) * (c[0] - x)) / area,
        t = ((c[0] - x) * (a[1] - y) - (c[1] - y) * (a[0] - x)) / area;
      if (s < -0.01 || t < -0.01 || s + t > 1.01) continue;
      const z = s * a[2] + t * b[2] + (1 - s - t) * c[2];
      if (z > map[j * w + i]) map[j * w + i] = z;
    }
}

const done = []; // files to write once everything has worked
const cells = new Map(); // the new pieces by map cell
/** points, and flat four-cornered faces that list them. Their outside is the side the corners run round anticlockwise. */
function add(cls, points, faces) {
  const k = `${Math.floor(points[0][0] / CELL)} ${Math.floor(points[0][1] / CELL)}`;
  if (!cells.has(k)) cells.set(k, { p: [], face: [], i: [] });
  const c = cells.get(k),
    at = c.p.length;
  c.p.push(...points);
  const own = points.map(() => null);
  for (const f of faces) {
    const [a, b, d] = [points[f[0]], points[f[1]], points[f[2]]],
      u = b.map((v, i) => v - a[i]),
      w = d.map((v, i) => v - a[i]);
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]],
      l = Math.hypot(...n) || 1;
    let s = [0, 1, 2, 3].find((i) => !own[f[i]]); // this corner carries the face's direction
    const q = f.map((v) => v + at);
    if (s === undefined) {
      s = 0;
      q[0] = c.p.length;
      c.p.push(points[f[0]]);
    } else own[f[s]] = true;
    c.face[q[s]] = [...oct(n.map((v) => v / l)), cls];
    const r = (i) => q[(s + i) % 4];
    c.i.push(r(0), r(1), r(2), r(0), r(2), r(3));
  }
}
/** A box standing on z: centre, half sizes along dir and across it, height. */
function box(cls, x, y, z, dir, a, b, h) {
  const at = (s, t, up) => [x + dir[0] * a * s - dir[1] * b * t, y + dir[1] * a * s + dir[0] * b * t, up];
  const ring = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  add(cls, [...ring.map(([s, t]) => at(s, t, z)), ...ring.map(([s, t]) => at(s, t, z + h))], [[0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7], [4, 5, 6, 7]]);
}

/** Roof edges with a drop outside and a roof inside, joined into straight runs that know their neighbours. */
function roofEdges(tris, height) {
  const edges = new Map();
  for (const t of tris)
    for (let i = 0; i < 3; i++) {
      const [a, b, c] = [t.p[i], t.p[(i + 1) % 3], t.p[(i + 2) % 3]];
      if (Math.abs(a[2] - b[2]) > 0.05 || c[2] > a[2] - 0.5) continue;
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (l < 0.3) continue;
      const n = [(b[1] - a[1]) / l, (a[0] - b[0]) / l],
        z = Math.max(a[2], b[2]);
      const drop = (s) => {
        // -> +1 when the roof lies behind n * s and the street before it
        const probe = (d, k) => height(a[0] + (b[0] - a[0]) * k + n[0] * s * d, a[1] + (b[1] - a[1]) * k + n[1] * s * d);
        return [0.25, 0.5, 0.75].every((k) => probe(1.3, k) < z - 2.5 && Math.abs(probe(-1.1, k) - z) < 1.5);
      };
      const out = drop(1) ? 1 : drop(-1) ? -1 : 0;
      if (!out) continue;
      const [p, q] = out > 0 ? [a, b] : [b, a], // always runs with the drop on its right
        id = [p, q].map((v) => v.map((x) => Math.round(x * 20)).join(' '));
      edges.set(id.join('|'), { p, q, n: [n[0] * out, n[1] * out], z, cls: t.cls, seed: t.seed, bh: t.bh, from: id[0], to: id[1] });
    }
  const start = new Map([...edges.values()].map((e) => [e.from, e]));
  for (const e of edges.values())
    for (let f; !e.gone && (f = start.get(e.to)) && f !== e && !f.gone && f.seed === e.seed && f.n[0] * e.n[0] + f.n[1] * e.n[1] > 0.9998; ) {
      e.q = f.q;
      e.to = f.to;
      f.gone = true;
    }
  const runs = [...edges.values()].filter((e) => !e.gone),
    next = new Map(runs.map((e) => [e.from, e])),
    last = new Map(runs.map((e) => [e.to, e]));
  for (const e of runs) {
    e.before = last.get(e.from);
    e.after = next.get(e.to);
  }
  return runs;
}

function trimRun(e, height, taken) {
  const l = Math.hypot(e.q[0] - e.p[0], e.q[1] - e.p[1]),
    dir = [(e.q[0] - e.p[0]) / l, (e.q[1] - e.p[1]) / l],
    kind = M.classes[e.cls],
    r = (k) => random(e.seed, 7, k);
  const old = OLD_HOUSES.includes(kind);
  const cls = !old
    ? SOLID[kind === 'glass' || e.cls === 0 || e.cls === 5 ? 'RoofUnit' : 'TrimStone']
    : kind === 'brownstone'
      ? SOLID[r(1) < 0.7 ? 'TrimBrown' : 'TrimGreen']
      : kind === 'brick'
        ? SOLID[r(1) < 0.4 ? 'TrimStone' : r(1) < 0.62 ? 'TrimBrown' : r(1) < 0.76 ? 'TrimGreen' : r(1) < 0.88 ? 'TrimDark' : 'TrimBrick']
        : SOLID.TrimStone;
  if (l > 0.6) {
    const out = old ? 0.38 + 0.3 * r(2) : 0.12,
      tall = old ? 0.8 + 0.5 * r(3) : 0.35;
    // the outline from the wall out and back over the roof: [metres out, metres above the roof edge]
    const shape = old
      ? [[0.02, -tall], [0.16, -tall], [0.18, -0.42], [out, -0.18], [out, 0.16], [-0.32, 0.2], [-0.32, -0.1]] // prettier-ignore
      : [[0.02, -tall], [out, -tall], [out, 0.4], [-0.3, 0.4], [-0.3, -0.1]];
    const corner = (other) => {
      // where two runs meet, both end on the line that halves the corner
      const m = other ? [e.n[0] + other.n[0], e.n[1] + other.n[1]] : null,
        k = m && 1 + e.n[0] * other.n[0] + e.n[1] * other.n[1];
      return k > 0.4 ? m.map((v) => v / k) : e.n;
    };
    const ends = [
      [e.p, corner(e.before)],
      [e.q, corner(e.after)],
    ];
    const points = ends.flatMap(([p, m]) => shape.map(([d, up]) => [p[0] + m[0] * d, p[1] + m[1] * d, e.z + up])),
      n = shape.length;
    add(
      cls,
      points,
      shape.slice(1).map((_, i) => [i, i + n, i + 1 + n, i + 1]),
    );
  }
  if (l < 3) return;
  /** Puts a box on the roof if the roof is flat and free there. a, b: half sizes along and across the edge. */
  const place = (kind, along, inward, a, b, h, top) => {
    const at = (s, t) => [e.p[0] + dir[0] * s - e.n[0] * t, e.p[1] + dir[1] * s - e.n[1] * t],
      spots = [-1, 0, 1].flatMap((s) => [-1, 0, 1].map((t) => at(along + s * (a + 0.3), inward + t * (b + 0.3)))),
      zs = spots.map((p) => height(...p));
    if (Math.max(...zs) - Math.min(...zs) > 0.35 || Math.abs(zs[4] - e.z) > 1.5) return;
    const [x, y] = spots[4],
      keys = spots.map((p) => p.map((v) => Math.round(v / 1.5)).join(' '));
    if (keys.some((k) => taken.has(k))) return;
    keys.forEach((k) => taken.add(k));
    box(kind, x, y, zs[4] - 0.2, dir, a, b, h + 0.2);
    if (top) box(...top(x, y, zs[4] + h));
  };
  const q = (k) => random(e.p[0], e.p[1], k);
  const house = old && e.bh < 30; // chimneys and skylights are for houses, not for factories and offices
  if (house && (kind === 'brick' || kind === 'brownstone')) {
    for (const [i, inward] of [3.2, 9.5].entries())
      if (q(i) < 0.75)
        place(SOLID.TrimBrick, 0.75, inward, 0.38, 0.8 + 0.5 * q(i + 3), 1.5 + q(i + 5), (x, y, z) => [SOLID.TrimStone, x, y, z, dir, 0.46, 0.9 + 0.5 * q(i + 3), 0.16]);
    if (q(8) < 0.6) place(SOLID.TrimDark, l * (0.35 + 0.3 * q(9)), 5 + 3 * q(10), 0.6, 0.9, 0.35); // skylight
  }
  const units = house ? (q(11) < 0.35 ? 1 : 0) : Math.min(4, Math.floor(l / 9));
  for (let i = 0; i < units; i++) {
    const big = house ? 0.55 : 0.8 + q(20 + i);
    place(SOLID.RoofUnit, l * ((i + 0.3 + 0.4 * q(30 + i)) / units), 4 + 6 * q(40 + i), big, big * (0.7 + 0.5 * q(50 + i)), house ? 0.8 : 1.2 + 0.8 * q(60 + i));
  }
}

const BLOCK = 64; // metres. Bridges run across tiles, so they have a height map of their own, in blocks, only where there are any
const blocks = new Map();
for (const [x0, y0, x1, y1] of BRIDGES)
  for (let i = Math.floor((Math.min(x0, x1) - 45) / BLOCK); i <= (Math.max(x0, x1) + 45) / BLOCK; i++)
    for (let j = Math.floor((Math.min(y0, y1) - 45) / BLOCK); j <= (Math.max(y0, y1) + 45) / BLOCK; j++) blocks.set(`${i} ${j}`, new Float32Array((BLOCK / HALF) ** 2).fill(-50));
function rasterBridge(p) {
  const [xs, ys] = [0, 1].map((k) => p.map((q) => Math.floor(q[k] / BLOCK)));
  for (let i = Math.min(...xs); i <= Math.max(...xs); i++)
    for (let j = Math.min(...ys); j <= Math.max(...ys); j++) {
      const b = blocks.get(`${i} ${j}`);
      if (b) raster(b, BLOCK / HALF, i * BLOCK, j * BLOCK, p);
    }
}
function bridgeHeight(x, y) {
  const [i, j] = [Math.floor(x / BLOCK), Math.floor(y / BLOCK)];
  return blocks.get(`${i} ${j}`)?.[Math.floor((y - j * BLOCK) / HALF) * (BLOCK / HALF) + Math.floor((x - i * BLOCK) / HALF)] ?? -50;
}

const ends = new Map(); // how many bridge roads end at each spot
const spot = (x, y) => `${Math.round(x)} ${Math.round(y)}`;
for (const [x0, y0, x1, y1, , kind] of BRIDGES) if (!kind) for (const k of [spot(x0, y0), spot(x1, y1)]) ends.set(k, (ends.get(k) ?? 0) + 1);

/** Lays one straight piece of road or paint on the bridge under it. */
function deck([x0, y0, x1, y1, half, kind], height = bridgeHeight) {
  const l = Math.hypot(x1 - x0, y1 - y0),
    [dx, dy] = [(x1 - x0) / l, (y1 - y0) / l],
    flat = (x, y, z) => Math.abs(height(x, y) - z) < 0.45;
  /** Where the map's bridge ends but the model's goes on, so does the road. */
  const further = (x, y, s) => {
    let d = 0.4; // pieces overlap a little, so no crack shows at a bend
    if (kind || ends.get(spot(x, y)) > 1) return kind ? 0 : d;
    while (d < 30 && flat(x + dx * s * (d + 1), y + dy * s * (d + 1), height(x + dx * s * (d - 1), y + dy * s * (d - 1)))) d += 1;
    return d;
  };
  const from = -further(x0, y0, -1),
    to = l + further(x1, y1, 1),
    n = Math.ceil((to - from) / 8);
  const cuts = Array.from({ length: n + 1 }, (_, k) => {
    const d = from + ((to - from) * k) / n,
      [x, y] = [x0 + dx * d, y0 + dy * d],
      z = height(x, y);
    const wide = [1, -1].map((s) => {
      let r = kind ? half : 0.5;
      if (!kind) while (r < half + 7 && flat(x + dy * s * (r + 0.7), y - dx * s * (r + 0.7), z)) r += 0.5; // up to the railing: the map does not know how wide the deck is
      return r;
    });
    return { x, y, z, wide };
  });
  const end = (k) => {
    const { x, y, z } = cuts[k];
    const [right, left] = [1, -1].map((s, i) => {
      const r = Math.min(...cuts.slice(Math.max(k - 1, 0), k + 2).map((c) => c.wide[i])), // no paving through a short gap in the railing
        [ex, ey] = [x + dy * s * r, y - dx * s * r];
      return [ex, ey, (flat(ex, ey, z) ? height(ex, ey) : z) + (kind ? 0.32 : 0.22)]; // the deck may slope sideways
    });
    return { z, right, left };
  };
  for (let k = 0, a = end(0); k < n; k++) {
    const b = end(k + 1);
    if (a.z > -40 && Math.abs(a.z - b.z) < 0.9) add(SOLID[['DeckRoad', '', 'DeckWhite', 'DeckYellow'][kind]], [a.right, b.right, b.left, a.left], [[0, 1, 2, 3]]);
    a = b;
  }
}

const PARK = [-540, -330, 240, 90]; // Boston Common and the Public Garden
const lawn = []; // its ground, as triangles
function ground(x, y) {
  for (const [a, b, c] of lawn) {
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]),
      s = ((b[0] - x) * (c[1] - y) - (b[1] - y) * (c[0] - x)) / area,
      t = ((c[0] - x) * (a[1] - y) - (c[1] - y) * (a[0] - x)) / area;
    if (s > -1e-6 && t > -1e-6 && s + t < 1.000001) return s * a[2] + t * b[2] + (1 - s - t) * c[2];
  }
  throw new Error(`no ground at ${x} ${y}`);
}

/** Rewrites one tile and adds its trim. */
function tile(name) {
  const t = M.tiles[name],
    raw = fs.readFileSync(`${DATA}tiles/${name}.bin`),
    tris = [];
  const [x0, y0, size] = t.box,
    w = Math.ceil(size / HALF),
    map = new Float32Array(w * w).fill(-50);
  const chunks = t.chunks.map((c) => {
    const v = raw.subarray(c.v, c.v + c.nv * OLD),
      index = new Uint16Array(raw.buffer.slice(raw.byteOffset + c.i, raw.byteOffset + c.i + c.ni * 2));
    const at = (i) => c.lo.map((lo, k) => lo + (c.span[k] * v.readUInt16LE(i * OLD + k * 2)) / 65535);
    const kinds = new Uint8Array(c.ni / 3);
    for (let i = 0; i < c.ni; i += 3) {
      const p = [at(index[i]), at(index[i + 1]), at(index[i + 2])],
        f = index[i] * OLD,
        n = normal(v.readInt8(f + 6), v.readInt8(f + 7)),
        mid = [0, 1].map((k) => (p[0][k] + p[1][k] + p[2][k]) / 3),
        garage = v[f + 8] < 11 && v[f + 11] < 45 && [1.5, -1.5].some((d) => garageAt(mid[0] - n[0] * d, mid[1] - n[1] * d)),
        wrong = WRONG.find((k) => mid[0] > k[0] && mid[1] > k[1] && mid[0] < k[2] && mid[1] < k[3] && v[f + 11] < k[4] && v[f + 8] === k[5]),
        plain = PLAIN.find((k) => mid[0] > k[0] && mid[1] > k[1] && mid[0] < k[2] && mid[1] < k[3]),
        cls = plain ? material(plain[4]) : garage ? 9 : wrong ? wrong[6] : v[f + 8];
      kinds[i / 3] = cls;
      raster(map, w, x0, y0, p);
      rasterBridge(p);
      if (cls > 10 || cls === 8 || Math.abs(n[2]) > 0.75) continue;
      const l = Math.hypot(n[0], n[1]),
        s = n[0] < -1e-9 || (Math.abs(n[0]) < 1e-9 && n[1] < 0) ? -1 : 1; // both sides of a wall count as one
      const dir = [(-n[1] / l) * s, (n[0] / l) * s];
      tris.push({ p, cls, garage, seed: v[f + 9], base: v[f + 10] / 4 + M.base0, bh: v[f + 11], steep: Math.abs(n[2]) < 0.2, s, dir, chunk: c, i, key: `${dir.map((d) => d.toFixed(3))} ${cls} ${v[f + 9]} ${v[f + 11]}` });
    }
    return { c, v, index, kinds, wall: new Uint32Array(c.ni / 3), top: new Uint8Array(c.ni / 3) };
  });
  for (const c of t.terrain)
    for (let i = 0; i < c.ni; i += 3) {
      const p = [0, 1, 2].map((k) => {
        const v = c.v + raw.readUInt16LE(c.i + (i + k) * 2) * 8;
        return c.lo.map((lo, a) => lo + (c.span[a] * raw.readUInt16LE(v + a * 2)) / 65535);
      });
      if (p.some(([x, y]) => x > PARK[0] && y > PARK[1] && x < PARK[2] && y < PARK[3])) lawn.push(p);
    }
  const byChunk = new Map(chunks.map((k) => [k.c, k]));
  let count = 0;
  for (const g of walls(tris)) {
    if (g.tris[0].cls === 9 && !g.tris[0].garage) continue; // bare concrete has no windows to fit
    count++;
    const top = g.tris[0].garage || OLD_HOUSES.includes(M.classes[g.tris[0].cls]) ? Math.max(...g.tris.map((k) => Math.max(...k.p.map((p) => p[2])))) : 0;
    for (const { s, dir, chunk, i, base, bh } of g.tris) {
      const from = (s > 0 ? g.lo : -g.hi) - (chunk.lo[0] * dir[0] + chunk.lo[1] * dir[1]) * s;
      const start = Math.round((from + 1000) * START);
      assert(start >= 0 && start < 65536, `wall start ${from}`);
      byChunk.get(chunk).top[i / 3] = top && bh > 1 ? Math.max(2, Math.min(255, Math.floor(top - base + 0.3))) : bh;
      byChunk.get(chunk).wall[i / 3] = start + Math.min(65535, Math.round((g.hi - g.lo) * WIDE)) * 65536;
    }
  }
  const height = (x, y) => map[Math.floor((y - y0) / HALF) * w + Math.floor((x - x0) / HALF)] ?? -50;
  const taken = new Set(),
    runs = roofEdges(tris.filter((k) => k.steep && k.cls !== 9), height);
  for (const e of runs) if (e.p[0] > NEAR[0] && e.p[1] > NEAR[1] && e.p[0] < NEAR[2] && e.p[1] < NEAR[3]) trimRun(e, height, taken);

  const out = [];
  let size2 = 0;
  const put = (b) => {
    const at = size2,
      pad = -b.length & 3;
    out.push(b, Buffer.alloc(pad));
    size2 += b.length + pad;
    return at;
  };
  for (const { c, v, index, kinds, wall, top } of chunks) {
    // a triangle's first corner carries its values: give it its own copy where two walls share the corner
    const own = new Map(),
      from = Array.from({ length: c.nv }, (_, i) => i),
      value = new Array(c.nv).fill(0),
      tops = new Map(),
      kind = {},
      used = new Array(c.nv).fill(false);
    for (let i = 0; i < c.ni; i += 3) {
      const a = index[i],
        k = `${a} ${kinds[i / 3]} ${wall[i / 3]} ${top[i / 3]}`;
      let b = own.get(k);
      if (b === undefined) {
        b = used[a] ? from.push(a) - 1 : a;
        used[a] = true;
        value[b] = wall[i / 3];
        kind[b] = kinds[i / 3];
        if (wall[i / 3]) tops.set(b, top[i / 3]);
        own.set(k, b);
      }
      index[i] = b;
    }
    assert(from.length <= 65536, `${name}: too many corners`);
    const b = Buffer.alloc(from.length * 16);
    from.forEach((f, i) => {
      v.copy(b, i * 16, f * OLD, f * OLD + 12);
      b.writeUInt32LE(value[i], i * 16 + 12);
      if (i in kind) b[i * 16 + 8] = kind[i];
      if (tops.has(i)) b[i * 16 + 11] = tops.get(i);
    });
    Object.assign(c, { v: put(b), nv: from.length, i: put(Buffer.from(index.buffer)) });
  }
  for (const c of t.terrain) Object.assign(c, { v: put(raw.subarray(c.v, c.v + c.nv * 8)), i: put(raw.subarray(c.i, c.i + c.ni * 2)) });
  done.push([`tiles/${name}.bin`, Buffer.concat(out)]);
  console.log(name, count, 'walls', runs.length, 'roof edges', (size2 / 1e6).toFixed(1), 'MB');
}

assert(normal(...oct([0.6, -0.8, 0])).every((v, i) => Math.abs(v - [0.6, -0.8, 0][i]) < 0.01));
{
  const wall = (x) => ({ key: 'a', dir: [1, 0], p: [[x, 0, 0], [x + 2, 0, 0], [x, 0, 3]] });
  assert.deepEqual(walls([wall(0), wall(2), wall(9)]).map((g) => [g.lo, g.hi]), [[0, 4], [9, 11]]);
}
for (const name of Object.keys(M.tiles)) tile(name);
for (const b of BRIDGES) deck(b);
monuments(add, Object.fromEntries(M.solids.map(([n]) => [n, material(n)])), ground);

M.stride = 16;
M.trim = [];
const PART = 20e6; // bytes: Cloudflare takes no file over 25 MiB
let trim = [],
  parts = 0,
  at = 0;
const close = () => {
  done.push([`trim-${parts++}.bin`, Buffer.concat(trim)]);
  trim = [];
  at = 0;
};
for (const { p, face, i } of cells.values()) {
  assert(p.length <= 65536);
  const lo = [0, 1, 2].map((k) => p.reduce((m, v) => Math.min(m, v[k]), Infinity)),
    span = [0, 1, 2].map((k) => Math.max(0.01, p.reduce((m, v) => Math.max(m, v[k]), -Infinity) - lo[k]));
  const b = Buffer.alloc(p.length * 16);
  p.forEach((q, j) => {
    q.forEach((v, k) => b.writeUInt16LE(Math.round(((v - lo[k]) / span[k]) * 65535), j * 16 + k * 2));
    const [nx, ny, cls] = face[j] ?? [0, 0, 11];
    b.writeInt8(nx, j * 16 + 6);
    b.writeInt8(ny, j * 16 + 7);
    b[j * 16 + 8] = cls;
  });
  const ib = Buffer.from(new Uint16Array(i).buffer),
    pad = Buffer.alloc(-ib.length & 3);
  if (at + b.length + ib.length > PART) close();
  M.trim.push({ file: `trim-${parts}.bin`, v: at, nv: p.length, i: at + b.length, ni: i.length, lo, span });
  trim.push(b, ib, pad);
  at += b.length + ib.length + pad.length;
}
close();
const cars = fs.readFileSync(DATA + 'cars.bin'),
  onGarage = Map.groupBy(
    Array.from({ length: cars.length / 12 }, (_, i) => ({ i, x: cars.readUInt16LE(i * 12) * 0.15 - 3810, y: cars.readUInt16LE(i * 12 + 2) * 0.15 - 3810, z: cars.readUInt16LE(i * 12 + 4) * 0.01 - 10 })),
    (k) => garageAt(k.x, k.y),
  ),
  gone = new Set();
onGarage.delete(undefined);
for (const list of onGarage.values()) {
  const up = list.filter((k) => k.z > 4).sort((a, b) => a.z - b.z);
  for (const k of up) if (k.z > up[Math.floor(up.length / 2)].z + 6) gone.add(k.i);
}
done.push(['cars.bin', Buffer.concat(Array.from({ length: cars.length / 12 }, (_, i) => cars.subarray(i * 12, i * 12 + 12)).filter((_, i) => !gone.has(i)))]);
console.log('cars taken off towers:', gone.size);
for (const [file, b] of done) fs.writeFileSync(DATA + file, b);
fs.writeFileSync(DATA + 'manifest.json', JSON.stringify(M));
console.log('DETAIL_OK trim', M.trim.length, 'cells in', parts, 'files');
