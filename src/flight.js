// How the plane moves. No drawing and no browser code in here, so it can be tested with `npm test`.
export const SPEED = { slow: 24, cruise: 58, boost: 150 }; // metres per second
const CEILING = 900;
const AREA = { x0: -4100, x1: 5600, y0: -4100, y1: 4100 };
export const CLEARANCE = 2.4; // the plane's middle stays this far above whatever is below; at this height the floats just touch
const STEP_OVER = 12; // anything lower than this is skimmed over, anything taller is a crash

export const newPlane = (x, y, z, yaw, speed = SPEED.cruise) => ({
  x,
  y,
  z,
  yaw,
  speed,
  pitch: 0,
  roll: 0,
  turn: 0,
  trail: [[x, y, z, yaw]],
  trailAge: 0,
});

const ease = (now, goal, rate, dt) => goal + (now - goal) * Math.exp(-rate * dt);
/** The turn, -1..1, that brings the plane round to a point: full at first, easing off as the nose gets there. */
export function turnTo(p, x, y) {
  const off = Math.atan2(y - p.y, x - p.x) - p.yaw;
  return Math.max(-1, Math.min(1, 2 * Math.atan2(Math.sin(off), Math.cos(off))));
}

/** Move the plane by dt seconds. input: { turn: -1..1 (left is +), climb: -1..1, boost, slow }. Returns true on a crash. */
export function fly(p, input, dt, heightAt) {
  const steps = Math.max(1, Math.ceil((dt * SPEED.boost) / 3)); // at most 3 m at a time, so thin towers are never skipped
  for (let i = 0; i < steps; i++) if (step(p, input, dt / steps, heightAt)) return true;
  return false;
}

function step(p, input, dt, heightAt) {
  let { turn, climb } = input;
  if (p.x < AREA.x0 || p.x > AREA.x1 || p.y < AREA.y0 || p.y > AREA.y1) {
    turn = turnTo(p, 700, 0); // past the edge of the model: steer back by itself
  }
  p.turn = ease(p.turn, turn, 3.5, dt);
  p.yaw += p.turn * 0.85 * dt;
  p.roll = ease(p.roll, -p.turn * 0.85, 6, dt);
  p.pitch = ease(p.pitch, climb * 0.6, 2.6, dt);
  p.speed = ease(p.speed, input.boost ? SPEED.boost : input.slow ? SPEED.slow : SPEED.cruise, 1.4, dt);

  const flat = Math.cos(p.pitch) * p.speed * dt;
  p.x += Math.cos(p.yaw) * flat;
  p.y += Math.sin(p.yaw) * flat;
  p.z += Math.sin(p.pitch) * p.speed * dt;
  if (p.z > CEILING) {
    p.z = CEILING;
    p.pitch = Math.min(p.pitch, 0);
  }

  const floor = heightAt(p.x, p.y) + CLEARANCE;
  if (p.z < floor) {
    if (floor - p.z > STEP_OVER) {
      Object.assign(p, newPlane(...p.trail[0], SPEED.slow)); // back about three seconds, slow, so there is time to turn
      return true;
    }
    p.z = floor;
    p.pitch = Math.max(p.pitch, 0);
  }

  p.trailAge += dt;
  if (p.trailAge > 0.25) {
    p.trailAge = 0;
    p.trail.push([p.x, p.y, p.z, p.yaw]);
    if (p.trail.length > 12) p.trail.shift();
  }
  return false;
}
