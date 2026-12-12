import type { Quaternion } from './types.js';

/**
 * The sensor's +X points left, +Y toward the strap, and +Z out of the button face.
 * The viewer model's +X points right, +Y toward the IR tip, and +Z out of the face.
 * Change both body and world bases by 180 degrees around Z: B q B^-1.
 * This is a proper rotation, so yaw and handedness are preserved.
 * Keep the sensor quaternion in frames/CSV; apply this only when rendering.
 */
export function sensorToModelQuaternion(q: Quaternion): Quaternion {
  return { w: q.w, x: -q.x, y: -q.y, z: q.z };
}
