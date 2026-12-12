import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { once } from "node:events";
import { WiimoteDevice } from "../hub/devices/wiimote.js";
import type { Frame } from "../shared/types.js";
class FakeHID extends EventEmitter {
  writes: number[][] = [];
  closed = false;
  motionPlusActive = false;
  motionPlusPresent = true;
  factoryCalibration = Buffer.from(
    "7ba578fa791c2d30cd2f3391c80171077d8a7b567ac032efc74c38d62d63899a",
    "hex",
  );
  async write(b: number[]) {
    this.writes.push(b);
    queueMicrotask(() => {
      if (b[0] === 0x16) {
        const address = (b[2] << 16) | (b[3] << 8) | b[4];
        if (address === 0xa400f0) this.motionPlusActive = false;
        if (address === 0xa600fe && b[6] === 4) this.motionPlusActive = true;
        this.emit("data", Buffer.from([0x22, 0, 0, 0x16, 0]));
      }
      if (b[0] === 0x17) {
        const address = (b[2] << 16) | (b[3] << 8) | b[4],
          len = b[6];
        let data: number[] = [];
        if (
          (address === 0xa600fa &&
            (!this.motionPlusPresent || this.motionPlusActive)) ||
          (address === 0xa400fa &&
            (!this.motionPlusPresent || !this.motionPlusActive))
        ) {
          this.emit("data", Buffer.from([0x21, 0, 0, 7, b[3], b[4]]));
          return;
        }
        if (address === 0x16) data = [128, 128, 128, 0, 154, 154, 154, 0, 0, 0];
        if (address === 0xa600fa) data = [0, 0, 0xa6, 0x20, 0, 5];
        if (address === 0xa400fa) data = [0, 0, 0xa4, 0x20, 4, 5];
        if (address === 0xa40020)
          data = Array.from(this.factoryCalibration.subarray(0, 16));
        if (address === 0xa40030)
          data = Array.from(this.factoryCalibration.subarray(16, 32));
        this.emit(
          "data",
          Buffer.from([0x21, 0, 0, (len - 1) << 4, b[3], b[4], ...data]),
        );
      }
    });
    return b.length;
  }
  async close() {
    this.closed = true;
  }
}
test("native adapter initializes EEPROM/MotionPlus/IR with ACK and parses synthetic 0x37", async () => {
  const fake = new FakeHID(),
    device = new WiimoteDevice(async () => fake as never);
  const frames: Frame[] = [];
  device.on("frame", (f) => frames.push(f));
  await device.connect("fake");
  assert.ok(
    fake.writes.some(
      (b) => b[0] === 0x16 && b[2] === 0xa6 && b[4] === 0xfe && b[6] === 4,
    ),
  );
  assert.deepEqual(fake.writes.at(-1), [0x12, 4, 0x37]);
  fake.emit(
    "data",
    Buffer.from([
      0x37,
      0,
      8,
      128,
      128,
      154,
      ...Array(10).fill(255),
      0x80,
      0x80,
      0x80,
      0x7f,
      0x7e,
      0x7e,
    ]),
  );
  assert.equal(frames.length, 1);
  assert.equal(frames[0].acceleration.z, 1);
  assert.equal(frames[0].buttons.values.A, true);
  assert.equal(frames[0].gyroscope.valid, true);
  assert.equal(frames[0].infrared.valid, true);
  assert.equal(frames[0].infrared.pointCount, 0);
  assert.equal(frames[0].connection.motionPlusConnected, true);
  assert.equal(
    device.sensorDecodingMetadata().motionPlusConversion,
    "per_axis_factory_fast_slow_crc32",
  );
  await device.disconnect();
  assert.equal(fake.closed, true);
});

test("disconnect during a pending HID open closes the late handle without initializing it", async () => {
  const fake = new FakeHID();
  let release!: (handle: never) => void,
    opening = false;
  const device = new WiimoteDevice(() => {
    opening = true;
    return new Promise((resolve) => {
      release = resolve;
    });
  });
  const connecting = assert.rejects(
    device.connect("pending"),
    /session changed/,
  );
  while (!opening) await new Promise((r) => setTimeout(r, 1));
  await device.disconnect();
  release(fake as never);
  await connecting;
  assert.equal(fake.closed, true);
  assert.equal(fake.writes.length, 0);
});

test("late callbacks and a failed old status write cannot fault or close a newer HID session", async () => {
  const first = new FakeHID(),
    second = new FakeHID();
  const device = new WiimoteDevice(
    async (path) => (path === "first" ? first : second) as never,
  );
  const frames: Frame[] = [],
    faults: Error[] = [];
  device.on("frame", (f) => frames.push(f));
  device.on("fault", (e) => faults.push(e));
  await device.connect("first");
  const lateData = first.listeners("data")[0],
    lateError = first.listeners("error")[0];
  const normalWrite = first.write.bind(first);
  let rejectWrite!: (error: Error) => void;
  first.write = (b) =>
    b[0] === 0x12
      ? new Promise((_, reject) => {
          rejectWrite = reject;
        })
      : normalWrite(b);
  first.emit("data", Buffer.from([0x20, 0, 0, 0, 0, 0, 100]));
  await device.connect("second");
  lateData(report());
  lateError(new Error("late previous read failure"));
  rejectWrite(new Error("late previous write failure"));
  await new Promise((r) => setTimeout(r, 1));
  second.emit("data", report());
  assert.equal(frames.length, 1);
  assert.equal(frames[0].deviceId, "second");
  assert.equal(second.closed, false);
  assert.equal(faults.length, 0);
  await device.disconnect();
});

test("invalid factory CRC falls back explicitly instead of using corrupt scales", async () => {
  const fake = new FakeHID();
  fake.factoryCalibration[0] ^= 1;
  const device = new WiimoteDevice(async () => fake as never),
    warnings: Error[] = [],
    frames: Frame[] = [];
  device.on("warning", (e) => warnings.push(e));
  device.on("frame", (f) => frames.push(f));
  try {
    await device.connect("fake");
    fake.emit("data", report());
    assert.equal(
      device.sensorDecodingMetadata().motionPlusConversion,
      "nominal_13.768_fast_ratio_2000_440",
    );
    assert.equal(frames.at(-1)!.gyroscope.valid, true);
    assert.ok(warnings.some((w) => w.message.includes("公称換算")));
  } finally {
    await device.disconnect();
  }
});

const report = (extension = [0x80, 0x80, 0x80, 0x7f, 0x7e, 0x7e]) =>
  Buffer.from([
    0x37,
    0,
    0,
    128,
    128,
    154,
    ...Array(10).fill(255),
    ...extension,
  ]);

test("MotionPlus FF stream is invalid and triggers a bounded sensor reinitialization", async () => {
  const fake = new FakeHID(),
    device = new WiimoteDevice(async () => fake as never),
    frames: Frame[] = [];
  device.on("frame", (f) => frames.push(f));
  await device.connect("fake");
  try {
    fake.emit("data", report());
    const ff = report(Array(6).fill(255));
    fake.emit("data", ff);
    assert.equal(frames.at(-1)!.gyroscope.valid, false);
    const initialized = once(device, "motionplus-reinitialized");
    let recovered = false;
    device.once("motionplus-recovered", () => {
      recovered = true;
    });
    await new Promise((r) => setTimeout(r, 270));
    for (let i = 0; i < 10; i++) fake.emit("data", ff);
    await initialized;
    assert.equal(
      recovered,
      false,
      "an identifier alone does not prove that gyro data recovered",
    );
    assert.equal(
      fake.writes.filter((b) => b[0] === 0x16 && b[2] === 0xa4 && b[4] === 0xf0)
        .length,
      1,
    );
    assert.equal(
      fake.writes.filter((b) => b[0] === 0x16 && b[2] === 0xa6 && b[4] === 0xfe)
        .length,
      2,
    );
    fake.emit("data", report());
    assert.equal(recovered, true);
    assert.equal(frames.at(-1)!.gyroscope.valid, true);
    assert.equal(frames.at(-1)!.acceleration.valid, true);
  } finally {
    await device.disconnect();
  }
});

test("recovery with only changed UID/checksum bytes does not invalidate the sensor conversion", async () => {
  const fake = new FakeHID(),
    device = new WiimoteDevice(async () => fake as never);
  let changes = 0;
  device.on("motionplus-calibration-changed", () => changes++);
  await device.connect("fake");
  const initialChanges = changes;
  try {
    // Independent Python zlib CRC for the same zero/scales with UID byte 13 changed.
    fake.factoryCalibration = Buffer.from(
      "7ba578fa791c2d30cd2f3391c800c8fc7d8a7b567ac032efc74c38d62d635272",
      "hex",
    );
    fake.emit("data", report(Array(6).fill(255)));
    const initialized = once(device, "motionplus-reinitialized");
    await new Promise((r) => setTimeout(r, 270));
    fake.emit("data", report(Array(6).fill(255)));
    await initialized;
    assert.equal(changes, initialChanges);
    assert.equal(
      device.sensorDecodingMetadata().motionPlusCalibrationHex,
      fake.factoryCalibration.toString("hex"),
    );
  } finally {
    await device.disconnect();
  }
});

test("missing MotionPlus during recovery leaves acceleration live and stops retrying after disconnect", async () => {
  const fake = new FakeHID(),
    device = new WiimoteDevice(async () => fake as never),
    frames: Frame[] = [];
  device.on("frame", (f) => frames.push(f));
  const warnings: Error[] = [];
  device.on("warning", (e) => warnings.push(e));
  await device.connect("fake");
  fake.motionPlusPresent = false;
  fake.emit("data", report(Array(6).fill(255)));
  await new Promise((r) => setTimeout(r, 270));
  fake.emit("data", report(Array(6).fill(255)));
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(warnings.some((e) => e.message.includes("MotionPlus")));
  fake.emit("data", report(Array(6).fill(255)));
  assert.equal(frames.at(-1)!.acceleration.valid, true);
  assert.equal(frames.at(-1)!.gyroscope.valid, false);
  await device.disconnect();
  const writes = fake.writes.length;
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(fake.writes.length, writes);
});
