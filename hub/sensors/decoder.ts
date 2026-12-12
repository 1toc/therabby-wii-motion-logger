import { BUTTONS, type IRPoint, type Vec3 } from "../../shared/types.js";
export type AccelCalibration = { zero: Vec3; one: Vec3 };
export function parseButtons(bytes: Uint8Array): Record<string, boolean> {
  if (bytes.length < 2) throw new Error("Short button report");
  const bits = [
    0x0100, 0x0200, 0x0400, 0x0800, 0x1000, 0x0001, 0x0002, 0x0004, 0x0008,
    0x0010, 0x0080,
  ];
  const mask = (bytes[0] << 8) | bytes[1];
  return Object.fromEntries(BUTTONS.map((b, i) => [b, !!(mask & bits[i])]));
}
export function parseAccelCalibration(b: Uint8Array): AccelCalibration {
  if (b.length < 8) throw new Error("Short accelerometer calibration");
  const unpack = (i: number): Vec3 => ({
    x: (b[i] << 2) | ((b[i + 3] >> 4) & 3),
    y: (b[i + 1] << 2) | ((b[i + 3] >> 2) & 3),
    z: (b[i + 2] << 2) | (b[i + 3] & 3),
  });
  const result = { zero: unpack(0), one: unpack(4) };
  if (
    ["x", "y", "z"].some(
      (k) =>
        Math.abs(result.one[k as keyof Vec3] - result.zero[k as keyof Vec3]) <
        8,
    )
  )
    throw new Error("Invalid accelerometer calibration");
  return result;
}
export function parseAcceleration(b: Uint8Array, cal: AccelCalibration): Vec3 {
  if (b.length < 5) throw new Error("Short acceleration report");
  const raw = {
    x: (b[2] << 2) | ((b[0] >> 5) & 3),
    y: (b[3] << 2) | ((b[1] >> 4) & 2),
    z: (b[4] << 2) | ((b[1] >> 5) & 2),
  };
  return Object.fromEntries(
    ["x", "y", "z"].map((k) => [
      k,
      (raw[k as keyof Vec3] - cal.zero[k as keyof Vec3]) /
        (cal.one[k as keyof Vec3] - cal.zero[k as keyof Vec3]),
    ]),
  ) as Vec3;
}
export function parseBasicIR(b: Uint8Array): IRPoint[] {
  if (b.length < 10) throw new Error("Short IR report");
  const points: IRPoint[] = [];
  for (let group = 0; group < 2; group++) {
    const p = group * 5,
      packed = b[p + 2];
    const pair = [
      {
        x: b[p] | ((packed & 0x30) << 4),
        y: b[p + 1] | ((packed & 0xc0) << 2),
      },
      {
        x: b[p + 3] | ((packed & 3) << 8),
        y: b[p + 4] | ((packed & 0x0c) << 6),
      },
    ];
    pair.forEach((v, i) => {
      if (v.x !== 1023 || v.y !== 1023) {
        if (v.y > 767) return;
        points.push({ index: group * 2 + i, ...v });
      }
    });
  }
  return points;
}
export const GYRO_COUNTS_PER_DPS = 13.768;
export type MotionPlusCalibrationBlock = { zero: Vec3; scale: Vec3; degrees: number };
export type MotionPlusCalibration = { fast: MotionPlusCalibrationBlock; slow: MotionPlusCalibrationBlock };
export function parseMotionPlusCalibration(bytes: Uint8Array): MotionPlusCalibration {
  if (bytes.length !== 32) throw new Error("MotionPlus calibration must contain 32 bytes");
  // IEEE CRC32 over the two 14-byte payloads, excluding their checksum halves.
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    if (i === 14 || i === 15 || i === 30 || i === 31) continue;
    crc ^= bytes[i];
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  const expected = ((bytes[14] << 24) | (bytes[15] << 16) | (bytes[30] << 8) | bytes[31]) >>> 0;
  if (((crc ^ 0xffffffff) >>> 0) !== expected) throw new Error("MotionPlus calibration CRC32 mismatch");
  const block = (offset: number): MotionPlusCalibrationBlock => {
    const word = (index: number) => (bytes[offset + index] << 8) | bytes[offset + index + 1];
    const result = {
      // Factory data has 16-bit precision; live samples have 14 bits.
      zero: { x: word(4) / 4, y: word(2) / 4, z: word(0) / 4 },
      scale: { x: word(10) / 4, y: word(8) / 4, z: word(6) / 4 },
      degrees: bytes[offset + 12] * 6,
    };
    if (result.degrees < 6 || result.degrees > 3000 || (['x', 'y', 'z'] as const).some(axis =>
      result.zero[axis] <= 0 || result.zero[axis] >= 16383 || Math.abs(result.scale[axis] - result.zero[axis]) < 64))
      throw new Error("Invalid MotionPlus calibration scale");
    return result;
  };
  return { fast: block(0), slow: block(16) };
}
export function parseMotionPlus(
  b: Uint8Array,
  zero: Vec3 = { x: 8063, y: 8063, z: 8063 },
  calibration: MotionPlusCalibration | null = null,
): { raw: Vec3; rate: Vec3; slow: Record<keyof Vec3, boolean> } | null {
  if (b.length < 6) throw new Error("Short MotionPlus report");
  if (!(b[5] & 2) || b.every((v) => v === 255)) return null;
  // Body axes: X=pitch, Y=roll, Z=yaw. Factory reference directions differ
  // from right-hand angular velocity on pitch/yaw; scale deltas are signed.
  const raw = {
    x: b[2] | ((b[5] & 0xfc) << 6),
    y: b[1] | ((b[4] & 0xfc) << 6),
    z: b[0] | ((b[3] & 0xfc) << 6),
  };
  const slow = { x: !!(b[3] & 1), y: !!(b[4] & 2), z: !!(b[3] & 2) };
  const rate = Object.fromEntries(
    ["x", "y", "z"].map((k) => {
      const a = k as keyof Vec3;
      if (calibration) {
        const c = slow[a] ? calibration.slow : calibration.fast;
        const sign = a === 'y' ? 1 : -1;
        return [k, sign * (raw[a] - c.zero[a]) / (c.scale[a] - c.zero[a]) * c.degrees];
      }
      return [
        k,
        ((raw[a] - zero[a]) / GYRO_COUNTS_PER_DPS) * (slow[a] ? 1 : 2000 / 440),
      ];
    }),
  ) as Vec3;
  return { raw, rate, slow };
}
export function writeMemory(address: number, data: number[]): number[] {
  if (data.length < 1 || data.length > 16)
    throw new Error("Memory write must contain 1–16 bytes");
  return [
    0x16,
    0x04 | (address >>> 24),
    (address >>> 16) & 255,
    (address >>> 8) & 255,
    address & 255,
    data.length,
    ...data,
    ...Array(16 - data.length).fill(0),
  ];
}
export function readMemory(
  address: number,
  length: number,
  register = true,
): number[] {
  return [
    0x17,
    (register ? 4 : 0) | (address >>> 24),
    (address >>> 16) & 255,
    (address >>> 8) & 255,
    address & 255,
    (length >>> 8) & 255,
    length & 255,
  ];
}
