import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trains } from '../src/trains.js';

test('trains keep their cars together and only come and go out of sight', () => {
  const shown = (c) => (c.kind === 'red' ? c.x > -1150 && c.x < -290 : c.x > -845 && c.x < 0);
  for (let t = 0; t < 700; t += 0.5) {
    const [now, next] = [trains(t), trains(t + 0.5)];
    for (const c of now.filter(shown)) {
      const step = Math.min(...next.filter((d) => d.kind === c.kind).map((d) => Math.hypot(d.x - c.x, d.y - c.y, d.z - c.z)));
      assert.ok(step < 6.3, `a car at ${c.x | 0} was gone after ${t} s`);
      for (const d of now) if (d !== c && d.kind === c.kind) assert.ok(Math.hypot(d.x - c.x, d.y - c.y) > 3, `cars met at ${c.x | 0} after ${t} s`); // prettier-ignore
    }
  }
});

test('trains stop at the stations', () => {
  const near = (t, x, y) => trains(t).some((c) => Math.hypot(c.x - x, c.y - y) < 14 && trains(t + 1).some((d) => Math.hypot(d.x - c.x, d.y - c.y) < 0.01));
  for (const [x, y] of [[-440, 465], [-182, 1080]]) assert.ok(Array.from({ length: 300 }, (_, t) => near(t, x, y)).some(Boolean)); // prettier-ignore
});
