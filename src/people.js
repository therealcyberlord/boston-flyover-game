// People on the sidewalks. Nobody is stored or simulated: where someone is follows from the clock, so only those near the plane cost anything.
import { random } from './math.js';

const STEP = 5, // metres between the points of a route
  LONGEST = 80, // points in a route
  KERB = 1.6, // from the edge of the road to the middle of the sidewalk
  STRIDE = 1.5; // metres for a left and a right step
// where the crowds are: x, y, how far they reach
const BUSY = [
  [431, -159, 350], // Downtown Crossing
  [840, 354, 300], // Faneuil Hall and Quincy Market
  [904, 788, 280], // Hanover Street, North End
  [-1189, -689, 480], // Newbury Street
  [-900, -810, 300], // Copley Square
  [252, -593, 280], // Chinatown and the theatres
  [-1707, 608, 250], // Kendall Square
  [0, -170, 260], // Boston Common
];
// the paths of Boston Common, read off the aerial photo
export const PARK = [
  [[-248, -112], [-162, -186], [-120, -218], [-91, -240], [-66, -256], [-15, -281]],
  [[-169, -71], [-165, -183]],
  [[-117, -125], [-162, -186], [-203, -249]],
  [[-241, -272], [-203, -255], [-149, -246], [-91, -244], [-34, -214], [37, -179], [128, -133]],
  [[-168, -80], [-123, -96], [-91, -112]],
  [[-91, -240], [-82, -192], [-85, -141]],
  [[-152, -83], [-88, -109], [-85, -83], [-47, -56], [-2, -43], [39, -61], [55, -112], [55, -220], [58, -310]],
  [[71, -86], [110, -118], [154, -169], [180, -176]],
  [[36, 22], [49, -10], [52, -61]],
  [[39, -61], [120, -30], [199, 15]],
  [[-33, -275], [-19, -254], [2, -251], [24, -262], [38, -290], [32, -314], [14, -327], [-9, -325], [-28, -308], [-33, -275]],
];

/** Lines up pieces [x0, y0, x1, y1, offset] that touch end to end, so that people walk past the joints. */
function join(pieces) {
  const key = (x, y, offset) => `${x} ${y} ${offset}`,
    starts = new Map(),
    ends = new Set(pieces.map((p) => key(p[2], p[3], p[4])));
  for (const p of pieces) starts.set(key(p[0], p[1], p[4]), p);
  const left = new Set(pieces),
    lines = [];
  const follow = (p) => {
    const line = [[p[0], p[1]]];
    for (; p && left.delete(p); p = starts.get(key(p[2], p[3], p[4]))) line.push([p[2], p[3]]);
    return line;
  };
  for (const inner of [false, true]) // from the open ends first, then what is left: rings
    for (const p of pieces) if (left.has(p) && (inner || !ends.has(key(p[0], p[1], p[4])))) lines.push([follow(p), p[4]]);
  return lines;
}

/** Points every STEP metres along a line. */
function even(line) {
  const out = [];
  let rest = 0;
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]],
      l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (; rest < l; rest += STEP) out.push([a[0] + ((b[0] - a[0]) * rest) / l, a[1] + ((b[1] - a[1]) * rest) / l]);
    rest -= l;
  }
  return out;
}

/** Returns onRoad(x, y): 0 off the road, 1 on a painted crosswalk, 2 anywhere else on it. */
function crosswalks(streets) {
  const CELL = 25,
    cells = new Map(),
    far = (o, x, y) => {
      const [x0, y0, x1, y1] = [streets[o], streets[o + 1], streets[o + 2], streets[o + 3]],
        [dx, dy] = [x1 - x0, y1 - y0],
        t = Math.min(Math.max(((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy || 1), 0), 1);
      return Math.hypot(x - x0 - dx * t, y - y0 - dy * t);
    };
  for (let o = 0; o < streets.length; o += 6) {
    const paint = streets[o + 5] === 2 && streets[o + 4] > 0.14; // lane lines are thinner
    if (streets[o + 5] !== 0 && !paint) continue;
    const [x0, y0, x1, y1, half] = streets.subarray(o, o + 5),
      reach = paint ? 2 : half;
    for (let i = Math.floor((Math.min(x0, x1) - reach) / CELL); i <= (Math.max(x0, x1) + reach) / CELL; i++)
      for (let j = Math.floor((Math.min(y0, y1) - reach) / CELL); j <= (Math.max(y0, y1) + reach) / CELL; j++) {
        const key = i * 4096 + j;
        if (!cells.has(key)) cells.set(key, [[], []]);
        cells.get(key)[paint ? 1 : 0].push(o);
      }
  }
  return (x, y) => {
    const [roads, paint] = cells.get(Math.floor(x / CELL) * 4096 + Math.floor(y / CELL)) ?? [[], []];
    let deep = 0; // metres in from the edge of the road
    for (const o of roads) deep = Math.max(deep, streets[o + 4] - far(o, x, y));
    if (!deep) return 0;
    const near = deep < 1 ? 1.7 : 0.7; // the paint starts a little way in
    return paint.some((o) => far(o, x, y) < near) ? 1 : 2;
  };
}

/** The sidewalks as routes: rows of x, y, z where one can walk without meeting a wall, a drop, water or a road with no crosswalk. */
export function routes(streets, heightAt, isWater, park = PARK) {
  const road = new Map(),
    onRoad = crosswalks(streets),
    pieces = [];
  for (let i = 0; i < streets.length; i += 6) if (streets[i + 5] === 0) road.set(streets.slice(i, i + 4).join(), streets[i + 4]);
  for (let i = 0; i < streets.length; i += 6) {
    if (streets[i + 5] !== 1) continue;
    const ends = streets.slice(i, i + 4),
      half = road.get(ends.join());
    if (half === undefined) pieces.push([...ends, 0]); // a street for walking only
    else if (streets[i + 4] - half > 3) pieces.push([...ends, half + KERB]); // the narrower strips lie beside parkways
  }
  const out = [];
  for (const [line, offset, inPark] of [...join(pieces), ...park.map((l) => [l, 0, true])]) {
    const mid = even(line);
    for (const side of offset ? [-offset, offset] : [0]) {
      let row = [];
      const close = () => {
        while (row.length && onRoad(...row.at(-1))) row.pop(); // nobody turns round in the road
        if (row.length >= 4) out.push(newRoute(row, !offset, inPark));
        row = [];
      };
      mid.forEach((p, i) => {
        const a = mid[Math.max(i - 1, 0)],
          b = mid[Math.min(i + 1, mid.length - 1)],
          l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1,
          x = p[0] - ((b[1] - a[1]) / l) * side,
          y = p[1] + ((b[0] - a[0]) / l) * side,
          z = heightAt(x, y);
        if (isWater(x, y) || Math.abs(z - heightAt(...p)) > 0.8) return close(); // in a building
        if (row.length && Math.abs(z - row.at(-1)[2]) > 1) close(); // onto or off a bridge
        const last = row.at(-1);
        if (last && [0.2, 0.4, 0.6, 0.8, 1].some((f) => onRoad(last[0] + (x - last[0]) * f, last[1] + (y - last[1]) * f) === 2)) close();
        if (!row.length && onRoad(x, y)) return;
        row.push([x, y, z]);
        if (row.length === LONGEST) close();
      });
      close();
    }
  }
  return out;
}

function newRoute(row, plaza, park) {
  const lo = [0, 1, 2].map((k) => Math.min(...row.map((p) => p[k]))),
    hi = [0, 1, 2].map((k) => Math.max(...row.map((p) => p[k]))),
    mid = lo.map((v, k) => (v + hi[k]) / 2),
    crowd = Math.max(...BUSY.map(([x, y, r]) => Math.exp(-(((mid[0] - x) ** 2 + (mid[1] - y) ** 2) / r ** 2)))),
    length = (row.length - 1) * STEP;
  return { at: new Float32Array(row.flat()), length, plaza, park, mid, radius: Math.hypot(...lo.map((v, k) => hi[k] - v)) / 2 + 4, crowd: length * (0.014 + 0.075 * crowd) * (plaza ? 2 : 1) };
}

/** Puts person n of a route into out at o: x, y, z, heading, step (radians), 1 if walking, look (0..1). */
export function place(route, n, seed, time, out, o) {
  const pair = n % 2 && random(seed + n) < 0.4, // walks beside the one before
    id = seed + (pair ? n - 1 : n) * 7.31,
    speed = random(id) < (route.park ? 0.35 : 0.1) ? 0 : 1.1 + 0.5 * random(id + 1),
    lap = (random(id + 2) * 2 * route.length + time * speed) % (2 * route.length),
    way = lap < route.length ? 1 : -1, // there, then back
    s = Math.min(way > 0 ? lap : 2 * route.length - lap, route.length - 0.01),
    at = route.at,
    on = (d, k) => {
      const f = Math.min(Math.max(d, 0), route.length - 0.01) / STEP,
        i = Math.floor(f);
      return at[i * 3 + k] + (at[i * 3 + 3 + k] - at[i * 3 + k]) * (f - i);
    },
    dx = (on(s + 1, 0) - on(s - 1, 0)) * way,
    dy = (on(s + 1, 1) - on(s - 1, 1)) * way,
    l = Math.hypot(dx, dy) || 1,
    aside = (0.15 + random(id + 3) * (route.park ? 1.3 : route.plaza ? 2.6 : 0.45)) * (speed ? 1 : route.park ? 4 * Math.sign(random(id + 5) - 0.5) : 1.3) * Math.min(1, s / 4, (route.length - s) / 4) + (pair ? 0.65 : 0); // keep right, and change sides slowly where they turn
  out[o] = on(s, 0) + (dy / l) * aside;
  out[o + 1] = on(s, 1) - (dx / l) * aside;
  out[o + 2] = on(s, 2);
  out[o + 3] = speed ? Math.atan2(dy, dx) : random(id + 4) * 6.283;
  out[o + 4] = ((lap / STRIDE) * 2 * Math.PI + (pair ? 2 : 0)) % (2 * Math.PI);
  out[o + 5] = speed ? 1 : 0;
  out[o + 6] = random(seed + n * 3.17);
}

/** share: how much of the full crowd to show. Returns near(isSeen, time): 7 numbers for each person on the routes that are seen. */
export function newPeople(streets, heightAt, isWater, share, park) {
  const all = routes(streets, heightAt, isWater, park);
  let out = new Float32Array(7 * 512);
  return (isSeen, time) => {
    let o = 0;
    all.forEach((r, i) => {
      if (!isSeen(r.mid, r.radius)) return;
      const seed = i * 1.618,
        count = Math.floor(r.crowd * share + random(seed));
      if (o + count * 7 > out.length) {
        const more = new Float32Array((o + count * 7) * 2);
        more.set(out);
        out = more;
      }
      for (let n = 0; n < count; n++, o += 7) place(r, n, seed, time, out, o);
    });
    return out.subarray(0, o);
  };
}
