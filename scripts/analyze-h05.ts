import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { parseCSV } from '../hub/recording/csv.js';

const session = 'ec0ec3cc-9209-4315-897f-3fffeeef3410';
const csvPath = `recordings/${session}.csv`, metadataPath = `recordings/${session}.json`;
const csv = readFileSync(csvPath), metadataBytes = readFileSync(metadataPath);
const metadata = JSON.parse(metadataBytes.toString('utf8'));
const [headers, ...values] = parseCSV(csv.toString('utf8'));
const rows = values.map(v => Object.fromEntries(headers.map((h, i) => [h, v[i]])));
const samples = rows.filter(r => !r.event_marker);
const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
const stats = (v: number[]) => {
  if (!v.length || v.some(x => !Number.isFinite(x))) throw Error('Missing or non-finite observations');
  const average = mean(v);
  return { n: v.length, mean: average, sd: Math.sqrt(mean(v.map(x => (x - average) ** 2))), min: Math.min(...v), max: Math.max(...v) };
};
const columns = ['accel_x_g', 'accel_y_g', 'accel_z_g'];
const poses = ['face_up', 'face_down', 'nose_up'].map(pose => {
  const startName = `H05_${pose}_start`, endName = `H05_${pose}_end`;
  const starts = rows.flatMap((r, i) => r.event_marker === startName ? [i] : []);
  const ends = rows.flatMap((r, i) => r.event_marker === endName ? [i] : []);
  if (starts.length !== 1 || ends.length !== 1 || ends[0] <= starts[0]) throw Error(`Invalid markers: ${pose}`);
  const selected = rows.slice(starts[0] + 1, ends[0]).filter(r => !r.event_marker);
  if (selected.length < 300 || selected.some(r => r.accel_valid !== 'true' || columns.some(c => r[c] === ''))) throw Error(`Insufficient acceleration: ${pose}`);
  const event = (name: string) => {
    const matches = metadata.events.filter((e: any) => e.event === name);
    if (matches.length !== 1) throw Error(`Invalid metadata event: ${name}`);
    return Date.parse(matches[0].timestamp);
  };
  const capture = JSON.parse(readFileSync(`docs/validation/h05-${pose}.json`, 'utf8'));
  const axes = Object.fromEntries(columns.map(c => [c, stats(selected.map(r => Number(r[c])))]));
  const normG = stats(selected.map(r => Math.hypot(...columns.map(c => Number(r[c])))));
  const matchesCapture = (candidate: typeof selected) => capture.sessionId === session &&
    capture.validAccelerationFrames === candidate.length && candidate.length > 0 &&
    columns.every((c, i) => Math.abs(mean(candidate.map(r => Number(r[c]))) - capture.axes[['x', 'y', 'z'][i]].mean) < 1e-12) &&
    Math.abs(mean(candidate.map(r => Math.hypot(...columns.map(c => Number(r[c]))))) - capture.normG.mean) < 1e-12;
  const captureMatches = matchesCapture(selected);
  const matchingBoundary = captureMatches ? 'exact' : matchesCapture(selected.slice(1)) ? 'first_csv_sample_precedes_collection' :
    matchesCapture(selected.slice(0, -1)) ? 'last_csv_sample_follows_collection' : null;
  return { pose, startMarkerRow: starts[0] + 2, endMarkerRow: ends[0] + 2,
    markerDurationMs: event(endName) - event(startName), rows: selected.length, axes, normG, captureMatches,
    websocketRows: capture.validAccelerationFrames, matchingBoundary };
});
const intervals = samples.slice(1).map((r, i) => Number(r.elapsed_ms) - Number(samples[i].elapsed_ms));
const checks = {
  correctDevice: metadata.device.id === '00191d5a71a5' && samples.every(r => r.device_id === metadata.device.path),
  correctSession: rows.every(r => r.session_id === session),
  metadataRowCountMatches: metadata.recording.samples === rows.length,
  stopped: metadata.recording.state === 'stopped' && metadata.recording.error === null,
  allLiveConnectedFresh: rows.every(r => r.data_source === 'LIVE' && r.connection_status === 'connected' && r.stale === 'false'),
  allAccelerationValid: rows.every(r => r.accel_valid === 'true'),
  unavailableGyroAndOrientationStoredBlank: rows.every(r => r.gyro_valid === 'false' && r.orientation_valid === 'false' && ['gyro_x_dps', 'gyro_y_dps', 'gyro_z_dps', 'pitch_deg', 'roll_deg', 'yaw_deg'].every(c => r[c] === '')),
  sampleSequenceContinuous: samples.slice(1).every((r, i) => Number(r.sequence) === Number(samples[i].sequence) + 1),
  sampleTimesNondecreasing: intervals.every(t => t >= 0),
  sixMarkers: rows.filter(r => r.event_marker).length === 6,
  csvMatchesLiveCapturesWithDocumentedBoundary: poses.every(p => p.matchingBoundary !== null),
};
const result = { csvPath, metadataPath, sourceSha256: Object.fromEntries([[csvPath, csv], [metadataPath, metadataBytes]].map(([p, b]) => [String(p), createHash('sha256').update(b).digest('hex')])),
  deviceId: metadata.device.id, rows: rows.length, sensorSamples: samples.length, markerRows: rows.length - samples.length,
  durationMs: metadata.recording.durationMs, observedSensorHz: (samples.length - 1) * 1000 / (Number(samples.at(-1)!.elapsed_ms) - Number(samples[0].elapsed_ms)),
  hostIntervalMs: stats(intervals), checks, poses };
writeFileSync('docs/validation/h05-analysis.json', JSON.stringify(result, null, 2));
const labels: Record<string, string> = { face_up: 'Aボタン面上', face_down: 'Aボタン面下', nose_up: 'IR先端上' };
const table = poses.map(p => `|${labels[p.pose]}|${p.rows}|${p.axes.accel_x_g.mean.toFixed(3)}|${p.axes.accel_y_g.mean.toFixed(3)}|${p.axes.accel_z_g.mean.toFixed(3)}|${p.normG.mean.toFixed(3)}|`).join('\n');
writeFileSync('docs/validation/H05_ANALYSIS.md', `# H05 別のWiiリモコンの加速度3姿勢確認

別リモコン Nintendo RVL-CNT-01、識別子 \`00191d5a71a5\`。記録中はMotionPlus未認識。利用者が姿勢保持を申告した後、それぞれ約6秒を記録した。校正・姿勢リセットなし。

装着状態の訂正：利用者は試験後にMotionPlus装着済みと申告した。未認識から「MotionPlusなし／単体」と推定した以前の記述を撤回する。原本JSONのconditionsにある「単体」は未確認の推定で、物理的な装着有無の証拠にはならない。原本は書き換えず、この訂正を添えて扱う。再接続後はMotionPlusを認識し、2秒で198件の有効ジャイロを受信した（h05-motionplus-reconnect.json）。これにより過去のCSVのジャイロ欠測が補われるわけではない。

原本：\`${csvPath}\`と同名JSON。原本は変更していない。再集計：\`npx tsx scripts/analyze-h05.ts\`。詳細・原本SHA-256：\`h05-analysis.json\`。

|姿勢|センサー件数|X平均g|Y平均g|Z平均g|合成平均g|
|---|---:|---:|---:|---:|---:|
${table}

上向きから下向きでZ軸が正負反転し、IR先端上で主成分がY軸へ移った。3姿勢とも合成平均は約1gで、姿勢に応じた加速度応答を確認できた。上向きのX成分0.163gなど、ゼロからの偏りは残る。設置角度・保持の影響とセンサー誤差を分離していないため、精度合格や校正完了とは扱わない。

全記録${result.rows.toLocaleString('en-US')}行、うちセンサー${result.sensorSamples.toLocaleString('en-US')}行、姿勢マーカー6行。記録時間${(result.durationMs / 1000).toFixed(3)}秒、観測${result.observedSensorHz.toFixed(2)}Hz。姿勢間の移動や待機も原本に残し、表は開始・終了マーカーの間にあるセンサー行だけを集計した。

CSVとJSONの件数・機器・LIVE/接続/非stale・マーカーを照合した。WebSocketの同時取得は下向き・先端上で件数と平均がCSVに一致。上向きはCSV589件、同時取得588件で、CSVの末尾1件を除くと各軸・合成の平均が一致した。クライアント側収集を終了してから終了マーカーが保存される間の境界1件と整合する。原本や件数を補正せず、表はCSVの589件を使う。境界差を明示した構造・保存の確認項目は${Object.values(checks).every(Boolean) ? '全て満たした' : '不一致あり（JSON参照）'}。

マーカーは直前フレームの複製なので連番の検査から除外した。センサー行の連番は${checks.sampleSequenceContinuous ? '連続' : '不連続あり'}、最大ホスト受信間隔${result.hostIntervalMs.max}ms。これはHubで受理した行の整合性確認で、無線上の全パケット受信やCSV自体による物理精度の保証ではない。

記録中はMotionPlusの初期化・検出が成功していなかったため、ジャイロ・姿勢は無効で数値は空欄。加速度3姿勢以外の軸（横向き）、全ボタン、IR光源、MotionPlusの精度は今回の試験範囲外。再接続後のジャイロ受信確認は、校正・精度検証とは別に扱う。

H01〜H04の元リモコン \`001ae9236d90\` は約5.5gのまま向きに反応しなかった。同じ取得ソフトで別個体の応答を確認できたため、元個体に依存する問題が有力。ただし別の計測手段による確認前に故障とは断定しない。
`.replaceAll('\`', '`'));
console.log(JSON.stringify(result));
if (Object.values(checks).some(v => !v)) process.exitCode = 1;
