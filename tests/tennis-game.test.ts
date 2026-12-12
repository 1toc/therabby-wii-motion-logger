import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { emptyFrame, validFrame } from "../shared/types.js";
import {
  SwingDetector,
  TennisGame,
  tennisScore,
  tennisSettings,
  tennisResultCSV,
  tennisTiming,
  type TennisResult,
} from "../shared/tennis-game.js";
import { Hub } from "../hub/core.js";
let sequence = 0;
function frame(x = 0, y = 0, z = 1) {
  const f = emptyFrame("LIVE", "tennis-test");
  f.sequence = ++sequence;
  f.connection.connected = true;
  f.quality.stale = false;
  f.acceleration = { x, y, z, valid: true, unit: "g", timestamp: f.timestamp };
  return f;
}
test("swing detector works in any grip, rejects stationary jitter and uncalibrated bad gravity, triggers once per impulse", () => {
  assert.equal(validFrame(frame()), true);
  for (const grip of [
    [0, 0, 1],
    [0, -1, 0],
    [1, 0, 0],
  ]) {
    const d = new SwingDetector();
    let hits = 0;
    for (let t = 0; t <= 700; t += 10)
      if (d.receive(frame(grip[0] + Math.sin(t) * 0.01, grip[1], grip[2]), t))
        hits++;
    assert.equal(d.ready, true);
    assert.equal(hits, 0);
    if (d.receive(frame(grip[0] + 1.7, grip[1], grip[2]), 710)) hits++;
    for (let t = 720; t < 1000; t += 10)
      if (d.receive(frame(grip[0], grip[1], grip[2]), t)) hits++;
    assert.equal(hits, 1);
    const stale = frame();
    stale.quality.stale = true;
    assert.equal(d.receive(stale, 1010), null);
  }
  const bad = new SwingDetector();
  for (let t = 0; t < 1000; t += 10) bad.receive(frame(0, 0, 5.5), t);
  assert.equal(bad.ready, false);
});
test("tennis hit window, power, one hit per incoming flight, automatic opponent and deuce scoring", () => {
  const g = new TennisGame();
  let now = 0;
  while (g.phase !== "incoming") {
    now += 20;
    g.tick(now);
  }
  const air = g.swing({ timestamp: 1, sequence: 1, impulseG: 2 });
  assert.equal(air?.type, "air");
  assert.equal(g.hitCount, 0);
  while (!g.canHit || g.timeToHit > 50) {
    now += 20;
    g.tick(now);
  }
  assert.equal(
    g.swing({ timestamp: 2, sequence: 2, impulseG: 2 })?.type,
    "hit",
  );
  assert.equal(g.hitCount, 1);
  while (g.phase === "incoming") {
    now += 20;
    g.tick(now);
  }
  assert.equal(g.phase, "outgoing");
  assert.equal(
    g.swing({ timestamp: 3, sequence: 3, impulseG: 2 })?.type,
    "air",
  );
  assert.equal(g.hitCount, 1);
  assert.deepEqual(tennisScore(3, 3), ["40", "40"]);
  assert.deepEqual(tennisScore(4, 3), ["AD", "40"]);
  assert.deepEqual(tennisScore(4, 4), ["40", "40"]);
  g.pause("test");
  const active = g.activeMs;
  g.tick(now + 10000);
  assert.equal(g.activeMs, active);
  g.resume(now + 10000);
  g.tick(now + 10020);
  assert.equal(g.activeMs, active + 20);
});
test("both complete-match paths finish once and scores require two-point advantage", () => {
  for (const win of [false, true]) {
    const g = new TennisGame();
    let now = 0,
      completes = 0;
    for (let n = 0; n < 50000 && g.phase !== "finished"; n++) {
      now += 20;
      const events = g.tick(now);
      completes += events.filter((e) => e.type === "complete").length;
      if (
        win &&
        g.phase === "incoming" &&
        g.timeToHit <= 20 &&
        g.timeToHit >= 0
      )
        g.swing({ timestamp: now, sequence: n, impulseG: 2 });
    }
    assert.equal(g.phase, "finished");
    assert.equal(g.winner, win ? "YOU" : "COM");
    assert.equal(completes, 1);
    assert.ok(Math.abs(g.you - g.com) >= 2);
    assert.deepEqual(g.tick(now + 100), []);
  }
  const deuce = new TennisGame();
  const wins = [true, false, true, false, true, false, true, false, true, true];
  const scores: string[] = [];
  for (let now = 20; now < 500000 && deuce.phase !== "finished"; now += 20) {
    for (const e of deuce.tick(now)) {
      if (e.type === "point") {
        scores.push(`${deuce.you}:${deuce.com}:${deuce.phase}`);
      }
    }
    if (wins[deuce.you + deuce.com] && deuce.canHit && deuce.timeToHit <= 20) {
      deuce.swing({ timestamp: now, sequence: now, impulseG: 2 });
    }
  }
  assert.ok(scores.includes("3:3:between"));
  assert.ok(scores.includes("4:3:between"));
  assert.ok(scores.includes("4:4:between"));
  assert.equal(scores.at(-1), "6:4:finished");
});

test("contact feedback occurs once at return, keeps the sensor sequence and waits through an early-shot pause", () => {
  const g = new TennisGame();
  let now = 0;
  while (g.phase !== "incoming" || g.timeToHit > 300) g.tick((now += 20));
  const hit = g.swing({ timestamp: 1234, sequence: 42, impulseG: 2 })!;
  assert.equal(hit.type, "hit");
  assert.equal(g.awaitingContact, true);
  assert.equal(g.playerSwingAt, -Infinity);
  g.pause("test");
  assert.deepEqual(g.tick((now += 10000)), []);
  g.resume(now);
  const contacts = [];
  while (g.phase === "incoming")
    contacts.push(...g.tick((now += 20)).filter((e) => e.type === "contact"));
  assert.equal(contacts.length, 1);
  assert.equal(contacts[0].sequence, 42);
  assert.equal(contacts[0].timingMs, -300);
  assert.equal(contacts[0].position?.z, 12.2);
  assert.equal(contacts[0].activeMs - hit.activeMs, 300);
  assert.equal(g.playerSwingAt, contacts[0].activeMs);
  assert.equal(g.hitCount, 1);
  assert.deepEqual(g.tick((now += 20)), []);

  const late = new TennisGame();
  now = 0;
  while (late.phase !== "incoming" || late.timeToHit > -120)
    late.tick((now += 20));
  assert.equal(
    late.swing({ timestamp: 1, sequence: 99, impulseG: 2 })?.type,
    "hit",
  );
  assert.equal(
    late.tick((now += 20)).filter((e) => e.type === "contact").length,
    1,
  );
  assert.deepEqual(late.tick((now += 20)), []);

  const air = new TennisGame();
  assert.equal(
    air.swing({ timestamp: 1, sequence: 1, impulseG: 2 })?.type,
    "air",
  );
  assert.deepEqual(air.tick(20), []);
});

test("timing words distinguish successful early/late shots from misses, including the perfect window boundaries", () => {
  for (const [ms, expected] of [
    [-91, "早め！"],
    [-90, "ぴったり！"],
    [0, "ぴったり！"],
    [90, "ぴったり！"],
    [91, "遅め！"],
  ] as const) {
    assert.equal(tennisTiming(ms, true).label, expected);
    assert.equal(tennisTiming(ms, true).detail, "返球成功");
  }
  assert.equal(tennisTiming(-400, false).label, "早すぎる");
  assert.equal(tennisTiming(300, false).label, "遅すぎる");
  assert.equal(tennisTiming(undefined, false).label, "空振り");
});
test("simulation swing is raw acceleration, LIVE cannot invoke it, and tennis results save with matching settings", async () => {
  const dir = mkdtempSync(join(tmpdir(), "therabby-tennis-")),
    hub = new Hub(dir);
  try {
    await assert.rejects(hub.command("simulation.swing"));
    await hub.command("mode", { mode: "SIMULATION" });
    await hub.command("connect");
    await hub.command("simulation.swing");
    const f = hub.sim.sample(hub.sim.swingAt + 80);
    assert.ok(f.acceleration.x! > 2);
    assert.equal(f.dataSource, "SIMULATION");
    const settings = tennisSettings();
    await hub.command("record.start", {
      conditions: JSON.stringify({ game: "swing-tennis", ...settings }),
    });
    const id = hub.recorder.state.id!,
      date = new Date().toISOString();
    const r: TennisResult = {
      game: "swing-tennis",
      version: 1,
      sessionId: id,
      dataSource: "SIMULATION",
      deviceId: "simulation-01",
      startedAt: date,
      endedAt: date,
      settings,
      activeMs: 20000,
      you: 0,
      com: 4,
      winner: "COM",
      hitCount: 1,
      swingCount: 2,
      bestRally: 2,
      droppedShots: 0,
      shots: [
        {
          timestamp: 1234,
          sequence: 42,
          activeMs: 5000,
          impulseG: 2,
          hit: true,
          timingMs: 0,
          power: 1,
        },
      ],
      reason: "completed",
      motionRecordingSaved: true,
      eventLogError: null,
    };
    await assert.rejects(
      hub.command("record.stop", {
        sessionId: id,
        gameResult: { ...r, settings: tennisSettings({ difficulty: "hard" }) },
      }),
    );
    const { shots: _shots, ...summary } = r;
    await hub.command("record.stop", { sessionId: id, gameResult: summary });
    const meta = JSON.parse(
      readFileSync(join(dir, "recordings", id + ".json"), "utf8"),
    );
    assert.equal(meta.gameResult.game, "swing-tennis");
    assert.equal(meta.gameResult.hitCount, 1);
    assert.equal(meta.gameResult.clientReported, true);
    assert.equal(meta.gameResult.shots, undefined);
    const csv = tennisResultCSV(r);
    assert.ok(csv.includes('"swing","1234","42"'));
    assert.equal(
      csv.trim().split("\r\n")[0].split(",").length,
      csv.trim().split("\r\n")[1].split(",").length,
    );
  } finally {
    await hub.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
