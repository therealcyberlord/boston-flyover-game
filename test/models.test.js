import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carShapes, harborBoats } from '../src/models.js';

const check = (mesh, parts, long) => {
  for (let i = 0; i < mesh.length; i += 7) {
    const [x, y, z, nx, ny, nz, part] = mesh.subarray(i, i + 7);
    assert.ok(parts.includes(part), `part ${part}`);
    if (part === 7) continue; // the shadow of a car keeps its size where the normal is
    assert.ok(Math.abs(Math.hypot(nx, ny, nz) - 1) < 0.02 && Math.abs(x) <= long && Math.abs(y) <= long / 2 && z < 7, `${[x, y, z]}`);
  }
};

test('cars are whole and stand on their wheels', () => {
  for (const { mesh } of carShapes()) {
    check(mesh, [0, 1, 2, 3, 6, 7], 3.7);
    const low = Math.min(...mesh.filter((_, i) => i % 7 === 2));
    assert.ok(low > -0.06 && low < 0.01, `${low}`);
  }
});

test('boats are whole', () => {
  for (const mesh of harborBoats()) check(mesh, [0, 1, 2, 3, 4, 5], 0.55);
});
