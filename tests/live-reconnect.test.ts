import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hub } from "../hub/core.js";
import { WiimoteDevice } from "../hub/devices/wiimote.js";
import { emptyFrame, type DeviceInfo } from "../shared/types.js";

const remote: DeviceInfo = {
  id: "same-serial",
  path: "same-path",
  name: "Nintendo RVL-CNT-01",
  vendorId: 0x057e,
  productId: 0x0306,
  verifiedHardware: false,
};
const other = { ...remote, id: "other-serial", path: "other-path" };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(check: () => boolean) {
  const start = performance.now();
  while (!check()) {
    assert.ok(performance.now() - start < 1500, "reconnection did not settle");
    await sleep(5);
  }
}
class Transport extends WiimoteDevice {
  paths: string[] = [];
  opened = false;
  sampleSequence = 0;
  onConnect: (path: string) => Promise<void> = async () => {};
  override async connect(path: string) {
    this.paths.push(path);
    await this.onConnect(path);
    this.opened = true;
  }
  override async disconnect() {
    this.opened = false;
  }
  sample(valid = true) {
    if (!this.opened) return;
    const f = emptyFrame("LIVE", remote.path);
    f.connection.connected = true;
    f.connection.batteryPercent = 55;
    f.quality.stale = false;
    f.monotonicMs = performance.now();
    f.sequence = ++this.sampleSequence;
    if (valid)
      f.acceleration = {
        x: 0,
        y: 0,
        z: 1,
        unit: "g",
        valid: true,
        timestamp: f.timestamp,
      };
    this.emit("frame", f);
  }
}
function fixture(delays = [1, 2, 3]) {
  const folder = mkdtempSync(join(tmpdir(), "therabby-reconnect-"));
  const native = new Transport();
  const inventory = { devices: [other, remote] };
  const hub = new Hub(folder, {
    native,
    discover: async () => inventory.devices,
    reconnectDelaysMs: delays,
    reconnectSampleTimeoutMs: 45,
  });
  return {
    folder,
    native,
    inventory,
    hub,
    async close() {
      await hub.close();
      rmSync(folder, { recursive: true, force: true });
    },
  };
}
test("HID failure reconnects only the same remote after fresh acceleration, preserving recording ID, gaps and source", async () => {
  const f = fixture();
  let timer: ReturnType<typeof setInterval> | undefined;
  try {
    await f.hub.command("connect", { path: remote.path });
    f.native.sample();
    await f.hub.command("record.start", { note: "reconnection regression" });
    const id = f.hub.recorder.state.id,
      sequence = f.hub.frame.sequence;
    f.native.emit("fault", new Error("could not read from HID device"));
    assert.equal(f.hub.connected, false);
    assert.equal(f.hub.frame.acceleration.valid, false);
    assert.equal(f.hub.frame.quality.stale, true);
    timer = setInterval(() => f.native.sample(), 5);
    await until(
      () =>
        f.native.paths.length === 2 && f.hub.error === null && f.hub.connected,
    );
    assert.deepEqual(f.native.paths, [remote.path, remote.path]);
    assert.equal(f.hub.mode, "LIVE");
    assert.equal(f.hub.recorder.state.id, id);
    assert.equal(f.hub.recorder.state.state, "recording");
    assert.ok(f.hub.frame.sequence > sequence);
    assert.equal(f.hub.frame.acceleration.z, 1);
    await f.hub.command("record.stop", { sessionId: id });
    const csv = readFileSync(join(f.folder, "recordings", `${id}.csv`), "utf8");
    assert.ok(
      csv.includes("live_hid_error:Error: could not read from HID device"),
    );
    assert.ok(csv.includes("live_reconnected"));
    assert.ok(csv.includes("disconnected"));
    assert.ok(!csv.includes("SIMULATION"));
  } finally {
    clearInterval(timer);
    await f.close();
  }
});
test("an absent target gives bounded retries and never opens another remote", async () => {
  const f = fixture();
  try {
    await f.hub.command("connect", { path: remote.path });
    f.native.sample();
    f.inventory.devices = [other];
    f.native.emit("fault", new Error("unplugged"));
    await until(() => !!f.hub.error?.includes("自動再接続できません"));
    await sleep(30);
    assert.deepEqual(f.native.paths, [remote.path]);
    assert.equal(f.hub.connected, false);
    assert.equal(f.hub.mode, "LIVE");
    assert.equal(f.hub.device!.id, remote.id);
  } finally {
    await f.close();
  }
});
test("opening HID without valid acceleration is not reported as recovered", async () => {
  const f = fixture([1, 2]);
  let timer: ReturnType<typeof setInterval> | undefined;
  try {
    await f.hub.command("connect", { path: remote.path });
    f.native.sample();
    f.native.emit("fault", new Error("read failed"));
    timer = setInterval(() => f.native.sample(false), 5);
    await until(() => !!f.hub.error?.includes("自動再接続できません"));
    assert.equal(f.native.paths.length, 3);
    assert.equal(f.hub.connected, false);
    assert.equal(f.hub.frame.connection.connected, false);
    assert.equal(f.hub.frame.quality.stale, true);
  } finally {
    clearInterval(timer);
    await f.close();
  }
});
test("manual disconnect and mode changes cancel pending retries and ignore old faults", async () => {
  const f = fixture([60, 80]);
  try {
    await f.hub.command("connect", { path: remote.path });
    f.native.emit("fault", new Error("read failed"));
    await f.hub.command("disconnect");
    await sleep(100);
    assert.equal(f.native.paths.length, 1);
    assert.equal(f.hub.connected, false);
    await f.hub.command("mode", { mode: "SIMULATION" });
    await f.hub.command("connect");
    f.native.emit("fault", new Error("late old fault"));
    assert.equal(f.hub.connected, true);
    assert.equal(f.hub.mode, "SIMULATION");
  } finally {
    await f.close();
  }
});
test("a silent LIVE stream is invalidated and recovery is attempted without a native error", async () => {
  const f = fixture();
  let timer: ReturnType<typeof setInterval> | undefined;
  try {
    await f.hub.command("connect", { path: remote.path });
    f.native.sample();
    (f.hub as unknown as { receivedAt: number }).receivedAt =
      performance.now() - 4100;
    f.hub.start();
    await until(() => f.native.paths.length > 1);
    timer = setInterval(() => f.native.sample(), 5);
    await until(() => f.hub.error === null && f.hub.connected);
    assert.equal(f.hub.frame.acceleration.valid, true);
  } finally {
    clearInterval(timer);
    await f.close();
  }
});

test("a canceled in-flight reconnect cannot overwrite a new manually selected device", async () => {
  const f = fixture();
  let release!: () => void;
  try {
    await f.hub.command("connect", { path: remote.path });
    f.native.onConnect = async (path) => {
      if (path === remote.path)
        await new Promise<void>((resolve) => {
          release = resolve;
        });
    };
    f.native.emit("fault", new Error("read failed"));
    await until(() => !!release);
    await f.hub.command("connect", { path: other.path });
    assert.equal(f.hub.device!.id, other.id);
    release();
    await sleep(20);
    assert.equal(f.hub.device!.id, other.id);
    assert.equal(f.hub.connected, true);
    assert.equal(f.hub.error, null);
  } finally {
    release?.();
    await f.close();
  }
});
