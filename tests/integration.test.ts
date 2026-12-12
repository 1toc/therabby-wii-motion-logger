import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { WebSocket } from "ws";
import { Hub } from "../hub/core.js";
import { serve } from "../hub/api/server.js";
import { emptyFrame, validFrame } from "../shared/types.js";
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
test("WebSocket API simulation recording/disconnect/reconnect/invalid input and origin protection", async () => {
  const folder = mkdtempSync(join(tmpdir(), "therabby-api-")),
    hub = new Hub(folder),
    port = 18765;
  hub.start();
  const api = await serve(hub, process.cwd(), port);
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
    origin: `http://127.0.0.1:${port}`,
  });
  const frames: unknown[] = [],
    pending = new Map<string, (v: any) => void>();
  let seq = 0;
  ws.on("message", (b) => {
    const m = JSON.parse(b.toString());
    if (m.type === "frame") frames.push(m.frame);
    if (m.type === "result") pending.get(m.id)?.(m);
  });
  const cmd = (action: string, args: unknown = {}) =>
    new Promise<any>((resolve) => {
      const id = String(++seq);
      pending.set(id, resolve);
      ws.send(JSON.stringify({ id, action, args }));
    });
  try {
    await new Promise((r) => ws.once("open", r));
    assert.equal((await cmd("mode", { mode: "SIMULATION" })).ok, true);
    await cmd("connect");
    await delay(100);
    assert.ok(frames.some((f) => validFrame(f) && f.acceleration.valid));
    await cmd("record.start", { note: "test", conditions: "simulation" });
    await delay(70);
    await cmd("record.pause");
    const count = hub.recorder.state.samples;
    await delay(50);
    assert.equal(hub.recorder.state.samples, count);
    await cmd("record.resume");
    await cmd("scenario", { scenario: "disconnect" });
    await delay(50);
    assert.equal(hub.frame.connection.connected, false);
    assert.equal(hub.frame.acceleration.x, null);
    assert.equal(hub.frame.orientation.valid, false);
    await cmd("scenario", { scenario: "invalid" });
    await delay(50);
    assert.equal(hub.frame.gyroscope.valid, false);
    assert.equal(hub.frame.acceleration.valid, true);
    await cmd("scenario", { scenario: "still" });
    await cmd("disconnect");
    await cmd("connect");
    await delay(60);
    assert.equal(hub.frame.acceleration.valid, true);
    const before = hub.frame.sequence;
    assert.equal(
      hub.accept({
        ...emptyFrame("LIVE"),
        acceleration: { valid: true, x: NaN },
      } as never),
      false,
    );
    assert.equal(hub.frame.sequence, before);
    assert.equal((await cmd("mode", { mode: "LIVE" })).ok, false);
    assert.equal((await cmd("not-real")).ok, false);
    ws.send("invalid json");
    await delay(20);
    await cmd("record.stop");
    const id = hub.recorder.state.id!;
    const csv = await fetch(`http://127.0.0.1:${port}/recordings/${id}.csv`);
    assert.equal(csv.status, 200);
    assert.ok((await csv.text()).includes("disconnected"));
    const meta = JSON.parse(
      readFileSync(join(folder, "recordings", id + ".json"), "utf8"),
    );
    assert.equal(meta.dataSource, "SIMULATION");
    assert.equal(
      (
        await fetch(`http://127.0.0.1:${port}/api/state`, {
          headers: { Origin: "https://external.example" },
        })
      ).status,
      403,
    );
    const rejected = await new Promise<number>((resolve) => {
      const bad = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
        origin: "https://external.example",
      });
      bad.on("unexpected-response", (_, res) => {
        resolve(res.statusCode!);
        bad.terminate();
      });
      bad.on("error", () => {});
    });
    assert.equal(rejected, 403);
    await cmd("mode", { mode: "LIVE" });
    assert.equal(
      (await cmd("connect", { path: "nonexistent-test-device" })).ok,
      false,
    );
    assert.equal(hub.mode, "LIVE");
    assert.equal(hub.connected, false);
  } finally {
    ws.terminate();
    await hub.close();
    await api.close();
    rmSync(folder, { recursive: true, force: true });
  }
});
test("60000 samples (10 minutes at 100 Hz) use bounded Hub memory and stream CSV", async () => {
  const dir = mkdtempSync(join(tmpdir(), "therabby-soak-")),
    hub = new Hub(dir);
  try {
    await hub.command("mode", { mode: "SIMULATION" });
    await hub.command("connect");
    hub.recorder.begin("accelerated soak", "60000 frames", {
      dataSource: "SIMULATION",
    });
    const initial = process.memoryUsage().heapUsed;
    let maxHeap = initial;
    for (let i = 0; i < 60000; i++) {
      hub.accept(hub.sim.sample(i * 10));
      if (i % 1000 === 0) {
        await delay(1);
        maxHeap = Math.max(maxHeap, process.memoryUsage().heapUsed);
      }
    }
    await hub.recorder.stop();
    assert.equal(hub.recorder.state.samples, 60000);
    assert.equal(hub.recorder.state.state, "stopped");
    assert.ok((hub as any).times.length <= 102);
    assert.ok(maxHeap - initial < 128 * 1024 * 1024);
    console.log(
      `Accelerated soak: heap delta <= ${((maxHeap - initial) / 1024 / 1024).toFixed(1)} MiB; 60000 rows`,
    );
  } finally {
    await hub.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
