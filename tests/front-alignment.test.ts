import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hub } from '../hub/core.js';

test('manual front alignment resets the current pose and records the user action', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'therabby-front-')), hub = new Hub(folder);
  try {
    await hub.command('mode', { mode: 'SIMULATION' }); await hub.command('connect');
    hub.sim.scenario = 'rotation';
    for (let t = 0; t <= 1000; t += 10) hub.accept(hub.sim.sample(t));
    assert.ok(Math.abs(hub.frame.orientation.yaw!) > 20);
    await hub.command('record.start', { note: 'manual front test' });
    const id = hub.recorder.state.id!;
    await hub.command('zero');
    await hub.command('marker', { text: 'front_alignment_manual_screen_button' });
    hub.sim.scenario = 'still'; hub.accept(hub.sim.sample(1010));
    assert.ok(Math.abs(hub.frame.orientation.yaw!) < 0.01);
    await hub.command('record.stop');
    const meta = JSON.parse(readFileSync(join(folder, 'recordings', id + '.json'), 'utf8'));
    assert.ok(meta.events.some((e: any) => e.event === 'front_alignment_manual_screen_button'));
    assert.ok(readFileSync(join(folder, 'recordings', id + '.csv'), 'utf8').includes('front_alignment_manual_screen_button'));
  } finally { await hub.close(); rmSync(folder, { recursive: true, force: true }); }
});

test('zero command rejects invalid orientation without changing its reference', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'therabby-front-invalid-')), hub = new Hub(folder);
  try {
    await hub.command('mode', { mode: 'SIMULATION' }); await hub.command('connect');
    hub.accept(hub.sim.sample(0));
    const reference = { ...hub.estimator.reference };
    hub.frame.orientation.valid = false;
    await assert.rejects(hub.command('zero'), /無効/);
    assert.deepEqual(hub.estimator.reference, reference);
  } finally { await hub.close(); rmSync(folder, { recursive: true, force: true }); }
});
