// Foam trail and spray behind the plane when it skims the water.
const FOAM_LIFE = 5,
  DROP_LIFE = 1.1; // seconds
const FLOATS = 1.45; // metres from the middle of the plane to each float

export const newWake = () => ({ trail: [], drops: [], owed: 0 });

/** touch: 0 = too high to disturb the water, 1 = floats on it. */
export function moveWake(wake, plane, touch, dt) {
  const [cos, sin] = [Math.cos(plane.yaw), Math.sin(plane.yaw)];
  for (const p of wake.trail) p.age += dt;
  wake.trail = wake.trail.filter((p) => p.age < FOAM_LIFE);
  if (touch || wake.trail.length) wake.trail.push({ x: plane.x, y: plane.y, cos, sin, touch, age: 0 });

  for (const d of wake.drops) {
    d.age += dt;
    d.vz -= 9.8 * dt;
    d.x += d.vx * dt;
    d.y += d.vy * dt;
    d.z += d.vz * dt;
  }
  wake.drops = wake.drops.filter((d) => d.age < DROP_LIFE && d.z > 0.3);
  wake.owed += touch ** 4 * plane.speed * 5 * dt; // faster means more spray, and only close to the water
  for (; wake.owed >= 1; wake.owed--) {
    const side = Math.random() < 0.5 ? -1 : 1,
      along = Math.random() * 4 - 1,
      out = side * (1 + Math.random() * 4),
      carry = plane.speed * (0.5 + Math.random() * 0.3);
    wake.drops.push({
      x: plane.x + cos * along - sin * side * FLOATS,
      y: plane.y + sin * along + cos * side * FLOATS,
      z: 0.6,
      vx: cos * carry - sin * out,
      vy: sin * carry + cos * out,
      vz: 2 + Math.random() * 4.5,
      age: 0,
    });
  }
}

/** Two corners per trail point: x, y, side (-1..1), age (0..1), touch. */
export const foamStrip = ({ trail }) =>
  new Float32Array(
    trail.flatMap(({ x, y, cos, sin, touch, age }) => {
      const w = 2.5 + age * 3.5;
      return [x - sin * w, y + cos * w, 1, age / FOAM_LIFE, touch, x + sin * w, y - cos * w, -1, age / FOAM_LIFE, touch];
    }),
  );
/** One point per drop: x, y, z, age (0..1). */
export const sprayPoints = ({ drops }) => new Float32Array(drops.flatMap((d) => [d.x, d.y, d.z, d.age / DROP_LIFE]));
