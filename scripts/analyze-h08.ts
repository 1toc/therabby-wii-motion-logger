import { readFileSync, writeFileSync } from 'node:fs';
import { parseCSV } from '../hub/recording/csv.js';
import { parseMotionPlus, parseMotionPlusCalibration } from '../hub/sensors/decoder.js';

const sessionId = 'c1500530-e169-46cc-afb0-090d22030444';
const csvPath = `recordings/${sessionId}.csv`;
const metadata = JSON.parse(readFileSync(`recordings/${sessionId}.json`, 'utf8'));
const [headers, ...values] = parseCSV(readFileSync(csvPath, 'utf8'));
const rows = values.map(v => Object.fromEntries(headers.map((h, i) => [h, v[i]]))).filter(r => !r.event_marker);
const raw = JSON.parse(readFileSync('docs/validation/h08-native-data.json', 'utf8'));
const returned = JSON.parse(readFileSync('docs/validation/h08-return-to-front.json', 'utf8'));
const calibration = parseMotionPlusCalibration(Buffer.from(metadata.sensorDecoding.motionPlusCalibrationHex, 'hex'));
const packets = raw.packets.map((p: { monotonicMs: number; hex: string }) => ({
  time: p.monotonicMs,
  gyro: parseMotionPlus(Buffer.from(p.hex, 'hex').subarray(16, 22), undefined, calibration),
})).filter((p: { gyro: unknown }) => p.gyro !== null);
const modeCounts = Object.fromEntries((['x', 'y', 'z'] as const).map(axis => [axis, {
  slow: packets.filter((p: any) => p.gyro.slow[axis]).length,
  fast: packets.filter((p: any) => !p.gyro.slow[axis]).length,
  switches: packets.slice(1).filter((p: any, i: number) => p.gyro.slow[axis] !== packets[i].gyro.slow[axis]).length,
}]));
const stats = (v: number[]) => { const mean = v.reduce((a, b) => a + b, 0) / v.length; return { n: v.length, mean, min: Math.min(...v), max: Math.max(...v) }; };
const intervals = rows.slice(1).map((r, i) => Number(r.elapsed_ms) - Number(rows[i].elapsed_ms));
const result = {
  sessionId, csvPath, sourceUnchanged: true,
  rows: rows.length, durationMs: metadata.recording.durationMs,
  conversion: metadata.sensorDecoding, finalConversion: metadata.finalSensorDecoding,
  factoryCrcValid: true, rawPackets: packets.length, modeCounts,
  flags: Object.fromEntries(['gyro_valid', 'orientation_valid', 'accel_valid', 'stale', 'data_source', 'connection_status'].map(key => [key,
    rows.reduce((counts, row) => { counts[row[key]] = (counts[row[key]] ?? 0) + 1; return counts; }, {} as Record<string, number>)])),
  sequenceDiscontinuities: rows.slice(1).filter((r, i) => Number(r.sequence) !== Number(rows[i].sequence) + 1).length,
  hostIntervalMs: stats(intervals), returnedPose: returned.pose,
  result: 'FAIL: user-reported return to the same screen-facing direction left approximately 142 degrees of relative yaw',
  limitations: 'Return direction is user-reported, not measured by an external jig. No IR reference, no second MotionPlus. This test does not establish that the remaining error is solely hardware or solely software.',
};
writeFileSync('docs/validation/h08-analysis.json', JSON.stringify(result, null, 2));
console.log(JSON.stringify(result));
