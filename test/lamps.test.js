import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lamps } from '../src/lamps.js';
import { bridges } from '../src/traffic.js';

const rows = (l) => Array.from({ length: l.length / 3 }, (_, i) => l.subarray(i * 3, i * 3 + 3));
const land = [() => 5, () => false];

test('lamps stand along streets, evenly and on both sides, also where streets overlap', () => {
  const streets = [];
  for (let x = 0; x < 400; x += 40) streets.push(x, 0, x + 40, 0, 5, 0, x, 1, x + 40, 1, 5, 0); // the same street twice
  const all = rows(lamps(new Float32Array(streets), ...land));
  assert.ok(all.length >= 11 && all.length <= 16, `${all.length} lamps on 400 m`);
  assert.ok(all.some(([, y]) => y > 3) && all.some(([, y]) => y < -3));
  all.forEach((a, i) => all.slice(i + 1).forEach((b) => assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) >= 26.9)));
});

test('no lamps on alleys, lane lines, open water or the roof beside a street', () => {
  const at = (half, kind, ...world) => rows(lamps(new Float32Array([0, 0, 40, 0, half, kind]), ...world));
  assert.equal(at(1.5, 0, ...land).length, 0);
  assert.equal(at(5, 2, ...land).length, 0);
  assert.equal(at(5, 0, () => 0.4, () => true).length, 0);
  for (const [, , z] of at(5, 0, (x, y) => (Math.abs(y) > 4 ? 40 : 2), () => false)) assert.equal(z, 10.5);
});

test('the roads on bridges come out of the traffic routes', () => {
  const v = new DataView(new ArrayBuffer(4 + 8 + 4 * 6));
  v.setUint32(0, 1, true);
  v.setUint32(4, 4, true);
  [[0, 2], [100, 18], [200, 18], [300, 2]].forEach(([x, w], i) => (v.setUint16(12 + i * 6, x, true), v.setUint8(16 + i * 6, w)));
  const b = [...bridges(v.buffer)];
  assert.equal(b.length, 6);
  [-3795, -3810, -3780, -3810, 4, 0].forEach((want, i) => assert.ok(Math.abs(b[i] - want) < 0.01, `${b}`));
});
