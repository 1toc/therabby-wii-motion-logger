import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StationaryDetector } from '../hub/orientation/stationary.js';
import { OrientationEstimator } from '../hub/orientation/estimator.js';
import { Hub } from '../hub/core.js';
import { emptyFrame } from '../shared/types.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('calibrated rest holds attitude after a stable window but rotation releases immediately', () => {
  const detector = new StationaryDetector(), estimator = new OrientationEstimator();
  const a = { x: 0, y: 0, z: 1 };
  let result, held = 0;
  for (let ms = 0; ms <= 10000; ms += 10) {
    const g = { x: Math.sin(ms) * 0.2, y: Math.cos(ms) * 0.2, z: -0.9 + Math.sin(ms * 0.2) * 0.1 };
    const rest = detector.update(a, g, ms);
    result = estimator.update(a, g, ms, rest);
    if (ms === 1000) held = result.yaw!;
    if (ms >= 1000) assert.ok(Math.abs(result.yaw! - held) < 1e-9);
  }
  assert.ok(Math.abs(result!.yaw!) < 1);
  const moving = { x: 0, y: 0, z: 20 };
  assert.equal(detector.update(a, moving, 10010), false);
  const after = estimator.update(a, moving, 10010, false);
  assert.ok(after.yaw! > result!.yaw! + 0.19);
});

test('stationary detector rejects changing gravity and resets on invalid data or gaps', () => {
  const d = new StationaryDetector();
  const g = { x: 0, y: 0, z: 0 };
  for (let ms = 0; ms <= 1000; ms += 10) {
    const angle = ms / 1000 * 0.5;
    assert.equal(d.update({ x: Math.sin(angle), y: 0, z: Math.cos(angle) }, g, ms), false);
  }
  d.reset();
  for (let ms = 0; ms <= 1000; ms += 10) d.update({ x: 0, y: 0, z: 1 }, g, ms);
  assert.equal(d.update(null, g, 1010), false);
  assert.equal(d.update({ x: 0, y: 0, z: 1 }, g, 2000), false);
  assert.equal(d.update({ x: 0, y: 0, z: 1 }, g, 2500), false);
  assert.equal(d.update({ x: 0, y: 0, z: 1 }, { x: NaN, y: 0, z: 0 }, 2510), false);
});

test('Hub rest correction preserves measured rates and is disabled before calibration', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'therabby-stationary-'));
  const hub = new Hub(folder);
  const sample = (ms: number) => {
    const f = emptyFrame('LIVE'); f.timestamp += ms; f.monotonicMs = ms;
    f.connection.connected = true; f.quality.stale = false;
    f.acceleration = { x: 0, y: 0, z: 1, valid: true, unit: 'g', timestamp: f.timestamp };
    f.gyroscope = { x: 0, y: 0, z: -0.9, valid: true, unit: 'deg/s', timestamp: f.timestamp }; return f;
  };
  try {
    for (let ms = 0; ms <= 2000; ms += 10) hub.accept(sample(ms));
    assert.equal(hub.frame.orientation.valid, false);
    assert.equal(hub.frame.gyroscope.z, -0.9);
    hub.estimator.reset(); hub.calibration.status = 'success';
    for (let ms = 2010; ms <= 4010; ms += 10) hub.accept(sample(ms));
    const held = hub.frame.orientation.yaw!;
    for (let ms = 4020; ms <= 10010; ms += 10) hub.accept(sample(ms));
    assert.ok(Math.abs(hub.frame.orientation.yaw! - held) < 1e-9);
    assert.equal(hub.frame.gyroscope.z, -0.9, 'do not replace measured graph/CSV rate with zero');
    assert.equal(hub.frame.gyroscope.valid, true);
  } finally { await hub.close(); rmSync(folder, { recursive: true, force: true }); }
});
