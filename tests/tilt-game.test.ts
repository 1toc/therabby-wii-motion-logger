import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { emptyFrame } from "../shared/types.js";
import {
  accelerometerTilt,
  createGameSettings,
  readGameSettings,
  gameResultCSV,
  gameSummary,
  NeutralWindow,
  TILT_GAME,
  TiltGame,
  type GameResult,
} from "../shared/tilt-game.js";
import { Hub } from "../hub/core.js";
import { SimulationSource } from "../hub/simulation/source.js";

let sequence = 0;
function sample(degrees = 0, a = false) {
  const f = emptyFrame("LIVE", "tilt-test");
  f.sequence = ++sequence;
  f.connection.connected = true;
  f.quality.stale = false;
  f.acceleration = {
    x: Math.sin((degrees * Math.PI) / 180),
    y: 0,
    z: Math.cos((degrees * Math.PI) / 180),
    valid: true,
    unit: "g",
    timestamp: f.timestamp,
  };
  f.buttons = { values: { A: a }, valid: true, timestamp: f.timestamp };
  // MotionPlus and pose deliberately invalid: gameplay must not depend on either.
  return f;
}
function settle(g: TiltGame, degrees: number, from: number, a = false) {
  for (let at = from; at <= from + 700; at += 10)
    g.receive(sample(degrees, a), at);
  return from + 700;
}

test("neutral requires new, level, stable samples; bad gravity and motion never start a game", () => {
  const window = new NeutralWindow();
  const same = sample(4);
  for (let at = 0; at <= 1000; at += 10)
    assert.equal(window.add(same, at), null);
  window.reset();
  let neutral: number | null = null;
  for (let at = 0; at <= 800; at += 10) neutral = window.add(sample(4), at);
  assert.ok(Math.abs(neutral! - 4) < 1e-9);
  const bad = sample();
  bad.acceleration.z = 5.5;
  assert.equal(accelerometerTilt(bad), null);
  assert.equal(window.add(bad, 810), null);
  assert.equal(window.progress, 0);
  for (let at = 0; at <= 1000; at += 10)
    assert.equal(window.add(sample(at % 20 ? 12 : -12), at), null);
  const upsideDown = sample(180);
  assert.equal(window.add(upsideDown, 2000), null);
});

test("difficulty changes actual sensitivity and whole-ball hit tolerance; all 18 combinations finish at the selected count", () => {
  const sensitive = new TiltGame("LIVE", "tilt-test", 0, 0, {
    fullScaleDegrees: 10,
    targetWidth: "wide",
    targetCount: 10,
  });
  const standard = new TiltGame("LIVE", "tilt-test", 0, 0);
  settle(sensitive, 6, 0);
  settle(standard, 6, 0);
  assert.ok(sensitive.ballX > standard.ballX * 1.9);
  for (const fullScaleDegrees of [10, 15, 20] as const) {
    const wide = new TiltGame("LIVE", "tilt-test", 0, 0, {
      fullScaleDegrees,
      targetWidth: "wide",
      targetCount: 5,
    });
    const narrow = new TiltGame("LIVE", "tilt-test", 0, 0, {
      fullScaleDegrees,
      targetWidth: "narrow",
      targetCount: 5,
    });
    const offCenter = 0.69 * (fullScaleDegrees - 0.6) + 0.6;
    settle(wide, offCenter, 0);
    settle(narrow, offCenter, 0);
    assert.equal(wide.inTarget, true);
    assert.equal(narrow.inTarget, false);
    for (const targetWidth of ["wide", "standard", "narrow"] as const)
      for (const targetCount of [5, 10] as const) {
        const options = { fullScaleDegrees, targetWidth, targetCount };
        const g = new TiltGame("LIVE", "tilt-test", 0, 0, options);
        let at = 0;
        for (const [index, target] of g.settings.targets.entries()) {
          const degrees =
            Math.sign(target) *
            (Math.abs(target) * (fullScaleDegrees - 0.6) + 0.6);
          at = settle(g, degrees, at);
          assert.equal(g.receive(sample(degrees, true), at + 8)?.hit, true);
          assert.equal(
            g.phase,
            index === targetCount - 1 ? "finished" : "playing",
          );
          at += 100;
        }
        assert.equal(g.hits, targetCount);
        assert.equal(g.attempts.length, targetCount);
        assert.equal(Object.isFrozen(g.settings), true);
        assert.equal(Object.isFrozen(g.settings.targets), true);
      }
  }
});

test("settings preserve old v1 results, reject forged control values, and require start/end agreement", () => {
  const { targetWidth: _width, targetCount: _count, ...legacy } = TILT_GAME;
  assert.deepEqual(readGameSettings(legacy), TILT_GAME);
  const settings = createGameSettings({
    fullScaleDegrees: 15,
    targetWidth: "narrow",
    targetCount: 10,
  });
  assert.deepEqual(
    readGameSettings(JSON.parse(JSON.stringify(settings))),
    settings,
  );
  for (const invalid of [
    { fullScaleDegrees: 0 },
    { targetCount: 6 },
    { targetWidth: "__proto__" },
    { ...settings, ballRadius: 0 },
    { ...settings, targetHalfWidth: 1 },
    { ...settings, targets: [0] },
  ])
    assert.throws(() => readGameSettings(invalid));
});

test("Hub stores ten-target settings and rejects a changed end setting without stopping the recording", async () => {
  const dir = mkdtempSync(join(tmpdir(), "therabby-difficulty-")),
    hub = new Hub(dir);
  const settings = createGameSettings({
    fullScaleDegrees: 10,
    targetWidth: "wide",
    targetCount: 10,
  });
  try {
    await hub.command("mode", { mode: "SIMULATION" });
    await hub.command("connect");
    await hub.command("record.start", {
      note: "difficulty test",
      conditions: JSON.stringify({ game: "tilt-target", ...settings }),
    });
    const id = hub.recorder.state.id!,
      now = new Date().toISOString();
    const summary = {
      game: "tilt-target",
      version: 1,
      sessionId: id,
      dataSource: "SIMULATION",
      deviceId: "simulation-01",
      startedAt: now,
      endedAt: now,
      neutralDegrees: 0,
      successCount: 10,
      missCount: 0,
      activeMs: 2000,
      reason: "completed",
      settings,
    };
    await assert.rejects(
      hub.command("record.stop", {
        sessionId: id,
        gameResult: { ...summary, settings: TILT_GAME },
      }),
    );
    assert.equal(hub.recorder.state.state, "recording");
    await assert.rejects(
      hub.command("record.stop", {
        sessionId: id,
        gameResult: { ...summary, successCount: 5 },
      }),
    );
    await hub.command("record.stop", { sessionId: id, gameResult: summary });
    const meta = JSON.parse(
      readFileSync(join(dir, "recordings", id + ".json"), "utf8"),
    );
    assert.deepEqual(meta.gameResult.settings, settings);
    assert.equal(meta.gameResult.successCount, 10);
    assert.deepEqual(readGameSettings(JSON.parse(meta.conditions)), settings);
  } finally {
    await hub.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("right edge down moves right; fresh receive-rate A edges score once, hold never repeats, five hits finish", () => {
  const g = new TiltGame("LIVE", "tilt-test", 2, 0);
  settle(g, 2, 0, true);
  assert.equal(g.hits + g.misses, 0);
  let at = 710;
  for (const target of TILT_GAME.targets) {
    const degrees =
      2 + Math.sign(target) * (Math.abs(target) * (20 - 0.6) + 0.6);
    at = settle(g, degrees, at);
    assert.ok(Math.abs(g.ballX - target) < 0.005);
    assert.equal(g.inTarget, true);
    const a = g.receive(sample(degrees, true), at + 8)!;
    assert.equal(a.hit, true);
    assert.equal(a.sequence, sequence);
    for (let n = 10; n < 80; n += 10)
      assert.equal(g.receive(sample(degrees, true), at + n), null);
    at += 100;
  }
  assert.equal(g.hits, 5);
  assert.equal(g.phase, "finished");
  assert.equal(g.attempts.length, 5);
  const elapsed = g.elapsed(at);
  g.receive(sample(), at + 1000);
  assert.equal(g.elapsed(at + 1000), elapsed);
});

test("misses, pauses, silence, invalid input, identity changes, and A rearming do not manufacture hits", () => {
  const g = new TiltGame("LIVE", "tilt-test", 0, 0);
  g.receive(sample(), 0);
  assert.equal(g.receive(sample(0, true), 8)!.hit, false);
  assert.equal(g.misses, 1);
  const bad = sample();
  bad.acceleration.valid = false;
  g.receive(bad, 10);
  g.receive(sample(0, true), 300);
  assert.equal(g.misses, 1); // Held during invalid input.
  g.pause(350, "manual");
  const elapsed = g.elapsed(350);
  assert.equal(g.elapsed(5000), elapsed);
  assert.equal(g.resume(sample(), 5000), true);
  g.receive(sample(0, true), 5010);
  assert.equal(g.misses, 1);
  g.receive(sample(), 5020);
  g.receive(sample(0, true), 5028);
  assert.equal(g.misses, 2);
  g.tick(5600);
  assert.equal(g.phase, "paused");
  assert.equal(g.elapsed(7000), elapsed + 528);
  assert.equal(g.resume(sample(), 7100), true);
  const other = sample();
  other.deviceId = "another-device";
  g.receive(other, 7110);
  assert.equal(g.phase, "paused");
  assert.equal(g.resume(other, 7120), false);
  const replay = sample();
  replay.dataSource = "REPLAY";
  assert.equal(g.resume(replay, 7120), false);
});

test("repeated sensor sequence cannot keep a game alive or confirm after timeout", () => {
  const g = new TiltGame("LIVE", "tilt-test", 0, 0),
    f = sample();
  g.receive(f, 0);
  for (let at = 10; at <= 600; at += 10) g.receive(f, at);
  assert.equal(g.confirm(600), null);
  g.tick(600);
  assert.equal(g.phase, "paused");
  assert.equal(g.elapsed(600), 500);
});

test("SIMULATION lateral tilt is a distinct raw sensor scenario with the same gravity-based control", () => {
  const sim = new SimulationSource();
  sim.scenario = "lateral_tilt";
  assert.ok(accelerometerTilt(sim.sample(1500))! > 15);
  assert.ok(accelerometerTilt(sim.sample(7000))! < -15);
  assert.equal(sim.sample(1500).dataSource, "SIMULATION");
});

test("CSV correlates attempts by session/source/sequence and summary validation rejects mismatches", () => {
  const r: GameResult = {
    game: "tilt-target",
    version: 1,
    sessionId: "session",
    dataSource: "SIMULATION",
    deviceId: "test",
    startedAt: "2026-12-05T00:00:00Z",
    endedAt: "2026-12-05T00:00:05Z",
    neutralDegrees: 1.2,
    settings: TILT_GAME,
    successCount: 1,
    missCount: 0,
    activeMs: 4000,
    reason: "manual",
    eventLogError: null,
    motionRecordingSaved: true,
    attempts: [
      {
        timestamp: 1234,
        sequence: 42,
        activeMs: 1000,
        tiltDegrees: 12,
        ballX: 0.55,
        targetX: 0.55,
        hit: true,
      },
    ],
  };
  const csv = gameResultCSV(r);
  assert.ok(csv.startsWith("\uFEFF"));
  assert.ok(csv.includes('"motion_recording_saved","event_log_error"'));
  assert.ok(csv.includes('"session","SIMULATION","attempt","1234","42"'));
  assert.equal(gameSummary(r, "session", "SIMULATION").successCount, 1);
  assert.throws(() => gameSummary(r, "other", "SIMULATION"));
  assert.throws(() => gameSummary(r, "session", "LIVE"));
  assert.throws(() =>
    gameSummary({ ...r, dataSource: "REPLAY" }, "session", "REPLAY"),
  );
  assert.throws(() =>
    gameSummary({ ...r, activeMs: NaN }, "session", "SIMULATION"),
  );
  assert.throws(() =>
    gameSummary({ ...r, reason: "completed" }, "session", "SIMULATION"),
  );
});

test("Hub saves validated game summary beside raw CSV and refuses another session stop/marker", async () => {
  const dir = mkdtempSync(join(tmpdir(), "therabby-tilt-")),
    hub = new Hub(dir);
  try {
    await hub.command("mode", { mode: "SIMULATION" });
    await hub.command("connect");
    await hub.command("record.start", {
      note: "tilt game",
      conditions: JSON.stringify(TILT_GAME),
    });
    const id = hub.recorder.state.id!;
    await assert.rejects(
      hub.command("marker", { sessionId: "wrong", text: "wrong" }),
    );
    await assert.rejects(hub.command("record.stop", { sessionId: "wrong" }));
    assert.equal(hub.recorder.state.state, "recording");
    const now = new Date().toISOString();
    const summary = {
      game: "tilt-target",
      version: 1,
      sessionId: id,
      dataSource: "SIMULATION",
      deviceId: "simulation-01",
      startedAt: now,
      endedAt: now,
      neutralDegrees: 0,
      successCount: 0,
      missCount: 1,
      activeMs: 2000,
      reason: "manual",
    };
    await assert.rejects(
      hub.command("record.stop", {
        sessionId: id,
        gameResult: { ...summary, successCount: 99 },
      }),
    );
    assert.equal(hub.recorder.state.state, "recording");
    hub.recorder.append(hub.sim.sample(0));
    await hub.command("marker", {
      sessionId: id,
      text: "tilt_end:manual:h=0:m=1:ms=2000",
    });
    await hub.command("record.stop", { sessionId: id, gameResult: summary });
    const meta = JSON.parse(
      readFileSync(join(dir, "recordings", id + ".json"), "utf8"),
    );
    assert.equal(meta.gameResult.sessionId, id);
    assert.equal(meta.gameResult.missCount, 1);
    assert.equal(meta.gameResult.clientReported, true);
    assert.equal(meta.recording.state, "stopped");
    assert.ok(
      readFileSync(join(dir, "recordings", id + ".csv"), "utf8").includes(
        "tilt_end:manual",
      ),
    );
  } finally {
    await hub.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
