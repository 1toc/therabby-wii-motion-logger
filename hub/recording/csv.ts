import {
  emptyFrame,
  validFrame,
  type Frame,
  type Source,
} from "../../shared/types.js";
import { fromEuler } from "../orientation/estimator.js";
export const COLUMNS = [
  "session_id",
  "device_id",
  "sequence",
  "timestamp_iso8601",
  "elapsed_ms",
  "accel_x_g",
  "accel_y_g",
  "accel_z_g",
  "gyro_x_dps",
  "gyro_y_dps",
  "gyro_z_dps",
  "pitch_deg",
  "roll_deg",
  "yaw_deg",
  "ir_point_count",
  "ir1_x",
  "ir1_y",
  "ir2_x",
  "ir2_y",
  "ir3_x",
  "ir3_y",
  "ir4_x",
  "ir4_y",
  "buttons",
  "connection_status",
  "accel_valid",
  "gyro_valid",
  "orientation_valid",
  "ir_valid",
  "calibration_status",
  "data_source",
  "event_marker",
  "buttons_valid",
  "accel_timestamp",
  "gyro_timestamp",
  "ir_timestamp",
  "quat_w",
  "quat_x",
  "quat_y",
  "quat_z",
  "stale",
  "sample_rate_hz",
];
const safeCell = (v: unknown) => {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+@\-]/.test(s) && typeof v === "string") s = "'" + s;
  return /[",\r\n]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
};
export function csvRow(f: Frame, id: string, elapsed: number) {
  const fields: unknown[] = [
    id,
    f.deviceId,
    f.sequence,
    new Date(f.timestamp).toISOString(),
    Math.round(elapsed),
    ...["x", "y", "z"].map((k) =>
      f.acceleration.valid ? f.acceleration[k as "x"] : null,
    ),
    ...["x", "y", "z"].map((k) =>
      f.gyroscope.valid ? f.gyroscope[k as "x"] : null,
    ),
    ...["pitch", "roll", "yaw"].map((k) =>
      f.orientation.valid ? f.orientation[k as "pitch"] : null,
    ),
    f.infrared.valid ? f.infrared.pointCount : null,
  ];
  for (let i = 0; i < 4; i++) {
    const p = f.infrared.valid
      ? f.infrared.points.find((p) => p.index === i)
      : null;
    fields.push(p?.x, p?.y);
  }
  fields.push(
    f.buttons.valid ? JSON.stringify(f.buttons.values) : null,
    f.connection.connected ? "connected" : "disconnected",
    f.acceleration.valid,
    f.gyroscope.valid,
    f.orientation.valid,
    f.infrared.valid,
    f.quality.calibrationStatus,
    f.dataSource,
    f.eventMarker,
    f.buttons.valid,
    f.acceleration.timestamp,
    f.gyroscope.timestamp,
    f.infrared.timestamp,
    ...["w", "x", "y", "z"].map((k) => f.orientation.quaternion?.[k as "w"]),
    f.quality.stale,
    f.quality.sampleRateHz,
  );
  return fields.map(safeCell).join(",") + "\r\n";
}
export function parseCSV(text: string): string[][] {
  text = text.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [],
    cell = "",
    quote = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quote && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quote = !quote;
    } else if (c === "," && !quote) {
      row.push(cell);
      cell = "";
    } else if (c === "\n" && !quote) {
      row.push(cell.replace(/\r$/, ""));
      if (row.some(Boolean)) rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (quote) throw new Error("CSV引用符が閉じていません");
  if (cell || row.length) {
    row.push(cell.replace(/\r$/, ""));
    rows.push(row);
  }
  return rows;
}
export function replayFrames(text: string): Frame[] {
  const [header, ...rows] = parseCSV(text);
  if (
    !header ||
    ![
      "timestamp_iso8601",
      "elapsed_ms",
      "data_source",
      "accel_valid",
      "gyro_valid",
      "orientation_valid",
      "ir_valid",
    ].every((c) => header.includes(c))
  )
    throw new Error("Therabby CSVの必須列がありません");
  if (!rows.length || rows.length > 200000)
    throw new Error("CSVは1〜200000行に制限しています");
  const number = (v: string | undefined) =>
    v !== undefined && v !== "" && Number.isFinite(Number(v))
      ? Number(v)
      : null;
  let previous = -Infinity;
  return rows.map((row, i) => {
    if (row.length !== header.length)
      throw new Error(`CSV列数が不正です: ${i + 2}行`);
    const r = Object.fromEntries(header.map((c, j) => [c, row[j]])),
      f = emptyFrame("REPLAY", r.device_id);
    if (
      ["accel_valid", "gyro_valid", "orientation_valid", "ir_valid"].some(
        (k) => !["true", "false"].includes(r[k]),
      ) ||
      !["connected", "disconnected"].includes(r.connection_status)
    )
      throw new Error("CSVの有効性フラグが不正です");
    if (!["LIVE", "SIMULATION", "REPLAY"].includes(r.data_source))
      throw new Error("不正なデータソース");
    f.recordedSource = r.data_source as Source;
    f.timestamp = Date.parse(r.timestamp_iso8601);
    f.monotonicMs = number(r.elapsed_ms) ?? NaN;
    f.sequence = number(r.sequence) ?? NaN;
    if (f.monotonicMs < previous) throw new Error("CSV時刻の逆行");
    previous = f.monotonicMs;
    f.connection.connected = r.connection_status === "connected";
    const vec = (prefix: string, unit: string, valid: string) => ({
      x:
        valid === "true"
          ? number(r[prefix + "_x_" + (unit === "g" ? "g" : "dps")])
          : null,
      y:
        valid === "true"
          ? number(r[prefix + "_y_" + (unit === "g" ? "g" : "dps")])
          : null,
      z:
        valid === "true"
          ? number(r[prefix + "_z_" + (unit === "g" ? "g" : "dps")])
          : null,
      unit,
      valid: valid === "true",
      timestamp:
        valid === "true"
          ? (number(r[prefix + "_timestamp"]) ?? f.timestamp)
          : null,
    });
    f.acceleration = vec("accel", "g", r.accel_valid);
    f.gyroscope = vec("gyro", "deg/s", r.gyro_valid);
    if (r.orientation_valid === "true") {
      const p = number(r.pitch_deg),
        ro = number(r.roll_deg),
        y = number(r.yaw_deg);
      if (p === null || ro === null || y === null)
        throw new Error("欠損した姿勢値");
      const q = [r.quat_w, r.quat_x, r.quat_y, r.quat_z].map(number);
      f.orientation = {
        pitch: p,
        roll: ro,
        yaw: y,
        quaternion: q.every((v) => v !== null)
          ? { w: q[0]!, x: q[1]!, y: q[2]!, z: q[3]! }
          : fromEuler(p, ro, y),
        estimated: true,
        valid: true,
        timestamp: f.timestamp,
      };
    }
    f.infrared.valid = r.ir_valid === "true";
    f.infrared.timestamp = f.infrared.valid
      ? (number(r.ir_timestamp) ?? f.timestamp)
      : null;
    if (f.infrared.valid) {
      for (let j = 1; j <= 4; j++) {
        const x = number(r[`ir${j}_x`]),
          y = number(r[`ir${j}_y`]);
        if (x !== null && y !== null)
          f.infrared.points.push({ index: j - 1, x, y });
        else if (x !== null || y !== null) throw new Error("不完全なIR座標");
      }
      f.infrared.pointCount = number(r.ir_point_count) ?? NaN;
    }
    f.buttons = {
      values: r.buttons ? JSON.parse(r.buttons) : {},
      valid: r.buttons_valid !== "false" && !!r.buttons,
      timestamp: f.timestamp,
    };
    f.quality.calibrated = r.calibration_status === "success";
    f.quality.calibrationStatus = f.quality.calibrated
      ? "success"
      : "uncalibrated";
    f.quality.stale = r.stale === "true" || !f.connection.connected;
    f.quality.sampleRateHz = number(r.sample_rate_hz);
    f.eventMarker = r.event_marker;
    if (!validFrame(f)) throw new Error(`CSVの値が不正です: ${i + 2}行`);
    return f;
  });
}
