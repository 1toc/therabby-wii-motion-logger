import type { Vec3 } from "./types.js";
import {
  isTennisGraphics,
  recordedGraphics,
  recordedAdvice,
  recordedPresentation,
  type TennisGraphics,
} from "./tennis-presentation.js";

export const ZONES = ["left", "center", "right"] as const;
export type Zone = (typeof ZONES)[number];
export const zoneLabel = (z: Zone) =>
  ({ left: "左", center: "中央", right: "右" })[z];
export const exclusionLabel = (reason: string) =>
  (
    ({
      paused_before_answer: "回答前の休止・受信断",
      viewport_changed: "画面サイズの変更",
      ball_outside_view: "球が画面外",
      protocol_limit: "記録上限",
      graphics_changed: "グラフィックの切替",
      advice_changed: "アドバイスモードの切替",
    }) as Record<string, string>
  )[reason] ?? reason;
export function spatialProtocol(seed: number, rally = false) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)
    throw new Error("配球シードが不正です");
  return Object.freeze({
    version: 1 as const,
    seed,
    probeEvery: rally ? 0 : 3,
    ...(rally ? { mode: "rally" as const } : {}),
    freezeFraction: 0.45,
    responseLimitMs: 10000,
    sampleHz: 10,
    maxTrials: 500,
  });
}
export type SpatialProtocol = ReturnType<typeof spatialProtocol>;
export function readSpatialProtocol(value: unknown): SpatialProtocol {
  const v = value as SpatialProtocol;
  if (!v || typeof v !== "object") throw new Error("予測課題の条件が不正です");
  if (v.mode !== undefined && v.mode !== "rally")
    throw new Error("記録モードが不正です");
  const expected = spatialProtocol(v.seed, v.mode === "rally");
  for (const key of Object.keys(expected) as (keyof SpatialProtocol)[])
    if (v[key] !== expected[key])
      throw new Error("予測課題の固定条件が一致しません");
  return expected;
}
// Each 3-ball block contains all zones. Every ninth ball completes one probe
// for each zone. A persisted seed permits independent reconstruction.
export function spatialTarget(
  index: number,
  seed: number,
  rally = false,
): { zone: Zone; probe: boolean } {
  let state =
    (seed ^ Math.imul(Math.floor((index - 1) / 9) + 1, 0x9e3779b9)) >>> 0;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const shuffle = (a: Zone[]) => {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const probeZones = shuffle([...ZONES]);
  const block: Zone[] = [];
  for (const probeZone of probeZones)
    block.push(...shuffle(ZONES.filter((z) => z !== probeZone)), probeZone);
  return { zone: block[(index - 1) % 9], probe: !rally && index % 3 === 0 };
}
export const zoneX = (z: Zone) => ({ left: -3.2, center: 0, right: 3.2 })[z];
export type TennisFlight = {
  index: number;
  zone: Zone;
  probe: boolean;
  startedMs: number;
  endedMs: number | null;
  from: Vec3;
  to: Vec3;
  landing: Vec3;
  flightMs: number;
  prediction:
    | "not_requested"
    | "pending"
    | "answered"
    | "timeout"
    | "interrupted";
  answer: Zone | null;
  responseMs: number | null;
  promptMs: number | null;
  answerSequence: number | null;
  answerMethod?: "screen" | "keyboard" | "wii_dpad" | null;
  result: "in_progress" | "hit" | "missed" | "interrupted";
  exclusions: string[];
};
export type TennisContext = {
  code: string;
  hand: "left" | "right" | "unspecified";
  posture: "seated" | "standing" | "unspecified";
  assistance: "independent" | "supported" | "unspecified";
};
export const defaultTennisContext = (): TennisContext => ({
  code: "",
  hand: "unspecified",
  posture: "unspecified",
  assistance: "unspecified",
});
export function readTennisContext(value: unknown): TennisContext {
  const v = value as TennisContext;
  if (
    !v ||
    typeof v.code !== "string" ||
    v.code.length > 40 ||
    /[\u0000-\u001f]/.test(v.code) ||
    !["left", "right", "unspecified"].includes(v.hand) ||
    !["seated", "standing", "unspecified"].includes(v.posture) ||
    !["independent", "supported", "unspecified"].includes(v.assistance)
  )
    throw new Error("記録条件が不正です");
  return {
    code: v.code,
    hand: v.hand,
    posture: v.posture,
    assistance: v.assistance,
  };
}
export type ScreenSample = {
  presentationVersion?: 1 | 2;
  advice?: boolean;
  graphics?: TennisGraphics;
  activeMs: number;
  epochMs: number;
  sequence: number;
  sensorTimestamp: number;
  phase: string;
  x: number;
  y: number;
  wx: number;
  wy: number;
  wz: number;
  width: number;
  height: number;
  ballVisible: boolean;
  playerCues: boolean;
  timingCues: boolean;
};
export type TennisObservation = {
  flight: TennisFlight;
  startedAt: string;
  promptAt: string | null;
  answerAt: string | null;
  samples: ScreenSample[];
  droppedSamples: number;
  swings: {
    sequence: number;
    timestamp: number;
    timingMs: number;
    impulseG: number;
    hit: boolean;
  }[];
  invalidFrames: number;
  receivedFrames: number;
  pauses: number;
};
export type TennisAssessment = {
  schemaVersion: 1;
  sessionId: string;
  dataSource: "LIVE" | "SIMULATION";
  deviceId: string;
  startedAt: string;
  endedAt: string | null;
  state: "recording" | "complete" | "incomplete";
  difficulty: string;
  protocol: SpatialProtocol;
  context: TennisContext;
  trials: TennisObservation[];
  activeMs: number;
  clientReported: true;
};
export function readTennisObservation(
  value: unknown,
  protocol: SpatialProtocol,
  flightMs: number,
): TennisObservation {
  const v = value as TennisObservation,
    f = v?.flight;
  const finite = (n: unknown, lo = 0, hi = 7 * 86400000) =>
    typeof n === "number" && Number.isFinite(n) && n >= lo && n <= hi;
  const integer = (n: unknown, hi = 1e9) =>
    finite(n, 0, hi) && Number.isInteger(n);
  const date = (s: unknown) =>
    typeof s === "string" && Number.isFinite(Date.parse(s));
  if (!f || !integer(f.index, protocol.maxTrials) || f.index < 1)
    throw new Error("配球番号が不正です");
  const plan = spatialTarget(f.index, protocol.seed, protocol.mode === "rally"),
    x = zoneX(plan.zone);
  if (
    f.zone !== plan.zone ||
    f.probe !== plan.probe ||
    f.flightMs !== flightMs ||
    f.from?.x !== 0 ||
    f.from?.y !== 1.8 ||
    f.from?.z !== -10 ||
    f.to?.x !== x ||
    f.to?.y !== 1.8 ||
    f.to?.z !== 12.2 ||
    !finite(f.landing?.x, -10, 10) ||
    !finite(f.landing?.z, -30, 30) ||
    Math.abs(f.landing?.x - x * 0.62) > 1e-6 ||
    f.landing?.y !== 0.13 ||
    Math.abs(f.landing?.z - 3.764) > 1e-6 ||
    !finite(f.startedMs) ||
    !finite(f.endedMs) ||
    f.endedMs! < f.startedMs ||
    !["hit", "missed", "interrupted"].includes(f.result) ||
    !["not_requested", "answered", "timeout", "interrupted"].includes(
      f.prediction,
    ) ||
    (f.answer !== null && !ZONES.includes(f.answer)) ||
    (f.responseMs !== null &&
      !finite(f.responseMs, 0, protocol.responseLimitMs + 100)) ||
    (f.promptMs !== null && !finite(f.promptMs)) ||
    (f.answerSequence !== null && !integer(f.answerSequence)) ||
    (f.answerMethod !== undefined &&
      !["screen", "keyboard", "wii_dpad", null].includes(f.answerMethod)) ||
    !Array.isArray(f.exclusions) ||
    f.exclusions.length > 12 ||
    f.exclusions.some((e) => typeof e !== "string" || e.length > 80) ||
    !date(v.startedAt) ||
    (v.promptAt !== null && !date(v.promptAt)) ||
    (v.answerAt !== null && !date(v.answerAt)) ||
    !Array.isArray(v.samples) ||
    v.samples.length > 40 ||
    !integer(v.droppedSamples) ||
    !Array.isArray(v.swings) ||
    v.swings.length > 20 ||
    !integer(v.invalidFrames) ||
    !integer(v.receivedFrames) ||
    v.invalidFrames > v.receivedFrames ||
    !integer(v.pauses)
  )
    throw new Error("配球記録の形式が不正です");
  if (
    (!f.probe &&
      (f.prediction !== "not_requested" ||
        f.answer !== null ||
        f.promptMs !== null ||
        f.responseMs !== null)) ||
    (f.probe && f.prediction === "not_requested") ||
    (f.prediction === "answered" &&
      (f.answer === null ||
        f.responseMs === null ||
        f.promptMs === null ||
        !v.promptAt ||
        !v.answerAt)) ||
    (f.prediction !== "answered" &&
      (f.answer !== null || f.responseMs !== null))
  )
    throw new Error("予測回答と状態が一致しません");
  let previous = -Infinity;
  for (const s of v.samples) {
    if (
      !finite(s.activeMs) ||
      (s.presentationVersion !== undefined &&
        ![1, 2].includes(s.presentationVersion)) ||
      (s.graphics !== undefined && !isTennisGraphics(s.graphics)) ||
      (s.advice !== undefined && typeof s.advice !== "boolean") ||
      (s.advice === false && s.timingCues) ||
      s.activeMs < previous ||
      !finite(s.epochMs, 0, 1e14) ||
      !integer(s.sequence) ||
      !finite(s.sensorTimestamp, 0, 1e14) ||
      !["incoming", "predicting", "outgoing"].includes(s.phase) ||
      !finite(s.x, -2, 3) ||
      !finite(s.y, -2, 3) ||
      !finite(s.wx, -20, 20) ||
      !finite(s.wy, -20, 20) ||
      !finite(s.wz, -30, 30) ||
      !integer(s.width, 20000) ||
      s.width < 1 ||
      !integer(s.height, 20000) ||
      s.height < 1 ||
      ![s.ballVisible, s.playerCues, s.timingCues].every(
        (b) => typeof b === "boolean",
      )
    )
      throw new Error("画面位置の記録が不正です");
    previous = s.activeMs;
  }
  for (const s of v.swings)
    if (
      !integer(s.sequence) ||
      !finite(s.timestamp, 0, 1e14) ||
      !finite(s.timingMs, -10000, 10000) ||
      !finite(s.impulseG, 0, 20) ||
      typeof s.hit !== "boolean"
    )
      throw new Error("スイングの記録が不正です");
  // Clone validated task values; this remains a client-reported task record.
  return {
    flight: {
      ...f,
      from: { ...f.from },
      to: { ...f.to },
      landing: { ...f.landing },
      exclusions: [...f.exclusions],
    },
    startedAt: v.startedAt,
    promptAt: v.promptAt,
    answerAt: v.answerAt,
    samples: v.samples.map((s) => ({ ...s })),
    droppedSamples: v.droppedSamples,
    swings: v.swings.map((s) => ({ ...s })),
    invalidFrames: v.invalidFrames,
    receivedFrames: v.receivedFrames,
    pauses: v.pauses,
  };
}
export function spatialStats(trials: TennisObservation[]) {
  const valid = trials.filter(
    (t) =>
      t.flight.probe &&
      !t.flight.exclusions.length &&
      ["answered", "timeout"].includes(t.flight.prediction),
  );
  return ZONES.map((zone) => {
    const rows = valid.filter((t) => t.flight.zone === zone),
      answered = rows.filter((t) => t.flight.answer !== null);
    return {
      zone,
      total: rows.length,
      answered: answered.length,
      correct: answered.filter((t) => t.flight.answer === zone).length,
      noResponse: rows.filter((t) => t.flight.prediction === "timeout").length,
      medianMs: median(answered.map((t) => t.flight.responseMs!)),
      choices: ZONES.map(
        (z) => answered.filter((t) => t.flight.answer === z).length,
      ),
    };
  });
}
export function median(values: number[]) {
  if (!values.length) return null;
  const a = [...values].sort((x, y) => x - y),
    m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}
export function safeCSV(rows: unknown[][]) {
  const q = (v: unknown) => {
    let s = String(v ?? "");
    if (/^[=+@\-]/.test(s) && typeof v !== "number") s = "'" + s;
    return '"' + s.replaceAll('"', '""') + '"';
  };
  return "\uFEFF" + rows.map((r) => r.map(q).join(",")).join("\r\n") + "\r\n";
}
export function observationCSV(a: TennisAssessment) {
  return safeCSV([
    [
      "session_id",
      "data_source",
      "code",
      "used_hand",
      "posture",
      "assistance",
      "difficulty",
      "protocol_version",
      "seed",
      "trial",
      "zone",
      "probe",
      "prediction",
      "answer",
      "answer_method",
      "correct",
      "response_ms",
      "result",
      "first_swing_timing_ms",
      "first_swing_delta_g",
      "exclusions",
      "started_at",
      "prompt_at",
      "answer_at",
      "invalid_frames",
      "received_frames",
      "dropped_screen_samples",
      "graphics_mode",
      "advice_mode",
      "presentation_version",
    ],
    ...a.trials.map((t) => [
      a.sessionId,
      a.dataSource,
      a.context.code,
      a.context.hand,
      a.context.posture,
      a.context.assistance,
      a.difficulty,
      a.protocol.version,
      a.protocol.seed,
      t.flight.index,
      t.flight.zone,
      t.flight.probe,
      t.flight.prediction,
      t.flight.answer,
      t.flight.answerMethod,
      t.flight.answer === null ? null : t.flight.answer === t.flight.zone,
      t.flight.responseMs,
      t.flight.result,
      t.swings[0]?.timingMs,
      t.swings[0]?.impulseG,
      t.flight.exclusions.join(";"),
      t.startedAt,
      t.promptAt,
      t.answerAt,
      t.invalidFrames,
      t.receivedFrames,
      t.droppedSamples,
      t.flight.exclusions.includes("graphics_changed")
        ? "mixed"
        : recordedGraphics(t.samples),
      t.flight.exclusions.includes("advice_changed")
        ? "mixed"
        : recordedAdvice(t.samples),
      recordedPresentation(t.samples),
    ]),
  ]);
}
export function screenCSV(a: TennisAssessment) {
  return safeCSV([
    [
      "session_id",
      "data_source",
      "trial",
      "zone",
      "probe",
      "active_ms",
      "epoch_ms",
      "sensor_sequence",
      "sensor_timestamp",
      "phase",
      "screen_x_normalized",
      "screen_y_normalized",
      "world_x",
      "world_y",
      "world_z",
      "viewport_width",
      "viewport_height",
      "ball_visible",
      "player_cues",
      "timing_cues",
      "graphics_mode",
      "advice_mode",
      "presentation_version",
    ],
    ...a.trials.flatMap((t) =>
      t.samples.map((s) => [
        a.sessionId,
        a.dataSource,
        t.flight.index,
        t.flight.zone,
        t.flight.probe,
        s.activeMs,
        s.epochMs,
        s.sequence,
        s.sensorTimestamp,
        s.phase,
        s.x,
        s.y,
        s.wx,
        s.wy,
        s.wz,
        s.width,
        s.height,
        s.ballVisible,
        s.playerCues,
        s.timingCues,
        s.graphics ?? "modern",
        s.advice === false ? "off" : "on",
        s.presentationVersion ?? 1,
      ]),
    ),
  ]);
}
