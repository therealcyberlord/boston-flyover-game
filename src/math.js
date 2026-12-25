// Just enough 3D maths. Matrices are column-major arrays of 16, as WebGL wants them.
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const norm = (a) => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

export function mul(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return o;
}
export function perspective(fovY, aspect, near, far) {
  const f = 1 / Math.tan(fovY / 2);
  return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0]);
}
export function ortho(l, r, b, t, n, f) {
  return new Float32Array([
    2 / (r - l),
    0,
    0,
    0,
    0,
    2 / (t - b),
    0,
    0,
    0,
    0,
    -2 / (f - n),
    0,
    -(r + l) / (r - l),
    -(t + b) / (t - b),
    -(f + n) / (f - n),
    1,
  ]);
}
/** Camera at `eye` looking along `dir`, tipped sideways by `roll`. Also returns its axes, for drawing the sky. */
export function look(eye, dir, up = [0, 0, 1], roll = 0) {
  const f = norm(dir),
    r0 = norm(cross(f, up)),
    u0 = cross(r0, f),
    c = Math.cos(roll),
    s = Math.sin(roll);
  const r = [0, 1, 2].map((i) => r0[i] * c + u0[i] * s),
    u = [0, 1, 2].map((i) => u0[i] * c - r0[i] * s);
  const m = new Float32Array([r[0], u[0], -f[0], 0, r[1], u[1], -f[1], 0, r[2], u[2], -f[2], 0, -dot(r, eye), -dot(u, eye), dot(f, eye), 1]);
  return { m, r, u, f };
}
/** Plane's own axes (x forward, y left, z up) -> world. */
export function pose(x, y, z, yaw, pitch = 0, roll = 0, s = 1) {
  const [cy, sy, cp, sp, cr, sr] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch), Math.cos(roll), Math.sin(roll)];
  return new Float32Array([
    s * cy * cp,
    s * sy * cp,
    s * sp,
    0,
    s * (-sy * cr - cy * sp * sr),
    s * (cy * cr - sy * sp * sr),
    s * cp * sr,
    0,
    s * (sy * sr - cy * sp * cr),
    s * (-cy * sr - sy * sp * cr),
    s * cp * cr,
    0,
    x,
    y,
    z,
    1,
  ]);
}
export function frustum(m) {
  const row = (i) => [m[i], m[4 + i], m[8 + i], m[12 + i]],
    w = row(3),
    out = [];
  for (let i = 0; i < 3; i++)
    for (const s of [1, -1]) {
      const p = row(i).map((v, k) => w[k] + s * v),
        l = Math.hypot(p[0], p[1], p[2]);
      out.push(p.map((v) => v / l));
    }
  return out;
}
export const sees = (planes, c, r) => planes.every((p) => p[0] * c[0] + p[1] * c[1] + p[2] * c[2] + p[3] >= -r);

/** A number from 0 to 1 that looks random, the same for the same n. */
export const random = (n) => {
  const s = Math.sin(n * 12.9898) * 43758.5453;
  return s - Math.floor(s);
};
