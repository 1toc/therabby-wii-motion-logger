import { WebSocket } from 'ws';
import { writeFileSync } from 'node:fs';
import type { Frame, HubState } from '../shared/types.js';
const stage = process.argv[2];
if (!['before-static', 'after-static', 'rest-static', 'right-down', 'left-down', 'twist'].includes(stage)) throw Error('Invalid H06 capture stage');
const state = await (await fetch('http://127.0.0.1:8768/api/state')).json() as HubState;
if (!state.connected || state.mode !== 'LIVE' || state.device?.id !== '00191d5a71a5' || ['recording', 'paused'].includes(state.recording.state)) throw Error('Unexpected device or recording state');
const ws = new WebSocket('ws://127.0.0.1:8768/ws');
const frames: Frame[] = []; let collecting = false, serial = 0, started = false;
const pending = new Map<string, (m: any) => void>();
ws.on('message', bytes => { const m = JSON.parse(bytes.toString()); if (m.type === 'frame' && collecting) frames.push(m.frame); if (m.type === 'result') pending.get(m.id)?.(m); });
await new Promise<void>((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
const command = (action: string, args: Record<string, unknown> = {}) => new Promise<any>((resolve, reject) => {
  const id = String(++serial), timer = setTimeout(() => { pending.delete(id); reject(Error('Command timeout')); }, 10000);
  pending.set(id, m => { clearTimeout(timer); pending.delete(id); m.ok ? resolve(m.result) : reject(Error(m.error)); });
  ws.send(JSON.stringify({ id, action, args }));
});
try {
  const begun = await command('record.start', { note: `H06_${stage}`, conditions: stage.includes('static') ? '利用者がAボタン面上で机上静止と申告。MotionPlus装着。' : `利用者指定の姿勢・動作: ${stage}。MotionPlus装着。` }); started = true;
  collecting = true; await new Promise(r => setTimeout(r, 6000)); collecting = false;
  const stopped = await command('record.stop'); started = false;
  const good = frames.filter(f => f.dataSource === 'LIVE' && f.connection.connected && !f.quality.stale && f.acceleration.valid && f.gyroscope.valid);
  const stats = (v: number[]) => { const mean = v.reduce((a, b) => a + b, 0) / v.length; return { n: v.length, mean, sd: Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length), min: Math.min(...v), max: Math.max(...v) }; };
  const summary = { stage, sessionId: begun.recording.id, deviceId: state.device.id, freshSensorFrames: good.length, calibration: stopped.calibration,
    acceleration: Object.fromEntries(['x','y','z'].map(a => [a, stats(good.map(f => f.acceleration[a as 'x']!))])),
    gyroscope: Object.fromEntries(['x','y','z'].map(a => [a, stats(good.map(f => f.gyroscope[a as 'x']!))])),
    firstOrientation: good.at(0)?.orientation, lastOrientation: good.at(-1)?.orientation };
  writeFileSync(`docs/validation/h06-${stage}.json`, JSON.stringify({ ...summary, frames }, null, 2)); console.log(JSON.stringify(summary));
  if (good.length < 250) throw Error('Insufficient valid sensor samples');
} finally { if (started) await command('record.stop').catch(() => {}); ws.terminate(); }
