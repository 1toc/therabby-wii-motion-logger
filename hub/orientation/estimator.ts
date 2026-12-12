import type { Quaternion, Vec3, Frame } from "../../shared/types.js";
export const identity = (): Quaternion => ({ w: 1, x: 0, y: 0, z: 0 });
export const conjugate = (q: Quaternion): Quaternion => ({
  w: q.w,
  x: -q.x,
  y: -q.y,
  z: -q.z,
});
export function multiply(a: Quaternion, b: Quaternion): Quaternion {
  return {
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
  };
}
export function normalize(q: Quaternion): Quaternion {
  const n = Math.hypot(q.w, q.x, q.y, q.z);
  return n > 0
    ? { w: q.w / n, x: q.x / n, y: q.y / n, z: q.z / n }
    : identity();
}
export function euler(q: Quaternion) {
  const d = 180 / Math.PI;
  return {
    pitch:
      Math.atan2(2 * (q.w * q.x + q.y * q.z), 1 - 2 * (q.x * q.x + q.y * q.y)) *
      d,
    roll: Math.asin(Math.max(-1, Math.min(1, 2 * (q.w * q.y - q.z * q.x)))) * d,
    yaw:
      Math.atan2(2 * (q.w * q.z + q.x * q.y), 1 - 2 * (q.y * q.y + q.z * q.z)) *
      d,
  };
}
export function fromEuler(
  pitch: number,
  roll: number,
  yaw: number,
): Quaternion {
  const [p, r, y] = [pitch, roll, yaw].map((v) => (v * Math.PI) / 360),
    [cp, sp, cr, sr, cy, sy] = [
      Math.cos(p),
      Math.sin(p),
      Math.cos(r),
      Math.sin(r),
      Math.cos(y),
      Math.sin(y),
    ];
  return {
    w: cp * cr * cy + sp * sr * sy,
    x: sp * cr * cy - cp * sr * sy,
    y: cp * sr * cy + sp * cr * sy,
    z: cp * cr * sy - sp * sr * cy,
  };
}
export class OrientationEstimator {
  q = identity();
  reference = identity();
  last: number | null = null;
  initialized = false;
  private lastValid: number | null = null;
  reset() {
    this.q = identity();
    this.reference = identity();
    this.last = null;
    this.initialized = false;
    this.lastValid = null;
  }
  zero() {
    if (this.initialized) this.reference = { ...this.q };
  }
  update(
    accel: Vec3 | null,
    gyro: Vec3 | null,
    time: number,
    stationary = false,
  ): Frame["orientation"] {
    const invalid: Frame["orientation"] = {
      pitch: null,
      roll: null,
      yaw: null,
      quaternion: null,
      estimated: true,
      valid: false,
      timestamp: null,
    };
    const dt = this.last === null ? 0 : (time - this.last) / 1000;
    this.last = time;
    if (!Number.isFinite(time) || dt < 0 || dt > 0.2) {
      this.initialized = false;
      return invalid;
    }
    if (!accel || !gyro) {
      if (this.lastValid !== null && time - this.lastValid > 200) this.initialized = false;
      return invalid;
    }
    this.lastValid = time;
    const an = Math.hypot(accel.x, accel.y, accel.z);
    if (!this.initialized) {
      if (an < 0.8 || an > 1.2) return invalid;
      this.q = fromEuler(
        (Math.atan2(accel.y, accel.z) * 180) / Math.PI,
        (Math.atan2(-accel.x, Math.hypot(accel.y, accel.z)) * 180) / Math.PI,
        euler(this.q).yaw,
      );
      this.initialized = true;
    }
    let { x, y, z } = gyro;
    x *= Math.PI / 180;
    y *= Math.PI / 180;
    z *= Math.PI / 180;
    if (an > 0.85 && an < 1.15) {
      const q = this.q,
        g = {
          x: 2 * (q.x * q.z - q.w * q.y),
          y: 2 * (q.w * q.x + q.y * q.z),
          z: q.w * q.w - q.x * q.x - q.y * q.y + q.z * q.z,
        };
      const a = { x: accel.x / an, y: accel.y / an, z: accel.z / an };
      x += 0.8 * (a.y * g.z - a.z * g.y);
      y += 0.8 * (a.z * g.x - a.x * g.z);
      z += 0.8 * (a.x * g.y - a.y * g.x);
    }
    // Rest is a constraint on the estimated attitude, not a change to the
    // published angular velocity. Do not integrate residual bias while at rest.
    const integrationDt = stationary ? 0 : dt;
    const speed = Math.hypot(x, y, z), halfAngle = speed * integrationDt / 2;
    const scale = speed > 1e-12 ? Math.sin(halfAngle) / speed : integrationDt / 2;
    // Exact constant-rate step, instead of first-order Euler integration which
    // under-rotates at high angular velocity or irregular receive intervals.
    this.q = normalize(multiply(this.q, {
      w: Math.cos(halfAngle), x: x * scale, y: y * scale, z: z * scale,
    }));
    const relative = normalize(multiply(conjugate(this.reference), this.q));
    return {
      ...euler(relative),
      quaternion: relative,
      estimated: true,
      valid: true,
      timestamp: time,
    };
  }
}
