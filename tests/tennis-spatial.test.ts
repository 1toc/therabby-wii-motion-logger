import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Hub } from "../hub/core.js";
import {
  recordedAdvice,
  recordedGraphics,
  recordedPresentation,
} from "../shared/tennis-presentation.js";
import {
  TennisGame,
  tennisSettings,
  readTennisSettings,
} from "../shared/tennis-game.js";
import {
  ZONES,
  spatialProtocol,
  spatialTarget,
  zoneX,
  readTennisObservation,
  defaultTennisContext,
  spatialStats,
  observationCSV,
  screenCSV,
  type TennisObservation,
  type TennisAssessment,
} from "../shared/tennis-spatial.js";

export function observation(index: number, seed = 123): TennisObservation {
  const plan = spatialTarget(index, seed),
    x = zoneX(plan.zone),
    start = index * 2500,
    date = new Date().toISOString();
  return {
    flight: {
      index,
      ...plan,
      startedMs: start,
      endedMs: start + 2400,
      from: { x: 0, y: 1.8, z: -10 },
      to: { x, y: 1.8, z: 12.2 },
      landing: { x: x * 0.62, y: 0.13, z: 3.764 },
      flightMs: 1900,
      prediction: plan.probe ? "answered" : "not_requested",
      answer: plan.probe ? plan.zone : null,
      responseMs: plan.probe ? 500 : null,
      promptMs: plan.probe ? start + 855 : null,
      answerSequence: plan.probe ? 0 : null,
      result: "hit",
      exclusions: [],
    },
    startedAt: date,
    promptAt: plan.probe ? date : null,
    answerAt: plan.probe ? date : null,
    samples: [
      {
        activeMs: start,
        epochMs: Date.now(),
        sequence: 0,
        sensorTimestamp: Date.now(),
        phase: "incoming",
        x: 0.5,
        y: 0.3,
        wx: 0,
        wy: 1.8,
        wz: -10,
        width: 1280,
        height: 800,
        ballVisible: true,
        playerCues: !plan.probe,
        timingCues: false,
      },
    ],
    droppedSamples: 0,
    swings: [
      {
        sequence: 0,
        timestamp: Date.now(),
        timingMs: -40,
        impulseG: 1.3,
        hit: true,
      },
    ],
    invalidFrames: 0,
    receivedFrames: 20,
    pauses: 0,
  };
}

test("graphics provenance accepts legacy samples, validates new modes and distinguishes mixed flights", () => {
  const t = observation(1);
  assert.equal(recordedGraphics(t.samples), "modern");
  assert.equal(recordedGraphics([]), "unknown");
  t.samples[0].graphics = "retro";
  const saved = readTennisObservation(t, spatialProtocol(123), 1900);
  assert.equal(saved.samples[0].graphics, "retro");
  assert.equal(recordedGraphics(saved.samples), "retro");
  t.samples.push({ ...t.samples[0], graphics: "modern" });
  assert.equal(recordedGraphics(t.samples), "mixed");
  t.samples[0].graphics = "edited" as never;
  assert.throws(() => readTennisObservation(t, spatialProtocol(123), 1900));
});
test("advice provenance preserves older coached samples and rejects cues in advice-free samples", () => {
  const t = observation(1);
  assert.equal(recordedAdvice(t.samples), "on");
  assert.equal(recordedAdvice([]), "unknown");
  t.samples[0].advice = false;
  t.samples[0].timingCues = false;
  const saved = readTennisObservation(t, spatialProtocol(123), 1900);
  assert.equal(recordedAdvice(saved.samples), "off");
  assert.equal(saved.samples[0].advice, false);
  t.samples.push({ ...t.samples[0], advice: true });
  assert.equal(recordedAdvice(t.samples), "mixed");
  t.samples[0].timingCues = true;
  assert.throws(() => readTennisObservation(t, spatialProtocol(123), 1900));
  t.samples[0].timingCues = false;
  t.samples[0].advice = "off" as never;
  assert.throws(() => readTennisObservation(t, spatialProtocol(123), 1900));
});

test("presentation revisions preserve older recordings and reject unknown versions", () => {
  const t = observation(1);
  assert.equal(recordedPresentation(t.samples), "1");
  t.samples[0].presentationVersion = 2;
  const saved = readTennisObservation(t, spatialProtocol(123), 1900);
  assert.equal(recordedPresentation(saved.samples), "2");
  t.samples.push({ ...t.samples[0], presentationVersion: 1 });
  assert.equal(recordedPresentation(t.samples), "mixed");
  t.samples[0].presentationVersion = 99 as never;
  assert.throws(() => readTennisObservation(t, spatialProtocol(123), 1900));
});

test("seeded blocks balance exposure and prediction zones, preserve old settings, and reject edited protocols", () => {
  for (const seed of [0, 1, 123, 0xffffffff])
    for (let block = 0; block < 12; block++) {
      const rows = Array.from({ length: 9 }, (_, i) =>
        spatialTarget(block * 9 + i + 1, seed),
      );
      for (let i = 0; i < 3; i++)
        assert.deepEqual(
          rows
            .slice(i * 3, i * 3 + 3)
            .map((r) => r.zone)
            .sort(),
          [...ZONES].sort(),
        );
      assert.deepEqual(
        rows
          .filter((r) => r.probe)
          .map((r) => r.zone)
          .sort(),
        [...ZONES].sort(),
      );
    }
  assert.deepEqual(readTennisSettings(tennisSettings()), tennisSettings());
  const settings = tennisSettings({
    difficulty: "easy",
    spatial: true,
    seed: 123,
  });
  assert.deepEqual(readTennisSettings(settings), settings);
  assert.throws(() =>
    readTennisSettings({
      ...settings,
      spatialProtocol: { ...settings.spatialProtocol, freezeFraction: 0.8 },
    }),
  );
  assert.throws(() => spatialProtocol(NaN));
  assert.equal(Object.isFrozen(settings.spatialProtocol), true);
});
function thirdFlight() {
  const g = new TennisGame({ difficulty: "easy", spatial: true, seed: 123 });
  let now = 0;
  while (g.flightCount < 3) {
    g.tick((now += 20));
    if (g.canHit && g.timeToHit <= 160)
      g.swing({ timestamp: now, sequence: now, impulseG: 2 });
  }
  return { g, now };
}
test("recorded normal tennis never asks for a prediction and retains trial data for the sheet", () => {
  const g = new TennisGame({
    difficulty: "hard",
    recordRally: true,
    seed: 123,
  });
  assert.equal(g.settings.spatialProtocol?.mode, "rally");
  assert.deepEqual(readTennisSettings(g.settings), g.settings);
  let now = 0,
    ended = 0;
  while (g.phase !== "finished" && now < 300000) {
    const events = g.tick((now += 20));
    assert.equal(
      events.some((e) => e.type === "prediction_prompt"),
      false,
    );
    assert.notEqual(g.phase, "predicting");
    if (g.currentFlight) {
      assert.equal(g.currentFlight.probe, false);
      assert.equal(g.currentFlight.prediction, "not_requested");
    }
    ended += events.filter((e) => e.type === "flight_end").length;
    if (g.canHit && g.timeToHit <= 20)
      g.swing({ timestamp: now, sequence: now, impulseG: 2 });
  }
  assert.equal(g.phase, "finished");
  assert.equal(ended, g.flightCount);
  assert.ok(ended >= 9);
  const config = tennisSettings({
    difficulty: "easy",
    recordRally: true,
    seed: 123,
  });
  const t = observation(3);
  Object.assign(t.flight, {
    probe: false,
    prediction: "not_requested",
    answer: null,
    responseMs: null,
    promptMs: null,
    answerSequence: null,
  });
  t.promptAt = t.answerAt = null;
  assert.equal(
    readTennisObservation(t, config.spatialProtocol!, 1900).flight.probe,
    false,
  );
  assert.throws(() =>
    readTennisSettings({
      ...config,
      spatialProtocol: { ...config.spatialProtocol, probeEvery: 3 },
    }),
  );
});
test("prediction hides movement cues, freezes before bounce, locks one answer, excludes pauses and times out without scoring", () => {
  const setup = thirdFlight(),
    g = setup.g;
  let now = setup.now;
  assert.equal(g.concealPredictionCues, true);
  assert.equal(g.playerX, 0);
  const swings = g.swingCount;
  assert.equal(g.swing({ timestamp: 0, sequence: 0, impulseG: 2 }), null);
  while (g.phase !== "predicting") {
    g.tick((now += 20));
    assert.equal(g.playerX, 0);
  }
  assert.equal(g.phaseMs, 1900 * 0.45);
  const frozen = { ...g.ball };
  g.tick((now += 200));
  assert.deepEqual(g.ball, frozen);
  g.pause("receive gap", now);
  g.tick((now += 3000));
  g.resume(now);
  const answer = g.answerPrediction(g.currentFlight!.zone, now + 300, 77);
  assert.equal(answer[0].type, "prediction_answer");
  assert.equal(g.currentFlight!.responseMs, 500);
  assert.equal(g.currentFlight!.answerSequence, 77);
  assert.deepEqual(g.answerPrediction("right", now + 350), []);
  assert.equal(
    g.currentFlight!.exclusions.includes("paused_before_answer"),
    true,
  );
  assert.equal(g.swingCount, swings);
  assert.equal(g.concealPredictionCues, false);
  const timeout = thirdFlight();
  now = timeout.now;
  while (timeout.g.phase !== "predicting") timeout.g.tick((now += 20));
  const points = timeout.g.you + timeout.g.com;
  assert.equal(timeout.g.tick(now + 10001)[0].type, "prediction_answer");
  assert.equal(timeout.g.currentFlight!.prediction, "timeout");
  assert.equal(timeout.g.currentFlight!.answer, null);
  assert.equal(timeout.g.you + timeout.g.com, points);
});
test("Hub persists each trial with idempotent acknowledgements, validates plans/source/sequence and preserves records after shutdown", async () => {
  const dir = mkdtempSync(join(tmpdir(), "therabby-spatial-")),
    hub = new Hub(dir);
  try {
    await hub.command("mode", { mode: "SIMULATION" });
    await hub.command("connect");
    const config = tennisSettings({
      difficulty: "easy",
      spatial: true,
      seed: 123,
    });
    await hub.command("record.start", {
      conditions: JSON.stringify({
        game: "swing-tennis",
        ...config,
        context: defaultTennisContext(),
      }),
    });
    const id = hub.recorder.state.id!,
      file = join(dir, "recordings", `${id}-tennis.json`),
      t = observation(1);
    await assert.rejects(
      hub.command("tennis.trial", { sessionId: "other", observation: t }),
    );
    await assert.rejects(
      hub.command("tennis.trial", {
        sessionId: id,
        observation: {
          ...t,
          flight: {
            ...t.flight,
            zone: t.flight.zone === "left" ? "right" : "left",
          },
        },
      }),
    );
    await assert.rejects(
      hub.command("tennis.trial", {
        sessionId: id,
        observation: { ...t, samples: [{ ...t.samples[0], sequence: 9999 }] },
      }),
    );
    assert.deepEqual(
      await hub.command("tennis.trial", { sessionId: id, observation: t }),
      { trials: 1 },
    );
    assert.deepEqual(
      await hub.command("tennis.trial", { sessionId: id, observation: t }),
      { trials: 1 },
    );
    assert.equal(JSON.parse(readFileSync(file, "utf8")).trials.length, 1);
    await assert.rejects(
      hub.command("tennis.trial", {
        sessionId: id,
        observation: { ...t, swings: [] },
      }),
    );
    assert.throws(() =>
      readTennisObservation(
        {
          ...t,
          flight: { ...t.flight, landing: { x: undefined, y: 0.13, z: 3.764 } },
        },
        config.spatialProtocol!,
        1900,
      ),
    );
    await hub.command("record.stop", { sessionId: id });
    await hub.close();
    const a = JSON.parse(readFileSync(file, "utf8")) as TennisAssessment;
    assert.equal(a.state, "incomplete");
    assert.equal(a.dataSource, "SIMULATION");
    assert.equal(hub.tennis.list()[0].trials, 1);
    const completeId = "22222222-2222-4222-8222-222222222222";
    hub.tennis.begin(
      completeId,
      "SIMULATION",
      "simulation-01",
      JSON.stringify({
        game: "swing-tennis",
        ...config,
        context: defaultTennisContext(),
      }),
    );
    hub.tennis.append(completeId, t, "SIMULATION", 0);
    assert.throws(() => hub.tennis.finish(completeId, true, 2));
    hub.tennis.finish(completeId, true, 1);
    hub.tennis.finish(completeId, false);
    assert.equal(
      JSON.parse(
        readFileSync(
          join(dir, "recordings", `${completeId}-tennis.json`),
          "utf8",
        ),
      ).state,
      "complete",
    );
  } finally {
    await hub.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test("spatial summaries separate wrong answers, no-response, excluded trials and missing data; both CSVs keep provenance", () => {
  const trials = Array.from({ length: 9 }, (_, i) => observation(i + 1));
  trials[2].flight.prediction = "timeout";
  trials[2].flight.answer = null;
  trials[2].flight.responseMs = null;
  trials[5].flight.answer = ZONES.find((z) => z !== trials[5].flight.zone)!;
  trials[8].flight.exclusions = ["paused_before_answer"];
  const stats = spatialStats(trials);
  assert.equal(
    stats.reduce((n, s) => n + s.total, 0),
    2,
  );
  assert.equal(
    stats.reduce((n, s) => n + s.noResponse, 0),
    1,
  );
  assert.equal(
    stats.reduce((n, s) => n + s.answered, 0),
    1,
  );
  assert.equal(
    stats.reduce((n, s) => n + s.correct, 0),
    0,
  );
  assert.ok(stats.some((s) => s.total === 0 && s.medianMs === null));
  const a: TennisAssessment = {
    schemaVersion: 1,
    sessionId: "12345678-1234-4234-8234-123456789abc",
    dataSource: "SIMULATION",
    deviceId: "simulation-01",
    startedAt: new Date().toISOString(),
    endedAt: null,
    state: "recording",
    difficulty: "easy",
    protocol: spatialProtocol(123),
    context: { ...defaultTennisContext(), code: "=example" },
    trials,
    activeMs: 25000,
    clientReported: true,
  };
  trials[0].samples[0].graphics = "retro";
  trials[1].flight.exclusions.push("graphics_changed");
  const csv = observationCSV(a),
    screen = screenCSV(a);
  assert.ok(csv.includes('"\'=example"'));
  assert.ok(csv.includes('"SIMULATION"'));
  assert.ok(screen.includes("screen_x_normalized"));
  assert.ok(screen.includes(a.sessionId));
  assert.ok(csv.includes('"mixed"'));
  assert.ok(csv.includes('"retro"'));
  assert.ok(screen.includes('"retro"'));
});
