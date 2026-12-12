import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CalibrationManager } from '../hub/calibration/manager.js';
import { Hub } from '../hub/core.js';
import { emptyFrame } from '../shared/types.js';

function sample(ms: number) {
  const f = emptyFrame('LIVE', 'stationary-offset-fixture');
  f.monotonicMs = ms;
  f.timestamp += ms;
  f.connection.connected = true;
  f.quality.stale = false;
  const noise = Math.sin(ms * 0.03);
  f.acceleration = { x: 0.02 + noise * 0.002, y: -0.04, z: 1, valid: true, timestamp: f.timestamp, unit: 'g' };
  f.gyroscope = { x: 14.9 + noise * 0.25, y: -18.9 + noise * 0.2, z: 10.8 + noise * 0.2, valid: true, timestamp: f.timestamp, unit: 'deg/s' };
  return f;
}

test('stationary large MotionPlus nominal-zero offset can be calibrated and removes DC drift', () => {
  const c = new CalibrationManager();
  c.begin();
  for (let ms = 0; ms <= 3000; ms += 10) c.update(sample(ms));
  assert.equal(c.status, 'success');
  const corrected = c.correct({ x: 14.9, y: -18.9, z: 10.8 });
  assert.ok(Math.hypot(corrected.x, corrected.y, corrected.z) < 0.02);
  c.begin();
  c.update(sample(4000));
  assert.equal(c.status, 'collecting', 'known DC offset must also be removed for the recalibration guard');
});

test('large-offset calibration still rejects changing gravity, angular motion, noise, and receive gaps', () => {
  for (const kind of ['tilt', 'angular-change', 'excessive-offset', 'noise', 'gap']) {
    const c = new CalibrationManager(); c.begin(); c.update(sample(0));
    for (let ms = 10; ms <= 3000 && c.status === 'collecting'; ms += 10) {
      const f = sample(ms);
      if (kind === 'tilt') { f.acceleration.x = 0.2; f.acceleration.z = Math.sqrt(0.96); }
      if (kind === 'angular-change') f.gyroscope.y! += 10;
      if (kind === 'excessive-offset') f.gyroscope.z = 50;
      if (kind === 'noise') f.gyroscope.x! += ms % 20 ? 2 : -2;
      if (kind === 'gap') f.monotonicMs += 500;
      c.update(f);
    }
    assert.equal(c.status, 'failed', kind);
  }
});

test('Hub discards attitude accumulated before successful calibration', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'therabby-calibration-offset-'));
  const hub = new Hub(folder);
  try {
    for (let ms = 0; ms <= 3000; ms += 10) hub.accept(sample(ms));
    assert.equal(hub.frame.orientation.valid, false, 'uncalibrated LIVE rates must not drive a drifting pose');
    assert.equal(hub.frame.gyroscope.valid, true, 'retain the measured sensor stream');
    hub.calibration.begin();
    for (let ms = 3010; ms <= 6010; ms += 10) hub.accept(sample(ms));
    assert.equal(hub.calibration.status, 'success');
    assert.ok(Math.abs(hub.frame.orientation.yaw!) < 0.01, 'old drifting heading is discarded');
    for (let ms = 6020; ms <= 16010; ms += 10) hub.accept(sample(ms));
    assert.ok(Math.abs(hub.frame.orientation.yaw!) < 0.2, 'ten seconds of corrected stationary samples stay near zero');
  } finally { await hub.close(); rmSync(folder, { recursive: true, force: true }); }
});

test('losing calibration stops LIVE pose integration and disallows a misleading front reset', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'therabby-calibration-lost-')), hub = new Hub(folder);
  try {
    hub.calibration.status = 'success'; hub.calibration.bias = {x:14.9,y:-18.9,z:10.8};
    for (let t = 0; t <= 1000; t += 10) hub.accept(sample(t));
    assert.equal(hub.frame.orientation.valid, true);
    hub.calibration = new CalibrationManager();
    for (let t = 1010; t <= 6010; t += 10) {
      hub.accept(sample(t));
      assert.equal(hub.frame.orientation.valid, false);
      assert.equal(hub.frame.orientation.quaternion, null);
      assert.equal(hub.frame.gyroscope.valid, true);
    }
    await assert.rejects(hub.command('zero'), /静止校正/);
    hub.calibration.begin();
    for (let t = 6020; t <= 9020; t += 10) hub.accept(sample(t));
    assert.equal(hub.calibration.status, 'success');
    assert.equal(hub.frame.orientation.valid, true);
    assert.ok(Math.abs(hub.frame.orientation.yaw!) < 0.01);
  } finally { await hub.close(); rmSync(folder, {recursive:true,force:true}); }
});
