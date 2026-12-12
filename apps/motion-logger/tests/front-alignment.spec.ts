import { test, expect } from '@playwright/test';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { emptyFrame, type HubState } from '../../../shared/types.js';
import { fromEuler } from '../../../hub/orientation/estimator.js';

test('manual front target, screen confirmation, receive-rate A edge, stale guard, cancel, and replay', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const errors: string[] = [], commands: { action: string; args: Record<string, unknown> }[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  const frame = emptyFrame('LIVE', 'front-alignment-test-fixture');
  frame.connection.connected = true; frame.connection.motionPlusConnected = true; frame.quality.stale = false;
  frame.quality.calibrationStatus = 'success'; frame.quality.calibrated = true;
  frame.acceleration = { x: 0, y: 0, z: 1, unit: 'g', valid: true, timestamp: Date.now() };
  frame.gyroscope = { x: 0, y: 0, z: 0, unit: 'deg/s', valid: true, timestamp: Date.now() };
  frame.buttons.valid = true; frame.buttons.timestamp = Date.now(); frame.buttons.values.A = false;
  frame.orientation = { pitch: 0, roll: 0, yaw: 37, quaternion: fromEuler(0,0,37), valid: true, estimated: true, timestamp: Date.now() };
  const state: HubState = { mode: 'LIVE', connected: true, device: { id: frame.deviceId, path: frame.deviceId, name: '操作試験用データ', vendorId: 0, productId: 0, verifiedHardware: false },
    error: null, recording: { id: null, state: 'idle', samples: 0, durationMs: 0, note: '', conditions: '', error: null }, scenario: 'still', calibration: { status: 'success', progress: 1, message: 'テスト' } };
  const timers: ReturnType<typeof setInterval>[] = []; let send = () => {};
  await page.routeWebSocket('**/ws', ws => {
    send = () => { frame.timestamp = Date.now(); frame.sequence++; ws.send(JSON.stringify({type:'state',state})); ws.send(JSON.stringify({type:'frame',frame})); };
    ws.onMessage(bytes => {
      const m = JSON.parse(String(bytes)); commands.push(m);
      if (m.action === 'zero') frame.orientation = { pitch: 0, roll: 0, yaw: 0, quaternion: fromEuler(0,0,0), valid: true, estimated: true, timestamp: Date.now() };
      ws.send(JSON.stringify({type:'result',id:m.id,ok:true,result:state})); send();
    });
    send(); const timer = setInterval(send, 20); timers.push(timer); ws.onClose(() => clearInterval(timer));
  });
  const zeros = () => commands.filter(c => c.action === 'zero');
  const open = () => page.getByRole('button', {name:'⊕ 正面を合わせる',exact:true}).click();
  try {
    await page.goto('/'); await expect(page).toHaveTitle('Therabby Motion Logger v0.1');
    await page.getByRole('button', {name:'内容を確認して開始'}).click();
    await open();
    const modal = page.getByRole('dialog', {name:'正面を合わせる'});
    await expect(modal).toBeVisible();
    const box = await modal.getByRole('img', {name:'正面の目印'}).boundingBox();
    expect(Math.abs(box!.x + box!.width / 2 - 640)).toBeLessThanOrEqual(1);
    expect(Math.abs(box!.y + box!.height / 2 - 450)).toBeLessThanOrEqual(1);
    await expect(modal.getByRole('button', {name:'ここを正面に設定',exact:true})).toBeEnabled();
    await page.screenshot({ path: join(tmpdir(), 'therabby-front-align-desktop.png') });
    await page.keyboard.press('Escape'); await expect(modal).toHaveCount(0); expect(zeros()).toHaveLength(0);
    await open();
    await page.getByRole('button', {name:'ここを正面に設定',exact:true}).click();
    await expect(modal).toHaveCount(0); await expect(page.getByText('正面を設定しました。ずれたら「正面を合わせる」で合わせ直せます。')).toBeVisible();
    expect(zeros()).toHaveLength(1);
    expect(commands.some(c => c.action === 'marker' && c.args.text === 'front_alignment_manual_screen_button')).toBe(true);

    // A outside the dialog and A already held when opening must do nothing.
    frame.buttons.values.A = true; send(); await page.waitForTimeout(80);
    await open(); await page.waitForTimeout(100); expect(zeros()).toHaveLength(1);
    // A pulse shorter than the normal 50ms UI render cadence is still received.
    frame.buttons.values.A = false; send(); await page.waitForTimeout(8);
    frame.buttons.values.A = true; send(); await page.waitForTimeout(8);
    frame.buttons.values.A = false; send();
    await expect(modal).toHaveCount(0); expect(zeros()).toHaveLength(2);
    expect(commands.some(c => c.action === 'marker' && c.args.text === 'front_alignment_manual_wii_a')).toBe(true);
    frame.buttons.values.A = true; send(); await page.waitForTimeout(100); expect(zeros()).toHaveLength(2);

    frame.buttons.values.A = false; send(); await open();
    frame.quality.stale = true; send();
    await expect(page.getByRole('button', {name:'ここを正面に設定',exact:true})).toBeDisabled();
    frame.buttons.values.A = true; send(); await page.waitForTimeout(80); expect(zeros()).toHaveLength(2);
    frame.quality.stale = false; send(); await page.waitForTimeout(80); expect(zeros()).toHaveLength(2);
    await page.getByRole('button', {name:'キャンセル',exact:true}).click(); await expect(modal).toHaveCount(0);

    await open();
    frame.quality.calibrationStatus = 'uncalibrated'; frame.quality.calibrated = false;
    state.calibration.status = 'uncalibrated'; frame.gyroscope.x = 25; send();
    await expect(page.getByRole('button', {name:'ここを正面に設定',exact:true})).toBeDisabled();
    await expect(modal.getByRole('status')).toContainText('校正が必要');
    frame.buttons.values.A = true; send(); await page.waitForTimeout(80); expect(zeros()).toHaveLength(2);
    await page.getByRole('button', {name:'キャンセル',exact:true}).click();
    await expect(page.locator('.orientation .empty-overlay')).toContainText('静止校正が必要');
    await expect(page.locator('.angles strong').first()).toContainText('—');
    await expect(page.getByRole('button', {name:'⊕ 正面を合わせる',exact:true})).toBeDisabled();
    await page.locator('.orientation').screenshot({path:join(tmpdir(),'therabby-calibration-required.png')});
    frame.quality.calibrationStatus = 'success'; frame.quality.calibrated = true;
    state.calibration.status = 'success'; frame.gyroscope.x = 0; frame.buttons.values.A = false; send();
    await expect(page.getByRole('button', {name:'⊕ 正面を合わせる',exact:true})).toBeEnabled();

    frame.buttons.values.A = false; send(); await open();
    frame.deviceId = 'different-device'; send();
    await expect(page.getByRole('button', {name:'ここを正面に設定',exact:true})).toBeDisabled();
    frame.buttons.values.A = true; send(); await page.waitForTimeout(80); expect(zeros()).toHaveLength(2);
    await page.getByRole('button', {name:'キャンセル',exact:true}).click();
    frame.deviceId = 'front-alignment-test-fixture'; frame.buttons.values.A = false; send();
    await page.setViewportSize({width:390,height:844}); await open();
    await expect(page.getByRole('button', {name:'ここを正面に設定',exact:true})).toBeEnabled();
    const mobile = await modal.getByRole('img', {name:'正面の目印'}).boundingBox();
    expect(Math.abs(mobile!.x + mobile!.width / 2 - 195)).toBeLessThanOrEqual(1);
    expect(Math.abs(mobile!.y + mobile!.height / 2 - 422)).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({path:join(tmpdir(),'therabby-front-align-mobile.png')});
    await page.getByRole('button', {name:'キャンセル',exact:true}).click();
    await page.setViewportSize({width:844,height:390}); await open();
    const landscape = await modal.getByRole('img', {name:'正面の目印'}).boundingBox();
    expect(Math.abs(landscape!.x + landscape!.width / 2 - 422)).toBeLessThanOrEqual(1);
    expect(Math.abs(landscape!.y + landscape!.height / 2 - 195)).toBeLessThanOrEqual(1);
    const confirmBox = await modal.getByRole('button', {name:'ここを正面に設定',exact:true}).boundingBox();
    const noteBox = await modal.locator('.front-alignment-note').boundingBox();
    expect(confirmBox!.y + confirmBox!.height).toBeLessThan(noteBox!.y);
    await page.screenshot({path:join(tmpdir(),'therabby-front-align-landscape.png')});
    await page.getByRole('button', {name:'キャンセル',exact:true}).click();
    state.mode = 'REPLAY'; frame.dataSource = 'REPLAY'; send();
    await expect(page.getByRole('button', {name:'⊕ 正面を合わせる',exact:true})).toBeDisabled();
    expect(zeros()).toHaveLength(2); expect(errors).toEqual([]);
  } finally { for (const timer of timers) clearInterval(timer); }
});
