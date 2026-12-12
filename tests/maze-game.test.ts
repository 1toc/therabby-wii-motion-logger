import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { emptyFrame, validFrame } from "../shared/types.js";
import {
  createMazeSettings,
  MAZE_GOAL,
  MazeGame,
  MazeNeutralWindow,
  mazeAngles,
  mazeResultCSV,
  readMazeSettings,
  type MazeResult,
  type Point,
} from "../shared/maze-game.js";
import { recordedGameSummary } from "../shared/game-recording.js";
import { Hub } from "../hub/core.js";

let seq = 0;
function frame(x = 0, y = 0) {
  const f = emptyFrame("LIVE", "maze-test"),
    ax = Math.sin((x * Math.PI) / 180),
    ay = Math.sin((y * Math.PI) / 180);
  f.sequence = ++seq;
  f.connection.connected = true;
  f.quality.stale = false;
  f.buttons.valid = true;
  f.buttons.timestamp = f.timestamp;
  f.acceleration = {
    x: ax,
    y: ay,
    z: Math.sqrt(1 - ax * ax - ay * ay),
    valid: true,
    timestamp: f.timestamp,
    unit: "g",
  };
  return f;
}
function hold(
  g: MazeGame,
  x: number,
  y: number,
  from: number,
  duration: number,
) {
  for (let at = from; at <= from + duration; at += 10)
    g.receive(frame(x, y), at);
  return from + duration + 10;
}
function go(g: MazeGame, target: Point, from: number) {
  let at = from;
  for (let i = 0; i < 2000; i++, at += 10) {
    const dx = target.x - g.position.x,
      dy = target.y - g.position.y;
    if (Math.hypot(dx, dy) < 0.012) return at;
    const angle = (d: number) =>
      Math.sign(d) *
      Math.min(g.settings.fullScaleDegrees, 0.75 + Math.abs(d) * 100);
    g.receive(frame(angle(dx), -angle(dy)), at);
  }
  assert.fail(
    `Cannot reach ${JSON.stringify(target)} from ${JSON.stringify(g.position)}`,
  );
}

test("maze neutral averages both axes; right edge down moves right, IR tip down moves up, no gyro required", () => {
  assert.equal(validFrame(frame()), true);
  const neutral = new MazeNeutralWindow();
  let center: Point | null = null;
  for (let at = 0; at <= 800; at += 10) center = neutral.add(frame(4, -5), at);
  assert.ok(Math.abs(center!.x - 4) < 1e-6);
  assert.ok(Math.abs(center!.y + 5) < 1e-6);
  const right = new MazeGame("LIVE", "maze-test", { x: 0, y: 0 }, 0, {
    fullScaleDegrees: 15,
    corridorWidth: "wide",
    obstacleCount: 0,
  });
  hold(right, 15, 0, 0, 500);
  assert.ok(right.position.x > 0.2);
  assert.equal(right.position.y, 0.86);
  const up = new MazeGame("LIVE", "maze-test", { x: 0, y: 0 }, 0, {
    fullScaleDegrees: 15,
    corridorWidth: "wide",
    obstacleCount: 0,
  });
  hold(up, 0, 15, 0, 500);
  assert.ok(up.position.y < 0.8);
  assert.equal(up.position.x, 0.14);
  const bad = frame();
  bad.acceleration.z = 5.5;
  assert.equal(mazeAngles(bad), null);
});

test("wall and border collision blocks tunneling, slides, and counts a continuous push only once", () => {
  const g = new MazeGame("LIVE", "maze-test", { x: 0, y: 0 }, 0, {
    fullScaleDegrees: 15,
    corridorWidth: "narrow",
    obstacleCount: 4,
  });
  hold(g, 0, 15, 0, 5000);
  assert.ok(g.position.y >= 0.74 + 0.0175 + g.settings.ballRadius);
  assert.equal(g.wallContacts, 1);
  hold(g, 0, 15, 5010, 3000);
  assert.equal(g.wallContacts, 1);
  hold(g, 15, 15, 8020, 1000);
  assert.ok(g.position.x > 0.3); // Slides along the same wall.
  const border = new MazeGame("LIVE", "maze-test", { x: 0, y: 0 }, 0, {
    fullScaleDegrees: 15,
    corridorWidth: "wide",
    obstacleCount: 0,
  });
  hold(border, -15, 0, 0, 2000);
  assert.equal(border.wallContacts, 1);
  hold(border, -15, 0, 2010, 3000);
  assert.equal(border.wallContacts, 1);
  hold(border, 15, 0, 5020, 1000);
  hold(border, -15, 0, 6030, 2000);
  assert.equal(border.wallContacts, 2);
});

test("every sensitivity, gap width and obstacle layout has a playable route; goal requires still valid input", () => {
  for (const fullScaleDegrees of [10, 15, 20] as const)
    for (const corridorWidth of ["wide", "standard", "narrow"] as const)
      for (const obstacleCount of [0, 2, 4] as const) {
        const g = new MazeGame("LIVE", "maze-test", { x: 0, y: 0 }, 0, {
          fullScaleDegrees,
          corridorWidth,
          obstacleCount,
        });
        let at = 0;
        for (let i = 0; i < obstacleCount; i++) {
          const y = 0.74 - i * (0.48 / Math.max(1, obstacleCount - 1));
          at = go(g, { x: i % 2 === 0 ? 0.86 : 0.14, y: g.position.y }, at);
          at = go(g, { x: i % 2 === 0 ? 0.86 : 0.14, y: y - 0.08 }, at);
        }
        at = go(g, MAZE_GOAL, at);
        hold(g, 0, 0, at, 1600);
        assert.equal(g.phase, "finished");
        assert.equal(g.goalHoldMs, 1000);
        assert.equal(g.wallContacts, 0);
        assert.deepEqual(
          readMazeSettings(JSON.parse(JSON.stringify(g.settings))),
          g.settings,
        );
      }
});

test("invalid input, duplicate sequences, pauses, identity changes and receive gaps cannot complete the goal", () => {
  const g = new MazeGame("LIVE", "maze-test", { x: 0, y: 0 }, 0);
  g.position = { ...MAZE_GOAL };
  let at = hold(g, 0, 0, 0, 600);
  assert.equal(g.goalHoldMs, 600);
  const bad = frame();
  bad.acceleration.valid = false;
  g.receive(bad, at);
  assert.equal(g.goalHoldMs, 0);
  at = hold(g, 0, 0, at + 10, 800);
  assert.equal(g.phase, "playing");
  g.pause(at, "test");
  assert.equal(g.goalHoldMs, 0);
  const elapsed = g.elapsed(at);
  assert.equal(g.elapsed(at + 3000), elapsed);
  const other = frame();
  other.deviceId = "other";
  assert.equal(g.resume(other, at + 3000), false);
  assert.equal(g.resume(frame(), at + 3000), true);
  at += 3000;
  const duplicate = frame();
  g.receive(duplicate, at);
  for (let n = 10; n < 1000; n += 10) g.receive(duplicate, at + n);
  g.tick(at + 1000);
  assert.equal(g.phase, "paused");
  assert.equal(g.goalHoldMs, 0);
  assert.equal(g.resume(frame(), at + 1100), true);
  hold(g, 0, 0, at + 1110, 1200);
  assert.equal(g.phase, "finished");
});

test("Hub rejects LIVE demo controls and mismatched game results; maze CSV and metadata preserve the source/settings/sequence", async () => {
  const dir = mkdtempSync(join(tmpdir(), "therabby-maze-")),
    hub = new Hub(dir);
  const settings = createMazeSettings({
    fullScaleDegrees: 10,
    corridorWidth: "narrow",
    obstacleCount: 4,
  });
  try {
    await assert.rejects(hub.command("simulation.tilt", { x: 10, y: 10 }));
    await hub.command("mode", { mode: "SIMULATION" });
    await hub.command("connect");
    await assert.rejects(hub.command("simulation.tilt", { x: 21, y: 0 }));
    await hub.command("simulation.tilt", { x: 10, y: 15 });
    const angles = mazeAngles(hub.sim.sample(0))!;
    assert.ok(Math.abs(angles.x - 10) < 1e-6);
    assert.ok(Math.abs(angles.y - 15) < 1e-6);
    await hub.command("record.start", {
      conditions: JSON.stringify({
        game: "ball-maze",
        ...settings,
        neutral: { x: 0, y: 0 },
      }),
    });
    const id = hub.recorder.state.id!,
      now = new Date().toISOString();
    const result: MazeResult = {
      game: "ball-maze",
      version: 1,
      sessionId: id,
      dataSource: "SIMULATION",
      deviceId: "simulation-01",
      startedAt: now,
      endedAt: now,
      settings,
      neutral: { x: 0, y: 0 },
      finalPosition: { ...MAZE_GOAL },
      activeMs: 5000,
      wallContacts: 2,
      reason: "completed",
      droppedPathSamples: 0,
      motionRecordingSaved: true,
      eventLogError: null,
      path: [
        {
          ...MAZE_GOAL,
          timestamp: 1234,
          sequence: 42,
          activeMs: 5000,
          tiltX: 0,
          tiltY: 0,
          goalHoldMs: 1000,
        },
      ],
    };
    await assert.rejects(
      hub.command("record.stop", {
        sessionId: id,
        gameResult: { ...result, settings: createMazeSettings() },
      }),
    );
    await assert.rejects(
      hub.command("record.stop", {
        sessionId: id,
        gameResult: { ...result, finalPosition: { x: 0.2, y: 0.2 } },
      }),
    );
    await hub.command("marker", {
      sessionId: id,
      text: "maze_complete:seq=42",
    });
    const { path: _path, ...summary } = result;
    await hub.command("record.stop", { sessionId: id, gameResult: summary });
    const meta = JSON.parse(
      readFileSync(join(dir, "recordings", id + ".json"), "utf8"),
    );
    assert.equal(meta.gameResult.game, "ball-maze");
    assert.equal(meta.gameResult.wallContacts, 2);
    assert.deepEqual(meta.gameResult.settings, settings);
    assert.equal(meta.gameResult.clientReported, true);
    assert.equal(meta.gameResult.path, undefined);
    const csv = mazeResultCSV(result);
    assert.ok(csv.includes(`"${id}","SIMULATION","path","1234","42"`));
    const rows = csv.trim().split("\r\n");
    assert.equal(rows[0].split(",").length, rows[1].split(",").length);
    assert.equal(rows[1].split(",").length, rows[2].split(",").length);
    assert.throws(() =>
      recordedGameSummary(
        { ...summary, activeMs: 0 },
        id,
        "SIMULATION",
        meta.conditions,
      ),
    );
    assert.throws(() =>
      recordedGameSummary(summary, id, "LIVE", meta.conditions),
    );
    assert.throws(() => readMazeSettings({ ...settings, ballRadius: 0 }));
  } finally {
    await hub.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
