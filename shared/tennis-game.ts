import type { Frame, Source, Vec3 } from "./types.js";
import { createMiss, missBall, type TennisMiss } from "./tennis-miss.js";
import {
  spatialProtocol,
  readSpatialProtocol,
  spatialTarget,
  zoneX,
  type SpatialProtocol,
  type TennisFlight,
  type Zone,
} from "./tennis-spatial.js";
export type TennisOptions = {
  difficulty: "easy" | "normal" | "hard";
  spatial?: boolean;
  recordRally?: boolean;
  seed?: number;
};
export type TennisSettings = Readonly<
  TennisOptions & {
    version: 1;
    flightMs: number;
    earlyMs: number;
    lateMs: number;
    opponentReturns: number;
    swingThreshold: number;
    swingCooldownMs: number;
    spatialProtocol?: SpatialProtocol;
  }
>;
export function tennisSettings(
  options: TennisOptions = { difficulty: "easy" },
): TennisSettings {
  const i = ["easy", "normal", "hard"].indexOf(options.difficulty);
  if (i < 0) throw new Error("テニスの難易度が不正です");
  return Object.freeze({
    version: 1,
    difficulty: options.difficulty,
    flightMs: [1900, 1600, 1300][i],
    earlyMs: [380, 280, 200][i],
    lateMs: [230, 180, 140][i],
    opponentReturns: [2, 3, 4][i],
    swingThreshold: 0.65,
    swingCooldownMs: 450,
    ...(options.spatial || options.recordRally
      ? {
          spatialProtocol: spatialProtocol(options.seed ?? 1, !options.spatial),
        }
      : {}),
  });
}
export function readTennisSettings(value: unknown): TennisSettings {
  if (!value || typeof value !== "object")
    throw new Error("テニスの設定が不正です");
  const input = value as Record<string, unknown>,
    s = tennisSettings({
      difficulty: input.difficulty as TennisOptions["difficulty"],
      spatial:
        input.spatialProtocol !== undefined &&
        readSpatialProtocol(input.spatialProtocol).mode !== "rally",
      recordRally:
        input.spatialProtocol !== undefined &&
        readSpatialProtocol(input.spatialProtocol).mode === "rally",
      seed:
        input.spatialProtocol === undefined
          ? undefined
          : readSpatialProtocol(input.spatialProtocol).seed,
    });
  for (const k of Object.keys(s) as (keyof TennisSettings)[])
    if (
      input[k] !== undefined &&
      k !== "spatialProtocol" &&
      JSON.stringify(input[k]) !== JSON.stringify(s[k])
    )
      throw new Error("テニスの設定値が一致しません");
  return s;
}
export function tennisAcceleration(f: Frame): Vec3 | null {
  const a = f.acceleration;
  if (
    f.dataSource === "REPLAY" ||
    f.deviceType !== "wii_remote" ||
    !f.connection.connected ||
    f.quality.stale ||
    !a.valid ||
    a.x === null ||
    a.y === null ||
    a.z === null ||
    ![a.x, a.y, a.z].every(Number.isFinite) ||
    Math.hypot(a.x, a.y, a.z) > 8
  )
    return null;
  return { x: a.x, y: a.y, z: a.z };
}
export type Swing = { timestamp: number; sequence: number; impulseG: number };
export class SwingDetector {
  ready = false;
  private gravity: Vec3 | null = null;
  private at = -Infinity;
  private sequence = -1;
  private stableMs = 0;
  private quietMs = 0;
  private armed = false;
  private firedAt = -Infinity;
  reset() {
    this.ready = false;
    this.gravity = null;
    this.at = -Infinity;
    this.sequence = -1;
    this.stableMs = 0;
    this.quietMs = 0;
    this.armed = false;
  }
  receive(f: Frame, now: number): Swing | null {
    const a = tennisAcceleration(f);
    if (!a) {
      this.armed = false;
      this.quietMs = 0;
      return null;
    }
    if (f.sequence <= this.sequence) return null;
    const gap = now - this.at;
    if (gap > 500) this.reset();
    const dt = this.at === -Infinity ? 0 : Math.min(50, now - this.at);
    this.at = now;
    this.sequence = f.sequence;
    if (!this.gravity) this.gravity = { ...a };
    const delta = Math.hypot(
        a.x - this.gravity.x,
        a.y - this.gravity.y,
        a.z - this.gravity.z,
      ),
      norm = Math.hypot(a.x, a.y, a.z);
    const k = 1 - Math.exp(-dt / (this.ready ? 350 : 100));
    this.gravity = {
      x: this.gravity.x + (a.x - this.gravity.x) * k,
      y: this.gravity.y + (a.y - this.gravity.y) * k,
      z: this.gravity.z + (a.z - this.gravity.z) * k,
    };
    if (!this.ready) {
      this.stableMs =
        norm > 0.75 && norm < 1.25 && delta < 0.12 ? this.stableMs + dt : 0;
      if (this.stableMs >= 300) {
        this.ready = true;
        this.armed = true;
      }
      return null;
    }
    this.quietMs =
      delta < 0.25 && norm > 0.75 && norm < 1.25 ? this.quietMs + dt : 0;
    if (this.quietMs >= 100) this.armed = true;
    if (this.armed && delta >= 0.65 && now - this.firedAt >= 450) {
      this.armed = false;
      this.firedAt = now;
      this.quietMs = 0;
      return { timestamp: f.timestamp, sequence: f.sequence, impulseG: delta };
    }
    return null;
  }
}
export type TennisEvent = {
  type:
    | "hit"
    | "contact"
    | "air"
    | "point"
    | "opponent_hit"
    | "complete"
    | "flight_start"
    | "flight_end"
    | "prediction_prompt"
    | "prediction_answer"
    | "miss_start"
    | "bounce";
  activeMs: number;
  side?: "YOU" | "COM";
  timingMs?: number;
  power?: number;
  sequence?: number;
  position?: Vec3;
  trialIndex?: number;
  receiver?: "player" | "opponent";
};
export function tennisTiming(
  timingMs: number | null | undefined,
  hit: boolean,
) {
  if (timingMs == null)
    return { kind: "air", label: "空振り", detail: "ボールを待とう" };
  if (!hit)
    return timingMs < 0
      ? { kind: "early", label: "早すぎる", detail: "もう少し引きつけよう" }
      : { kind: "late", label: "遅すぎる", detail: "少し早く振ろう" };
  if (timingMs < -90)
    return { kind: "early", label: "早め！", detail: "返球成功" };
  if (timingMs > 90)
    return { kind: "late", label: "遅め！", detail: "返球成功" };
  return { kind: "perfect", label: "ぴったり！", detail: "返球成功" };
}
export type TennisShot = Swing & {
  activeMs: number;
  hit: boolean;
  timingMs: number | null;
  power: number;
};
export function tennisScore(you: number, com: number): [string, string] {
  if (you >= 3 && com >= 3)
    return you === com ? ["40", "40"] : you > com ? ["AD", "40"] : ["40", "AD"];
  return [
    String([0, 15, 30, 40][Math.min(3, you)]),
    String([0, 15, 30, 40][Math.min(3, com)]),
  ];
}
type Phase =
  | "countdown"
  | "incoming"
  | "outgoing"
  | "miss"
  | "between"
  | "paused"
  | "predicting"
  | "finished";
export class TennisGame {
  readonly settings: TennisSettings;
  phase: Phase = "countdown";
  pauseReason = "";
  activeMs = 0;
  phaseMs = 0;
  you = 0;
  com = 0;
  winner: "YOU" | "COM" | null = null;
  rally = 0;
  bestRally = 0;
  hitCount = 0;
  swingCount = 0;
  playerX = 0;
  opponentX = 0;
  playerSwingAt = -Infinity;
  opponentSwingAt = -Infinity;
  shots: TennisShot[] = [];
  droppedShots = 0;
  currentFlight: TennisFlight | null = null;
  flightCount = 0;
  miss: TennisMiss | null = null;
  private predictionAt = 0;
  private pausedAt = 0;
  private previous: Phase = "countdown";
  private lastTick: number;
  private returns = 0;
  private points = 0;
  private from: Vec3 = { x: 0, y: 1.2, z: -10 };
  private to: Vec3 = { x: 0, y: 1.8, z: 12.2 };
  private bufferedShot: {
    timing: number;
    power: number;
    sequence: number;
  } | null = null;
  private contactEvent: TennisEvent | null = null;
  private outgoingMs = 1400;
  private sharp = false;
  constructor(options: TennisOptions = { difficulty: "easy" }, now = 0) {
    this.settings = tennisSettings(options);
    this.lastTick = now;
  }
  get timeToHit() {
    return this.settings.flightMs - this.phaseMs;
  }
  get canHit() {
    return (
      this.phase === "incoming" &&
      this.bufferedShot === null &&
      this.timeToHit <= this.settings.earlyMs &&
      this.timeToHit >= -this.settings.lateMs
    );
  }
  get awaitingContact() {
    return this.bufferedShot !== null;
  }
  get concealPredictionCues() {
    return (
      !!this.currentFlight?.probe &&
      this.currentFlight.prediction === "pending" &&
      this.currentFlight.result === "in_progress"
    );
  }
  get ball(): Vec3 {
    const phase = this.phase === "paused" ? this.previous : this.phase;
    if (this.miss && ["miss", "between", "finished"].includes(phase))
      return missBall(this.miss, this.activeMs - this.miss.startedMs);
    if (phase === "between" || phase === "finished" || phase === "countdown")
      return { x: 0, y: 1.2, z: -10 };
    const incoming = phase === "incoming" || phase === "predicting";
    const t =
      this.phaseMs / (incoming ? this.settings.flightMs : this.outgoingMs);
    if (t > 1)
      return {
        x: this.to.x,
        y: Math.max(0.12, this.to.y - (t - 1) * 4),
        z: this.to.z + (incoming ? 1 : -1) * (t - 1) * 8,
      };
    const q = Math.max(0, t),
      bounce = 0.62;
    const y =
      q <= bounce
        ? this.from.y * (1 - q / bounce) +
          0.13 * (q / bounce) +
          2.3 * 4 * (q / bounce) * (1 - q / bounce)
        : 0.13 * (1 - (q - bounce) / (1 - bounce)) +
          this.to.y * ((q - bounce) / (1 - bounce)) +
          0.25 *
            4 *
            ((q - bounce) / (1 - bounce)) *
            (1 - (q - bounce) / (1 - bounce));
    return {
      x: this.from.x + (this.to.x - this.from.x) * q,
      y,
      z: this.from.z + (this.to.z - this.from.z) * q,
    };
  }
  get ballOpacity() {
    const phase = this.phase === "paused" ? this.previous : this.phase;
    return phase === "between" && this.miss
      ? Math.max(0, Math.min(1, (850 - this.phaseMs) / 450))
      : 1;
  }
  private startMiss(scorer: "YOU" | "COM"): TennisEvent[] {
    const position = this.ball;
    this.miss = createMiss(
      position,
      scorer,
      this.activeMs,
      (this.to.x - this.from.x) /
        ((this.phase === "incoming"
          ? this.settings.flightMs
          : this.outgoingMs) /
          1000),
    );
    this.phase = "miss";
    this.phaseMs = 0;
    this.bufferedShot = null;
    return [
      {
        type: "miss_start",
        activeMs: this.activeMs,
        position,
        receiver: this.miss.receiver,
      },
    ];
  }
  private incoming() {
    this.miss = null;
    this.phase = "incoming";
    this.phaseMs = 0;
    this.bufferedShot = null;
    if (this.settings.spatialProtocol) this.opponentX = 0;
    this.from = { x: this.opponentX, y: 1.8, z: -10 };
    this.to = {
      x: Math.sin((this.points + this.rally) * 1.7) * 3.2,
      y: 1.8,
      z: 12.2,
    };
    if (this.settings.spatialProtocol) {
      this.flightCount++;
      const plan = spatialTarget(
        this.flightCount,
        this.settings.spatialProtocol.seed,
        this.settings.spatialProtocol.mode === "rally",
      );
      this.to.x = zoneX(plan.zone);
      if (plan.probe) this.playerX = 0;
      this.currentFlight = {
        index: this.flightCount,
        ...plan,
        startedMs: this.activeMs,
        endedMs: null,
        from: { ...this.from },
        to: { ...this.to },
        landing: { x: this.to.x * 0.62, y: 0.13, z: 3.764 },
        flightMs: this.settings.flightMs,
        prediction: plan.probe ? "pending" : "not_requested",
        answer: null,
        responseMs: null,
        promptMs: null,
        answerSequence: null,
        result: "in_progress",
        exclusions: [],
      };
      return [
        {
          type: "flight_start",
          activeMs: this.activeMs,
          trialIndex: this.flightCount,
        },
      ] satisfies TennisEvent[];
    }
    return [];
  }
  private endFlight(result: TennisFlight["result"]): TennisEvent[] {
    if (!this.currentFlight || this.currentFlight.result !== "in_progress")
      return [];
    this.currentFlight.result = result;
    this.currentFlight.endedMs = this.activeMs;
    if (this.currentFlight.prediction === "pending")
      this.currentFlight.prediction = "interrupted";
    return [
      {
        type: "flight_end",
        activeMs: this.activeMs,
        trialIndex: this.currentFlight.index,
      },
    ];
  }
  excludeFlight(reason: string) {
    const f = this.currentFlight;
    if (
      f?.result === "in_progress" &&
      !f.exclusions.includes(reason) &&
      f.exclusions.length < 12
    )
      f.exclusions.push(reason);
  }
  answerPrediction(
    answer: Zone | null,
    now: number,
    sequence: number | null = null,
    method: "screen" | "keyboard" | "wii_dpad" = sequence === null
      ? "screen"
      : "wii_dpad",
  ): TennisEvent[] {
    if (
      this.phase !== "predicting" ||
      !this.currentFlight ||
      this.currentFlight.prediction !== "pending"
    )
      return [];
    const ms = Math.max(0, now - this.predictionAt);
    const timeout =
      answer === null || ms >= this.settings.spatialProtocol!.responseLimitMs;
    Object.assign(this.currentFlight, {
      prediction: timeout ? "timeout" : "answered",
      answer: timeout ? null : answer,
      responseMs: timeout ? null : Math.round(ms),
      answerSequence: timeout ? null : sequence,
      answerMethod: timeout ? null : method,
    });
    this.phase = "incoming";
    this.lastTick = now;
    return [
      {
        type: "prediction_answer",
        activeMs: this.activeMs,
        trialIndex: this.currentFlight.index,
        sequence: sequence ?? undefined,
      },
    ];
  }
  private point(side: "YOU" | "COM"): TennisEvent[] {
    if (side === "YOU") this.you++;
    else this.com++;
    this.points++;
    this.bestRally = Math.max(this.bestRally, this.rally);
    const events: TennisEvent[] = [
      { type: "point", activeMs: this.activeMs, side },
    ];
    if (
      Math.max(this.you, this.com) >= 4 &&
      Math.abs(this.you - this.com) >= 2
    ) {
      this.winner = side;
      this.phase = "finished";
      events.push({ type: "complete", activeMs: this.activeMs, side });
    } else {
      this.phase = "between";
      this.phaseMs = 0;
      this.rally = 0;
      this.returns = 0;
    }
    return events;
  }
  tick(now: number): TennisEvent[] {
    const dt = Math.min(50, Math.max(0, now - this.lastTick));
    this.lastTick = now;
    if (this.phase === "paused" || this.phase === "finished") return [];
    const events: TennisEvent[] = [];
    if (this.contactEvent) {
      events.push(this.contactEvent);
      this.contactEvent = null;
      events.push(...this.endFlight("hit"));
    }
    this.activeMs += dt;
    if (this.phase === "predicting") {
      if (
        now - this.predictionAt >=
        this.settings.spatialProtocol!.responseLimitMs
      )
        return this.answerPrediction(null, now);
      return events;
    }
    this.phaseMs += dt;
    if (this.phase === "miss" && this.miss) {
      const miss = this.miss;
      for (const [time, power] of [
        [miss.firstBounceMs, 0.7],
        [miss.secondBounceMs, 0.28],
      ]) {
        if (this.phaseMs - dt < time && this.phaseMs >= time)
          events.push({
            type: "bounce",
            activeMs: miss.startedMs + time,
            position: missBall(miss, time),
            power,
            receiver: miss.receiver,
          });
      }
      if (this.phaseMs >= miss.durationMs)
        events.push(...this.point(miss.scorer));
      return events;
    }
    if (this.phase === "incoming" && !this.concealPredictionCues)
      this.playerX += (this.to.x - this.playerX) * (1 - Math.exp(-dt / 180));
    if (this.phase === "outgoing")
      this.opponentX +=
        (this.to.x - this.opponentX) * (1 - Math.exp(-dt / 260));
    if (
      (this.phase === "countdown" && this.phaseMs >= 1200) ||
      (this.phase === "between" && this.phaseMs >= 1400)
    ) {
      return [...events, ...this.incoming()];
    }
    if (
      this.phase === "incoming" &&
      this.concealPredictionCues &&
      this.phaseMs >=
        this.settings.flightMs * this.settings.spatialProtocol!.freezeFraction
    ) {
      this.phaseMs =
        this.settings.flightMs * this.settings.spatialProtocol!.freezeFraction;
      this.phase = "predicting";
      this.predictionAt = now;
      this.currentFlight!.promptMs = this.activeMs;
      return [
        {
          type: "prediction_prompt",
          activeMs: this.activeMs,
          trialIndex: this.currentFlight!.index,
        },
      ];
    }
    if (
      this.phase === "incoming" &&
      this.bufferedShot &&
      this.phaseMs >= this.settings.flightMs
    ) {
      const shot = this.bufferedShot;
      this.returnBall(shot.timing, shot.power, shot.sequence);
      events.push(this.contactEvent!);
      this.contactEvent = null;
      return [...events, ...this.endFlight("hit")];
    }
    if (
      this.phase === "incoming" &&
      this.phaseMs > this.settings.flightMs + this.settings.lateMs + 120
    )
      return [...events, ...this.endFlight("missed"), ...this.startMiss("COM")];
    if (this.phase === "outgoing" && this.phaseMs >= this.outgoingMs) {
      if (
        this.returns >= this.settings.opponentReturns &&
        (this.sharp || this.returns >= this.settings.opponentReturns + 2)
      )
        return [...events, ...this.startMiss("YOU")];
      this.rally++;
      this.bestRally = Math.max(this.bestRally, this.rally);
      this.opponentSwingAt = this.activeMs;
      const starts = this.incoming();
      return [
        ...events,
        {
          type: "opponent_hit",
          activeMs: this.activeMs,
          position: { ...this.from },
        },
        ...starts,
      ];
    }
    return events;
  }
  swing(s: Swing): TennisEvent | null {
    if (
      this.phase === "paused" ||
      this.phase === "finished" ||
      this.phase === "miss" ||
      this.phase === "predicting" ||
      this.concealPredictionCues
    )
      return null;
    const hit = this.canHit,
      timing =
        this.phase === "incoming"
          ? this.phaseMs - this.settings.flightMs
          : null,
      power = Math.max(0.15, Math.min(1, (s.impulseG - 0.5) / 1.5));
    this.swingCount++;
    this.shots.push({
      ...s,
      activeMs: Math.round(this.activeMs),
      hit,
      timingMs: timing,
      power,
    });
    if (this.shots.length > 5000) {
      this.shots.shift();
      this.droppedShots++;
    }
    if (!hit) {
      this.playerSwingAt = this.activeMs;
      return {
        type: "air",
        activeMs: this.activeMs,
        sequence: s.sequence,
        timingMs: timing ?? undefined,
        power,
      };
    }
    this.hitCount++;
    this.rally++;
    this.returns++;
    this.bestRally = Math.max(this.bestRally, this.rally);
    if ((timing ?? 0) < 0)
      this.bufferedShot = { timing: timing!, power, sequence: s.sequence };
    else this.returnBall(timing ?? 0, power, s.sequence);
    return {
      type: "hit",
      activeMs: this.activeMs,
      sequence: s.sequence,
      timingMs: timing ?? 0,
      power,
    };
  }
  private returnBall(timing: number, power: number, sequence: number) {
    this.from = { ...this.ball };
    this.contactEvent = {
      type: "contact",
      activeMs: this.activeMs,
      timingMs: timing,
      power,
      sequence,
      position: { ...this.from },
    };
    this.to = {
      x: Math.max(
        -3.6,
        Math.min(3.6, ((timing ?? 0) / this.settings.earlyMs) * 4),
      ),
      y: 1.8,
      z: -10,
    };
    this.sharp = Math.abs(timing ?? 0) < 120 || Math.abs(this.to.x) > 2.3;
    this.outgoingMs = 1700 - power * 400;
    this.playerSwingAt = this.activeMs;
    this.bufferedShot = null;
    this.phase = "outgoing";
    this.phaseMs = 0;
  }
  pause(reason: string, now = this.lastTick) {
    if (this.phase === "paused" || this.phase === "finished") return;
    this.contactEvent = null;
    this.pausedAt = now;
    if (this.concealPredictionCues) this.excludeFlight("paused_before_answer");
    this.previous = this.phase;
    this.phase = "paused";
    this.pauseReason = reason;
  }
  resume(now: number) {
    if (this.phase !== "paused") return;
    this.phase = this.previous;
    if (this.phase === "predicting")
      this.predictionAt += Math.max(0, now - this.pausedAt);
    this.lastTick = now;
    this.pauseReason = "";
  }
  finish(): TennisEvent[] {
    const events = this.endFlight("interrupted");
    // A manual stop may skip the animation, but must retain an already decided point.
    if (
      this.miss &&
      (this.phase === "miss" ||
        (this.phase === "paused" && this.previous === "miss"))
    )
      events.push(...this.point(this.miss.scorer));
    this.phase = "finished";
    return events;
  }
}
export type TennisResult = {
  game: "swing-tennis";
  version: 1;
  sessionId: string;
  dataSource: "LIVE" | "SIMULATION";
  deviceId: string;
  startedAt: string;
  endedAt: string;
  settings: TennisSettings;
  activeMs: number;
  you: number;
  com: number;
  winner: "YOU" | "COM" | null;
  hitCount: number;
  swingCount: number;
  bestRally: number;
  shots: TennisShot[];
  droppedShots: number;
  reason: "completed" | "manual" | "recording_ended";
  motionRecordingSaved: boolean;
  eventLogError: string | null;
  observationTrialCount?: number;
};
export function tennisSummary(
  value: unknown,
  id: string | null,
  source: Source,
  conditions: string,
) {
  const r = value as Partial<TennisResult> | null;
  if (
    !r ||
    r.game !== "swing-tennis" ||
    r.version !== 1 ||
    !id ||
    r.sessionId !== id ||
    source === "REPLAY" ||
    r.dataSource !== source
  )
    throw new Error("テニスの結果が不正です");
  const settings = readTennisSettings(r.settings);
  if (
    JSON.stringify(settings) !==
    JSON.stringify(readTennisSettings(JSON.parse(conditions)))
  )
    throw new Error("テニスの開始・終了設定が一致しません");
  const count = (n: unknown) =>
    typeof n === "number" && Number.isSafeInteger(n) && n >= 0 && n <= 1e6;
  if (
    typeof r.deviceId !== "string" ||
    r.deviceId.length > 1000 ||
    typeof r.startedAt !== "string" ||
    typeof r.endedAt !== "string" ||
    !Number.isFinite(Date.parse(r.startedAt)) ||
    !Number.isFinite(Date.parse(r.endedAt)) ||
    Date.parse(r.endedAt) < Date.parse(r.startedAt) ||
    typeof r.activeMs !== "number" ||
    !Number.isFinite(r.activeMs) ||
    r.activeMs < 0 ||
    r.activeMs > 7 * 86400000 ||
    ![
      r.you,
      r.com,
      r.hitCount,
      r.swingCount,
      r.bestRally,
      r.droppedShots,
    ].every(count) ||
    r.hitCount! > r.swingCount! ||
    !["completed", "manual", "recording_ended"].includes(r.reason ?? "")
  )
    throw new Error("テニスの集計が不正です");
  if (
    settings.spatialProtocol &&
    (!count(r.observationTrialCount) || r.observationTrialCount! > 500)
  )
    throw new Error("配球記録の件数が不正です");
  if (
    !["YOU", "COM", null].includes(r.winner ?? null) ||
    r.bestRally! > r.hitCount! * 2 ||
    r.you! > r.hitCount!
  )
    throw new Error("得点とスイングの集計が一致しません");
  if (
    r.reason === "completed" &&
    !(
      Math.max(r.you!, r.com!) >= 4 &&
      Math.abs(r.you! - r.com!) >= 2 &&
      r.winner === (r.you! > r.com! ? "YOU" : "COM")
    )
  )
    throw new Error("試合の完了条件が一致しません");
  return {
    game: r.game,
    version: 1,
    sessionId: id,
    dataSource: source,
    deviceId: r.deviceId,
    startedAt: r.startedAt,
    endedAt: r.endedAt,
    settings,
    activeMs: r.activeMs,
    you: r.you,
    com: r.com,
    winner: r.winner ?? null,
    hitCount: r.hitCount,
    swingCount: r.swingCount,
    bestRally: r.bestRally,
    droppedShots: r.droppedShots,
    reason: r.reason,
    eventLogError:
      typeof r.eventLogError === "string"
        ? r.eventLogError.slice(0, 500)
        : null,
    clientReported: true,
    ...(settings.spatialProtocol
      ? { observationTrialCount: r.observationTrialCount }
      : {}),
  };
}
export function tennisResultCSV(r: TennisResult) {
  const q = (v: unknown) => `"${String(v ?? "").replaceAll('"', '""')}"`;
  const rows: unknown[][] = [
    [
      "session_id",
      "data_source",
      "record_type",
      "timestamp_ms",
      "sensor_sequence",
      "active_ms",
      "impulse_g",
      "hit",
      "timing_ms",
      "power",
      "you",
      "com",
      "best_rally",
      "difficulty",
      "reason",
      "motion_recording_saved",
      "event_log_error",
    ],
    [
      r.sessionId,
      r.dataSource,
      "summary",
      Date.parse(r.endedAt),
      "",
      r.activeMs,
      "",
      "",
      "",
      "",
      r.you,
      r.com,
      r.bestRally,
      r.settings.difficulty,
      r.reason,
      r.motionRecordingSaved,
      r.eventLogError,
    ],
  ];
  for (const s of r.shots)
    rows.push([
      r.sessionId,
      r.dataSource,
      "swing",
      s.timestamp,
      s.sequence,
      s.activeMs,
      s.impulseG,
      s.hit,
      s.timingMs,
      s.power,
      "",
      "",
      "",
      r.settings.difficulty,
      "",
      "",
      "",
    ]);
  return (
    "\uFEFF" + rows.map((row) => row.map(q).join(",")).join("\r\n") + "\r\n"
  );
}
