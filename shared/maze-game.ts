import type { Frame, Source } from "./types.js";
import { accelerometerTilt, NeutralWindow } from "./tilt-game.js";

export type MazeOptions = Readonly<{
  fullScaleDegrees: 10 | 15 | 20;
  corridorWidth: "wide" | "standard" | "narrow";
  obstacleCount: 0 | 2 | 4;
}>;
export type Point = { x: number; y: number };
export type Wall = Readonly<Point & { width: number; height: number }>;
export const MAZE_WIDTH_LABELS = {
  wide: "広い",
  standard: "標準",
  narrow: "狭い",
} as const;
export const DEFAULT_MAZE_OPTIONS: MazeOptions = Object.freeze({
  fullScaleDegrees: 15,
  corridorWidth: "wide",
  obstacleCount: 2,
});
export const MAZE_START = Object.freeze({ x: 0.14, y: 0.86 });
export const MAZE_GOAL = Object.freeze({ x: 0.86, y: 0.14 });
export type MazeSettings = MazeOptions &
  Readonly<{
    version: 1;
    gapWidth: number;
    ballRadius: number;
    goalRadius: number;
    goalHoldMs: number;
    maxSpeed: number;
    deadbandDegrees: number;
    smoothingMs: number;
    freshnessMs: number;
    walls: readonly Wall[];
  }>;
const WIDTHS = { wide: 0.22, standard: 0.17, narrow: 0.12 };
export function createMazeSettings(
  options: MazeOptions = DEFAULT_MAZE_OPTIONS,
): MazeSettings {
  if (
    ![10, 15, 20].includes(options.fullScaleDegrees) ||
    !Object.hasOwn(WIDTHS, options.corridorWidth) ||
    ![0, 2, 4].includes(options.obstacleCount)
  )
    throw new Error("迷路の設定が不正です");
  const gapWidth = WIDTHS[options.corridorWidth],
    walls: Wall[] = [];
  for (let i = 0; i < options.obstacleCount; i++) {
    const centerY = 0.74 - i * (0.48 / Math.max(1, options.obstacleCount - 1));
    const centerX = i % 2 === 0 ? 0.86 : 0.14;
    const left = centerX - gapWidth / 2,
      right = centerX + gapWidth / 2;
    walls.push(
      Object.freeze({
        x: 0.03,
        y: centerY - 0.0175,
        width: left - 0.03,
        height: 0.035,
      }),
    );
    walls.push(
      Object.freeze({
        x: right,
        y: centerY - 0.0175,
        width: 0.97 - right,
        height: 0.035,
      }),
    );
  }
  return Object.freeze({
    version: 1,
    fullScaleDegrees: options.fullScaleDegrees,
    corridorWidth: options.corridorWidth,
    obstacleCount: options.obstacleCount,
    gapWidth,
    ballRadius: 0.022,
    goalRadius: 0.075,
    goalHoldMs: 1000,
    maxSpeed: 0.26,
    deadbandDegrees: 0.75,
    smoothingMs: 100,
    freshnessMs: 500,
    walls: Object.freeze(walls),
  });
}
export function readMazeSettings(
  value: unknown = DEFAULT_MAZE_OPTIONS,
): MazeSettings {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("迷路の設定が不正です");
  const input = value as Record<string, unknown>;
  const settings = createMazeSettings({
    fullScaleDegrees: input.fullScaleDegrees as MazeOptions["fullScaleDegrees"],
    corridorWidth: input.corridorWidth as MazeOptions["corridorWidth"],
    obstacleCount: input.obstacleCount as MazeOptions["obstacleCount"],
  });
  for (const key of Object.keys(settings) as (keyof MazeSettings)[])
    if (
      input[key] !== undefined &&
      JSON.stringify(input[key]) !== JSON.stringify(settings[key])
    )
      throw new Error("迷路の設定値が一致しません");
  return settings;
}
export function mazeAngles(frame: Frame): Point | null {
  const x = accelerometerTilt(frame),
    a = frame.acceleration;
  if (x === null) return null;
  return { x, y: (Math.atan2(a.y!, Math.hypot(a.x!, a.z!)) * 180) / Math.PI };
}
export class MazeNeutralWindow {
  private window = new NeutralWindow();
  private ys: { at: number; y: number }[] = [];
  private sequence = -1;
  get progress() {
    return this.window.progress;
  }
  reset() {
    this.window.reset();
    this.ys = [];
    this.sequence = -1;
  }
  add(f: Frame, now: number): Point | null {
    if (f.sequence === this.sequence) return null;
    this.sequence = f.sequence;
    const x = this.window.add(f, now),
      angles = mazeAngles(f);
    if (!angles) {
      this.ys = [];
      return null;
    }
    if (this.window.progress === 0) this.ys = [];
    this.ys.push({ at: now, y: angles.y });
    while (this.ys.length > 1 && now - this.ys[1].at > 850) this.ys.shift();
    return x === null
      ? null
      : { x, y: this.ys.reduce((sum, s) => sum + s.y, 0) / this.ys.length };
  }
}
function overlaps(p: Point, wall: Wall, radius: number) {
  const x = Math.max(wall.x, Math.min(p.x, wall.x + wall.width));
  const y = Math.max(wall.y, Math.min(p.y, wall.y + wall.height));
  return Math.hypot(p.x - x, p.y - y) < radius;
}
export type MazePathPoint = Point & {
  timestamp: number;
  sequence: number;
  activeMs: number;
  tiltX: number;
  tiltY: number;
  goalHoldMs: number;
};
export type MazeEvent = {
  type: "wall" | "goal_enter" | "goal_leave" | "complete" | "pause";
  sequence: number;
  activeMs: number;
  x: number;
  y: number;
};
export type MazeResult = {
  game: "ball-maze";
  version: 1;
  sessionId: string;
  dataSource: "LIVE" | "SIMULATION";
  deviceId: string;
  startedAt: string;
  endedAt: string;
  settings: MazeSettings;
  neutral: Point;
  finalPosition: Point;
  activeMs: number;
  wallContacts: number;
  reason: "completed" | "manual" | "recording_ended";
  path: MazePathPoint[];
  droppedPathSamples: number;
  motionRecordingSaved: boolean;
  eventLogError: string | null;
};

/** Gravity-to-velocity control. Renderer and gyro/Yaw never own the simulation. */
export class MazeGame {
  phase: "playing" | "paused" | "finished" = "playing";
  pauseReason = "";
  position: Point = { ...MAZE_START };
  tilt: Point = { x: 0, y: 0 };
  inputReady = false;
  wallContacts = 0;
  goalHoldMs = 0;
  path: MazePathPoint[] = [];
  droppedPathSamples = 0;
  readonly settings: MazeSettings;
  readonly neutral: Readonly<Point>;
  private runningSince: number;
  private accumulatedMs = 0;
  private receivedAt = -Infinity;
  private sequence = -1;
  private pathAt = -Infinity;
  private touching = false;
  private goalEntered = false;
  constructor(
    readonly source: "LIVE" | "SIMULATION",
    readonly deviceId: string,
    neutral: Point,
    now: number,
    options: MazeOptions = DEFAULT_MAZE_OPTIONS,
  ) {
    this.settings = createMazeSettings(options);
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
      mazeAngles(f) !== null
    );
  }
  private event(type: MazeEvent["type"], now: number): MazeEvent {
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
  private contact(radius: number) {
    const p = this.position;
    return (
      p.x <= 0.03 + radius ||
      p.x >= 0.97 - radius ||
      p.y <= 0.03 + radius ||
      p.y >= 0.97 - radius ||
      this.settings.walls.some((w) => overlaps(p, w, radius))
    );
  }
  receive(f: Frame, now: number): MazeEvent[] {
    if (this.phase !== "playing") return [];
    if (
      f.dataSource !== this.source ||
      f.deviceId !== this.deviceId ||
      !f.connection.connected ||
      f.quality.stale
    ) {
      this.pause(
        now,
        "接続またはデータが変わりました。確認して再開してください。",
      );
      return [this.event("pause", now)];
    }
    const angles = mazeAngles(f);
    if (!angles) {
      this.inputReady = false;
      this.goalHoldMs = 0;
      return [];
    }
    if (f.sequence <= this.sequence) return [];
    if (
      this.receivedAt !== -Infinity &&
      now - this.receivedAt > this.settings.freshnessMs
    ) {
      this.pause(
        this.receivedAt + this.settings.freshnessMs,
        "受信が途切れました。再開を押してください。",
      );
      return [this.event("pause", now)];
    }
    const dtMs =
      !this.inputReady || this.receivedAt === -Infinity
        ? 0
        : Math.min(50, Math.max(0, now - this.receivedAt));
    this.receivedAt = now;
    this.sequence = f.sequence;
    this.inputReady = true;
    const raw = { x: angles.x - this.neutral.x, y: angles.y - this.neutral.y };
    const gain = 1 - Math.exp(-dtMs / this.settings.smoothingMs);
    this.tilt.x += (raw.x - this.tilt.x) * gain;
    this.tilt.y += (raw.y - this.tilt.y) * gain;
    const vx = this.velocity(this.tilt.x),
      vy = -this.velocity(this.tilt.y),
      radius = this.settings.ballRadius;
    let blocked = false,
      left = dtMs / 1000;
    while (left > 0.000001) {
      const step = Math.min(0.01, left);
      left -= step;
      for (const [axis, v] of [
        ["x", vx],
        ["y", vy],
      ] as const) {
        const desired = this.position[axis] + v * step;
        const next = {
          ...this.position,
          [axis]: Math.max(0.03 + radius, Math.min(0.97 - radius, desired)),
        };
        if (
          next[axis] !== desired ||
          this.settings.walls.some((w) => overlaps(next, w, radius))
        )
          blocked = true;
        if (!this.settings.walls.some((w) => overlaps(next, w, radius)))
          this.position = next;
      }
    }
    const events: MazeEvent[] = [];
    if (blocked && !this.touching) {
      this.wallContacts++;
      events.push(this.event("wall", now));
    }
    this.touching = blocked || (this.touching && this.contact(radius + 0.006));
    const inGoal =
      Math.hypot(this.position.x - MAZE_GOAL.x, this.position.y - MAZE_GOAL.y) +
        radius <=
      this.settings.goalRadius;
    if (inGoal !== this.goalEntered) {
      events.push(this.event(inGoal ? "goal_enter" : "goal_leave", now));
      this.goalEntered = inGoal;
    }
    const still =
      Math.abs(raw.x) <= this.settings.deadbandDegrees &&
      Math.abs(raw.y) <= this.settings.deadbandDegrees &&
      Math.hypot(vx, vy) < 0.02;
    this.goalHoldMs =
      inGoal && still
        ? Math.min(this.settings.goalHoldMs, this.goalHoldMs + dtMs)
        : 0;
    if (this.goalHoldMs >= this.settings.goalHoldMs) {
      this.finish(now);
      events.push(this.event("complete", now));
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
        goalHoldMs: this.goalHoldMs,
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
        "有効な加速度の受信が止まりました。再開してください。",
      );
  }
  pause(now: number, reason: string) {
    if (this.phase !== "playing") return;
    this.accumulatedMs = this.elapsed(now);
    this.phase = "paused";
    this.pauseReason = reason;
    this.inputReady = false;
    this.goalHoldMs = 0;
  }
  resume(f: Frame, now: number) {
    if (this.phase !== "paused" || !this.eligible(f)) return false;
    this.phase = "playing";
    this.runningSince = now;
    this.receivedAt = now;
    this.sequence = -1;
    this.tilt = { x: 0, y: 0 };
    this.goalHoldMs = 0;
    this.inputReady = false;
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

export function mazeSummary(
  value: unknown,
  sessionId: string | null,
  source: Source,
  conditions: string,
) {
  const r = value as Partial<MazeResult> | null;
  if (
    !r ||
    !r.settings ||
    r.game !== "ball-maze" ||
    r.version !== 1 ||
    !sessionId ||
    r.sessionId !== sessionId ||
    source === "REPLAY" ||
    r.dataSource !== source
  )
    throw new Error("迷路の結果が不正です");
  const settings = readMazeSettings(r.settings),
    recorded = readMazeSettings(JSON.parse(conditions));
  if (JSON.stringify(settings) !== JSON.stringify(recorded))
    throw new Error("迷路の開始・終了設定が一致しません");
  const point = (p: unknown, limit: number) =>
    p &&
    typeof p === "object" &&
    ["x", "y"].every((k) => {
      const v = (p as Record<string, unknown>)[k];
      return (
        typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= limit
      );
    });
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
    !Number.isInteger(r.wallContacts) ||
    r.wallContacts! < 0 ||
    r.wallContacts! > 1e6 ||
    !point(r.neutral, 20) ||
    !point(r.finalPosition, 1) ||
    r.finalPosition!.x < 0 ||
    r.finalPosition!.y < 0 ||
    !["completed", "manual", "recording_ended"].includes(r.reason ?? "") ||
    !Number.isInteger(r.droppedPathSamples) ||
    r.droppedPathSamples! < 0
  )
    throw new Error("迷路の集計が不正です");
  if (
    r.reason === "completed" &&
    Math.hypot(
      r.finalPosition!.x - MAZE_GOAL.x,
      r.finalPosition!.y - MAZE_GOAL.y,
    ) +
      settings.ballRadius >
      settings.goalRadius
  )
    throw new Error("ゴール外の完了結果です");
  if (r.reason === "completed" && r.activeMs! < settings.goalHoldMs)
    throw new Error("ゴール静止時間と一致しない結果です");
  const recordedNeutral = JSON.parse(conditions).neutral;
  if (
    recordedNeutral &&
    (recordedNeutral.x !== r.neutral!.x || recordedNeutral.y !== r.neutral!.y)
  )
    throw new Error("開始時の中立位置が一致しません");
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
    wallContacts: r.wallContacts,
    reason: r.reason,
    droppedPathSamples: r.droppedPathSamples,
    eventLogError:
      typeof r.eventLogError === "string"
        ? r.eventLogError.slice(0, 500)
        : null,
    clientReported: true,
  };
}
export function mazeResultCSV(r: MazeResult) {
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
    "goal_hold_ms",
    "wall_contacts",
    "reason",
    "full_scale_degrees",
    "corridor_width",
    "obstacle_count",
    "motion_recording_saved",
    "event_log_error",
    "dropped_path_samples",
  ];
  const settings = [
    r.settings.fullScaleDegrees,
    r.settings.corridorWidth,
    r.settings.obstacleCount,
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
      "",
      r.wallContacts,
      r.reason,
      ...settings,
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
      p.goalHoldMs,
      "",
      "",
      ...settings,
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
