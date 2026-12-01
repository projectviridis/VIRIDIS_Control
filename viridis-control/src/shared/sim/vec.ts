/** Malá vektorová knihovna pro fyziku (bez alokací tam, kde na tom záleží, není potřeba – 200 Hz zvládne). */
import type { Vec3 } from './course';
import type { Quat } from './types';

export const v3 = (x = 0, y = 0, z = 0): Vec3 => [x, y, z];
export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const mul = (a: Vec3, b: Vec3): Vec3 => [a[0] * b[0], a[1] * b[1], a[2] * b[2]];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
export const norm = (a: Vec3): Vec3 => {
  const l = len(a);
  return l > 1e-12 ? scale(a, 1 / l) : [0, 0, 0];
};
export const addInPlace = (a: Vec3, b: Vec3, s = 1): void => {
  a[0] += b[0] * s;
  a[1] += b[1] * s;
  a[2] += b[2] * s;
};

export const qIdentity = (): Quat => [0, 0, 0, 1];

export function qMul(a: Quat, b: Quat): Quat {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

export function qNormalize(q: Quat): Quat {
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}

export const qConj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];

/** Otočí vektor kvaternionem (tělesová → světová soustava). */
export function rotate(q: Quat, v: Vec3): Vec3 {
  const [x, y, z, w] = q;
  // t = 2 · (q.xyz × v)
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
}

/** Světová → tělesová soustava. */
export const rotateInv = (q: Quat, v: Vec3): Vec3 => rotate(qConj(q), v);

/** Kvaternion z osy a úhlu. */
export function qAxisAngle(axis: Vec3, angle: number): Quat {
  const s = Math.sin(angle / 2);
  const n = norm(axis);
  return [n[0] * s, n[1] * s, n[2] * s, Math.cos(angle / 2)];
}

/** Integrace orientace: ω v tělesové soustavě [rad/s]. */
export function qIntegrate(q: Quat, wBody: Vec3, dt: number): Quat {
  const angle = len(wBody) * dt;
  if (angle < 1e-12) return q;
  return qNormalize(qMul(q, qAxisAngle(wBody, angle)));
}

/** Kurz podle kompasu: 0° = −Z (sever), 90° = +X; z tělesové osy příď = −Z. */
export function headingDegOf(q: Quat): number {
  const f = rotate(q, [0, 0, -1]);
  const deg = (Math.atan2(f[0], -f[2]) * 180) / Math.PI;
  return (deg + 360) % 360;
}

/** Kvaternion ponorky s daným kurzem (vodorovně). */
export function quatFromHeading(headingDeg: number): Quat {
  // kurz roste po směru hodinových ručiček při pohledu shora = rotace kolem −Y
  return qAxisAngle([0, 1, 0], (-headingDeg * Math.PI) / 180);
}

/** Klopení (příď nahoru = +) a náklon (pravobok dolů = +) ve stupních. */
export function pitchRollDegOf(q: Quat): { pitchDeg: number; rollDeg: number } {
  const fwd = rotate(q, [0, 0, -1]);
  const right = rotate(q, [1, 0, 0]);
  const pitch = Math.asin(Math.max(-1, Math.min(1, fwd[1])));
  const roll = Math.asin(Math.max(-1, Math.min(1, -right[1])));
  return { pitchDeg: (pitch * 180) / Math.PI, rollDeg: (roll * 180) / Math.PI };
}

/** Nejbližší bod úsečky AB k bodu P. */
export function closestOnSegment(p: Vec3, a: Vec3, b: Vec3): Vec3 {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  if (l2 < 1e-12) return a;
  const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2));
  return [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t];
}
