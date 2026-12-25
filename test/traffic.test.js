import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { drive, newTraffic, paint, place, readRoutes, type } from '../src/traffic.js';

const data = fs.readFileSync(new URL('../data/traffic.bin', import.meta.url)),
  bytes = data.buffer.slice(data.byteOffset, data.byteOffset + data.length);
const dry = () => false,
  flat = readRoutes(bytes, () => 1, dry);

test('cars drive forwards, at a sane speed, and do not slide', () => {
  const [a, b] = [[], []];
  let backwards = 0,
    n = 0;
  flat.forEach((route, k) => {
    for (let t = 1.3; t < route.time - 2; t += 7.3, n++) {
      drive(route, t, k + t, a, 0);
      drive(route, t + 0.05, k + t, b, 0);
      const turn = (a[3] * Math.PI) / 256,
        [dx, dy] = [0, 1].map((c) => ((b[c] - a[c]) * 0.15) / 0.05),
        forwards = dx * Math.cos(turn) + dy * Math.sin(turn);
      if (forwards < 0) backwards++;
      assert.ok(forwards < 32 && Math.abs(dy * Math.cos(turn) - dx * Math.sin(turn)) < 2.5, `${dx} ${dy} m/s at ${k} ${t}`);
    }
  });
  assert.ok(backwards < n / 1000, `${backwards} of ${n} go backwards`);
});

test('cars wait for green, leave the junction in time and never pass each other', () => {
  let waits = 0;
  for (const { times, stops, n } of flat)
    times.forEach((t, k) => {
      for (const s of stops) {
        const late = (((t[s.wait + 1] - 1 - s.start) % 48) + 48) % 48;
        assert.ok(late <= s.green + 0.05 || late > 47.9, `leaves ${late} s after green, which lasts ${s.green}`);
        assert.ok(t[s.clear] - t[s.wait + 1] < s.clear - s.wait, 'stands on the junction');
        if (t[s.wait + 1] - t[s.wait] > 5) waits++;
      }
      for (let i = 0; i < n; i += 5) assert.ok(k ? t[i] > times[k - 1][i] : t[i] > times.at(-1)[i] - 48, 'passes another car');
    });
  assert.ok(waits > 1000, `${waits} waits`);
});

test('a car stops and pulls away smoothly', () => {
  const t = Float32Array.from({ length: 30 }, (_, i) => (i <= 10 ? i : i + 20)); // stands at point 10 from 10 to 30 s
  assert.equal(place(t, 25), 10);
  assert.ok(Math.abs(place(t, 9) - 7) < 1e-4, `${place(t, 9)}`);
  for (let s = 5, v = 1; s < 40; s += 0.1) {
    const now = (place(t, s + 0.1) - place(t, s)) / 0.1;
    assert.ok(now > -1e-4 && Math.abs(now - v) < 0.03, `from ${v} to ${now} at ${s} s`);
    v = now;
  }
});

test('there is traffic downtown', () => {
  const cars = newTraffic(bytes, () => 1, dry, 1)((mid, r) => Math.hypot(mid[0], mid[1]) - r < 650, 100).length / 8;
  assert.ok(cars > 100 && cars < 2000, `${cars} cars`);
});

test('a road goes under a bridge, not over it', () => {
  const [x, y] = flat[0].xyz.slice(60, 62); // the 21st point
  const under = readRoutes(bytes, (u, v) => (Math.hypot(u - x, v - y) < 12 ? 8 : 1), dry)[0];
  assert.ok(under.xyz[62] < 3.5, `${under.xyz[62]} m high under a bridge at 8 m`);
});

test('no car is seen on open water', () => {
  assert.ok(readRoutes(bytes, () => 0.4, () => true).every((r) => r.xyz.every((v, i) => i % 3 !== 2 || v < -2)));
});

test('four in five cars are white, black, grey or silver', () => {
  let plain = 0;
  for (let i = 0; i < 20000; i++) {
    const c = paint(i);
    if (Math.max(...c) - Math.min(...c) < 12) plain++;
  }
  assert.ok(plain > 15400 && plain < 16400, `${plain / 200}%`);
});

test('SUVs, sedans and pickups have their real shares', () => {
  const n = [0, 0, 0, 0, 0];
  for (let i = 0; i < 20000; i++) n[type(i, i % 10 < 3)] += 1 / 200;
  [30, 10, 41, 12, 7].forEach((share, k) => assert.ok(Math.abs(n[k] - share) < 1.5, `${n}`));
});
