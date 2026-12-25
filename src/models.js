// The seaplane and the landmark rings, built from code. Each vertex is position, normal, colour (9 numbers).
import { norm, cross } from './math.js';

const lin = (h) => [1, 3, 5].map((i) => (parseInt(h.slice(i, i + 2), 16) / 255) ** 2.2);
const CREAM = lin('#f2e9d8'),
  RED = lin('#b3261e'),
  GLASS = lin('#1b2a33'),
  DARK = lin('#2a2c2e'),
  STEEL = lin('#9aa1a6');

/** Skin a row of ellipses. axis: 0 = along x, 1 = along y, 2 = along z. sections: [along, centreA, centreB, radiusA, radiusB]. */
function loft(out, axis, sections, color, n = 14) {
  const A = (axis + 1) % 3,
    B = (axis + 2) % 3;
  const at = ([s, ca, cb, ra, rb], k) => {
    const t = (k / n) * 2 * Math.PI,
      p = [],
      m = [];
    p[axis] = s;
    p[A] = ca + Math.cos(t) * ra;
    p[B] = cb + Math.sin(t) * rb;
    m[axis] = 0;
    m[A] = Math.cos(t) / Math.max(ra, 0.02);
    m[B] = Math.sin(t) / Math.max(rb, 0.02);
    const l = Math.hypot(...m);
    return [...p, ...m.map((v) => v / l)];
  };
  for (let i = 0; i + 1 < sections.length; i++)
    for (let k = 0; k < n; k++) {
      const c = typeof color === 'function' ? color(i, k) : color;
      const q = [at(sections[i], k), at(sections[i], k + 1), at(sections[i + 1], k + 1), at(sections[i + 1], k)];
      for (const j of [0, 1, 2, 0, 2, 3]) out.push(...q[j], ...c);
    }
}

/**
 * A car as it looks from far, in a unit box, length along x. Each vertex is position, normal, 1 for paint or 0 for glass (7 numbers).
 * The cabin has x -1 (rear) or 1 (front) and z 2 (foot) or 3 (roof): the car shader puts it where it belongs on each type of car.
 */
export function car() {
  const o = [];
  // a box with slanted ends and no floor: from the rectangle [x0, x1, half width, z] a up to b
  const block = (a, b, sides) => {
    const ring = ([x0, x1, w, z]) => [[x0, -w, z], [x1, -w, z], [x1, w, z], [x0, w, z]];
    const face = (q, paint) => {
      const d = (i, j) => q[i].map((v, k) => v - q[j][k]),
        u = d(2, 0),
        v = d(3, 1),
        n = norm([u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]);
      for (const i of [0, 1, 2, 0, 2, 3]) o.push(...q[i], ...n, paint);
    };
    const low = ring(a),
      high = ring(b);
    for (let i = 0; i < 4; i++) face([low[i], low[(i + 1) % 4], high[(i + 1) % 4], high[i]], sides);
    face(high, 1);
  };
  block([-0.5, 0.5, 0.5, 0], [-0.49, 0.49, 0.49, 1], 1); // body
  block([-1, 1, 0.47, 2], [-1, 1, 0.4, 3], 0); // cabin
  return new Float32Array(o);
}

/** Covers rings of points, each from right to left over the top, the front ring first. look(i, k) gives what a quad adds to its vertices. */
function cover(o, rings, look, smooth) {
  const quads = rings.slice(1).map((next, i) =>
    next.slice(1).map((_, k) => {
      const q = [rings[i][k], rings[i][k + 1], next[k + 1], next[k]],
        [u, v] = [[2, 0], [3, 1]].map(([a, b]) => q[a].map((w, d) => w - q[b][d])); // prettier-ignore
      return { q, n: cross(u, v) };
    }),
  );
  const normal = (i, k) => {
    const sum = [0, 0, 0];
    for (const a of [i - 1, i]) for (const b of [k - 1, k]) quads[a]?.[b]?.n.forEach((w, d) => (sum[d] += w));
    return norm(sum);
  };
  quads.forEach((row, i) =>
    row.forEach(({ q, n }, k) => {
      if (Math.hypot(...n) < 1e-6) return;
      const ns = smooth ? [normal(i, k), normal(i, k + 1), normal(i + 1, k + 1), normal(i + 1, k)] : Array(4).fill(norm(n));
      for (const j of [0, 1, 2, 0, 2, 3]) o.push(...q[j], ...ns[j], ...look(i, k));
    }),
  );
}

/** Closes the front (x 1) or rear (x -1) of such a skin. */
function lid(o, ring, x, look) {
  for (let k = 1; k + 1 < ring.length; k++)
    for (const p of x > 0 ? [ring[0], ring[k + 1], ring[k]] : [ring[0], ring[k], ring[k + 1]]) o.push(...p, x, 0, 0, ...look);
}

// The types of traffic.js seen from near, in metres, front at +x. body: [x, half width, top] from front to rear;
// cabin: foot of the windscreen, roof front, roof rear, foot of the rear window, then the heights of its foot and roof
const CARS = [
  { body: [[2.35, 0.68, 0.56], [2.26, 0.8, 0.68], [1.9, 0.89, 0.8], [1.1, 0.91, 0.93], [-1.7, 0.91, 0.97], [-2.25, 0.86, 0.94], [-2.35, 0.74, 0.8]], cabin: [1.2, 0.35, -0.95, -1.8, 0.9, 1.45], axles: [1.4, -1.38] },
  { body: [[2.1, 0.66, 0.58], [2.02, 0.78, 0.7], [1.7, 0.87, 0.83], [0.95, 0.89, 0.95], [-1.8, 0.89, 0.97], [-2.02, 0.86, 0.95], [-2.1, 0.78, 0.85]], cabin: [1.1, 0.35, -1.5, -1.98, 0.92, 1.5], axles: [1.27, -1.25] },
  { body: [[2.35, 0.75, 0.72], [2.27, 0.86, 0.86], [1.95, 0.93, 0.99], [1.1, 0.95, 1.07], [-2, 0.95, 1.08], [-2.27, 0.91, 1.06], [-2.35, 0.82, 0.95]], cabin: [1.3, 0.6, -1.85, -2.26, 1.03, 1.74], axles: [1.42, -1.42], wheel: 0.38 },
  { body: [[2.8, 0.82, 0.78], [2.72, 0.92, 0.94], [2.35, 0.98, 1.08], [1.4, 0.99, 1.14], [-0.5, 0.99, 1.14], [-2.72, 0.98, 1.14], [-2.8, 0.94, 1.08]], cabin: [1.65, 0.95, -0.3, -0.5, 1.1, 1.85], axles: [1.8, -1.7], wheel: 0.41 },
  { body: [[2.55, 0.74, 0.7], [2.46, 0.88, 0.85], [2.2, 0.96, 1], [1.7, 0.99, 1.1], [-2.2, 0.99, 1.12], [-2.48, 0.96, 1.1], [-2.55, 0.9, 1.02]], cabin: [2.15, 1.25, -2.25, -2.5, 1.05, 1.95], axles: [1.6, -1.55], wheel: 0.36 },
  { body: [[3.6, 1.02, 0.95], [3.5, 1.1, 1.2], [3.2, 1.13, 1.32], [2.4, 1.13, 1.34], [1.4, 1.13, 1.34], [-3.4, 0.75, 0.8], [-3.5, 0.7, 0.75]], cabin: [3.42, 2.9, 1.5, 1.4, 1.28, 2.35], axles: [2.5, -2.2], wheel: 0.48 },
]; // prettier-ignore

/** Detailed meshes of the types of cars. Each vertex is position, normal and what it is: 0 glass, 1 paint, 2 rubber or trim, 3 rim, 6 load box, 7 shadow. lamps: x and z of the front and rear lights, which the shader paints on. */
export const carShapes = () =>
  CARS.map(({ body, cabin, axles, wheel = 0.34 }, type) => {
    const o = [];
    const skin = (rings, what, smooth) => cover(o, rings, (i, k) => [what(i, k)], smooth),
      cap = (ring, x, what) => lid(o, ring, x, [what]);
    const arch = (x, w, low, top) => [[-w * 0.94, low], [-w, low + (top - low) * 0.35], [-w, top - 0.16], [-w * 0.95, top - 0.04], [-w * 0.6, top + 0.015], [w * 0.6, top + 0.015], [w * 0.95, top - 0.04], [w, top - 0.16], [w, low + (top - low) * 0.35], [w * 0.94, low]].map(([y, z]) => [x, y, z]); // prettier-ignore
    const hull = body.map(([x, w, top]) => arch(x, w, 0.27, top));
    skin(hull, (i, k) => (k === 0 || k === 8 ? 2 : 1), true);
    cap(hull[0], 1, 2);
    cap(hull.at(-1), -1, 1);

    const [x0, x1, x2, x3, foot, roof] = cabin,
      wide = Math.min(body[3][1], body[4][1]) * (type === 5 ? 1.45 : 1) * 0.95,
      up = roof - foot;
    const slice = (x, f) => [[-wide * (1 - 0.17 * f), foot + up * f * 0.93], [-wide * (1 - 0.24 * f), foot + up * f], [wide * (1 - 0.24 * f), foot + up * f], [wide * (1 - 0.17 * f), foot + up * f * 0.93]].map(([y, z]) => [x, y, z]); // prettier-ignore
    const posts = [x0, x1, x1 - (x1 - x2) * 0.44, x1 - (x1 - x2) * 0.5, x2 + 0.07, x2, x3];
    const top = posts.map((x, i) => slice(x, i % 6 ? 1 : 0)).map((ring) => [[ring[0][0], -wide, foot], ...ring, [ring[0][0], wide, foot]]);
    // the row at the foot of the sides is glass between posts; the strips above it and the roof are paint
    skin(top, (i, k) => (i === 0 || i === 5 ? (k === 2 ? 0 : k === 0 || k === 4 ? 0 : 1) : k > 0 && k < 4 ? 1 : i === 2 || i === 4 ? 2 : 0), false);

    const plate = (what, ...corners) => {
      const [a, b, c] = corners,
        [u, v] = [b, c].map((p) => p.map((w, d) => w - a[d])),
        n = norm([u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]);
      for (const p of [a, b, c, a, c, corners[3]]) o.push(...p, ...n, what);
    };
    const front = body[0],
      rear = body.at(-1);
    for (const s of [-1, 1]) {
      for (const x of axles) {
        const y = s * (type === 5 && x < 0 ? 1.12 : Math.max(body[3][1], 0.5) + 0.012);
        const disc = (r0, r1, what, out) => {
          for (let k = 0; k < 12; k++) {
            const at = (r, j) => [x + r * Math.cos((j * Math.PI) / 6), y + s * out, wheel + r * Math.sin((j * Math.PI) / 6)],
              q = [at(r0, k), at(r1, k), at(r1, k + 1), at(r0, k + 1)];
            for (const j of s < 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]) o.push(...q[j], 0, s, 0.15, what);
          }
        };
        disc(wheel * 0.62, wheel + 0.05, 2, 0);
        disc(0, wheel * 0.62, 3, 0.004);
      }
    }
    if (type === 3) plate(2, [-0.62, -0.8, 1.165], [-0.62, 0.8, 1.165], [-2.66, 0.8, 1.165], [-2.66, -0.8, 1.165]); // the bed
    if (type === 5) {
      const load = [[1.25, 1.12], [1.2, 1.15], [-3.55, 1.15], [-3.6, 1.12]].map(([x, w]) => [[-w, 0.8], [-w, 3.12], [-w + 0.06, 3.2], [w - 0.06, 3.2], [w, 3.12], [w, 0.8]].map(([y, z]) => [x, y, z])); // prettier-ignore
      skin(load, () => 6, false);
      cap(load[0], 1, 6);
      cap(load[3], -1, 6);
    }
    const [l, w, h] = [front[0], body[3][1], type === 5 ? 2.6 : roof]; // the shadow: normal holds half length, half width and height
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) o.push(x, y, 0, l, w, h, 7); // prettier-ignore
    return { mesh: new Float32Array(o), lamps: [front[0], front[2] - 0.02, rear[0], rear[2] - 0.13] };
  });

/**
 * A person, 1.75 m tall, facing +x. Each vertex is position, normal, what it is (0 skin, 1 top, 2 trousers, 3 hair, 4 the shadow on the ground)
 * and how far it swings with each step (8 numbers). In the shadow, x runs along it and y across.
 */
export function person() {
  const o = [0, -1, 1, -1, 1, 1, 0, -1, 1, 1, 0, 1].flatMap((v, i, a) => (i % 2 ? [] : [v, a[i + 1], 0, 0, 0, 1, 4, 0]));
  // six-sided, through the rings [z, half depth, half width, x]
  const tube = (y, part, swing, rings) => {
    const at = ([z, a, b, x = 0], k) => {
      const t = (k / 6) * 2 * Math.PI;
      return [x + Math.cos(t) * a, y + Math.sin(t) * b, z, ...norm([Math.cos(t) / a, Math.sin(t) / b, 0]), part, swing];
    };
    for (let i = 0; i + 1 < rings.length; i++)
      for (let k = 0; k < 6; k++) {
        const q = [at(rings[i], k), at(rings[i], k + 1), at(rings[i + 1], k + 1), at(rings[i + 1], k)];
        for (const j of [0, 1, 2, 0, 2, 3]) o.push(...q[j]);
      }
  };
  for (const side of [-1, 1]) {
    tube(side * 0.09, 2, side, [[0, 0.09, 0.05, 0.03], [0.1, 0.055, 0.05], [0.88, 0.09, 0.085]]); // prettier-ignore
    tube(side * 0.21, 1, -side * 0.8, [[0.82, 0.04, 0.035], [1.36, 0.06, 0.055], [1.45, 0.04, 0.02]]); // prettier-ignore
    tube(side * 0.21, 0, -side * 0.8, [[0.72, 0.03, 0.02], [0.82, 0.035, 0.03]]);
  }
  tube(0, 1, 0, [[0.82, 0.115, 0.165], [1.15, 0.105, 0.15], [1.38, 0.12, 0.21], [1.46, 0.09, 0.17], [1.5, 0.05, 0.06]]); // prettier-ignore
  tube(0, 0, 0, [[1.48, 0.05, 0.05], [1.56, 0.085, 0.065, 0.01], [1.64, 0.1, 0.078, 0.01]]);
  tube(0, 3, 0, [[1.6, 0.095, 0.085, -0.01], [1.7, 0.095, 0.08, -0.005], [1.76, 0.01, 0.01]]);
  return new Float32Array(o);
}

export function seaplane() {
  const o = [];
  // body, nose to the right (+x): [x, y, z, half width, half height]
  loft(
    o,
    0,
    [
      [4.3, 0, 0.1, 0.02, 0.02],
      [4.2, 0, 0.1, 0.55, 0.55],
      [3.2, 0, 0.12, 0.75, 0.78],
      [1.9, 0, 0.3, 0.82, 1.0],
      [-0.9, 0, 0.3, 0.8, 1.0],
      [-3.2, 0, 0.35, 0.45, 0.6],
      [-5.6, 0, 0.6, 0.12, 0.28],
      [-5.7, 0, 0.6, 0.01, 0.02],
    ],
    (i, k) => (i === 0 ? DARK : i <= 1 ? RED : (i === 2 || i === 3) && k >= 1 && k <= 5 ? GLASS : k >= 7 && k <= 13 ? RED : CREAM),
  );
  const wing = (tip, x, z, r0, r1, h, color) =>
    loft(
      o,
      1,
      [
        [-tip, z, x, h * 0.5, r1],
        [-tip * 0.82, z, x, h, r1 * 1.05],
        [0, z, x, h, r0],
        [tip * 0.82, z, x, h, r1 * 1.05],
        [tip, z, x, h * 0.5, r1],
      ],
      color,
    );
  wing(7.6, 0.9, 1.38, 0.95, 0.8, 0.11, (i) => (i === 0 || i === 3 ? RED : CREAM)); // main wing, on top of the cabin
  wing(2.6, -5.0, 0.85, 0.65, 0.45, 0.07, RED); // tailplane
  loft(
    o,
    2,
    [
      [0.6, -4.9, 0, 0.8, 0.07],
      [2.4, -5.35, 0, 0.45, 0.05],
      [2.5, -5.35, 0, 0.3, 0.02],
    ],
    RED,
  ); // fin
  for (const s of [-1, 1]) {
    loft(
      o,
      0,
      [
        [4.0, s * 1.45, -1.75, 0.03, 0.03],
        [3.2, s * 1.45, -1.85, 0.32, 0.3],
        [0.5, s * 1.45, -1.95, 0.38, 0.36],
        [-3.2, s * 1.45, -1.8, 0.1, 0.12],
      ],
      (i, k) => (k < 7 ? CREAM : STEEL),
    ); // floats
    for (const x of [2.1, -0.7])
      loft(
        o,
        2,
        [
          [-1.8, x, s * 1.45, 0.07, 0.07],
          [-0.5, x, s * 0.6, 0.07, 0.07],
        ],
        STEEL,
        6,
      );
    loft(
      o,
      2,
      [
        [-0.4, 0.9, s * 0.75, 0.06, 0.06],
        [1.35, 0.9, s * 3.6, 0.06, 0.06],
      ],
      STEEL,
      6,
    );
  }
  return new Float32Array(o);
}
export function propeller() {
  const o = [];
  loft(
    o,
    0,
    [
      [4.42, 0, 0.1, 1.55, 1.55],
      [4.42, 0, 0.1, 0.01, 0.01],
    ],
    STEEL,
    28,
  );
  return new Float32Array(o);
}
/** A ring standing upright, facing along x. */
export function ring(R = 30, r = 1.5, n = 64, m = 10) {
  const o = [],
    at = (i, k) => {
      const a = (i / n) * 2 * Math.PI,
        b = (k / m) * 2 * Math.PI,
        c = R + r * Math.cos(b);
      return [r * Math.sin(b), c * Math.cos(a), c * Math.sin(a), Math.sin(b), Math.cos(b) * Math.cos(a), Math.cos(b) * Math.sin(a), 1, 1, 1];
    };
  for (let i = 0; i < n; i++)
    for (let k = 0; k < m; k++)
      for (const [d, e] of [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 0],
        [1, 1],
        [0, 1],
      ])
        o.push(...at(i + d, k + e));
  return new Float32Array(o);
}

// Boats, bow at +x, water at z = 0. Those of the river have a colour with each vertex, like the seaplane.
const WHITE = lin('#eeece6'),
  WOOD = lin('#8a5a34'),
  NAVY = lin('#1f3350');
const flat = (out, color, ...corners) => {
  const [a, b, c] = corners,
    [u, v] = [b, c].map((p) => p.map((w, k) => w - a[k])),
    n = norm([u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]);
  for (let i = 1; i + 1 < corners.length; i++) for (const p of [a, corners[i], corners[i + 1]]) out.push(...p, ...n, ...color);
};

// rings of a hull: [x, half width, height of the edge] from bow to stern; the fourth strip is the deck
const hull = (stations, keel) =>
  stations.map(([x, w, top]) => [[-w * 0.7, keel], [-w * 0.97, keel + (top - keel) * 0.55], [-w, top], [-w * 0.92, top + 0.03], [w * 0.92, top + 0.03], [w, top], [w * 0.97, keel + (top - keel) * 0.55], [w * 0.7, keel]].map(([y, z]) => [x, y, z])); // prettier-ignore

// someone sitting there
const sitter = (o, x, y, z, color) => {
  loft(o, 2, [[z, x, y, 0.2, 0.2], [z + 0.3, x, y, 0.15, 0.19], [z + 0.52, x, y, 0.14, 0.22], [z + 0.62, x, y, 0.06, 0.07]], color, 8);
  loft(o, 2, [[z + 0.6, x, y, 0.05, 0.05], [z + 0.7, x, y, 0.1, 0.09], [z + 0.8, x, y, 0.1, 0.09], [z + 0.88, x, y, 0.02, 0.02]], lin('#8a6248'), 8);
}; // prettier-ignore

/** A small sailing boat, 6 m long, like those of the boat club on the Esplanade. */
export function sailboat() {
  const o = [],
    rings = hull([[3.1, 0.03, 0.78], [2.6, 0.38, 0.72], [1.8, 0.72, 0.66], [0.6, 0.95, 0.61], [-1, 0.98, 0.58], [-2.75, 0.76, 0.6]], -0.15); // prettier-ignore
  cover(o, rings, (i, k) => (k === 3 ? (i < 2 ? CREAM : WOOD) : k === 2 || k === 4 ? NAVY : WHITE), true);
  lid(o, rings.at(-1), -1, WHITE);
  loft(o, 2, [[0.4, 0.9, 0, 0.05, 0.05], [8, 0.9, 0, 0.03, 0.03]], STEEL, 6);
  loft(o, 0, [[0.85, 0, 1.25, 0.04, 0.04], [-1, 0.33, 1.25, 0.04, 0.04], [-2.5, 0.6, 1.25, 0.04, 0.04]], STEEL, 6); // boom
  // a sail bellies out between its front edge [x, z foot, x, z top], and its foot runs back to [x, y, z]
  const sail = (x0, z0, x1, z1, foot, deep) => {
    const N = 7,
      rows = Array.from({ length: N + 1 }, (_, i) => {
        const f = i / N;
        return Array.from({ length: N + 1 }, (_, k) => {
          const c = (k / N) * (1 - f) ** 0.8;
          return [x0 + (x1 - x0) * f + (foot[0] - x0) * c, foot[1] * c + deep * Math.sin(Math.PI * (k / N)) * (1 - f), z0 + (z1 - z0) * f + (foot[2] - z0) * c * (1 - f)];
        });
      }); // prettier-ignore
    const panel = (i) => (i % 2 ? WHITE : lin('#dcdad2'));
    cover(o, rows, panel, true);
    cover(o, rows.map((r) => r.toReversed()), panel, true); // prettier-ignore
  };
  sail(0.84, 1.35, 0.88, 7.8, [-2.4, 0.58, 1.35], 0.38);
  sail(2.95, 0.85, 1, 6.3, [0.7, 0.55, 1.05], 0.25);
  sitter(o, -1.2, -0.45, 0.6, NAVY);
  sitter(o, -1.95, -0.4, 0.6, RED);
  return new Float32Array(o);
}

/** A rowing eight, 17 m long. */
export function shell() {
  const o = [],
    rings = hull([[8.6, 0.02, 0.26], [6.5, 0.17, 0.25], [4.5, 0.27, 0.25], [-4.5, 0.28, 0.25], [-6.5, 0.18, 0.25], [-8.4, 0.02, 0.26]], -0.05); // prettier-ignore
  cover(o, rings, (i, k) => (k === 3 && i === 2 ? WOOD : CREAM), true);
  for (let i = 0; i < 9; i++) {
    const x = 4.6 - i * 1.25,
      side = i % 2 ? 1 : -1;
    sitter(o, x, 0, 0.22, i ? RED : NAVY);
    if (i === 8) continue;
    loft(o, 1, [[side * 0.1, 0.5, x - 0.25, 0.03, 0.03], [side * 3, 0.16, x + 0.33, 0.025, 0.025]], STEEL, 5);
    for (const up of [1, -1]) flat(o, RED, ...[[x + 0.25, side * 2.95, 0.17], [x + 0.45, side * 2.95, 0.17], [x + 0.55, side * 3.55, 0.12], [x + 0.32, side * 3.55, 0.12]][side * up > 0 ? 'slice' : 'toReversed']()); // prettier-ignore
  }
  return new Float32Array(o);
}

/**
 * Motor boats, yachts and moored sailboats, as long as each needs to be: x and y are shares of the length, z is in metres (for a mast a share too).
 * Each vertex is position, normal and what it is: 0 glass, 1 hull, 2 white, 3 deck, 4 canvas, 5 mast. The plain boats of the city model hide inside.
 */
export const harborBoats = () =>
  ['motor', 'yacht', 'sail'].map((kind) => {
    const o = [];
    const rings = hull([[0.54, 0.006, 1.75], [0.5, 0.045, 1.7], [0.4, 0.093, 1.6], [0.28, 0.13, 1.5], [0.12, 0.158, 1.42], [-0.2, 0.166, 1.36], [-0.52, 0.152, 1.36]], -0.4); // prettier-ignore
    cover(o, rings, (i, k) => [k === 3 ? (i > 4 ? 3 : 2) : k === 2 || k === 4 ? 2 : 1], true);
    lid(o, rings.at(-1), -1, [1]);
    const cabin = (x0, x1, x2, x3, foot, roof, w) => {
      const sill = foot + (roof - foot) * 0.35;
      const ring = (x, up) => [[-w, foot], [-w * 0.99, up ? sill : foot], [-w * 0.9, up ? roof - 0.16 : foot], [-w * 0.84, up ? roof : foot], [w * 0.84, up ? roof : foot], [w * 0.9, up ? roof - 0.16 : foot], [w * 0.99, up ? sill : foot], [w, foot]].map(([y, z]) => [x, y, z]); // prettier-ignore
      const mid = (x1 + x2) / 2;
      const posts = [ring(x0, 0), ring(x1, 1), ring(mid + 0.008, 1), ring(mid - 0.008, 1), ring(x2 + 0.015, 1), ring(x2, 1), ring(x3, 0)];
      cover(o, posts, (i, k) => [i === 0 ? (k > 0 && k < 6 ? 0 : 2) : (k === 1 || k === 5) && (i === 1 || i === 3) ? 0 : 2], false);
    };
    cabin(0.2, 0.06, -0.27, -0.32, 1.36, 2.72, 0.112);
    if (kind === 'yacht') {
      cabin(-0.03, -0.09, -0.26, -0.3, 2.7, 4.05, 0.08);
      loft(o, 2, [[4, -0.24, 0, 0.004, 0.004], [6.2, -0.27, 0, 0.002, 0.002]], [4], 4);
    }
    if (kind === 'motor') loft(o, 0, [[-0.31, 0, 2.62, 0.1, 0.04], [-0.47, 0, 2.55, 0.1, 0.04]], [4], 8); // awning over the cockpit
    if (kind === 'sail') {
      loft(o, 2, [[0, 0.05, 0, 0.009, 0.009], [1.22, 0.05, 0, 0.007, 0.007]], [5], 6);
      loft(o, 0, [[0.04, 0, 3.1, 0.004, 0.05], [0.02, 0, 3.12, 0.018, 0.2], [-0.36, 0, 3.05, 0.012, 0.14], [-0.4, 0, 3.02, 0.002, 0.02]], [4], 8);
    }
    return new Float32Array(o);
  }); // prettier-ignore

/** The two arms of a wake, 1 m long and across: made as long as the boat is fast. */
export function wake() {
  const o = [];
  for (const s of [-1, 1]) flat(o, WHITE, ...[[0, 0, 0], [-0.5, s * 0.55, 0], [-1, s, 0], [-0.55, s * 0.38, 0]][s > 0 ? 'toReversed' : 'slice']()); // prettier-ignore
  return new Float32Array(o);
}

/** A railcar of the T, 20.6 m long, front at +x, wheels at z = 0: white with a band in the colour of its line. */
export function railcar(color) {
  const o = [],
    BAND = lin(color);
  const box = (x0, x1, y, z0, z1, c) => {
    for (const s of [-1, 1]) flat(o, c, ...[[-s, z0], [s, z0], [s, z1], [-s, z1]].map(([e, z]) => [e < 0 ? x0 : x1, -s * y, z])); // prettier-ignore
    flat(o, c, [x1, -y, z0], [x1, y, z0], [x1, y, z1], [x1, -y, z1]);
    flat(o, c, [x0, y, z0], [x0, -y, z0], [x0, -y, z1], [x0, y, z1]);
    flat(o, c, [x0, -y, z1], [x1, -y, z1], [x1, y, z1], [x0, y, z1]);
  };
  box(-9.6, 9.6, 1.15, 0.1, 0.9, GLASS);
  box(-10.3, 10.3, 1.5, 0.9, 1.7, BAND);
  box(-10.3, 10.3, 1.5, 1.7, 2.05, WHITE);
  box(-10.3, 10.3, 1.47, 2.05, 2.95, GLASS);
  for (let x = -9; x < 9.1; x += 2) box(x - 0.35, x + 0.35, 1.5, 2.05, 2.95, WHITE);
  for (const x of [-6, 0, 6]) box(x - 0.6, x + 0.6, 1.52, 1, 2.1, WHITE);
  box(-10.3, 10.3, 1.5, 2.95, 3.3, WHITE);
  box(-10, 10, 1.1, 3.3, 3.5, STEEL);
  for (const x of [-5, 5]) box(x - 1.6, x + 1.6, 0.8, 3.5, 3.75, STEEL);
  return new Float32Array(o);
}
