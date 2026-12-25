// The seaplane and the landmark rings, built from code. Each vertex is position, normal, colour (9 numbers).
import { norm } from './math.js';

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
 * A car in a unit box, length along x. Each vertex is position, normal, 1 for paint or 0 for glass (7 numbers).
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

// Boats, bow at +x, water at z = 0. Each vertex is position, normal, colour, like the seaplane.
const WHITE = lin('#eeece6'),
  WOOD = lin('#8a5a34'),
  NAVY = lin('#1f3350');
const flat = (out, color, ...corners) => {
  const [a, b, c] = corners,
    [u, v] = [b, c].map((p) => p.map((w, k) => w - a[k])),
    n = norm([u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]);
  for (let i = 1; i + 1 < corners.length; i++) for (const p of [a, corners[i], corners[i + 1]]) out.push(...p, ...n, ...color);
};

/** A small sailing boat, 6 m long, like those of the boat club on the Esplanade. */
export function sailboat() {
  const o = [];
  loft(o, 0, [[3.1, 0, 0.35, 0.03, 0.25], [2, 0, 0.25, 0.6, 0.42], [0, 0, 0.2, 0.95, 0.45], [-2.7, 0, 0.25, 0.75, 0.4], [-2.8, 0, 0.3, 0.02, 0.02]], WHITE, 10); // prettier-ignore
  flat(o, WOOD, [1.6, -0.6, 0.62], [1.6, 0.6, 0.62], [-2.4, 0.6, 0.62], [-2.4, -0.6, 0.62]);
  loft(o, 2, [[0.4, 0.9, 0, 0.06, 0.06], [8, 0.9, 0, 0.04, 0.04]], STEEL, 5);
  flat(o, WHITE, [0.8, 0, 1.3], [-2.5, 0.7, 1.3], [-1.1, 0.35, 4.4], [0.8, 0, 7.9]);
  flat(o, WHITE, [2.9, 0, 0.8], [0.9, 0.5, 1.1], [0.95, 0, 6.4]);
  for (const x of [-1.2, -1.9]) loft(o, 2, [[0.5, x, -0.4, 0.2, 0.22], [1.25, x, -0.4, 0.2, 0.24], [1.6, x, -0.4, 0.11, 0.11]], x < -1.5 ? RED : NAVY, 6); // prettier-ignore
  return new Float32Array(o);
}

/** A rowing eight, 17 m long. */
export function shell() {
  const o = [];
  loft(o, 0, [[8.6, 0, 0.16, 0.02, 0.03], [5, 0, 0.1, 0.26, 0.17], [-5, 0, 0.1, 0.28, 0.17], [-8.4, 0, 0.16, 0.02, 0.03]], CREAM, 8); // prettier-ignore
  for (let i = 0; i < 9; i++) {
    const x = 4.6 - i * 1.25,
      side = i % 2 ? 1 : -1;
    loft(o, 2, [[0.2, x, 0, 0.22, 0.2], [0.8, x, 0, 0.2, 0.24], [1.08, x, 0, 0.1, 0.1]], i ? RED : NAVY, 6); // prettier-ignore
    if (i < 8) flat(o, WHITE, [x - 0.3, side * 0.2, 0.55], [x - 0.2, side * 0.2, 0.55], [x + 0.55, side * 3.6, 0.1], [x + 0.25, side * 3.6, 0.1]);
  }
  return new Float32Array(o);
}

/** A motor boat, 8 m long. */
export function launch() {
  const o = [];
  loft(o, 0, [[4.2, 0, 0.85, 0.04, 0.15], [2.4, 0, 0.55, 1, 0.6], [-1, 0, 0.45, 1.25, 0.62], [-3.8, 0, 0.45, 1.2, 0.6], [-3.9, 0, 0.45, 0.02, 0.02]], NAVY, 10); // prettier-ignore
  flat(o, CREAM, [2.4, -0.7, 1.12], [2.4, 0.7, 1.12], [-3.7, 1, 1.08], [-3.7, -1, 1.08]);
  loft(o, 0, [[1.5, 0, 1.1, 0.7, 0.1], [0.9, 0, 1.4, 0.8, 0.75], [-1.4, 0, 1.4, 0.8, 0.75], [-1.5, 0, 1.4, 0.02, 0.02]], (i) => (i ? WHITE : GLASS), 8); // prettier-ignore
  return new Float32Array(o);
}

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
