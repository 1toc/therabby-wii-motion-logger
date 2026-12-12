import { spawn } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
import { WebSocket } from "ws";
const folder = mkdtempSync(join(tmpdir(), "therabby-release-")),
  port = 18769;
cpSync("releases/therabby-wii-v0.1.0-win-x64-node24-required", folder, {
  recursive: true,
});
const child = spawn(process.execPath, [join(folder, "hub/main.mjs")], {
  cwd: folder,
  env: { ...process.env, THERABBY_PORT: String(port) },
  stdio: "pipe",
  windowsHide: true,
});
let log = "";
child.stdout.on("data", (b) => (log += b.toString()));
child.stderr.on("data", (b) => (log += b.toString()));
let ws: WebSocket | null = null;
try {
  let ready = false;
  for (let i = 0; i < 80; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/state`);
      if (res.ok) {
        ready = true;
        break;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.ok(ready, log);
  assert.ok(
    (await (await fetch(`http://127.0.0.1:${port}/`)).text()).includes(
      "Therabby Motion Logger",
    ),
  );
  ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const waiting = new Map<string, (v: any) => void>();
  ws.on("message", (b) => {
    const m = JSON.parse(b.toString());
    if (m.type === "result") waiting.get(m.id)?.(m);
  });
  await new Promise((r) => ws!.once("open", r));
  let seq = 0;
  const cmd = (action: string, args: unknown = {}) =>
    new Promise<any>((resolve, reject) => {
      const id = String(++seq),
        timer = setTimeout(
          () => reject(new Error("Release command timeout")),
          10000,
        );
      waiting.set(id, (m) => {
        clearTimeout(timer);
        m.ok ? resolve(m.result) : reject(new Error(m.error));
      });
      ws!.send(JSON.stringify({ id, action, args }));
    });
  await cmd("discover");
  await cmd("mode", { mode: "SIMULATION" });
  await cmd("connect");
  await cmd("record.start", { note: "isolated release smoke" });
  await new Promise((r) => setTimeout(r, 300));
  const state = await cmd("record.stop");
  assert.ok(state.recording.samples > 10);
  const csv = await (
    await fetch(`http://127.0.0.1:${port}/recordings/${state.recording.id}.csv`)
  ).text();
  assert.ok(csv.includes("SIMULATION"));
  const meta = await (
    await fetch(
      `http://127.0.0.1:${port}/recordings/${state.recording.id}.json`,
    )
  ).json();
  assert.equal(meta.recording.state, "stopped");
  mkdirSync("docs/validation", { recursive: true });
  writeFileSync(
    "docs/validation/release-smoke.json",
    JSON.stringify(
      {
        passed: true,
        dataSource: "SIMULATION",
        hardwareVerified: false,
        isolatedFromWorkspaceNodeModules: true,
        node: process.version,
        platform: process.platform,
        arch: process.arch,
        samples: state.recording.samples,
      },
      null,
      2,
    ),
  );
  console.log("Isolated release smoke passed");
} finally {
  ws?.terminate();
  child.kill();
  await new Promise((r) => child.once("exit", r));
  if (resolve(folder).startsWith(resolve(tmpdir()) + "\\"))
    rmSync(folder, { recursive: true, force: true });
}
