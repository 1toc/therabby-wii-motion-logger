import type { Frame, Source } from "./types.js";

export type GameOptions = Readonly<{
  fullScaleDegrees: 10 | 15 | 20;
  targetWidth: "wide" | "standard" | "narrow";
  targetCount: 5 | 10;
}>;
export type GameSettings = GameOptions &
  Readonly<{
    version: 1;
    deadbandDegrees: number;
    smoothingMs: number;
    targetHalfWidth: number;
    ballRadius: number;
    targets: readonly number[];
    freshnessMs: number;
  }>;
export const DEFAULT_GAME_OPTIONS: GameOptions = Object.freeze({
  fullScaleDegrees: 20,
  targetWidth: "standard",
  targetCount: 5,
});
export const TARGET_WIDTH_LABELS = {
  wide: "広い",
  standard: "標準",
  narrow: "狭い",
} as const;
const TARGET_WIDTHS = { wide: 0.23, standard: 1 / 6, narrow: 0.12 } as const;
const TARGETS = [0.55, -0.55, 0.25, -0.25, 0.7, -0.7, 0.4, -0.4, 0.6, -0.6];
export function createGameSettings(
  options: GameOptions = DEFAULT_GAME_OPTIONS,
): GameSettings {
  if (
    ![10, 15, 20].includes(options.fullScaleDegrees) ||
    !Object.hasOwn(TARGET_WIDTHS, options.targetWidth) ||
    ![5, 10].includes(options.targetCount)
  )
    throw new Error("ゲームの難易度設定が不正です");
  return Object.freeze({
    version: 1,
    fullScaleDegrees: options.fullScaleDegrees,
    targetWidth: options.targetWidth,
    targetCount: options.targetCount,
    deadbandDegrees: 0.6,
    smoothingMs: 100,
    targetHalfWidth: TARGET_WIDTHS[options.targetWidth],
    ballRadius: 2 / 35,
    targets: Object.freeze(TARGETS.slice(0, options.targetCount)),
    freshnessMs: 500,
  });
}
export const TILT_GAME = createGameSettings();

/** Accept the original v1 fixed settings, then validate every supplied gameplay value. */
export function readGameSettings(value: unknown = TILT_GAME): GameSettings {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("ゲーム設定が不正です");
  const input = value as Record<string, unknown>;
  const width =
    input.targetWidth ??
    (input.targetHalfWidth === undefined
      ? "standard"
      : Object.entries(TARGET_WIDTHS).find(
          ([, half]) => half === input.targetHalfWidth,
        )?.[0]);
  const settings = createGameSettings({
    fullScaleDegrees: (input.fullScaleDegrees ??
      20) as GameOptions["fullScaleDegrees"],
    targetWidth: width as GameOptions["targetWidth"],
    targetCount: (input.targetCount ??
      (Array.isArray(input.targets)
        ? input.targets.length
        : 5)) as GameOptions["targetCount"],
  });
  for (const key of Object.keys(settings) as (keyof GameSettings)[]) {
    if (
      input[key] !== undefined &&
      JSON.stringify(input[key]) !== JSON.stringify(settings[key])
    )
      throw new Error("ゲーム設定の値が一致しません");
  }
  return settings;
}
export type GameSource = Exclude<Source, "REPLAY">;
export type GameAttempt = {
  timestamp: number;
  sequence: number;
  activeMs: number;
  tiltDegrees: number;
  ballX: number;
  targetX: number;
  hit: boolean;
};
export type GameResult = {
  game: "tilt-target";
  version: 1;
  sessionId: string;
  dataSource: GameSource;
  deviceId: string;
  startedAt: string;
  endedAt: string;
  neutralDegrees: number;
  settings: GameSettings;
  successCount: number;
  missCount: number;
  activeMs: number;
  reason: "completed" | "manual" | "recording_ended";
  attempts: GameAttempt[];
  eventLogError: string | null;
  motionRecordingSaved: boolean;
};

/** Sensor +X points toward the remote's left edge: lowering its right edge gives +X. */
export function accelerometerTilt(frame: Frame): number | null {
  const a = frame.acceleration;
  if (
    frame.dataSource === "REPLAY" ||
    frame.deviceType !== "wii_remote" ||
    !frame.connection.connected ||
    frame.quality.stale ||
    !a.valid ||
    !frame.buttons.valid ||
    a.x === null ||
    a.y === null ||
    a.z === null ||
    ![a.x, a.y, a.z].every(Number.isFinite)
  )
    return null;
  const gravity = Math.hypot(a.x, a.y, a.z);
  if (gravity < 0.7 || gravity > 1.3 || a.z < 0.35) return null;
  return (Math.atan2(a.x, Math.hypot(a.y, a.z)) * 180) / Math.PI;
}

/** Neutral uses new samples over 0.8s, face up, near level, and steady on every axis. */
export class NeutralWindow {
  private samples: {
    at: number;
    sequence: number;
    x: number;
    y: number;
    z: number;
    angle: number;
  }[] = [];
  progress = 0;
  reset() {
    this.samples = [];
    this.progress = 0;
  }
  add(frame: Frame, now: number): number | null {
    const angle = accelerometerTilt(frame),
      a = frame.acceleration;
    if (
      angle === null ||
      Math.abs(angle) > 20 ||
      a.z! < 0.8 ||
      Math.abs(a.y!) > 0.35 ||
      Math.abs(Math.hypot(a.x!, a.y!, a.z!) - 1) > 0.12
    ) {
      this.reset();
      return null;
    }
    const last = this.samples.at(-1);
    if (last?.sequence === frame.sequence) return null;
    if (last && (now - last.at > 150 || frame.sequence <= last.sequence))
      this.reset();
    this.samples.push({
      at: now,
      sequence: frame.sequence,
      x: a.x!,
      y: a.y!,
      z: a.z!,
      angle,
    });
    while (this.samples.length > 1 && now - this.samples[1].at > 850)
      this.samples.shift();
    for (const axis of ["x", "y", "z"] as const) {
      const values = this.samples.map((s) => s[axis]);
      if (Math.max(...values) - Math.min(...values) > 0.06) {
        this.samples = [this.samples.at(-1)!];
        this.progress = 0;
        return null;
      }
    }
    this.progress = Math.min(1, (now - this.samples[0].at) / 800);
    if (this.progress < 1 || this.samples.length < 20) return null;
    return (
      this.samples.reduce((sum, s) => sum + s.angle, 0) / this.samples.length
    );
  }
}

/** Deterministic game state; no renderer objects or integrated gyro/Yaw. */
export class TiltGame {
  phase: "playing" | "paused" | "finished" = "playing";
  pauseReason = "";
  hits = 0;
  misses = 0;
  ballX = 0;
  tiltDegrees = 0;
  attempts: GameAttempt[] = [];
  private accumulatedMs = 0;
  private runningSince: number;
  private lastReceived = -Infinity;
  private lastSample = -Infinity;
  private lastSequence = -1;
  private currentFrame: Frame | null = null;
  private armed = false;
  private lastConfirmation = -Infinity;
  inputReady = false;
  readonly settings: GameSettings;
  constructor(
    readonly source: GameSource,
    readonly deviceId: string,
    readonly neutralDegrees: number,
    now: number,
    options: GameOptions = DEFAULT_GAME_OPTIONS,
  ) {
    this.runningSince = now;
    this.settings = createGameSettings(options);
  }
  get targetX() {
    return this.settings.targets[
      Math.min(this.hits, this.settings.targetCount - 1)
    ];
  }
  get inTarget() {
    return (
      Math.abs(this.ballX - this.targetX) + this.settings.ballRadius <=
      this.settings.targetHalfWidth
    );
  }
  elapsed(now: number) {
    return (
      this.accumulatedMs +
      (this.phase === "playing" ? Math.max(0, now - this.runningSince) : 0)
    );
  }
  eligible(frame: Frame) {
    return (
      frame.dataSource === this.source &&
      frame.deviceId === this.deviceId &&
      accelerometerTilt(frame) !== null
    );
  }
  receive(frame: Frame, now: number): GameAttempt | null {
    if (this.phase !== "playing") return null;
    if (
      frame.dataSource !== this.source ||
      frame.deviceId !== this.deviceId ||
      !frame.connection.connected ||
      frame.quality.stale
    ) {
      this.pause(
        now,
        "接続またはデータが変わりました。接続を確認して再開してください。",
      );
      return null;
    }
    const angle = accelerometerTilt(frame);
    // A transient acceleration spike freezes control and disarms A. Never score from invalid input.
    if (angle === null) {
      this.inputReady = false;
      this.armed = false;
      return null;
    }
    if (frame.sequence <= this.lastSequence) return null;
    if (
      now - this.lastReceived > TILT_GAME.freshnessMs &&
      this.lastReceived !== -Infinity
    ) {
      this.pause(
        this.lastReceived + TILT_GAME.freshnessMs,
        "受信が途切れました。再開を押してください。",
      );
      return null;
    }
    this.lastSequence = frame.sequence;
    this.lastReceived = now;
    this.currentFrame = frame;
    this.inputReady = true;
    const dt =
      this.lastSample === -Infinity ? 0 : Math.min(100, now - this.lastSample);
    this.lastSample = now;
    const tilt = angle - this.neutralDegrees;
    this.tiltDegrees +=
      (tilt - this.tiltDegrees) * (1 - Math.exp(-dt / TILT_GAME.smoothingMs));
    const magnitude = Math.max(
      0,
      Math.abs(this.tiltDegrees) - TILT_GAME.deadbandDegrees,
    );
    this.ballX =
      Math.sign(this.tiltDegrees) *
      Math.min(
        1,
        magnitude /
          (this.settings.fullScaleDegrees - this.settings.deadbandDegrees),
      );
    if (!frame.buttons.values.A) {
      this.armed = true;
      return null;
    }
    if (!this.armed) return null;
    this.armed = false;
    return this.confirm(now);
  }
  confirm(now: number): GameAttempt | null {
    if (
      this.phase !== "playing" ||
      !this.inputReady ||
      now - this.lastReceived > TILT_GAME.freshnessMs ||
      now - this.lastConfirmation < 250 ||
      !this.currentFrame
    )
      return null;
    this.lastConfirmation = now;
    const attempt: GameAttempt = {
      timestamp: this.currentFrame.timestamp,
      sequence: this.currentFrame.sequence,
      activeMs: Math.round(this.elapsed(now)),
      tiltDegrees: this.tiltDegrees,
      ballX: this.ballX,
      targetX: this.targetX,
      hit: this.inTarget,
    };
    this.attempts.push(attempt);
    if (attempt.hit) this.hits++;
    else this.misses++;
    if (this.hits === this.settings.targetCount) this.finish(now);
    return attempt;
  }
  tick(now: number) {
    if (
      this.phase === "playing" &&
      now -
        (this.lastReceived === -Infinity
          ? this.runningSince
          : this.lastReceived) >
        TILT_GAME.freshnessMs
    )
      this.pause(
        this.lastReceived === -Infinity
          ? this.runningSince
          : this.lastReceived + TILT_GAME.freshnessMs,
        "有効な加速度の受信が止まりました。水平に戻し、再開してください。",
      );
  }
  pause(now: number, reason: string) {
    if (this.phase !== "playing") return;
    this.accumulatedMs = this.elapsed(now);
    this.phase = "paused";
    this.pauseReason = reason;
    this.armed = false;
    this.inputReady = false;
  }
  resume(frame: Frame, now: number) {
    if (this.phase !== "paused" || !this.eligible(frame)) return false;
    this.phase = "playing";
    this.pauseReason = "";
    this.runningSince = now;
    this.lastReceived = now;
    this.lastSample = now;
    this.lastSequence = -1;
    this.armed = false;
    this.inputReady = false;
    return true;
  }
  finish(now: number) {
    if (this.phase === "finished") return;
    this.accumulatedMs = this.elapsed(now);
    this.phase = "finished";
    this.armed = false;
    this.inputReady = false;
  }
}

export function gameResultCSV(result: GameResult): string {
  const quote = (value: unknown) =>
    `"${String(value ?? "").replaceAll('"', '""')}"`;
  const header = [
    "session_id",
    "data_source",
    "record_type",
    "timestamp_ms",
    "sensor_sequence",
    "active_ms",
    "tilt_degrees",
    "ball_x",
    "target_x",
    "hit",
    "success_count",
    "miss_count",
    "reason",
    "neutral_degrees",
    "motion_recording_saved",
    "event_log_error",
    "full_scale_degrees",
    "target_width",
    "target_half_width",
    "target_count",
  ];
  const rows: unknown[][] = [
    [
      result.sessionId,
      result.dataSource,
      "summary",
      Date.parse(result.endedAt),
      "",
      result.activeMs,
      "",
      "",
      "",
      "",
      result.successCount,
      result.missCount,
      result.reason,
      result.neutralDegrees,
      result.motionRecordingSaved,
      result.eventLogError,
      result.settings.fullScaleDegrees,
      result.settings.targetWidth,
      result.settings.targetHalfWidth,
      result.settings.targetCount,
    ],
  ];
  for (const a of result.attempts)
    rows.push([
      result.sessionId,
      result.dataSource,
      "attempt",
      a.timestamp,
      a.sequence,
      a.activeMs,
      a.tiltDegrees,
      a.ballX,
      a.targetX,
      a.hit,
      "",
      "",
      "",
      "",
      "",
      "",
      result.settings.fullScaleDegrees,
      result.settings.targetWidth,
      result.settings.targetHalfWidth,
      result.settings.targetCount,
    ]);
  return (
    "\uFEFF" +
    [header, ...rows].map((row) => row.map(quote).join(",")).join("\r\n") +
    "\r\n"
  );
}

/** The Hub validates a small client-reported summary; raw sensor samples remain separate. */
export function gameSummary(
  value: unknown,
  sessionId: string | null,
  source: Source,
  recordedConditions?: string,
) {
  if (source === "REPLAY")
    throw new Error("再生データはゲーム結果に使えません");
  const r = value as Partial<GameResult> | null;
  const settings = readGameSettings(r?.settings);
  if (recordedConditions !== undefined) {
    const recorded = readGameSettings(JSON.parse(recordedConditions));
    if (JSON.stringify(recorded) !== JSON.stringify(settings))
      throw new Error("開始時と終了時のゲーム設定が一致しません");
  }
  const finite = (n: unknown) => typeof n === "number" && Number.isFinite(n);
  if (
    !r ||
    r.game !== "tilt-target" ||
    r.version !== 1 ||
    r.sessionId !== sessionId ||
    !sessionId ||
    r.dataSource !== source ||
    typeof r.deviceId !== "string" ||
    r.deviceId.length > 1000 ||
    typeof r.startedAt !== "string" ||
    !Number.isFinite(Date.parse(r.startedAt)) ||
    typeof r.endedAt !== "string" ||
    !Number.isFinite(Date.parse(r.endedAt)) ||
    Date.parse(r.endedAt) < Date.parse(r.startedAt) ||
    !finite(r.neutralDegrees) ||
    Math.abs(r.neutralDegrees!) > 20 ||
    !finite(r.activeMs) ||
    r.activeMs! < 0 ||
    r.activeMs! > 7 * 86400000 ||
    !Number.isInteger(r.successCount) ||
    r.successCount! < 0 ||
    r.successCount! > settings.targetCount ||
    !Number.isInteger(r.missCount) ||
    r.missCount! < 0 ||
    r.missCount! > 1e6 ||
    !["completed", "manual", "recording_ended"].includes(r.reason ?? "") ||
    (r.reason === "completed" && r.successCount !== settings.targetCount)
  )
    throw new Error("ゲーム結果が不正です");
  return {
    game: r.game,
    version: r.version,
    sessionId,
    dataSource: source,
    deviceId: r.deviceId,
    startedAt: r.startedAt,
    endedAt: r.endedAt,
    neutralDegrees: r.neutralDegrees,
    settings,
    successCount: r.successCount,
    missCount: r.missCount,
    activeMs: r.activeMs,
    reason: r.reason,
    eventLogError:
      typeof r.eventLogError === "string"
        ? r.eventLogError.slice(0, 500)
        : null,
    clientReported: true,
  };
}
