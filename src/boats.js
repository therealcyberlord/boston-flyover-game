// Boats on the Charles between the Harvard and the Longfellow Bridge. As with the cars and people, where a boat is follows from the clock.
const RIVER = 0.64; // direction of the river here
// what, middle x y of its round, half length and half width of the round, direction, metres a second, start
const ROUNDS = [
  ['sail', -1216, 129, 250, 170, 0.2, 2.6, 0],
  ['sail', -1216, 129, 140, 85, 0.9, 2.4, 1.3],
  ['sail', -1013, 192, 190, 165, 2.28, 2.2, 2.9],
  ['sail', -1013, 192, 90, 70, 0.5, 2.1, 4],
  ['sail', -1454, 35, 285, 225, 2.93, 2.7, 5.2],
  ['sail', -1480, 13, 140, 90, 2.5, 2.3, 0.8],
  ['sail', -1787, -164, 285, 220, 1.11, 2.5, 3.6],
  ['sail', -1787, -164, 150, 110, 0.4, 2, 1.7],
  ['shell', -1309, 79, 580, 80, RIVER, 4.6, 0.4],
  ['shell', -1309, 79, 540, 45, RIVER, 4.9, 3.3],
  ['shell', -1309, 79, 500, 15, RIVER, 4.2, 5],
  ['launch', -1487, 28, 550, 215, 0.37, 7, 2],
  ['launch', -1787, -164, 220, 170, 1.11, 5, 4.4],
];

/** All boats at this time: { kind, speed, x, y, yaw, roll }. */
export const boats = (time) =>
  ROUNDS.map(([kind, x, y, a, b, way, speed, start]) => {
    const t = start + (time * speed) / a,
      [c, s] = [Math.cos(way), Math.sin(way)],
      [u, v] = [a * Math.cos(t), b * Math.sin(t)],
      [du, dv] = [-a * Math.sin(t), b * Math.cos(t)];
    return {
      kind,
      speed,
      x: x + u * c - v * s,
      y: y + u * s + v * c,
      yaw: Math.atan2(du * s + dv * c, du * c - dv * s),
      roll: kind === 'sail' ? 0.16 + 0.04 * Math.sin(time * 0.7 + start) : 0.02 * Math.sin(time + start),
    };
  });
