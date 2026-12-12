import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { Hub } from "../hub/core.js";
const seconds = Number(process.env.THERABBY_SOAK_SECONDS ?? 600),
  folder = resolve(".validation-runtime/realtime-soak"),
  hub = new Hub(folder);
await hub.command("mode", { mode: "SIMULATION" });
await hub.command("connect");
await hub.command("record.start", {
  note: "SIMULATION real-time soak",
  conditions: `${seconds}s / nominal 100Hz`,
});
const start = performance.now(),
  samples: {
    elapsedSeconds: number;
    heapMiB: number;
    rssMiB: number;
    rows: number;
  }[] = [];
hub.start();
console.log(`Started real-time SIMULATION soak: ${seconds}s`);
const monitor = setInterval(() => {
  const m = process.memoryUsage();
  samples.push({
    elapsedSeconds: (performance.now() - start) / 1000,
    heapMiB: m.heapUsed / 1048576,
    rssMiB: m.rss / 1048576,
    rows: hub.recorder.state.samples,
  });
  if (samples.length % 6 === 0)
    console.log(
      `Soak ${Math.round((performance.now() - start) / 1000)}s / ${hub.recorder.state.samples} rows`,
    );
}, 10000);
setTimeout(async () => {
  clearInterval(monitor);
  let error: string | null = null;
  try {
    await hub.close();
  } catch (e) {
    error = String(e);
  }
  mkdirSync("docs/validation", { recursive: true });
  const report = {
    dataSource: "SIMULATION",
    hardwareVerified: false,
    durationSeconds: (performance.now() - start) / 1000,
    recording: hub.recorder.state,
    memorySamples: samples,
    error,
    passed:
      !error &&
      hub.recorder.state.state === "stopped" &&
      hub.recorder.state.samples > seconds * 70,
  };
  writeFileSync(
    "docs/validation/realtime-soak.json",
    JSON.stringify(report, null, 2),
  );
  console.log(
    JSON.stringify({
      passed: report.passed,
      durationSeconds: report.durationSeconds,
      rows: report.recording.samples,
      error,
    }),
  );
  if (folder.startsWith(resolve(".validation-runtime") + "\\"))
    rmSync(folder, { recursive: true, force: true });
  process.exitCode = report.passed ? 0 : 1;
}, seconds * 1000);
