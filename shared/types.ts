export type Source = "LIVE" | "SIMULATION" | "REPLAY";
export type Vec3 = { x: number; y: number; z: number };
export type Quaternion = { w: number; x: number; y: number; z: number };
export type SensorVector = {
  x: number | null;
  y: number | null;
  z: number | null;
  unit: string;
  valid: boolean;
  timestamp: number | null;
};
export type IRPoint = { index: number; x: number; y: number };
export type CalibrationStatus =
  | "uncalibrated"
  | "collecting"
  | "success"
  | "failed";
export interface Frame {
  schemaVersion: "0.1";
  deviceId: string;
  deviceType: "wii_remote" | "balance_board";
  timestamp: number;
  monotonicMs: number;
  sequence: number;
  dataSource: Source;
  recordedSource?: Source;
  connection: {
    connected: boolean;
    motionPlusConnected: boolean;
    batteryPercent: number | null;
    error: string | null;
  };
  acceleration: SensorVector;
  gyroscope: SensorVector;
  orientation: {
    pitch: number | null;
    roll: number | null;
    yaw: number | null;
    quaternion: Quaternion | null;
    estimated: true;
    valid: boolean;
    timestamp: number | null;
  };
  infrared: {
    pointCount: number;
    points: IRPoint[];
    valid: boolean;
    timestamp: number | null;
  };
  buttons: {
    values: Record<string, boolean>;
    valid: boolean;
    timestamp: number | null;
  };
  quality: {
    sampleRateHz: number | null;
    calibrated: boolean;
    calibrationStatus: CalibrationStatus;
    calibrationProgress: number;
    stale: boolean;
    invalidReports: number;
  };
  extension: {
    type: string | null;
    nunchuk: unknown | null;
    balance: unknown | null;
  };
  eventMarker: string;
}
export interface DeviceInfo {
  id: string;
  name: string;
  path: string;
  vendorId: number;
  productId: number;
  verifiedHardware: false;
}
export interface RecordingState {
  id: string | null;
  state: "idle" | "recording" | "paused" | "stopped" | "error";
  samples: number;
  durationMs: number;
  note: string;
  conditions: string;
  error: string | null;
}
export interface HubState {
  mode: Source;
  connected: boolean;
  device: DeviceInfo | null;
  error: string | null;
  recording: RecordingState;
  scenario: string;
  calibration: { status: CalibrationStatus; progress: number; message: string };
}
export const BUTTONS = [
  "Left",
  "Right",
  "Down",
  "Up",
  "+",
  "2",
  "1",
  "B",
  "A",
  "-",
  "HOME",
] as const;
export const vector = (unit: string): SensorVector => ({
  x: null,
  y: null,
  z: null,
  unit,
  valid: false,
  timestamp: null,
});
export function emptyFrame(source: Source, deviceId = "none"): Frame {
  return {
    schemaVersion: "0.1",
    deviceId,
    deviceType: "wii_remote",
    timestamp: Date.now(),
    monotonicMs: 0,
    sequence: 0,
    dataSource: source,
    connection: {
      connected: false,
      motionPlusConnected: false,
      batteryPercent: null,
      error: null,
    },
    acceleration: vector("g"),
    gyroscope: vector("deg/s"),
    orientation: {
      pitch: null,
      roll: null,
      yaw: null,
      quaternion: null,
      estimated: true,
      valid: false,
      timestamp: null,
    },
    infrared: { pointCount: 0, points: [], valid: false, timestamp: null },
    buttons: { values: {}, valid: false, timestamp: null },
    quality: {
      sampleRateHz: null,
      calibrated: false,
      calibrationStatus: "uncalibrated",
      calibrationProgress: 0,
      stale: true,
      invalidReports: 0,
    },
    extension: { type: null, nunchuk: null, balance: null },
    eventMarker: "",
  };
}
export function invalidateFrame(
  frame: Frame,
  reason: string,
  connected = false,
): Frame {
  const out = emptyFrame(frame.dataSource, frame.deviceId);
  out.timestamp = Date.now();
  out.monotonicMs = frame.monotonicMs;
  out.sequence = frame.sequence + 1;
  out.connection = { ...frame.connection, connected, error: reason };
  out.quality = { ...frame.quality, stale: true, sampleRateHz: null };
  out.eventMarker = connected ? "stale" : "disconnected";
  return out;
}
export function validFrame(value: unknown): value is Frame {
  try {
    if (!value || typeof value !== "object") return false;
    const f = value as Frame;
    const finite = (v: unknown) => typeof v === "number" && Number.isFinite(v);
    const validVec = (v: SensorVector) =>
      v &&
      typeof v.valid === "boolean" &&
      (v.timestamp === null || finite(v.timestamp)) &&
      (!v.valid
        ? [v.x, v.y, v.z].every((x) => x === null)
        : [v.x, v.y, v.z, v.timestamp].every(finite));
    return (
      f.schemaVersion === "0.1" &&
      ["LIVE", "SIMULATION", "REPLAY"].includes(f.dataSource) &&
      typeof f.deviceId === "string" &&
      ["wii_remote", "balance_board"].includes(f.deviceType) &&
      finite(f.timestamp) &&
      finite(f.monotonicMs) &&
      Number.isSafeInteger(f.sequence) &&
      f.sequence >= 0 &&
      !!f.connection &&
      typeof f.connection.connected === "boolean" &&
      typeof f.connection.motionPlusConnected === "boolean" &&
      (f.connection.batteryPercent === null ||
        (finite(f.connection.batteryPercent) &&
          f.connection.batteryPercent >= 0 &&
          f.connection.batteryPercent <= 100)) &&
      (f.connection.error === null || typeof f.connection.error === "string") &&
      validVec(f.acceleration) &&
      validVec(f.gyroscope) &&
      f.acceleration.unit === "g" &&
      f.gyroscope.unit === "deg/s" &&
      !!f.orientation &&
      typeof f.orientation.valid === "boolean" &&
      f.orientation.estimated === true &&
      (!f.orientation.valid
        ? f.orientation.quaternion === null &&
          [
            f.orientation.pitch,
            f.orientation.roll,
            f.orientation.yaw,
            f.orientation.timestamp,
          ].every((v) => v === null)
        : [
            f.orientation.pitch,
            f.orientation.roll,
            f.orientation.yaw,
            f.orientation.timestamp,
            f.orientation.quaternion?.w,
            f.orientation.quaternion?.x,
            f.orientation.quaternion?.y,
            f.orientation.quaternion?.z,
          ].every(finite) &&
          !!f.orientation.quaternion &&
          Math.abs(Math.hypot(...Object.values(f.orientation.quaternion)) - 1) <
            0.01) &&
      !!f.infrared &&
      typeof f.infrared.valid === "boolean" &&
      Array.isArray(f.infrared.points) &&
      f.infrared.pointCount === f.infrared.points.length &&
      f.infrared.points.length <= 4 &&
      (f.infrared.valid
        ? finite(f.infrared.timestamp)
        : f.infrared.points.length === 0 && f.infrared.timestamp === null) &&
      f.infrared.points.every(
        (p) =>
          Number.isInteger(p.index) &&
          p.index >= 0 &&
          p.index < 4 &&
          Number.isInteger(p.x) &&
          p.x >= 0 &&
          p.x <= 1023 &&
          Number.isInteger(p.y) &&
          p.y >= 0 &&
          p.y <= 767,
      ) &&
      new Set(f.infrared.points.map((p) => p.index)).size ===
        f.infrared.points.length &&
      !!f.buttons &&
      typeof f.buttons.valid === "boolean" &&
      !!f.buttons.values &&
      !Array.isArray(f.buttons.values) &&
      (f.buttons.valid
        ? finite(f.buttons.timestamp)
        : Object.keys(f.buttons.values).length === 0) &&
      Object.values(f.buttons.values).every((v) => typeof v === "boolean") &&
      !!f.quality &&
      typeof f.quality.stale === "boolean" &&
      typeof f.quality.calibrated === "boolean" &&
      ["uncalibrated", "collecting", "success", "failed"].includes(
        f.quality.calibrationStatus,
      ) &&
      finite(f.quality.calibrationProgress) &&
      f.quality.calibrationProgress >= 0 &&
      f.quality.calibrationProgress <= 1 &&
      (f.quality.sampleRateHz === null ||
        (finite(f.quality.sampleRateHz) && f.quality.sampleRateHz >= 0)) &&
      Number.isSafeInteger(f.quality.invalidReports) &&
      f.quality.invalidReports >= 0 &&
      !!f.extension &&
      typeof f.extension === "object" &&
      typeof f.eventMarker === "string" &&
      ((f.connection.connected && !f.quality.stale) ||
        (!f.acceleration.valid &&
          !f.gyroscope.valid &&
          !f.orientation.valid &&
          !f.infrared.valid &&
          !f.buttons.valid))
    );
  } catch {
    return false;
  }
}
