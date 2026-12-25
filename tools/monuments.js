/* The monuments on Boston Common, and the Ether Monument in the Public Garden, for detail_buildings.js.
Sizes and places are the real ones, from Wikipedia, boston.gov and the city model; the shapes follow photos and are simplified for a plane's view. */

const TAU = Math.PI * 2;
const range = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const lerp = (a, b, k) => a + (b - a) * k;

/** add(material, points, faces) takes the shapes; C: materials by name; ground(x, y): height of the lawn. */
export function monuments(add, C, ground) {
  /** Rings of equally many points, each anticlockwise seen from its far end, joined into one closed shape. */
  const loft = (cls, rings) => {
    const n = rings[0].length,
      last = rings.length * n,
      middle = (r) => [0, 1, 2].map((k) => r.reduce((s, p) => s + p[k], 0) / n);
    add(
      cls,
      [...rings.flat(), middle(rings[0]), middle(rings.at(-1))],
      [
        ...range(rings.length - 1, (k) => range(n, (i) => [k * n + i, k * n + ((i + 1) % n), (k + 1) * n + ((i + 1) % n), (k + 1) * n + i])).flat(),
        ...range(n, (i) => [last, (i + 1) % n, i, i]),
        ...range(n, (i) => [last + 1, last - n + i, last - n + ((i + 1) % n), last - n + ((i + 1) % n)]),
      ],
    );
  };
  /** Upright and turned, like on a lathe: [height, radius] pairs. Four sides make a square pillar, its radius then being half its width. */
  const lathe = (cls, x, y, z, profile, n = 12, turn = 0, flat = 1) => {
    const wide = n === 4 ? Math.SQRT2 : 1,
      from = n === 4 ? turn + Math.PI / 4 : turn,
      [c, s] = [Math.cos(turn), Math.sin(turn)];
    loft(cls, profile.map(([h, r]) => range(n, (i) => {
      const a = from - turn + (i * TAU) / n,
        [u, v] = [Math.cos(a) * r * wide, Math.sin(a) * r * wide * flat];
      return [x + u * c - v * s, y + u * s + v * c, z + h];
    }))); // prettier-ignore
  };
  /** A round bar along points [x, y, z, radius], smoothed between them when `steps` is over 1. */
  const tube = (cls, points, n = 6, steps = 1) => {
    const at = (i) => points[Math.max(0, Math.min(points.length - 1, i))],
      path = [];
    for (let i = 0; i < points.length - 1; i++)
      for (let s = 0; s < steps; s++) {
        const t = s / steps;
        path.push(range(4, (k) => {
          const [a, b, c, d] = [at(i - 1)[k], at(i)[k], at(i + 1)[k], at(i + 2)[k]];
          return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
        })); // prettier-ignore
      }
    path.push(points.at(-1));
    let side = null;
    loft(cls, path.map((p, i) => {
      const [a, b] = [path[Math.max(0, i - 1)], path[Math.min(path.length - 1, i + 1)]],
        l = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]),
        t = [0, 1, 2].map((k) => (b[k] - a[k]) / l);
      side ??= Math.abs(t[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1];
      const d = side[0] * t[0] + side[1] * t[1] + side[2] * t[2],
        u = side.map((v, k) => v - d * t[k]),
        m = Math.hypot(...u);
      side = u.map((v) => v / m);
      const v = [t[1] * side[2] - t[2] * side[1], t[2] * side[0] - t[0] * side[2], t[0] * side[1] - t[1] * side[0]];
      return range(n, (j) => [0, 1, 2].map((k) => p[k] + p[3] * (Math.cos((j * TAU) / n) * side[k] + Math.sin((j * TAU) / n) * v[k])));
    })); // prettier-ignore
  };
  /** Turns [forward, left, up] at a spot into map metres. */
  const frame = (x, y, z, turn) => (f, l, h, ...rest) => [x + f * Math.cos(turn) - l * Math.sin(turn), y + f * Math.sin(turn) + l * Math.cos(turn), z + h, ...rest];
  /** Someone in a long robe or coat, h metres tall. arms: where each hand is, [forward, left, up] as parts of h. */
  const person = (cls, x, y, z, h, turn, arms = [[0.12, 0.13, 0.45], [0.12, -0.13, 0.45]], wide = 1) => {
    const at = frame(x, y, z, turn);
    lathe(cls, x, y, z, [[0, 0.15], [0.05, 0.155], [0.45, 0.115], [0.6, 0.095], [0.74, 0.125], [0.81, 0.11], [0.85, 0.045]].map(([u, r]) => [u * h, r * h * wide]), 8, turn + Math.PI / 2, 0.75); // prettier-ignore
    lathe(cls, x, y, z, [[0.84, 0.035], [0.88, 0.06], [0.95, 0.062], [1, 0.025]].map(([u, r]) => [u * h, r * h]), 6, turn);
    for (const [f, l, u] of arms) {
      const s = Math.sign(l) || 1;
      tube(cls, [at(0, s * 0.12 * h * wide, 0.78 * h, 0.042 * h), at((f * h) / 2 - 0.02 * h, ((l + s * 0.17) * h) / 2, (0.78 * h + u * h) / 2 - 0.03 * h, 0.036 * h), at(f * h, l * h, u * h, 0.026 * h)], 5);
    }
  };
  /** Seated, facing `turn`: lap and shins, then the upper body. */
  const seated = (cls, x, y, z, h, turn) => {
    const at = frame(x, y, z, turn);
    for (const s of [-1, 1]) tube(cls, [at(0, s * 0.09 * h, 0.3 * h, 0.09 * h), at(0.3 * h, s * 0.11 * h, 0.33 * h, 0.075 * h), at(0.36 * h, s * 0.1 * h, 0, 0.055 * h)], 6);
    person(cls, x, y, z - 0.16 * h, h, turn);
  };
  /** Paving that follows the lawn: rings of points around the middle. */
  const plaza = (cls, x, y, r, n = 24) => {
    const ring = (q) => range(n, (i) => [x + Math.cos((i * TAU) / n) * q, y + Math.sin((i * TAU) / n) * q]).map(([a, b]) => [a, b, ground(a, b) + 0.12]);
    add(cls, [...ring(0), ...ring(r / 3), ...ring((r * 2) / 3), ...ring(r)], range(3, (k) => range(n, (i) => [k * n + i, (k + 1) * n + i, (k + 1) * n + ((i + 1) % n), k * n + ((i + 1) % n)])).flat());
  };

  {
    // Soldiers and Sailors Monument, 1877. The plain blocks inside it come from the city model, so it still shows from afar
    const [x, y, z] = [-72.8, -165.6, 12.3];
    plaza(C.Paving, x, y, 11);
    for (const [k, h] of [[5.6, 0.35], [5, 0.7], [4.4, 1.05]]) lathe(C.Granite, x, y, z, [[-1, k], [h, k]], 4); // steps
    lathe(C.Granite, x, y, z, [[1, 3.3], [4.2, 3.2], [4.4, 3.55], [4.95, 3.6], [5.1, 3.2]], 4);
    lathe(C.Granite, x, y, z, [[5, 2.35], [5.5, 2.15], [8.5, 2.1], [8.7, 2.5], [9, 2.5], [9.2, 1.9]], 4);
    for (const a of range(4, (i) => (i * TAU) / 4)) {
      const at = frame(x, y, z, a);
      add(C.Bronze, [at(3.32, -1.9, 1.6), at(3.32, 1.9, 1.6), at(3.3, 1.9, 3.8), at(3.3, -1.9, 3.8)], [[0, 1, 2, 3]]); // reliefs of the war
      const [px, py] = at(3.9, 3.9, 0);
      lathe(C.Granite, px, py, z, [[0, 0.95], [2.3, 0.85], [2.5, 1.05], [2.7, 1.05]], 4, a);
      person(C.Bronze, px, py, z + 2.7, 2.5, a + TAU / 8); // Peace, the Sailor, History and the Soldier
      const [qx, qy] = at(1.3, 0, 0);
      person(C.Granite, qx, qy, z + 9.1, 2.5, a); // North, South, East and West around the foot of the column
    }
    lathe(C.Granite, x, y, z, [[9, 1.35], [11.6, 1.25], [11.8, 1.45], [12.1, 1.45], [12.2, 1.12], [15.2, 1.06], [15.3, 1.25], [15.6, 1.25], [15.7, 1.04], [18.7, 0.98], [18.8, 1.18], [19.1, 1.18], [19.2, 0.97], [21.3, 0.94], [21.6, 1.35], [22, 1.45], [22.1, 1.1]], 12); // prettier-ignore
    // America, with flag and sword. Her cloak is wide enough to hide the plain column of the model
    lathe(C.Bronze, x, y, z, [[22, 1.05], [22.4, 1.1], [24, 0.88], [25.3, 0.92], [25.75, 0.78], [25.95, 0.26], [26.05, 0.3], [26.35, 0.42], [26.75, 0.4], [26.9, 0.52], [27.05, 0.2]], 10); // prettier-ignore
    tube(C.Bronze, [[x + 0.2, y + 0.8, z + 25.4, 0.24], [x + 0.6, y + 1.05, z + 24.5, 0.2], [x + 1, y + 0.7, z + 23.9, 0.14]], 6);
    tube(C.Bronze, [[x + 0.2, y - 0.8, z + 25.4, 0.24], [x + 0.5, y - 1.15, z + 24.9, 0.2], [x + 0.5, y - 1.15, z + 25.3, 0.14]], 6);
    tube(C.Bronze, [[x + 0.5, y - 1.1, z + 22, 0.07], [x + 0.4, y - 1.15, z + 27.4, 0.05]], 5);
    lathe(C.Bronze, x + 0.45, y - 1.12, z, [[24.6, 0.12], [26.9, 0.38], [27.1, 0.05]], 5);
  }
  {
    // The Embrace, 2023: four arms wrapped into a ring, 6 m tall and 7.6 m wide, on the 1965 Freedom Plaza
    const [x, y] = [96.8, -222.5],
      z = ground(x, y),
      at = frame(x, y, z, -0.6);
    plaza(C.Paving, x, y, 11.5);
    plaza(C.Granite, x, y, 5.5);
    for (const s of [1, -1]) {
      const q = (l, f, h, r) => at(f * s, l * s, h, r);
      tube(C.BrownBronze, [q(2.1, 0.9, 0, 0.95), q(2.75, 0.95, 1.7, 1.05), q(2.5, 0.6, 3.6, 1.15), q(1.2, 1.1, 4.8, 1.1), q(-0.7, 1.35, 4.75, 0.85), q(-2.1, 1.35, 3.9, 0.6), q(-2.5, 1.45, 3.3, 0.55)], 10, 4); // shoulder, upper arm, forearm
      tube(C.BrownBronze, [q(2.5, -0.6, 0.6, 0.8), q(2.9, -0.7, 2.4, 0.9), q(1.9, -0.9, 3.9, 0.85), q(0.2, -1.1, 4, 0.6)], 8, 4);
      for (const k of range(4, (i) => i)) tube(C.BrownBronze, [q(-2.2 - k * 0.12, 1.75, 3.9 - k * 0.38, 0.23), q(-3, 1.55 - k * 0.04, 3.45 - k * 0.42, 0.21), q(-3.45, 0.9, 3 - k * 0.42, 0.15)], 6); // fingers
      tube(C.BrownBronze, [q(-0.55, 1.35, 4.72, 1), q(-0.95, 1.36, 4.62, 0.98)], 10); // cuff
    }
  }
  {
    // Boston Massacre Monument, 1889: a round granite shaft, and Revolution breaking her chains
    const [x, y] = [92.9, -295.4],
      z = ground(x, y),
      turn = -0.9,
      at = frame(x, y, z, turn);
    plaza(C.Paving, x, y, 5);
    lathe(C.Granite, x, y, z, [[-0.5, 1.75], [0.35, 1.75], [0.4, 1.5], [0.7, 1.45]], 12);
    lathe(C.Granite, x, y, z, [[0.6, 1], [1, 0.95], [1.1, 0.8], [2.7, 0.76], [2.8, 0.95], [3.05, 0.95]], 4, turn);
    lathe(C.Granite, x, y, z, [[3, 0.62], [7, 0.5], [7.05, 0.54], [7.2, 0.5], [7.8, 0.05]], 14);
    add(C.Bronze, [at(0.82, -0.6, 1.25), at(0.82, 0.6, 1.25), at(0.8, 0.6, 2.5), at(0.8, -0.6, 2.5)], [[0, 1, 2, 3]]);
    const [px, py] = at(0.72, 0, 0);
    person(C.Bronze, px, py, z + 3.05, 2.2, turn, [[0.1, 0.3, 1.12], [0.14, -0.24, 0.6]]);
    tube(C.Bronze, [at(0.95, -0.5, 3.1, 0.035), at(0.9, -0.62, 5.9, 0.03)], 5); // flag
    lathe(C.Bronze, ...at(0.92, -0.58, 0).slice(0, 2), z, [[4.4, 0.06], [5.5, 0.17], [5.7, 0.03]], 5);
    tube(C.Bronze, [at(0.6, -0.8, 3, 0.18), at(0.5, -1.15, 3.5, 0.3), at(0.4, -1.35, 4.4, 0.16)], 6); // the eagle spreading its wings
  }
  {
    // Brewer Fountain, 1868: four sea gods and goddesses under two bronze bowls, 6.7 m tall
    const [x, y] = [199.9, -83.2],
      z = ground(x, y);
    plaza(C.Paving, x, y, 11);
    lathe(C.Granite, x, y, z, [[-0.6, 4.9], [0.55, 4.9], [0.65, 5], [0.8, 5], [0.8, 4.5], [0.5, 4.45]], 16);
    lathe(C.PoolWater, x, y, z, [[0.45, 4.5], [0.62, 4.5]], 16);
    lathe(C.Bronze, x, y, z, [[0.5, 1.5], [1.1, 1.4], [1.2, 0.8], [2.9, 0.62], [3.1, 0.75], [3.35, 1.7], [3.6, 2.05], [3.7, 2.05], [3.62, 1.8]], 16);
    lathe(C.PoolWater, x, y, z, [[3.55, 1.8], [3.66, 1.8]], 16);
    lathe(C.Bronze, x, y, z, [[3.6, 0.5], [4.9, 0.3], [5.1, 0.5], [5.25, 1.05], [5.35, 1.05], [5.32, 0.6], [5.5, 0.25], [6.1, 0.2], [6.3, 0.3], [6.7, 0.05]], 12);
    for (const a of range(4, (i) => (i * TAU) / 4 + 0.4)) {
      const at = frame(x, y, z, a);
      seated(C.Bronze, ...at(1.25, 0, 1.1), 1.9, a);
      const [px, py] = frame(x, y, z, a + TAU / 8)(0.55, 0, 0);
      person(C.Bronze, px, py, z + 3.65, 1.25, a + TAU / 8); // children between the bowls
    }
    for (const a of range(12, (i) => (i * TAU) / 12)) {
      const at = frame(x, y, z, a);
      tube(C.SwanWhite, [at(2, 0, 3.68, 0.03), at(2.3, 0, 3.3, 0.03), at(2.55, 0, 0.62, 0.05)], 3); // water
    }
  }
  {
    // Shaw Memorial, 1897: Colonel Shaw rides beside the men of the 54th Massachusetts, facing the State House
    const [x, y] = [165.3, 62.9],
      turn = Math.atan2(0.926, -0.377),
      z = ground(x, y),
      at = frame(x, y, z, turn);
    const slab = (cls, f0, f1, l0, l1, h0, h1) => loft(cls, [h0, h1].map((h) => [at(f0, l0, h), at(f1, l0, h), at(f1, l1, h), at(f0, l1, h)]));
    slab(C.Limestone, -0.7, 0.9, -3.6, 3.6, -1, 0.75);
    slab(C.Limestone, -0.6, 0, -2.4, 2.4, 0.7, 4.4);
    for (const s of [-1, 1]) {
      slab(C.Limestone, -0.6, 0.35, ...[s * 2.2, s * 2.95].sort((a, b) => a - b), 0.7, 4.4);
      slab(C.Limestone, -0.65, 0.45, ...[s * 2.1, s * 3.05].sort((a, b) => a - b), 4.1, 4.4);
    }
    const arch = range(9, (i) => lerp(-3.1, 3.1, i / 8)); // the curved top
    for (const [i, a] of arch.slice(0, -1).entries()) {
      const b = arch[i + 1],
        up = (l) => 4.95 - 0.055 * l * l;
      loft(C.Limestone, [[-0.65, 0.5, 0], [-0.7, 0.55, 1]].map(([f0, f1, top]) => [at(f0, a, top ? up(a) : 4.35), at(f1, a, top ? up(a) : 4.35), at(f1, b, top ? up(b) : 4.35), at(f0, b, top ? up(b) : 4.35)]));
    }
    slab(C.Bronze, 0, 0.06, -2.15, 2.15, 0.8, 4.2);
    for (const i of range(9, (k) => k)) person(C.BrownBronze, ...at(i % 2 ? 0.14 : 0.24, 1.9 - i * 0.47, 0.8), 1.75, turn - 1.2, [[0.16, 0.1, 0.5], [0.05, -0.12, 0.4]], 0.9);
    for (const i of range(7, (k) => k)) tube(C.BrownBronze, [at(0.15, 1.7 - i * 0.42, 2.1, 0.022), at(0.12, 2.05 - i * 0.42, 3.25, 0.018)], 4); // rifles
    const horse = (cls, ...p) => tube(cls, p.map((q) => at(...q)), 7);
    horse(C.BrownBronze, [0.42, 0.95, 1.95, 0.2], [0.44, 0.7, 1.95, 0.33], [0.44, -0.2, 1.9, 0.3], [0.44, -0.6, 2.05, 0.3], [0.42, -0.95, 2.6, 0.17], [0.42, -1.15, 2.85, 0.14], [0.42, -1.45, 2.65, 0.08]);
    for (const l of [0.8, 0.6, -0.45, -0.7]) horse(C.BrownBronze, [0.44, l, 1.8, 0.13], [0.46, l - 0.12, 1.3, 0.07], [0.46, l, 0.8, 0.07]);
    person(C.BrownBronze, ...at(0.44, 0.05, 1.7), 1.75, turn - Math.PI / 2, [[0.2, 0.05, 0.55], [0, -0.16, 0.4]], 0.9);
    tube(C.BrownBronze, [at(0.1, 1.1, 3.6, 0.08), at(0.14, 0.2, 3.7, 0.17), at(0.12, -0.9, 3.75, 0.08)], 6); // the angel above
  }
  {
    // Parkman Bandstand, 1912. The city model has a closed drum: dark gaps between columns open it up
    const [x, y, z] = [2.8, -290.4, 7.1];
    plaza(C.Paving, x, y, 13);
    lathe(C.Limestone, x, y, z, [[-0.6, 7.4], [0.5, 7.4], [0.5, 6.6], [0.9, 6.6], [0.9, 6], [1.3, 6]], 20);
    lathe(C.TrimDark, x, y, z, [[1.2, 5.3], [6.9, 5.3]], 20);
    lathe(C.Limestone, x, y, z, [[6.8, 5.75], [7.6, 5.8], [7.7, 6.1], [8.35, 6.2], [8.4, 5.3]], 20);
    lathe(C.TrimGreen, x, y, z, [[8.3, 5.3], [9.6, 4.6], [10.3, 3.2], [10.75, 1.4], [10.9, 0.3], [11.5, 0.1]], 20);
    for (const a of range(12, (i) => (i * TAU) / 12)) lathe(C.Limestone, x + Math.cos(a) * 5.55, y + Math.sin(a) * 5.55, z, [[1.2, 0.42], [1.5, 0.3], [6.4, 0.26], [6.85, 0.42]], 8);
  }
  {
    // Ether Monument, 1868, in the Public Garden: the Good Samaritan on red marble columns, 12 m tall
    const [x, y] = [-487, -238.9], // the middle of the basin that the city model has
      z = ground(x, y),
      turn = 1.15;
    lathe(C.Granite, x, y, z, [[-0.6, 3.4], [0.75, 3.4], [0.8, 3.5], [0.95, 3.5], [0.95, 2.6], [0.4, 2.6]], 4, turn);
    lathe(C.PoolWater, x, y, z, [[0.4, 2.65], [0.6, 2.65]], 4, turn);
    lathe(C.Granite, x, y, z, [[0, 1.6], [1, 1.5], [1.2, 1.3], [2.5, 1.2], [2.6, 1.45], [2.8, 1.45], [2.8, 0.95], [5, 0.95], [5, 1.35], [5.3, 1.4], [6.6, 0.75], [7, 0.7]], 4, turn);
    for (const a of range(4, (i) => turn + (i * TAU) / 4)) {
      const p = frame(x, y, z, a);
      lathe(C.RedMarble, ...p(1.15, 1.15, 0).slice(0, 2), z, [[2.8, 0.17], [4.9, 0.16]], 8);
      lathe(C.RedMarble, ...p(0.3, 0.3, 0).slice(0, 2), z, [[6.9, 0.25], [9, 0.22]], 8);
      add(C.TrimDark, [p(0.97, -0.6, 2.9), p(0.97, 0.6, 2.9), p(0.97, 0.5, 4.6), p(0.97, -0.5, 4.6)], [[0, 1, 2, 3]]);
    }
    lathe(C.Granite, x, y, z, [[8.9, 0.55], [9.3, 0.85], [9.6, 0.85]], 8);
    seated(C.Granite, x, y, z + 9.6, 2.3, 0.3);
    tube(C.Granite, [[x + 0.55, y - 0.4, z + 9.8, 0.25], [x + 0.6, y + 0.1, z + 10.4, 0.24], [x + 0.35, y + 0.35, z + 11, 0.17]], 6); // the man he helps
  }
}
