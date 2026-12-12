import type { Frame, Vec3, CalibrationStatus } from "../../shared/types.js";
export class CalibrationManager {
  bias: Vec3 = { x: 0, y: 0, z: 0 };
  status: CalibrationStatus = "uncalibrated";
  progress = 0;
  message = "静止校正が必要です";
  private start: number | null = null;
  private samples: Vec3[] = [];
  private accel: Vec3[] = [];
  private last: number | null = null;
  private initialGyro: Vec3 | null = null;
  private initialAccel: Vec3 | null = null;
  private hadBias = false;
  begin() {
    this.hadBias = this.status === "success";
    this.start = null;
    this.samples = [];
    this.accel = [];
    this.progress = 0;
    this.last = null;
    this.initialGyro = null;
    this.initialAccel = null;
    this.status = "collecting";
    this.message = "机上で3秒間静止してください";
  }
  fail(reason: string) {
    this.status = "failed";
    this.progress = 0;
    this.message = reason;
    this.samples = [];
    this.accel = [];
  }
  update(f: Frame) {
    if (this.status !== "collecting") return;
    if (
      !f.acceleration.valid ||
      !f.gyroscope.valid ||
      !f.connection.connected ||
      f.quality.stale
    ) {
      this.fail("データが無効です。接続を確認して再試行してください");
      return;
    }
    const a = f.acceleration as Vec3,
      g = f.gyroscope as Vec3;
    // A nominal MotionPlus zero can be tens of deg/s away from this unit's
    // actual stationary zero. Test stability independently of that DC offset.
    // Keep a bounded initial offset and the tighter limit after a known bias.
    const boundedGyro = this.hadBias ? this.correct(g) : g;
    const delta = (u: Vec3, v: Vec3) => Math.hypot(u.x - v.x, u.y - v.y, u.z - v.z);
    if (this.last !== null && (f.monotonicMs < this.last || f.monotonicMs - this.last > 200)) {
      this.fail("通信間隔が不安定です。接続を確認して再試行してください");
      return;
    }
    this.last = f.monotonicMs;
    this.initialGyro ??= { ...g };
    this.initialAccel ??= { ...a };
    if (
      Math.abs(Math.hypot(a.x, a.y, a.z) - 1) > 0.12 ||
      Math.hypot(boundedGyro.x, boundedGyro.y, boundedGyro.z) > (this.hadBias ? 8 : 40) ||
      delta(g, this.initialGyro) > 8 ||
      delta(a, this.initialAccel) > 0.08
    ) {
      this.fail("動きを検出しました。机上で静止して再試行してください");
      return;
    }
    this.start ??= f.monotonicMs;
    this.samples.push({ ...g });
    this.accel.push({ ...a });
    this.progress = Math.min(1, (f.monotonicMs - this.start) / 3000);
    if (this.samples.length > 500) {
      this.fail("校正時間が不正です。再試行してください");
      return;
    }
    if (this.progress >= 1) {
      const mean = (rows: Vec3[], k: keyof Vec3) =>
        rows.reduce((s, v) => s + v[k], 0) / rows.length;
      if (
        this.samples.length < 60 ||
        (["x", "y", "z"] as const).some(
          (k) =>
            Math.sqrt(
              this.samples.reduce(
                (s, v) => s + (v[k] - mean(this.samples, k)) ** 2,
                0,
              ) / this.samples.length,
            ) > 0.7 ||
            Math.sqrt(
              this.accel.reduce(
                (s, v) => s + (v[k] - mean(this.accel, k)) ** 2,
                0,
              ) / this.accel.length,
            ) > 0.025,
        )
      ) {
        this.fail("ばらつきが大きいため校正できません。再試行してください");
        return;
      }
      this.bias = {
        x: mean(this.samples, "x"),
        y: mean(this.samples, "y"),
        z: mean(this.samples, "z"),
      };
      this.status = "success";
      this.message = "静止バイアス校正が完了しました";
      this.samples = [];
      this.accel = [];
    }
  }
  correct(g: Vec3): Vec3 {
    return { x: g.x - this.bias.x, y: g.y - this.bias.y, z: g.z - this.bias.z };
  }
}
