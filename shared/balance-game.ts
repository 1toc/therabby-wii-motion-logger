import type { Frame, Source } from "./types.js";
import {
  mazeAngles as balanceAngles,
  MazeNeutralWindow as BalanceNeutralWindow,
  type Point,
} from "./maze-game.js";
export { balanceAngles, BalanceNeutralWindow };

export const BALANCE_START = Object.freeze({ x: 0.5, y: 0.5 });
export const BALANCE_LEVEL_LABELS = {
  easy: "やさしい",
  normal: "ふつう",
  hard: "むずかしい",
} as const;
export type BalanceOptions = Readonly<{
  difficulty: keyof typeof BALANCE_LEVEL_LABELS;
}>;
export const DEFAULT_BALANCE_OPTIONS: BalanceOptions = Object.freeze({
  difficulty: "easy",
});
export type Hole = Readonly<Point & { radius: number }>;
export type BalanceSettings = BalanceOptions &
  Readonly<{
    version: 1;
    durationMs: number;
    fullScaleDegrees: number;
    ballRadius: number;
    maxSpeed: number;
    deadbandDegrees: number;
    smoothingMs: number;
    freshnessMs: number;
    retryHoldMs: number;
    holes: readonly Hole[];
  }>;
export function createBalanceSettings(
  options: BalanceOptions = DEFAULT_BALANCE_OPTIONS,
): BalanceSettings {
  if (!Object.hasOwn(BALANCE_LEVEL_LABELS, options.difficulty))
    throw new Error("水平キープの難易度が不正です");
  const level = options.difficulty;
  const holes: Hole[] =
    level === "easy"
      ? [0.2, 0.8].flatMap((x) =>
          [0.2, 0.8].map((y) => Object.freeze({ x, y, radius: 0.055 })),
        )
      : Array.from({ length: level === "normal" ? 6 : 8 }, (_, i) => {
          const angle = (i * Math.PI * 2) / (level === "normal" ? 6 : 8),
            ring = level === "normal" ? 0.32 : 0.26;
          return Object.freeze({
            x: Math.round((0.5 + Math.cos(angle) * ring) * 1e6) / 1e6,
            y: Math.round((0.5 + Math.sin(angle) * ring) * 1e6) / 1e6,
            radius: level === "normal" ? 0.065 : 0.075,
          });
        });
  return Object.freeze({
    version: 1,
    difficulty: level,
    durationMs: 10000,
    fullScaleDegrees: level === "easy" ? 20 : level === "normal" ? 15 : 10,
    ballRadius: 0.023,
    maxSpeed: 0.26,
    deadbandDegrees: 0.75,
    smoothingMs: 100,
    freshnessMs: 500,
    retryHoldMs: 800,
    holes: Object.freeze(holes),
  });
}
export function readBalanceSettings(
  value: unknown = DEFAULT_BALANCE_OPTIONS,
): BalanceSettings {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("水平キープの設定が不正です");
  const input = value as Record<string, unknown>,
    settings = createBalanceSettings({
      difficulty: input.difficulty as BalanceOptions["difficulty"],
    });
  for (const key of Object.keys(settings) as (keyof BalanceSettings)[])
    if (
      input[key] !== undefined &&
      JSON.stringify(input[key]) !== JSON.stringify(settings[key])
    )
      throw new Error("水平キープの設定値が一致しません");
  return settings;
}
export type BalancePathPoint = Point & {
  timestamp: number;
  sequence: number;
  activeMs: number;
  tiltX: number;
  tiltY: number;
  keptMs: number;
  falls: number;
  recovering: boolean;
};
export type BalanceEvent = Point & {
  type: "fall" | "retry" | "complete" | "pause";
  sequence: number;
  activeMs: number;
  holeIndex?: number;
};
export type BalanceResult = {
  game: "balance-holes";
  version: 1;
  sessionId: string;
  dataSource: "LIVE" | "SIMULATION";
  deviceId: string;
  startedAt: string;
  endedAt: string;
  settings: BalanceSettings;
  neutral: Point;
  finalPosition: Point;
  activeMs: number;
  falls: number;
  keptMs: number;
  bestMs: number;
  reason: "completed" | "manual" | "recording_ended";
  path: BalancePathPoint[];
  droppedPathSamples: number;
  motionRecordingSaved: boolean;
  eventLogError: string | null;
};

/** A level controller holds still. Tilt moves the ball; no random drift or gyro integration. */
export class BalanceGame {
  phase: "playing" | "paused" | "finished" = "playing";
  pauseReason = "";
  inputReady = false;
  position: Point = { ...BALANCE_START };
  tilt: Point = { x: 0, y: 0 };
  falls = 0;
  keptMs = 0;
  bestMs = 0;
  recovering = false;
  retryMs = 0;
  path: BalancePathPoint[] = [];
  droppedPathSamples = 0;
  readonly settings: BalanceSettings;
  readonly neutral: Readonly<Point>;
  private runningSince: number;
  private accumulatedMs = 0;
  private receivedAt = -Infinity;
  private sequence = -1;
  private pathAt = -Infinity;
  constructor(
    readonly source: "LIVE" | "SIMULATION",
    readonly deviceId: string,
    neutral: Point,
    now: number,
    options: BalanceOptions = DEFAULT_BALANCE_OPTIONS,
  ) {
    this.settings = createBalanceSettings(options);
    this.neutral = Object.freeze({ ...neutral });
    this.runningSince = now;
  }
  elapsed(now: number) {
    return (
      this.accumulatedMs +
      (this.phase === "playing" ? Math.max(0, now - this.runningSince) : 0)
    );
  }
  eligible(f: Frame) {
    return (
      f.dataSource === this.source &&
      f.deviceId === this.deviceId &&
      balanceAngles(f) !== null
    );
  }
  private event(type: BalanceEvent["type"], now: number): BalanceEvent {
    return {
      type,
      sequence: this.sequence,
      activeMs: Math.round(this.elapsed(now)),
      ...this.position,
    };
  }
  private velocity(angle: number) {
    const s = this.settings;
    return (
      Math.sign(angle) *
      Math.min(
        1,
        Math.max(0, Math.abs(angle) - s.deadbandDegrees) /
          (s.fullScaleDegrees - s.deadbandDegrees),
      ) *
      s.maxSpeed
    );
  }
  receive(f: Frame, now: number): BalanceEvent[] {
    if (this.phase !== "playing") return [];
    if (
      f.dataSource !== this.source ||
      f.deviceId !== this.deviceId ||
      !f.connection.connected ||
      f.quality.stale
    ) {
      this.pause(now, "受信が変わりました。接続を確認して再開してください。");
      return [this.event("pause", now)];
    }
    const angles = balanceAngles(f);
    if (!angles) {
      this.inputReady = false;
      this.retryMs = 0;
      return [];
    }
    if (f.sequence <= this.sequence) return [];
    if (
      this.receivedAt !== -Infinity &&
      now - this.receivedAt > this.settings.freshnessMs
    ) {
      this.pause(
        this.receivedAt + this.settings.freshnessMs,
        "受信が途切れました。確認して再開してください。",
      );
      return [this.event("pause", now)];
    }
    const dt =
      !this.inputReady || this.receivedAt === -Infinity
        ? 0
        : Math.min(50, Math.max(0, now - this.receivedAt));
    this.receivedAt = now;
    this.sequence = f.sequence;
    this.inputReady = true;
    const raw = { x: angles.x - this.neutral.x, y: angles.y - this.neutral.y },
      events: BalanceEvent[] = [];
    if (this.recovering) {
      this.retryMs =
        Math.abs(raw.x) <= 2 && Math.abs(raw.y) <= 2 ? this.retryMs + dt : 0;
      if (this.retryMs >= this.settings.retryHoldMs) {
        this.position = { ...BALANCE_START };
        this.tilt = { x: 0, y: 0 };
        this.recovering = false;
        this.retryMs = 0;
        events.push(this.event("retry", now));
      }
    } else {
      const gain = 1 - Math.exp(-dt / this.settings.smoothingMs);
      this.tilt.x += (raw.x - this.tilt.x) * gain;
      this.tilt.y += (raw.y - this.tilt.y) * gain;
      const vx = this.velocity(this.tilt.x),
        vy = -this.velocity(this.tilt.y),
        r = this.settings.ballRadius;
      let remaining = dt / 1000;
      while (remaining > 0.000001) {
        const step = Math.min(0.01, remaining);
        remaining -= step;
        this.position = {
          x: Math.max(
            0.03 + r,
            Math.min(0.97 - r, this.position.x + vx * step),
          ),
          y: Math.max(
            0.03 + r,
            Math.min(0.97 - r, this.position.y + vy * step),
          ),
        };
        const holeIndex = this.settings.holes.findIndex(
          (h) =>
            Math.hypot(this.position.x - h.x, this.position.y - h.y) < h.radius,
        );
        if (holeIndex >= 0) {
          this.falls++;
          this.keptMs = 0;
          this.recovering = true;
          this.retryMs = 0;
          this.tilt = { x: 0, y: 0 };
          events.push({ ...this.event("fall", now), holeIndex });
          break;
        }
      }
      if (!this.recovering) {
        this.keptMs = Math.min(this.settings.durationMs, this.keptMs + dt);
        this.bestMs = Math.max(this.bestMs, this.keptMs);
        if (this.keptMs >= this.settings.durationMs) {
          this.finish(now);
          events.push(this.event("complete", now));
        }
      }
    }
    if (now - this.pathAt >= 100 || events.length) {
      this.pathAt = now;
      this.path.push({
        timestamp: f.timestamp,
        sequence: f.sequence,
        activeMs: Math.round(this.elapsed(now)),
        ...this.position,
        tiltX: raw.x,
        tiltY: raw.y,
        keptMs: this.keptMs,
        falls: this.falls,
        recovering: this.recovering,
      });
      if (this.path.length > 18000) {
        this.path.shift();
        this.droppedPathSamples++;
      }
    }
    return events;
  }
  tick(now: number) {
    if (
      this.phase === "playing" &&
      now -
        (this.receivedAt === -Infinity ? this.runningSince : this.receivedAt) >
        this.settings.freshnessMs
    )
      this.pause(
        this.receivedAt === -Infinity
          ? this.runningSince
          : this.receivedAt + this.settings.freshnessMs,
        "加速度の受信が止まりました。確認して再開してください。",
      );
  }
  pause(now: number, reason: string) {
    if (this.phase !== "playing") return;
    this.accumulatedMs = this.elapsed(now);
    this.phase = "paused";
    this.pauseReason = reason;
    this.inputReady = false;
    this.retryMs = 0;
  }
  resume(f: Frame, now: number) {
    if (this.phase !== "paused" || !this.eligible(f)) return false;
    this.phase = "playing";
    this.runningSince = now;
    this.receivedAt = now;
    this.sequence = -1;
    this.inputReady = false;
    this.tilt = { x: 0, y: 0 };
    this.retryMs = 0;
    this.pauseReason = "";
    return true;
  }
  finish(now: number) {
    if (this.phase === "finished") return;
    this.accumulatedMs = this.elapsed(now);
    this.phase = "finished";
    this.inputReady = false;
  }
}

export function balanceSummary(
  value: unknown,
  sessionId: string | null,
  source: Source,
  conditions: string,
) {
  const r = value as Partial<BalanceResult> | null;
  if (
    !r ||
    !r.settings ||
    r.game !== "balance-holes" ||
    r.version !== 1 ||
    !sessionId ||
    r.sessionId !== sessionId ||
    source === "REPLAY" ||
    r.dataSource !== source
  )
    throw new Error("水平キープの結果が不正です");
  const settings = readBalanceSettings(r.settings),
    recorded = JSON.parse(conditions);
  if (
    JSON.stringify(settings) !== JSON.stringify(readBalanceSettings(recorded))
  )
    throw new Error("水平キープの開始・終了設定が一致しません");
  const point = (p: unknown, limit: number) =>
    p &&
    typeof p === "object" &&
    ["x", "y"].every((k) => {
      const n = (p as Record<string, unknown>)[k];
      return (
        typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= limit
      );
    });
  const finite = (n: unknown) =>
    typeof n === "number" && Number.isFinite(n) && n >= 0;
  if (
    typeof r.deviceId !== "string" ||
    r.deviceId.length > 1000 ||
    typeof r.startedAt !== "string" ||
    typeof r.endedAt !== "string" ||
    !Number.isFinite(Date.parse(r.startedAt)) ||
    !Number.isFinite(Date.parse(r.endedAt)) ||
    Date.parse(r.endedAt) < Date.parse(r.startedAt) ||
    !finite(r.activeMs) ||
    r.activeMs! > 7 * 86400000 ||
    !finite(r.keptMs) ||
    !finite(r.bestMs) ||
    r.bestMs! > settings.durationMs ||
    r.keptMs! > r.bestMs! ||
    r.activeMs! < r.bestMs! ||
    !Number.isSafeInteger(r.falls) ||
    r.falls! < 0 ||
    !Number.isSafeInteger(r.droppedPathSamples) ||
    r.droppedPathSamples! < 0 ||
    !point(r.neutral, 20) ||
    !point(r.finalPosition, 1) ||
    r.finalPosition!.x < 0 ||
    r.finalPosition!.y < 0 ||
    !["completed", "manual", "recording_ended"].includes(r.reason ?? "") ||
    (r.reason === "completed" && r.keptMs !== settings.durationMs)
  )
    throw new Error("水平キープの集計が不正です");
  if (
    recorded.neutral &&
    (recorded.neutral.x !== r.neutral!.x || recorded.neutral.y !== r.neutral!.y)
  )
    throw new Error("開始時の水平基準と一致しません");
  if (
    r.reason === "completed" &&
    settings.holes.some(
      (h) =>
        Math.hypot(r.finalPosition!.x - h.x, r.finalPosition!.y - h.y) <
        h.radius,
    )
  )
    throw new Error("落下中の完了結果です");
  return {
    game: r.game,
    version: 1,
    sessionId,
    dataSource: source,
    deviceId: r.deviceId,
    startedAt: r.startedAt,
    endedAt: r.endedAt,
    settings,
    neutral: r.neutral,
    finalPosition: r.finalPosition,
    activeMs: r.activeMs,
    falls: r.falls,
    keptMs: r.keptMs,
    bestMs: r.bestMs,
    reason: r.reason,
    droppedPathSamples: r.droppedPathSamples,
    eventLogError:
      typeof r.eventLogError === "string"
        ? r.eventLogError.slice(0, 500)
        : null,
    clientReported: true,
  };
}
export function balanceResultCSV(r: BalanceResult) {
  const quote = (v: unknown) => `"${String(v ?? "").replaceAll('"', '""')}"`;
  const headers = [
    "session_id",
    "data_source",
    "record_type",
    "timestamp_ms",
    "sensor_sequence",
    "active_ms",
    "ball_x",
    "ball_y",
    "tilt_x_degrees",
    "tilt_y_degrees",
    "kept_ms",
    "falls",
    "recovering",
    "best_ms",
    "reason",
    "difficulty",
    "motion_recording_saved",
    "event_log_error",
    "dropped_path_samples",
  ];
  const rows: unknown[][] = [
    [
      r.sessionId,
      r.dataSource,
      "summary",
      Date.parse(r.endedAt),
      "",
      r.activeMs,
      r.finalPosition.x,
      r.finalPosition.y,
      "",
      "",
      r.keptMs,
      r.falls,
      "",
      r.bestMs,
      r.reason,
      r.settings.difficulty,
      r.motionRecordingSaved,
      r.eventLogError,
      r.droppedPathSamples,
    ],
  ];
  for (const p of r.path)
    rows.push([
      r.sessionId,
      r.dataSource,
      "path",
      p.timestamp,
      p.sequence,
      p.activeMs,
      p.x,
      p.y,
      p.tiltX,
      p.tiltY,
      p.keptMs,
      p.falls,
      p.recovering,
      "",
      "",
      r.settings.difficulty,
      "",
      "",
      "",
    ]);
  return (
    "\uFEFF" +
    [headers, ...rows].map((row) => row.map(quote).join(",")).join("\r\n") +
    "\r\n"
  );
}
