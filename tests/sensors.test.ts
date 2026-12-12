import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseAcceleration,
  parseAccelCalibration,
  parseBasicIR,
  parseButtons,
  parseMotionPlus,
  writeMemory,
  readMemory,
} from "../hub/sensors/decoder.js";
import { emptyFrame, validFrame } from "../shared/types.js";
test("button masks exclude acceleration low bits and include all 11 keys", () => {
  const b = parseButtons(Uint8Array.from([0x1f, 0x9f]));
  assert.equal(Object.values(b).filter(Boolean).length, 11);
  assert.equal(parseButtons(Uint8Array.from([0x60, 0x60])).A, false);
});
test("EEPROM calibration and 10-bit acceleration convert to g, preserve negative values", () => {
  const c = parseAccelCalibration(
    Uint8Array.from([128, 128, 128, 0, 154, 154, 154, 0]),
  );
  assert.deepEqual(c.zero, { x: 512, y: 512, z: 512 });
  assert.deepEqual(
    parseAcceleration(Uint8Array.from([0, 0, 128, 128, 154]), c),
    { x: 0, y: 0, z: 1 },
  );
  assert.equal(
    parseAcceleration(Uint8Array.from([0, 0, 102, 128, 128]), c).x,
    -1,
  );
  assert.throws(() => parseAccelCalibration(new Uint8Array(8)));
});
test("IR basic pair packing, four points, missing markers, out-of-range rejection", () => {
  assert.deepEqual(
    parseBasicIR(Uint8Array.from([1, 2, 0x10, 3, 4, 255, 255, 255, 255, 255])),
    [
      { index: 0, x: 257, y: 2 },
      { index: 1, x: 3, y: 4 },
    ],
  );
  assert.deepEqual(parseBasicIR(new Uint8Array(10).fill(255)), []);
  assert.equal(parseBasicIR(new Uint8Array(10)).length, 4);
  assert.throws(() => parseBasicIR(new Uint8Array(9)));
});
test("MotionPlus decodes slow flags, body axis mapping, approximate units, extension tag", () => {
  const b = Uint8Array.from([0x80, 0x80, 0x80, 0x7f, 0x7e, 0x7e]);
  const g = parseMotionPlus(b, { x: 8192, y: 8192, z: 8192 })!;
  assert.deepEqual(g.raw, { x: 8064, y: 8064, z: 8064 });
  assert.deepEqual(g.slow, { x: true, y: true, z: true });
  assert.ok(Math.abs(g.rate.x + 128 / 13.768) < 1e-9);
  const fast = parseMotionPlus(
    Uint8Array.from([0x80, 0x80, 0x80, 0x7c, 0x7c, 0x7e]),
    { x: 8192, y: 8192, z: 8192 },
  )!;
  assert.ok(Math.abs(fast.rate.x / g.rate.x - 2000 / 440) < 1e-9);
  assert.equal(parseMotionPlus(new Uint8Array(6)), null);
});
test("HID command layout includes report ID and register/EEPROM address space", () => {
  assert.deepEqual(
    writeMemory(0xa600f0, [0x55]).slice(0, 7),
    [0x16, 4, 0xa6, 0, 0xf0, 1, 0x55],
  );
  assert.deepEqual(readMemory(0x16, 10, false), [0x17, 0, 0, 0, 0x16, 0, 10]);
  assert.throws(() => writeMemory(0, Array(17).fill(0)));
});
test("schema handles missing/null/NaN/malformed data without throwing", () => {
  const f = emptyFrame("LIVE");
  assert.ok(validFrame(f));
  for (const bad of [
    null,
    {},
    [],
    { ...f, sequence: NaN },
    { ...f, infrared: { ...f.infrared, points: [null], pointCount: 1 } },
    { ...f, acceleration: { ...f.acceleration, valid: true, x: NaN } },
    { ...f, orientation: { ...f.orientation, valid: true } },
  ])
    assert.equal(validFrame(bad), false);
  assert.equal(f.acceleration.x, null);
});
