// Moving cars. As with the people, where a car is follows from the clock: all lights share one cycle, and in every cycle the same few cars set off
// along each route. When each of them passes each point, queues included, is worked out once.
import { random } from './math.js';

const CYCLE = 48, // seconds, as in tools/export_traffic.py
  ROOM = 7.5, // metres from car to car in a queue
  REACT = 0.9, // seconds
  EASE = 4, // seconds to stop or to pull away
  BLOCK = 24, // points of a route that are checked against the view together
  STEEP = 0.09, // the steepest road
  LANE = 3.2;
// share of all cars in percent, then its shades: r g b as in cars.bin. White to silver are iSeeCars' US figures for 2025, blue to green those for 2022, scaled to fit
const PAINT = [
  [25.7, [226, 227, 226], [232, 230, 222]],
  [23.4, [22, 23, 25], [30, 31, 34]],
  [22.9, [70, 73, 77], [92, 95, 99], [116, 119, 123]],
  [7.4, [172, 175, 178], [190, 193, 195]],
  [9.5, [28, 62, 128], [22, 36, 78], [62, 104, 156]],
  [8.1, [150, 24, 26], [112, 18, 30]],
  [0.8, [34, 70, 54], [82, 92, 66]],
  [1.4, [168, 150, 122], [92, 64, 46]], // tan and brown
  [0.8, [176, 80, 26], [200, 156, 40]], // orange and yellow
];

/** Paint for a car, the same for the same number. */
export function paint(id) {
  let left = random(id + 1.5) * 100;
  const [, ...shades] = PAINT.find(([share]) => (left -= share) < 0) ?? PAINT[0];
  return shades[Math.floor(random(id + 3.5) * shades.length)];
}

/**
 * Type of a car, numbered as in the car shader: 0 sedan, 1 hatchback, 2 SUV, 3 pickup, 4 van. SUVs are 41% of all, sedans 30% and pickups 12%,
 * as in YouGov's survey of American owners. Three in ten cars on the photo are large, and all pickups and vans are among those.
 */
export function type(id, large) {
  const p = random(id + 2.5) * (large ? 30 : 70);
  return large ? (p < 12 ? 3 : p < 19 ? 4 : 2) : p < 30 ? 0 : p < 40 ? 1 : 2;
}

/** The photo shows most parked cars as white or grey, whatever they are, so these get the same mix of paint and types as the moving ones. */
export function dress(cars) {
  const c = new Uint8Array(cars);
  for (let o = 0; o < c.length; o += 12) c.set([...paint(o / 12), type(o / 12, c[o + 10])], o + 7);
}

/** When each of the cars of one cycle can go on from each point of a route: rows of n. Null if they do not all get through. */
function timetable({ n, stops, ahead }, cars, shift) {
  const T = Array.from({ length: cars }, () => new Float32Array(n));
  for (let round = 0; round < 12; round++) {
    let changed = false;
    for (let k = 0; k < cars; k++) {
      const me = T[k],
        lead = T[(k || cars) - 1],
        since = k ? 0 : CYCLE, // the first car follows the last one of the cycle before
        free = (i) => (round || k ? lead[ahead[i]] - since + REACT : -1e9); // the car in front has left room at i
      let t = Math.max(shift + (k * CYCLE) / cars, free(0)),
        s = 0;
      for (let i = 0; i < n; i++) {
        if (i) t = Math.max(t + 1, free(i));
        const stop = stops[s];
        if (stop && stop.wait === i - 1) {
          s++;
          // leaves the line on green, and only if there is room behind the junction
          let go = t - 1;
          for (let j = i; j <= stop.clear; j++) go = Math.max(go, free(j) - (j - stop.wait));
          const late = (((go - stop.start) % CYCLE) + CYCLE) % CYCLE;
          if (late > stop.green) go += CYCLE - late;
          t = go + 1;
        }
        if (Math.abs(me[i] - t) > 0.01) changed = true;
        me[i] = t;
      }
    }
    if (!changed) return T;
  }
  return null;
}

/** The roads on bridges, which streets.bin leaves out, as rows like its own: x and y of both ends, half the width, kind 0. */
export function bridges(data) {
  const v = new DataView(data),
    count = v.getUint32(0, true),
    out = [];
  for (let r = 0, o = 4 + count * 8; r < count; r++) {
    const n = v.getUint32(4 + r * 8, true),
      at = (i) => [0, 2].map((k) => v.getUint16(o + i * 6 + k, true) * 0.15 - 3810),
      width = (i) => v.getUint8(o + i * 6 + 4);
    for (let i = 1; i < n; i++) if (width(i - 1) > 15 && width(i) > 15) out.push(...at(i - 1), ...at(i), ((width(i) & 15) * LANE) / 2 + 0.8, 0);
    o += n * 6;
  }
  return new Float32Array(out);
}

/** The routes of traffic.bin, see tools/export_traffic.py. xyz has one row per second of driving. */
export function readRoutes(data, heightAt, isWater) {
  const v = new DataView(data),
    count = v.getUint32(0, true),
    all = [];
  let o = 4 + count * 8,
    points = 0;
  for (let r = 0; r < count; r++) points += v.getUint32(4 + r * 8, true);
  let q = o + points * 6; // the stops
  for (let r = 0; r < count; r++) {
    const n = v.getUint32(4 + r * 8, true),
      wanted = v.getUint16(8 + r * 8, true) / 1000,
      xyz = new Float32Array(n * 3),
      lanes = new Uint8Array(n),
      ahead = new Uint32Array(n), // the first point at least ROOM further on
      stops = [];
    for (let i = 0; i < n; i++, o += 6) {
      const x = v.getUint16(o, true) * 0.15 - 3810,
        y = v.getUint16(o + 2, true) * 0.15 - 3810,
        w = v.getUint8(o + 4);
      xyz.set([x, y, heightAt(x, y) + (w > 15 ? 0.22 : 0)], i * 3); // the asphalt on bridges lies a little above the model
      lanes[i] = w & 15;
    }
    // what lies over the road, such as a bridge, is a sudden step up: no road is that steep, so go under it
    for (const step of [1, -1])
      for (let k = 1, i = step > 0 ? 1 : n - 2; k < n; k++, i += step) {
        const a = i * 3,
          b = a - step * 3;
        xyz[a + 2] = Math.min(xyz[a + 2], xyz[b + 2] + 0.3 + STEEP * Math.hypot(xyz[a] - xyz[b], xyz[a + 1] - xyz[b + 1]));
      }
    for (let a = 0; a < n * 3; a += 3) if (xyz[a + 2] < 1.5 && isWater(xyz[a], xyz[a + 1])) xyz[a + 2] -= 3; // a bridge the model does not have: out of sight
    for (let i = 0, j = 0; i < n; i++) {
      while (j < n - 1 && Math.hypot(xyz[j * 3] - xyz[i * 3], xyz[j * 3 + 1] - xyz[i * 3 + 1]) < ROOM) j++;
      ahead[i] = j;
    }
    for (let k = v.getUint16(10 + r * 8, true); k--; q += 6) stops.push({ wait: v.getUint16(q, true), clear: v.getUint16(q + 2, true), start: v.getUint8(q + 4), green: v.getUint8(q + 5) });
    let cars = Math.ceil(wanted),
      times;
    while (!(times = timetable({ n, stops, ahead }, cars, random(r) * CYCLE))) cars--; // a queue that only grows: fewer cars
    const time = n - 1, // seconds from one end to the other without a stop
      blocks = [];
    for (let from = 0; from < time; from += BLOCK) {
      const to = Math.min(from + BLOCK, time),
        lo = [1e9, 1e9, 1e9],
        hi = [-1e9, -1e9, -1e9];
      for (let i = from; i <= to; i++)
        for (let k = 0; k < 3; k++) {
          const c = xyz[i * 3 + k];
          lo[k] = Math.min(lo[k], c);
          hi[k] = Math.max(hi[k], c);
        }
      blocks.push({ from, to, mid: lo.map((c, k) => (c + hi[k]) / 2), radius: Math.hypot(...lo.map((c, k) => hi[k] - c)) / 2 + 12 });
    }
    all.push({ xyz, lanes, n, time, blocks, stops, times, busy: Math.min(1, wanted / cars) });
  }
  return all;
}

/** How far along its route, in points, a car with these times is at time t: the mean over the last few seconds, so that it brakes and pulls away gently. */
export function place(times, t) {
  const n = times.length,
    from = t - EASE;
  let lo = 0,
    hi = n - 1;
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1;
    if (times[m] <= from) lo = m;
    else hi = m - 1;
  }
  let sum = 0;
  // between two points a car stands at the first one, then takes a second to the next
  for (let i = lo, a = from; a < t; i++) {
    const last = i >= n - 1,
      go = last ? t : times[i + 1] - 1,
      b = last ? t : Math.min(t, times[i + 1]),
      x = Math.max(a, go);
    sum += i * (b - a);
    if (b > x) sum += ((b - go) ** 2 - (x - go) ** 2) / 2;
    a = b;
  }
  return sum / EASE;
}

/** Puts the car that is at point t of a route into out at o: x, y, z, direction, r, g, b, type, all in the units of cars.bin. */
export function drive({ xyz, lanes, n, time }, t, id, out, o) {
  const i = Math.floor(t),
    f = t - i,
    row = (k) => Math.min(Math.max(k, 0), n - 1),
    [a, b, c, d] = [row(i - 1), row(i), row(i + 1), row(i + 2)],
    // a smooth curve through the points, and its direction
    at = (k) => xyz[b * 3 + k] + 0.5 * f * (xyz[c * 3 + k] - xyz[a * 3 + k] + f * (2 * xyz[a * 3 + k] - 5 * xyz[b * 3 + k] + 4 * xyz[c * 3 + k] - xyz[d * 3 + k] + f * (3 * (xyz[b * 3 + k] - xyz[c * 3 + k]) + xyz[d * 3 + k] - xyz[a * 3 + k]))),
    way = (k) => xyz[c * 3 + k] - xyz[a * 3 + k] + 2 * f * (2 * xyz[a * 3 + k] - 5 * xyz[b * 3 + k] + 4 * xyz[c * 3 + k] - xyz[d * 3 + k]) + 3 * f * f * (3 * (xyz[b * 3 + k] - xyz[c * 3 + k]) + xyz[d * 3 + k] - xyz[a * 3 + k]),
    pick = random(id + 0.5),
    beside = (k) => (Math.floor(pick * lanes[row(k)]) - (lanes[row(k)] - 1) / 2) * LANE;
  let aside = 0; // changes lanes over four seconds
  for (let k = -2; k < 3; k++) aside += beside(i + k) * (k === -2 ? 1 - f : k === 2 ? f : 1) * 0.25;
  const dx = way(0),
    dy = way(1),
    l = Math.hypot(dx, dy) || 1,
    end = Math.min(t, time - t), // at the ends of a route cars come up out of the road
    colour = paint(id);
  out[o] = (at(0) - (dy / l) * aside + 3810) / 0.15;
  out[o + 1] = (at(1) + (dx / l) * aside + 3810) / 0.15;
  out[o + 2] = (at(2) - Math.max(0, 1 - end) * 2.5 + 10) / 0.01;
  out[o + 3] = (Math.atan2(dy, dx) * 256) / Math.PI;
  for (let k = 0; k < 3; k++) out[o + 4 + k] = colour[k];
  out[o + 7] = random(id + 4.5) < 0.03 ? 5 : type(id, random(id + 5.5) < 0.3); // three in a hundred are box trucks
}

/** share: how much of the full traffic to show. Returns near(isSeen, time): 8 numbers for each car on the stretches that are seen. */
export function newTraffic(data, heightAt, isWater, share) {
  const all = readRoutes(data, heightAt, isWater);
  let out = new Float32Array(8 * 1024);
  return (isSeen, time) => {
    let o = 0;
    all.forEach((r, k) => {
      for (const b of r.blocks) {
        if (!isSeen(b.mid, b.radius)) continue;
        r.times.forEach((times, i) => {
          // the cycles whose car can be on this stretch now
          for (let c = Math.ceil((time - times[b.to] - EASE) / CYCLE - 0.03); time - c * CYCLE > times[b.from]; c++) {
            const id = k * 7.77 + i * 1.313 + (c % 997) * 0.717;
            if (random(id) >= r.busy * share) continue;
            const t = place(times, time - c * CYCLE);
            if (t < b.from || t >= b.to) continue;
            if (o + 8 > out.length) {
              const more = new Float32Array(out.length * 2);
              more.set(out);
              out = more;
            }
            drive(r, t, id, out, o);
            o += 8;
          }
        });
      }
    });
    return out.subarray(0, o);
  };
}
