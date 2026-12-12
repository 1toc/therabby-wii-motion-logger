import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  COLUMNS,
  csvRow,
  replayFrames,
  parseCSV,
} from "../hub/recording/csv.js";
import { Recorder } from "../hub/recording/recorder.js";
test("metadata filesystem failure is reported without crashing or claiming success", async () => {
  const dir = mkdtempSync(join(tmpdir(), "therabby-disk-"));
  try {
    const r = new Recorder(dir);
    r.begin("test", "no patient", {});
    r.append(new SimulationSource().sample(0));
    const meta = join(dir, r.state.id + ".json");
    rmSync(meta);
    mkdirSync(meta);
    await r.stop();
    assert.equal(r.state.state, "error");
    assert.match(r.state.error!, /メタデータ/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
import { SimulationSource } from "../hub/simulation/source.js";
import { emptyFrame } from "../shared/types.js";
test("CSV round trip preserves null, buttons, IR slot indices, source and orientation", () => {
  const f = new SimulationSource().sample(0);
  f.deviceId = 'unit,"quoted"';
  f.infrared.points = [{ index: 3, x: 1000, y: 700 }];
  f.infrared.pointCount = 1;
  const text =
    COLUMNS.join(",") +
    "\r\n" +
    csvRow(f, "id", 0) +
    csvRow(emptyFrame("LIVE"), "id", 10);
  assert.equal(parseCSV(text)[1].length, COLUMNS.length);
  const rows = replayFrames(text);
  assert.equal(rows[0].dataSource, "REPLAY");
  assert.equal(rows[0].recordedSource, "SIMULATION");
  assert.deepEqual(rows[0].infrared.points, f.infrared.points);
  assert.equal(rows[1].acceleration.x, null);
  assert.equal(rows[0].deviceId, f.deviceId);
});
test("replay rejects malformed CSV, missing valid sensor values, timestamp regression", () => {
  assert.throws(() => replayFrames("bad,header\n0,1"));
  assert.throws(() => parseCSV('"unclosed'));
  const f = new SimulationSource().sample(0),
    header = COLUMNS.join(",") + "\n";
  assert.throws(() =>
    replayFrames(header + csvRow(f, "id", 20) + csvRow(f, "id", 10)),
  );
  const row = parseCSV(csvRow(f, "id", 0))[0];
  row[COLUMNS.indexOf("accel_x_g")] = "";
  assert.throws(() => replayFrames(header + row.join(",")));
});
test("Hub recorder writes separate metadata, excludes paused samples and records gaps", async () => {
  const dir = mkdtempSync(join(tmpdir(), "therabby-rec-"));
  try {
    const r = new Recorder(dir),
      f = new SimulationSource().sample(0);
    r.begin("架空のデモ", "机上", { dataSource: "SIMULATION" });
    r.append(f);
    r.pause();
    r.append(f);
    r.resume();
    r.append(emptyFrame("SIMULATION"));
    await r.stop();
    assert.equal(r.state.samples, 2);
    const text = readFileSync(join(dir, r.state.id + ".csv"), "utf8");
    assert.equal(replayFrames(text).length, 2);
    const meta = JSON.parse(
      readFileSync(join(dir, r.state.id + ".json"), "utf8"),
    );
    assert.equal(meta.note, "架空のデモ");
    assert.equal(meta.events[0].event, "paused");
    assert.equal(meta.recording.state, "stopped");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
