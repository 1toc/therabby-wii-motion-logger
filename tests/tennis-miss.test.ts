import { test } from "node:test";
import assert from "node:assert/strict";
import { TennisGame, type TennisEvent } from "../shared/tennis-game.js";
import { missBall } from "../shared/tennis-miss.js";

function setup(win = false) {
  const game = new TennisGame({
    difficulty: "easy",
    recordRally: true,
    seed: 123,
  });
  let now = 0;
  while (game.phase !== "miss" && now < 60000) {
    game.tick((now += 20));
    if (win && game.canHit && game.timeToHit <= 20)
      game.swing({ timestamp: now, sequence: now, impulseG: 2 });
  }
  assert.equal(game.phase, "miss");
  return { game, now };
}

test("early air swings leave the incoming ball in flight until the actual return deadline", () => {
  const g = new TennisGame();
  let now = 0;
  while (g.phase !== "incoming") g.tick((now += 20));
  const before = g.ball;
  assert.equal(
    g.swing({ timestamp: now, sequence: 1, impulseG: 2 })?.type,
    "air",
  );
  assert.deepEqual(g.ball, before);
  g.tick((now += 20));
  assert.equal(g.phase, "incoming");
  assert.equal(g.miss, null);
  assert.ok(g.ball.z > before.z);
  while (g.timeToHit > 0) g.tick((now += 20));
  assert.equal(
    g.swing({ timestamp: now, sequence: 2, impulseG: 2 })?.type,
    "hit",
  );
  assert.equal(g.phase, "outgoing");
});

for (const win of [false, true])
  test(`${win ? "opponent" : "player"} miss passes behind the baseline, lands, rebounds, then awards exactly one point`, () => {
    const { game: g, now: start } = setup(win);
    const miss = g.miss!;
    assert.equal(miss.receiver, win ? "opponent" : "player");
    assert.deepEqual(g.ball, miss.from);
    assert.equal(g.you + g.com, 0);
    if (!win) {
      assert.equal(g.currentFlight!.result, "missed");
      assert.equal(g.currentFlight!.endedMs, miss.startedMs);
    }
    const events: TennisEvent[] = [];
    let now = start,
      previous = g.ball.z,
      roseAfterLanding = false;
    while (g.phase === "miss") {
      const before = g.you + g.com;
      events.push(...g.tick((now += 20)));
      const p = g.ball;
      assert.ok(p.y >= 0.13);
      assert.ok(win ? p.z <= previous : p.z >= previous);
      previous = p.z;
      if (
        g.activeMs - miss.startedMs > miss.firstBounceMs &&
        g.activeMs - miss.startedMs < miss.secondBounceMs &&
        p.y > 0.15
      )
        roseAfterLanding = true;
      if (g.phase === "miss") assert.equal(g.you + g.com, before);
    }
    assert.equal(roseAfterLanding, true);
    const bounces = events.filter((e) => e.type === "bounce"),
      points = events.filter((e) => e.type === "point");
    assert.equal(bounces.length, 2);
    assert.ok(bounces.every((e) => e.position?.y === 0.13));
    assert.ok(
      win ? bounces[0].position!.z < -11.885 : bounces[0].position!.z > 11.885,
    );
    assert.equal(points.length, 1);
    assert.ok(points[0].activeMs > bounces[1].activeMs);
    assert.equal(points[0].side, win ? "YOU" : "COM");
    assert.equal(g.phase, "between");
    assert.equal(g.ball.y, 0.13);
    assert.deepEqual(g.ball, missBall(miss, miss.durationMs));
  });

test("miss playback freezes on pause, ignores dead-ball swings and keeps a decided point when manually stopped", () => {
  const { game: g, now } = setup();
  g.tick(now + 20);
  const ball = g.ball,
    activeMs = g.activeMs,
    swings = g.swingCount;
  assert.equal(g.swing({ timestamp: 1, sequence: 5, impulseG: 2 }), null);
  assert.equal(g.swingCount, swings);
  g.pause("test");
  assert.deepEqual(g.tick(now + 5000), []);
  assert.deepEqual(g.ball, ball);
  assert.equal(g.activeMs, activeMs);
  const end = g.finish();
  assert.equal(end.filter((e) => e.type === "point").length, 1);
  assert.equal(g.com, 1);
  assert.equal(g.phase, "finished");
  assert.deepEqual(g.finish(), []);
  assert.equal(g.com, 1);
});

test("pausing a countdown or between-point hold does not move the ball to an old flight", () => {
  const g = new TennisGame();
  const start = g.ball;
  g.pause("test");
  assert.deepEqual(g.ball, start);
  const run = setup();
  while (run.game.phase === "miss") run.game.tick((run.now += 20));
  const resting = run.game.ball;
  run.game.pause("test");
  run.game.tick(run.now + 3000);
  assert.deepEqual(run.game.ball, resting);
});
