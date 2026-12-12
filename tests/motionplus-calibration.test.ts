import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMotionPlus, parseMotionPlusCalibration } from '../hub/sensors/decoder.js';
import type { Vec3 } from '../shared/types.js';

// Actual read-only calibration capture from H06; CRC independently checked with Python zlib.
const bytes = Buffer.from('7ba578fa791c2d30cd2f3391c80171077d8a7b567ac032efc74c38d62d63899a', 'hex');
const calibration = parseMotionPlusCalibration(bytes);
function packet(rate: Vec3, slow: Record<keyof Vec3, boolean>) {
  const raw = Object.fromEntries((['x', 'y', 'z'] as const).map(axis => {
    const block = slow[axis] ? calibration.slow : calibration.fast;
    const sign = axis === 'y' ? 1 : -1;
    return [axis, Math.round(block.zero[axis] + rate[axis] * (block.scale[axis] - block.zero[axis]) / (sign * block.degrees))];
  })) as Vec3;
  return Uint8Array.from([
    raw.z & 255, raw.y & 255, raw.x & 255,
    ((raw.z >> 8) << 2) | (slow.z ? 2 : 0) | (slow.x ? 1 : 0),
    ((raw.y >> 8) << 2) | (slow.y ? 2 : 0), ((raw.x >> 8) << 2) | 2,
  ]);
}

test('factory blocks decode 16-bit zero/scales and reject a broken CRC', () => {
  assert.deepEqual(calibration.slow.zero, { x: 7856, y: 7893.5, z: 8034.5 });
  assert.deepEqual(calibration.fast.zero, { x: 7751, y: 7742.5, z: 7913.25 });
  assert.equal(calibration.slow.degrees, 270);
  assert.equal(calibration.fast.degrees, 1200);
  const bad = Buffer.from(bytes); bad[18] ^= 1;
  assert.throws(() => parseMotionPlusCalibration(bad), /CRC32/);
  assert.throws(() => parseMotionPlusCalibration(new Uint8Array(31)), /32 bytes/);
});

test('physical angular velocity is continuous across independent fast/slow mode switches', () => {
  const target = { x: 150, y: -120, z: 200 };
  const outputs = [];
  for (const slow of [{x:true,y:true,z:true}, {x:false,y:false,z:false}, {x:true,y:false,z:true}]) {
    const result = parseMotionPlus(packet(target, slow), undefined, calibration)!;
    outputs.push(result.rate);
    for (const axis of ['x','y','z'] as const) assert.ok(Math.abs(result.rate[axis] - target[axis]) < 0.15, `${axis} ${JSON.stringify(slow)}`);
    assert.deepEqual(result.slow, slow);
  }
  for (const axis of ['x','y','z'] as const) assert.ok(Math.abs(outputs[0][axis] - outputs[1][axis]) < 0.2);
});

test('factory calibration gives near-zero stationary output for both hardware modes', () => {
  for (const slow of [true, false]) {
    const result = parseMotionPlus(packet({x:0,y:0,z:0},{x:slow,y:slow,z:slow}), undefined, calibration)!;
    assert.ok(Math.hypot(result.rate.x,result.rate.y,result.rate.z) < 0.2);
  }
});
