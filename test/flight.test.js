import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fly, newPlane, CLEARANCE, SPEED } from '../src/flight.js';

const idle = { turn: 0, climb: 0, boost: false, slow: false };

test('steers left and climbs', () => {
  const p = newPlane(0, 0, 200, 0);
  for (let i = 0; i < 60; i++) fly(p, { ...idle, turn: 1, climb: 1 }, 1 / 60, () => 0);
  assert.ok(p.yaw > 0.3 && p.y > 0 && p.z > 210);
});

test('hits a thin tower at full speed, then restarts clear of it', () => {
  const tower = (x) => (x > 600 && x < 606 ? 240 : 0);
  const p = newPlane(0, 0, 100, 0);
  let crashed = false;
  for (let i = 0; i < 100 && !crashed; i++) crashed = fly(p, { ...idle, boost: true }, 1 / 12, tower);
  assert.ok(crashed && p.x < 500 && p.speed === SPEED.slow);
});

test('skims the ground instead of going through it', () => {
  const p = newPlane(0, 0, 30, 0);
  for (let i = 0; i < 360; i++)
    assert.equal(
      fly(p, { ...idle, climb: -1 }, 1 / 60, () => 0),
      false,
    );
  assert.ok(p.z >= CLEARANCE && p.z < CLEARANCE + 1);
});
