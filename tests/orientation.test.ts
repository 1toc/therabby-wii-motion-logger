import { test } from "node:test";
import assert from "node:assert/strict";
import {
  OrientationEstimator,
  fromEuler,
  euler,
  multiply,
  conjugate,
  identity,
} from "../hub/orientation/estimator.js";
import { CalibrationManager } from "../hub/calibration/manager.js";
import { SimulationSource } from "../hub/simulation/source.js";
test("quaternion coordinate convention and inverse", () => {
  const q = fromEuler(30, 20, 40),
    r = euler(q);
  for (const [k, v] of Object.entries({ pitch: 30, roll: 20, yaw: 40 }))
    assert.ok(Math.abs(r[k as "pitch"] - v) < 1e-8);
  const same = multiply(conjugate(q), q);
  assert.ok(Math.abs(same.w - 1) < 1e-8);
  assert.equal(identity().w, 1);
});
test("integrates 90deg yaw, normalizes quaternion and resets relative orientation", () => {
  const o = new OrientationEstimator();
  let r = o.update({ x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: 90 }, 0);
  for (let i = 1; i <= 100; i++)
    r = o.update({ x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: 90 }, i * 10);
  assert.ok(Math.abs(r.yaw! - 90) < 0.01);
  o.zero();
  r = o.update({ x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: 0 }, 1010);
  assert.ok(Math.abs(r.yaw!) < 0.01);
  assert.ok(Math.abs(Math.hypot(...Object.values(r.quaternion!)) - 1) < 1e-9);
});

test('high-rate integration is accurate even with 100ms receive intervals', () => {
  const estimator = new OrientationEstimator(), a = { x: 0, y: 0, z: 1 }, g = { x: 0, y: 0, z: 900 };
  let result = estimator.update(a, g, 0);
  for (let t = 100; t <= 1000; t += 100) result = estimator.update(a, g, t);
  const expected = fromEuler(0,0,900), actual = result.quaternion!;
  const dot = Math.abs(expected.w*actual.w+expected.x*actual.x+expected.y*actual.y+expected.z*actual.z);
  assert.ok(Math.abs(dot - 1) < 1e-10);
});

test('fast out-and-back yaw does not accumulate discretization error from uneven intervals', () => {
  const estimator = new OrientationEstimator(), a = { x: 0, y: 0, z: 1 };
  estimator.update(a, {x:0,y:0,z:900}, 0);
  for (const t of [60,100,180]) estimator.update(a,{x:0,y:0,z:900},t);
  let result;
  for (const t of [210,240,300,360]) result = estimator.update(a,{x:0,y:0,z:-900},t);
  assert.ok(Math.abs(result!.yaw!) < 1e-10);
});
test("invalid sensor and long gap invalidate orientation; gravity initializes pitch", () => {
  const o = new OrientationEstimator();
  assert.equal(o.update({ x: 0, y: 0, z: 1 }, null, 0).valid, false);
  assert.ok(
    Math.abs(
      o.update(
        { x: 0, y: Math.SQRT1_2, z: Math.SQRT1_2 },
        { x: 0, y: 0, z: 0 },
        10,
      ).pitch! - 45,
    ) < 1e-8,
  );
  assert.equal(
    o.update({ x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: 0 }, 1000).valid,
    false,
  );
});

test('a transient gyro miss does not discard an existing pose reference during motion', () => {
  const estimator = new OrientationEstimator(), a = { x: 0, y: 0, z: 1 }, g = { x: 0, y: 0, z: 90 };
  for (let t = 0; t <= 500; t += 10) estimator.update(a, g, t);
  estimator.zero();
  assert.equal(estimator.update({ x: 0.4, y: 0, z: 1.4 }, null, 510).valid, false);
  const resumed = estimator.update({ x: 0.4, y: 0, z: 1.4 }, g, 520);
  assert.equal(resumed.valid, true, 'moving acceleration is not a reason to reinitialize an existing attitude');
  assert.ok(Math.abs(resumed.yaw! - 0.9) < 0.01, 'preserve the chosen reference through one missing sample');
});
test("stationary bias calibration succeeds, corrects and rejects motion, missing data, variance", () => {
  const c = new CalibrationManager(),
    s = new SimulationSource();
  c.begin();
  for (let i = 0; i <= 300; i++) c.update(s.sample(i * 10));
  assert.equal(c.status, "success");
  assert.ok(Math.abs(c.correct({ x: 0.12, y: -0.08, z: 0.05 }).x) < 1e-8);
  c.begin();
  s.scenario = "rotation";
  c.update(s.sample(0));
  assert.equal(c.status, "failed");
  c.begin();
  s.scenario = "invalid";
  c.update(s.sample(0));
  assert.equal(c.status, "failed");
  c.begin();
  s.scenario = "still";
  for (let i = 0; i <= 300; i++) {
    const f = s.sample(i * 10);
    f.gyroscope.x = i % 2 ? 2 : -2;
    c.update(f);
  }
  assert.equal(c.status, "failed");
});
