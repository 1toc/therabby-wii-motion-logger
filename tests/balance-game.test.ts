import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { emptyFrame, validFrame } from "../shared/types.js";
import {
  BalanceGame,
  BALANCE_START,
  createBalanceSettings,
  readBalanceSettings,
  balanceResultCSV,
  type BalanceResult,
} from "../shared/balance-game.js";
import { Hub } from "../hub/core.js";

let sequence = 0;
function sample(x = 0, y = 0) {
  const f = emptyFrame("LIVE", "balance-test"),
    ax = Math.sin((x * Math.PI) / 180),
    ay = Math.sin((y * Math.PI) / 180);
  f.sequence = ++sequence;
  f.connection.connected = true;
  f.quality.stale = false;
  f.buttons.valid = true;
  f.buttons.timestamp = f.timestamp;
  f.acceleration = {
    x: ax,
    y: ay,
    z: Math.sqrt(1 - ax * ax - ay * ay),
    valid: true,
    unit: "g",
    timestamp: f.timestamp,
  };
  return f;
}
test("horizontal input holds the ball still and completes only after ten seconds of valid samples", () => {
  assert.equal(validFrame(sample()), true);
  for (const difficulty of ["easy", "normal", "hard"] as const) {
    const g = new BalanceGame("LIVE", "balance-test", { x: 0, y: 0 }, 0, {
      difficulty,
    });
    for (let at = 0; at < 10000; at += 10) g.receive(sample(), at);
    assert.equal(g.phase, "playing");
    assert.equal(g.keptMs, 9990);
    assert.deepEqual(g.position, BALANCE_START);
    const events = g.receive(sample(), 10000);
    assert.equal(g.phase, "finished");
    assert.equal(g.keptMs, 10000);
    assert.equal(g.bestMs, 10000);
    assert.equal(g.falls, 0);
    assert.equal(events.filter((e) => e.type === "complete").length, 1);
  }
});
test("all eighteen holes cause one fall, reset the timer, and restart centrally only after returning to level", () => {
  for (const difficulty of ["easy", "normal", "hard"] as const) {
    const settings = createBalanceSettings({ difficulty });
    for (const [index, hole] of settings.holes.entries()) {
      const g = new BalanceGame("LIVE", "balance-test", { x: 0, y: 0 }, 0, {
        difficulty,
      });
      let at = 0,
        fallIndex = -1;
      for (; at < 5000 && !g.recovering; at += 10) {
        const angle = (d: number) =>
          Math.sign(d) *
          Math.min(settings.fullScaleDegrees, 0.75 + Math.abs(d) * 100);
        const events = g.receive(
          sample(angle(hole.x - g.position.x), -angle(hole.y - g.position.y)),
          at,
        );
        const fall = events.find((e) => e.type === "fall");
        if (fall) fallIndex = fall.holeIndex!;
      }
      assert.equal(fallIndex, index);
      assert.equal(g.falls, 1);
      assert.equal(g.keptMs, 0);
      assert.equal(g.recovering, true);
      for (let i = 0; i < 200; i++, at += 10) g.receive(sample(10, 10), at);
      assert.equal(g.falls, 1);
      assert.equal(g.retryMs, 0);
      for (let i = 0; i < 79; i++, at += 10) g.receive(sample(), at);
      assert.equal(g.recovering, true);
      const retry = g.receive(sample(), at);
      at += 10;
      assert.equal(
        retry.some((e) => e.type === "retry"),
        true,
      );
      assert.equal(g.recovering, false);
      assert.deepEqual(g.position, BALANCE_START);
      assert.equal(g.keptMs, 0);
      for (let i = 0; i < 1000; i++, at += 10) g.receive(sample(), at);
      assert.equal(g.phase, "finished");
      assert.equal(g.falls, 1);
    }
  }
});
test("silence, invalid input, duplicate frames, source changes and pauses cannot advance the keep timer", () => {
  const g = new BalanceGame("LIVE", "balance-test", { x: 0, y: 0 }, 0);
  for (let at = 0; at <= 1000; at += 10) g.receive(sample(), at);
  const kept = g.keptMs,
    duplicate = sample();
  g.receive(duplicate, 1010);
  for (let at = 1020; at < 1700; at += 10) g.receive(duplicate, at);
  g.tick(1700);
  assert.equal(g.phase, "paused");
  assert.equal(g.keptMs, kept + 10);
  const elapsed = g.elapsed(1700);
  assert.equal(g.elapsed(9000), elapsed);
  const wrong = sample();
  wrong.dataSource = "REPLAY";
  assert.equal(g.resume(wrong, 9000), false);
  assert.equal(g.resume(sample(), 9000), true);
  const invalid = sample();
  invalid.acceleration.valid = false;
  g.receive(invalid, 9010);
  const before = g.keptMs;
  g.receive(sample(), 9020);
  assert.equal(g.keptMs, before);
  const other = sample();
  other.deviceId = "other";
  g.receive(other, 9030);
  assert.equal(g.phase, "paused");
});
test("difficulty snapshots are immutable and invalid/fabricated preset values are rejected", () => {
  assert.equal(createBalanceSettings({ difficulty: "easy" }).holes.length, 4);
  assert.equal(createBalanceSettings({ difficulty: "normal" }).holes.length, 6);
  assert.equal(createBalanceSettings({ difficulty: "hard" }).holes.length, 8);
  for (const difficulty of ["easy", "normal", "hard"] as const) {
    const s = createBalanceSettings({ difficulty });
    assert.equal(Object.isFrozen(s.holes), true);
    assert.deepEqual(readBalanceSettings(JSON.parse(JSON.stringify(s))), s);
    assert.ok(
      s.holes.every(
        (h) => Math.hypot(h.x - 0.5, h.y - 0.5) > h.radius + s.ballRadius,
      ),
    );
  }
  assert.throws(() => readBalanceSettings({ difficulty: "other" }));
  assert.throws(() =>
    readBalanceSettings({ ...createBalanceSettings(), durationMs: 1000 }),
  );
});
test("new balance records retain falls/best time/source, reject false completion, and export correlated path CSV", async () => {
  const dir = mkdtempSync(join(tmpdir(), "therabby-balance-")),
    hub = new Hub(dir),
    settings = createBalanceSettings();
  try {
    await hub.command("mode", { mode: "SIMULATION" });
    await hub.command("connect");
    await hub.command("record.start", {
      note: "balance test",
      conditions: JSON.stringify({
        game: "balance-holes",
        ...settings,
        neutral: { x: 0, y: 0 },
      }),
    });
    const id = hub.recorder.state.id!,
      now = new Date().toISOString();
    const result: BalanceResult = {
      game: "balance-holes",
      version: 1,
      sessionId: id,
      dataSource: "SIMULATION",
      deviceId: "simulation-01",
      startedAt: now,
      endedAt: now,
      settings,
      neutral: { x: 0, y: 0 },
      finalPosition: { x: 0.5, y: 0.5 },
      activeMs: 14000,
      falls: 1,
      keptMs: 10000,
      bestMs: 10000,
      reason: "completed",
      droppedPathSamples: 0,
      eventLogError: null,
      motionRecordingSaved: true,
      path: [
        {
          x: 0.5,
          y: 0.5,
          timestamp: 1234,
          sequence: 42,
          activeMs: 14000,
          tiltX: 0,
          tiltY: 0,
          keptMs: 10000,
          falls: 1,
          recovering: false,
        },
      ],
    };
    await assert.rejects(
      hub.command("record.stop", {
        sessionId: id,
        gameResult: { ...result, keptMs: 9990 },
      }),
    );
    await assert.rejects(
      hub.command("record.stop", {
        sessionId: id,
        gameResult: { ...result, finalPosition: settings.holes[0] },
      }),
    );
    await assert.rejects(
      hub.command("record.stop", {
        sessionId: id,
        gameResult: {
          ...result,
          settings: createBalanceSettings({ difficulty: "hard" }),
        },
      }),
    );
    await hub.command("marker", {
      sessionId: id,
      text: "balance_complete:seq=42",
    });
    const { path: _path, ...summary } = result;
    await hub.command("record.stop", { sessionId: id, gameResult: summary });
    const meta = JSON.parse(
      readFileSync(join(dir, "recordings", id + ".json"), "utf8"),
    );
    assert.equal(meta.gameResult.game, "balance-holes");
    assert.equal(meta.gameResult.falls, 1);
    assert.equal(meta.gameResult.bestMs, 10000);
    assert.equal(meta.gameResult.clientReported, true);
    assert.equal(meta.gameResult.path, undefined);
    const csv = balanceResultCSV(result);
    assert.ok(csv.includes(`"${id}","SIMULATION","path","1234","42"`));
    const rows = csv.trim().split("\r\n");
    assert.equal(rows[0].split(",").length, rows[1].split(",").length);
    assert.equal(rows[1].split(",").length, rows[2].split(",").length);
  } finally {
    await hub.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
