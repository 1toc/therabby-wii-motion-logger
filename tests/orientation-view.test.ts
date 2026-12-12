import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Quaternion, Vector3 } from 'three';
import { sensorToModelQuaternion } from '../shared/orientation-coordinates.js';
import { OrientationEstimator, fromEuler } from '../hub/orientation/estimator.js';
import type { Quaternion as SensorQuaternion, Vec3 } from '../shared/types.js';

function point(q: SensorQuaternion, local: [number, number, number]) {
  const model = sensorToModelQuaternion(q);
  return new Vector3(...local).applyQuaternion(new Quaternion(model.x, model.y, model.z, model.w));
}
function stationary(accel: Vec3) {
  const result = new OrientationEstimator().update(accel, { x: 0, y: 0, z: 0 }, 0);
  assert.equal(result.valid, true);
  return result.quaternion!;
}

test('right edge down/up renders in the same direction as stationary sensor gravity', () => {
  const s = Math.SQRT1_2;
  // Right edge down means the sensor +X (left edge) points partly upward.
  const rightDown = stationary({ x: s, y: 0, z: s });
  assert.ok(Math.abs(point(rightDown, [1, 0, 0]).z + s) < 1e-10);
  assert.ok(Math.abs(point(rightDown, [0, 0, 1]).z - s) < 1e-10);
  const leftDown = stationary({ x: -s, y: 0, z: s });
  assert.ok(Math.abs(point(leftDown, [-1, 0, 0]).z + s) < 1e-10);
});

test('IR tip up/down renders according to the measured negative/positive sensor Y', () => {
  const up = stationary({ x: 0, y: -1, z: 0 });
  assert.ok(Math.abs(point(up, [0, 1, 0]).z - 1) < 1e-10);
  const down = stationary({ x: 0, y: 1, z: 0 });
  assert.ok(Math.abs(point(down, [0, 1, 0]).z + 1) < 1e-10);
});

test('view basis preserves yaw and zero pose without mutating recorded sensor orientation', () => {
  const q = fromEuler(0, 0, 90), original = { ...q };
  const tip = point(q, [0, 1, 0]);
  assert.ok(Math.abs(tip.x + 1) < 1e-10);
  assert.deepEqual(q, original);
  assert.deepEqual(point(fromEuler(0, 0, 0), [0, 1, 0]).toArray(), [0, 1, 0]);
});

test('combined tilt places the model consistently with gravity, beyond single-axis angles', () => {
  const q = fromEuler(-35, 25, 70);
  // Gravity expressed in sensor coordinates is the inverse attitude applied to world up.
  const gravity = new Vector3(0, 0, 1).applyQuaternion(new Quaternion(q.x, q.y, q.z, q.w).conjugate());
  const modelQ = sensorToModelQuaternion(q);
  // Sensor-to-model components of that same physical gravity vector.
  const world = new Vector3(-gravity.x, -gravity.y, gravity.z)
    .applyQuaternion(new Quaternion(modelQ.x, modelQ.y, modelQ.z, modelQ.w));
  assert.ok(world.distanceTo(new Vector3(0, 0, 1)) < 1e-10);
});
