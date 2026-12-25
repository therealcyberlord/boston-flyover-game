import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newPeople, routes } from '../src/people.js';

// a street of 200 m in two pieces, 8 m wide, with sidewalks; a parkway; a wall north of the street from x = 100 to 130
const street = (x0, x1, y, strip) => [[x0, y, x1, y, 4, 0], [x0, y, x1, y, 4 + strip, 1]].flat(); // prettier-ignore
const streets = new Float32Array([...street(0, 100, 0, 3.2), ...street(100, 200, 0, 3.2), ...street(0, 200, 500, 2.5)]);
const height = (x, y) => (y > 5 && y < 9 && x > 100 && x < 130 ? 12 : 1);

test('sidewalks run past joints, stop at walls and leave parkways out', () => {
  const found = routes(streets, height, () => false, []);
  assert.deepEqual(found.map((r) => r.length).sort((a, b) => a - b), [65, 100, 195]);
  assert.ok(found.every((r) => Math.abs(r.mid[1]) < 6 && r.mid[2] === 1));
});

test('people keep to the sidewalk and move at walking speed', () => {
  const near = newPeople(streets, height, () => false, 6, []);
  const [a, b] = [Array.from(near(() => true, 100)), Array.from(near(() => true, 100.1))];
  assert.ok(a.length >= 7 * 10 && a.length === b.length);
  let walked = 0;
  for (let i = 0; i < a.length; i += 7) {
    assert.ok(Math.abs(a[i + 1]) > 3.9 && Math.abs(a[i + 1]) < 7.3, `y ${a[i + 1]}`);
    const speed = Math.hypot(a[i] - b[i], a[i + 1] - b[i + 1]) / 0.1;
    if (speed > 0.5) walked++;
    assert.ok(speed < 1.9 || speed > 10, `speed ${speed}`); // more only for the second of a pair that turned round just now
  }
  assert.ok(walked > a.length / 7 / 2);
});

test('people in the park walk or stand near its path', () => {
  const near = newPeople(streets, height, () => false, 6, [[[0, 1000], [150, 1000]]]); // prettier-ignore
  const [a, b] = [100, 100.1].map((t) => Array.from(near(() => true, t)));
  let [here, still] = [0, 0];
  for (let i = 0; i < a.length; i += 7) {
    if (a[i + 1] < 900) continue;
    assert.ok(Math.abs(a[i + 1] - 1000) < 13, `y ${a[i + 1]}`);
    here++;
    if (Math.hypot(a[i] - b[i], a[i + 1] - b[i + 1]) < 0.01) still++;
  }
  assert.ok(still > 0 && still < here);
});
