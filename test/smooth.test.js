import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newSmooth } from '../src/smooth.js';

/** Plays frames that cost fixed + pixels * scale² ms on a 60 Hz screen. */
function play(smooth, seconds, fixed, pixels) {
  let scale = smooth(1000 / 60),
    slow = 0;
  const frames = seconds * 60;
  for (let i = 0; i < frames; i++) {
    const ms = Math.max(1000 / 60, fixed + pixels * scale ** 2);
    if (ms > 18.5) slow++;
    scale = smooth(ms);
  }
  return { scale, slow: slow / frames };
}

test('goes down over a dense area, stays smooth there, and comes back up', () => {
  const smooth = newSmooth();
  const dense = play(smooth, 60, 8, 16);
  assert.ok(dense.scale < 0.95 && dense.scale > 0.6 && dense.slow < 0.12, JSON.stringify(dense));
  assert.equal(play(smooth, 60, 6, 8).scale, 1);
});

test('keeps full sharpness while the browser caps at 30 a second, and works again after', () => {
  const smooth = newSmooth();
  let soft = 0;
  for (let i = 0; i < 3600; i++) if (smooth(33.3) < 1) soft++;
  assert.ok(soft < 200, `${soft} soft frames in two minutes`);
  assert.ok(play(smooth, 90, 8, 16).scale < 0.95);
});
