// The T where it runs above ground: the Red Line over the Longfellow Bridge and the Green Line past Science Park.
// As with the cars, where a train is follows from the clock. Both ends of a line are out of sight, in a tunnel or a building.
// path: middle of the two tracks x y z, read off the city model; stops: which of those points are stations
const LINES = [
  {
    kind: 'red',
    cars: 6,
    long: 21,
    speed: 12,
    every: 170,
    stops: [13],
    path: [
      [-1300, 550, -8], [-1165, 537, -2.5], [-1135, 534, 0.6], [-1110, 531.5, 1.3], [-1060, 527, 1.9], [-1010, 522.5, 4.7], [-960, 517.5, 7.7], [-907, 512, 10],
      [-855, 506.5, 10.7], [-775, 498.5, 10.7], [-720, 493, 9.9], [-660, 487, 7.4], [-554, 477, 7.3], [-440, 465.5, 7.3], [-391, 455, 7.3], [-370, 447.6, 7.3],
      [-350, 438.5, 7.3], [-334, 429.5, 7.3], [-317, 415.5, 7.3], [-302, 401.5, 7.3], [-270, 372, 5], [-180, 290, 1],
    ], // prettier-ignore
  },
  {
    kind: 'green',
    cars: 2,
    long: 22,
    speed: 9,
    every: 130,
    stops: [22],
    path: [
      [-925, 1625, 12.6], [-882, 1582, 12.6], [-847, 1541, 12.6], [-833, 1525, 12.6], [-812, 1505.5, 12.5], [-767, 1472, 12.3], [-716, 1439.5, 12.4], [-678, 1416, 12.5], [-655, 1400.5, 13.3], [-641, 1391, 13.9],
      [-605, 1366, 13.9], [-555, 1331.5, 13.9], [-510, 1302.5, 13.9], [-484.5, 1283.5, 13.9], [-459, 1268, 13.9], [-434, 1250.2, 13.9], [-409, 1231.5, 13.9], [-382, 1215.5, 13.9],
      [-331, 1178.2, 13.9], [-281, 1145, 13.9], [-234, 1113.5, 13.9], [-212, 1099, 13.9], [-182, 1080, 13.9], [-151, 1059.5, 12.7], [-129.5, 1047.6, 10.9], [-88.5, 1032.5, 7.6],
      [-65, 1026, 5.7], [-42, 1020, 4], [-20, 1015.5, 3.6], [0, 1010, 1], [60, 995, -5],
    ], // prettier-ignore
  },
];
const APART = 3.8, // between the middles of the two tracks
  PUSH = 1, // how fast a train gets going and brakes, m/s²
  STAND = 22; // seconds at a station

for (const line of LINES) {
  const far = [0];
  line.path.forEach((p, i, all) => i && far.push(far[i - 1] + Math.hypot(...p.map((v, k) => v - all[i - 1][k]))));
  line.far = far;
  line.length = far.at(-1);
}

/** The place this many metres along a line. */
function along({ path, far }, s) {
  let i = 1;
  while (i < far.length - 1 && far[i] < s) i++;
  const f = (s - far[i - 1]) / (far[i] - far[i - 1]);
  return path[i].map((v, k) => path[i - 1][k] + (v - path[i - 1][k]) * f);
}

/** How far the front of a train is after t seconds, given where it stops; undefined once it is through. */
function front(marks, speed, t) {
  for (let i = 1; i < marks.length; i++) {
    const leg = marks[i] - marks[i - 1],
      ramp = speed / PUSH,
      whole = leg / speed + ramp;
    if (t < whole) {
      const left = whole - t;
      const gone = t < ramp ? (PUSH * t * t) / 2 : left < ramp ? leg - (PUSH * left * left) / 2 : speed * (t - ramp / 2);
      return marks[i - 1] + gone;
    }
    t -= whole + STAND;
    if (t < 0) return marks[i];
  }
}

/** All railcars at this time: { kind, x, y, z, yaw, pitch }. */
export function trains(time) {
  const out = [];
  for (const line of LINES)
    for (const way of [1, -1]) {
      const { kind, cars, long, speed, every, stops, far, length } = line,
        half = (cars * long) / 2,
        marks = [0, ...stops.map((i) => (way > 0 ? far[i] : length - far[i]) + half), length];
      for (let t = (time + (way > 0 ? 0 : every * 0.4)) % every; ; t += every) {
        const nose = front(marks, speed, t);
        if (nose === undefined) break;
        for (let k = 0; k < cars; k++) {
          const s = nose - (k + 0.5) * long;
          if (s < long / 2) continue;
          const [a, b] = [-0.36, 0.36].map((f) => along(line, way > 0 ? s + f * long : length - s - f * long)),
            [dx, dy, dz] = b.map((v, i) => v - a[i]),
            flat = Math.hypot(dx, dy),
            side = APART / 2 / flat; // they keep to the right
          out.push({ kind, x: (a[0] + b[0]) / 2 + dy * side, y: (a[1] + b[1]) / 2 - dx * side, z: (a[2] + b[2]) / 2, yaw: Math.atan2(dy, dx), pitch: Math.atan2(dz, flat) });
        }
      }
    }
  return out;
}
