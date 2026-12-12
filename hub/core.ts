import { EventEmitter } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import {
  emptyFrame,
  invalidateFrame,
  validFrame,
  type Frame,
  type HubState,
  type DeviceInfo,
  type Vec3,
  type Source,
} from "../shared/types.js";
import { WiimoteDevice } from "./devices/wiimote.js";
import { SimulationSource, SCENARIOS } from "./simulation/source.js";
import { OrientationEstimator } from "./orientation/estimator.js";
import { StationaryDetector } from "./orientation/stationary.js";
import { CalibrationManager } from "./calibration/manager.js";
import { Recorder } from "./recording/recorder.js";
import { TennisStore } from "./recording/tennis-store.js";
import { recordedGameSummary as gameSummary } from "../shared/game-recording.js";
type HubOptions = {
  native?: WiimoteDevice;
  discover?: () => Promise<DeviceInfo[]>;
  reconnectDelaysMs?: readonly number[];
  reconnectSampleTimeoutMs?: number;
};
export class Hub extends EventEmitter {
  mode: Source = "LIVE";
  frame = emptyFrame("LIVE");
  connected = false;
  device: DeviceInfo | null = null;
  error: string | null = null;
  sim = new SimulationSource();
  estimator = new OrientationEstimator();
  private stationary = new StationaryDetector();
  calibration = new CalibrationManager();
  recorder: Recorder;
  tennis: TennisStore;
  private native: WiimoteDevice;
  private discover: () => Promise<DeviceInfo[]>;
  private liveTarget: DeviceInfo | null = null;
  private liveVersion = 0;
  private liveAbort = new AbortController();
  private reconnecting: Promise<void> | null = null;
  private liveFaulted = false;
  private liveWarning: string | null = null;
  private reconnectDelays: readonly number[];
  private reconnectSampleTimeout: number;
  private timer: ReturnType<typeof setInterval> | null = null;
  private receivedAt = 0;
  private times: number[] = [];
  private nextSequence = 0;
  private profiles: string;
  private invalidReports = 0;
  constructor(
    public folder: string,
    options: HubOptions = {},
  ) {
    super();
    this.recorder = new Recorder(join(folder, "recordings"));
    this.tennis = new TennisStore(join(folder, "recordings"));
    this.profiles = join(folder, "profiles");
    this.native = options.native ?? new WiimoteDevice();
    this.discover = options.discover ?? (() => WiimoteDevice.discover());
    this.reconnectDelays = options.reconnectDelaysMs ?? [500, 1500, 3000, 5000];
    this.reconnectSampleTimeout = options.reconnectSampleTimeoutMs ?? 2000;
    this.native.on("frame", (f: Frame) => {
      if (this.mode === "LIVE" && this.connected && !this.liveFaulted)
        this.accept(f);
    });
    this.native.on("fault", (e) => this.liveFault(e));
    this.native.on("warning", (e) => {
      this.liveWarning = String(e);
      this.error = String(e);
      this.emit("state", this.state());
    });
    this.native.on("motionplus-recovered", () => {
      if (this.error?.includes("MotionPlus")) this.error = null;
      if (this.liveWarning?.includes("MotionPlus")) this.liveWarning = null;
      this.emit("state", this.state());
    });
    this.native.on("motionplus-calibration-changed", () => {
      // A changed factory block or conversion method invalidates an old bias.
      this.calibration = new CalibrationManager();
      this.calibration.message =
        "センサーの換算条件が変わりました。机上で静止校正してください";
      this.recorder.marker("calibration_invalidated_sensor_conversion");
      this.estimator.reset();
      this.stationary.reset();
      this.emit("state", this.state());
    });
    this.native.on("invalid", () => {
      this.invalidReports++;
    });
  }
  private cancelLive() {
    const task = this.reconnecting;
    this.reconnecting = null;
    this.liveVersion++;
    this.liveAbort.abort();
    this.liveAbort = new AbortController();
    this.liveTarget = null;
    this.liveFaulted = true;
    return task;
  }
  private connectionEvent(text: string) {
    this.recorder.marker(text);
    // Preserve the reason next to an invalid frame, including in motion CSV.
    this.recorder.append({
      ...this.frame,
      timestamp: Date.now(),
      monotonicMs: performance.now(),
      eventMarker: text,
    });
  }
  private liveFault(error: unknown) {
    if (this.mode !== "LIVE" || !this.liveTarget) return;
    if (this.liveFaulted && this.reconnecting) return;
    this.liveFaulted = true;
    this.error = String(error);
    this.connected = false;
    this.invalidate("HID error: " + String(error));
    this.connectionEvent("live_hid_error:" + String(error));
    if (this.reconnecting) return;
    const target = this.liveTarget,
      version = this.liveVersion,
      signal = this.liveAbort.signal;
    const task = this.reconnectLive(target, version, signal);
    this.reconnecting = task;
    void task.finally(() => {
      if (this.reconnecting === task) this.reconnecting = null;
    });
  }
  private async reconnectLive(
    target: DeviceInfo,
    version: number,
    signal: AbortSignal,
  ) {
    const current = () =>
      !signal.aborted && version === this.liveVersion && this.mode === "LIVE";
    const wait = (ms: number) =>
      new Promise<void>((resolve) => {
        if (signal.aborted) {
          resolve();
          return;
        }
        const done = () => {
          clearTimeout(timer);
          signal.removeEventListener("abort", done);
          resolve();
        };
        const timer = setTimeout(done, ms);
        signal.addEventListener("abort", done, { once: true });
      });
    let lastError = this.error;
    try {
      await this.native.disconnect();
      for (let i = 0; i < this.reconnectDelays.length && current(); i++) {
        this.error = `同じリモコンへ再接続しています（${i + 1}/${this.reconnectDelays.length}）。LEDが消えていたら1＋2を押してください。`;
        this.emit("state", this.state());
        await wait(this.reconnectDelays[i]);
        if (!current()) return;
        this.connectionEvent(`live_reconnect_attempt:${i + 1}`);
        try {
          const devices = await this.discover();
          if (!current()) return;
          const selected = devices.find(
            (d) =>
              d.id === target.id &&
              d.vendorId === target.vendorId &&
              d.productId === target.productId,
          );
          if (!selected) throw new Error("対象リモコンのHIDが見つかりません");
          this.liveWarning = null;
          this.resetProcessing();
          await this.native.connect(selected.path);
          if (!current()) return;
          this.device = selected;
          this.liveFaulted = false;
          this.connected = true;
          const openedAt = performance.now();
          // Opening a HID handle alone does not prove that sensor data returned.
          while (
            current() &&
            this.connected &&
            performance.now() - openedAt < this.reconnectSampleTimeout
          ) {
            if (
              this.receivedAt >= openedAt &&
              !this.frame.quality.stale &&
              this.frame.acceleration.valid
            ) {
              this.error = this.liveWarning;
              this.connectionEvent("live_reconnected");
              this.emit("state", this.state());
              return;
            }
            await wait(20);
          }
          if (!current()) return;
          throw new Error("再接続後の新しい加速度を受信できません");
        } catch (e) {
          if (!current()) return;
          lastError = String(e);
          this.connected = false;
          this.liveFaulted = true;
          this.error = lastError;
          if (this.frame.connection.connected) this.invalidate(lastError);
          await this.native.disconnect();
        }
      }
      if (!current()) return;
      this.error = `自動再接続できませんでした。1＋2で点滅させ、機器検索→接続してください。${lastError ?? ""}`;
      this.connectionEvent("live_reconnect_failed:" + (lastError ?? "unknown"));
      this.emit("state", this.state());
    } catch (e) {
      if (current()) {
        this.connected = false;
        this.error = `再接続処理のエラー: ${String(e)}`;
        this.emit("state", this.state());
      }
    }
  }
  state(): HubState {
    return {
      mode: this.mode,
      connected: this.connected,
      device: this.device,
      error: this.error,
      recording: { ...this.recorder.state },
      scenario: this.sim.scenario,
      calibration: {
        status: this.calibration.status,
        progress: this.calibration.progress,
        message: this.calibration.message,
      },
    };
  }
  start() {
    this.timer = setInterval(() => {
      if (this.connected && this.mode === "SIMULATION")
        this.accept(this.sim.sample(performance.now()));
      if (
        this.connected &&
        this.mode === "LIVE" &&
        performance.now() - this.receivedAt > 500 &&
        !this.frame.quality.stale
      )
        this.invalidate("500 ms以上データを受信していません", true);
      if (
        this.connected &&
        this.mode === "LIVE" &&
        !this.reconnecting &&
        performance.now() - this.receivedAt > 4000
      )
        this.liveFault(new Error("HIDの受信が4秒以上停止しました"));
    }, 10);
  }
  async close() {
    if (this.timer) clearInterval(this.timer);
    const recovery = this.cancelLive();
    this.connected = false;
    await this.native.disconnect();
    await recovery;
    this.tennis.finish(this.recorder.state.id, false);
    await this.recorder.stop();
  }
  private resetProcessing() {
    this.estimator.reset();
    this.stationary.reset();
    this.calibration = new CalibrationManager();
    this.times = [];
    this.invalidReports = 0;
  }
  accept(frame: Frame) {
    if (!validFrame(frame)) {
      this.invalidReports++;
      return false;
    }
    const f = structuredClone(frame);
    this.receivedAt = performance.now();
    f.sequence = ++this.nextSequence;
    if (!f.connection.connected) {
      this.connected = false;
      this.invalidate("通信切断", false);
      return true;
    }
    const previousCalibrationStatus = this.calibration.status;
    this.calibration.update(f);
    if (
      previousCalibrationStatus === "collecting" &&
      this.calibration.status === "success"
    ) {
      // Discard the attitude accumulated using the uncalibrated angular rate.
      this.estimator.reset();
      this.stationary.reset();
    }
    if (f.gyroscope.valid)
      Object.assign(f.gyroscope, this.calibration.correct(f.gyroscope as Vec3));
    const a = f.acceleration.valid ? (f.acceleration as Vec3) : null;
    const g = f.gyroscope.valid ? (f.gyroscope as Vec3) : null;
    const atRest =
      this.calibration.status === "success" &&
      this.stationary.update(a, g, f.monotonicMs);
    if (this.calibration.status !== "success") this.stationary.reset();
    // Host monotonic time drives integration; public sensor timestamps remain UTC epoch ms.
    const orientationReady =
      f.dataSource !== "LIVE" || this.calibration.status === "success";
    f.orientation = this.estimator.update(
      orientationReady ? a : null,
      orientationReady ? g : null,
      f.monotonicMs,
      atRest,
    );
    if (f.orientation.valid) f.orientation.timestamp = f.timestamp;
    this.times.push(f.monotonicMs);
    while (this.times.length > 1 && this.times[0] < f.monotonicMs - 1000)
      this.times.shift();
    f.quality.sampleRateHz =
      this.times.length > 2
        ? ((this.times.length - 1) * 1000) / (f.monotonicMs - this.times[0])
        : null;
    f.quality.calibrated = this.calibration.status === "success";
    f.quality.calibrationStatus = this.calibration.status;
    f.quality.calibrationProgress = this.calibration.progress;
    f.quality.invalidReports = this.invalidReports;
    f.connection.error = this.error;
    this.frame = f;
    this.recorder.append(f);
    this.emit("frame", f);
    return true;
  }
  private invalidate(reason: string, connected = false) {
    this.frame = invalidateFrame(this.frame, reason, connected);
    this.frame.sequence = ++this.nextSequence;
    this.frame.monotonicMs = performance.now();
    if (this.calibration.status === "collecting")
      this.calibration.fail("通信が途切れました。再試行してください");
    this.estimator.reset();
    this.stationary.reset();
    this.times = [];
    this.recorder.append(this.frame);
    this.recorder.marker(this.frame.eventMarker);
    this.emit("frame", this.frame);
    this.emit("state", this.state());
  }
  async command(action: string, args: Record<string, unknown> = {}) {
    const recording = ["recording", "paused"].includes(
      this.recorder.state.state,
    );
    if (action === "mode" && recording)
      throw new Error("モードを変更する前に記録を終了してください");
    switch (action) {
      case "discover":
        return await this.discover();
      case "mode": {
        if (!["LIVE", "SIMULATION", "REPLAY"].includes(String(args.mode)))
          throw new Error("不正なモード");
        this.cancelLive();
        await this.native.disconnect();
        this.connected = false;
        this.device = null;
        this.mode = args.mode as Source;
        this.error = null;
        this.resetProcessing();
        this.frame = emptyFrame(this.mode);
        this.emit("frame", this.frame);
        break;
      }
      case "connect": {
        this.cancelLive();
        this.connected = false;
        await this.native.disconnect();
        this.error = null;
        this.resetProcessing();
        this.receivedAt = performance.now();
        if (this.mode === "REPLAY")
          throw new Error("再生はCSVを選択してください");
        if (this.mode === "SIMULATION") {
          this.connected = true;
          this.device = {
            id: "simulation-01",
            name: "Simulation Device",
            path: "simulation",
            vendorId: 0,
            productId: 0,
            verifiedHardware: false,
          };
        } else {
          const devices = await this.discover();
          const selected =
            devices.find((d) => d.path === args.path) ??
            (!args.path ? devices[0] : undefined);
          if (!selected)
            throw new Error(
              "Wiiリモコンが見つかりません。Windowsのペアリングと機器検索を確認してください",
            );
          try {
            await this.native.connect(selected.path);
            this.device = selected;
            this.liveTarget = selected;
            this.liveFaulted = false;
            this.connected = true;
          } catch (e) {
            this.connected = false;
            this.error = String(e);
            this.invalidate(this.error);
            throw e;
          }
        }
        break;
      }
      case "disconnect":
        this.cancelLive();
        await this.native.disconnect();
        this.connected = false;
        this.invalidate("手動切断");
        break;
      case "scenario":
        if (
          this.mode !== "SIMULATION" ||
          !SCENARIOS.includes(args.scenario as never)
        )
          throw new Error("模擬シナリオが不正です");
        this.sim.scenario = String(args.scenario);
        if (this.sim.scenario !== "disconnect" && this.device)
          this.connected = true;
        this.estimator.reset();
        break;
      case "calibrate":
        if (!this.connected || !this.frame.gyroscope.valid)
          throw new Error("有効なジャイロが必要です");
        this.calibration.begin();
        this.recorder.marker("calibration_started");
        break;
      case "simulation.tilt": {
        if (this.mode !== "SIMULATION" || !this.connected)
          throw new Error("手動入力は接続済みSIMULATION専用です");
        if (
          typeof args.x !== "number" ||
          typeof args.y !== "number" ||
          !Number.isFinite(args.x) ||
          !Number.isFinite(args.y) ||
          Math.abs(args.x) > 20 ||
          Math.abs(args.y) > 20
        )
          throw new Error("模擬傾斜は各軸-20〜20度です");
        this.sim.mazeTilt = { x: args.x, y: args.y };
        this.sim.scenario = "maze_control";
        break;
      }
      case "simulation.swing":
        if (this.mode !== "SIMULATION" || !this.connected)
          throw new Error("模擬スイングは接続済みSIMULATION専用です");
        if (performance.now() - this.sim.swingAt < 450)
          throw new Error("少し待ってから振ってください");
        this.sim.scenario = "tennis_swing";
        this.sim.swingAt = performance.now();
        break;
      case "zero":
        if (this.mode === "LIVE" && this.calibration.status !== "success")
          throw new Error("先に机上で静止校正を完了してください");
        if (!this.frame.orientation.valid)
          throw new Error("姿勢推定が無効です");
        this.estimator.zero();
        this.recorder.marker("orientation_zero");
        break;
      case "record.start":
        if (!this.connected || this.mode === "REPLAY")
          throw new Error("記録にはLIVE/SIMULATION接続が必要です");
        this.recorder.begin(
          String(args.note ?? "").slice(0, 4000),
          String(args.conditions ?? "").slice(0, 4000),
          {
            dataSource: this.mode,
            device: this.device,
            calibration: {
              bias: this.calibration.bias,
              status: this.calibration.status,
            },
            sensorDecoding:
              this.mode === "LIVE"
                ? this.native.sensorDecodingMetadata()
                : null,
            limitations:
              "Experimental prototype; accuracy unverified; orientation is not joint angle",
          },
        );
        try {
          this.tennis.begin(
            this.recorder.state.id!,
            this.mode,
            this.frame.deviceId,
            this.recorder.state.conditions,
          );
        } catch (e) {
          await this.recorder.stop({ tennisObservationError: String(e) });
          this.emit("state", this.state());
          throw e;
        }
        break;
      case "tennis.trial":
        if (
          !["recording", "paused"].includes(this.recorder.state.state) ||
          args.sessionId !== this.recorder.state.id
        )
          throw new Error("予測課題の記録が変更または終了しました");
        return this.tennis.append(
          args.sessionId,
          args.observation,
          this.mode,
          this.frame.sequence,
        );
      case "record.pause":
        this.recorder.pause();
        break;
      case "record.resume":
        this.recorder.resume();
        break;
      case "record.stop": {
        if (
          args.sessionId !== undefined &&
          args.sessionId !== this.recorder.state.id
        )
          throw new Error("記録のセッションが変わりました");
        const summary =
          args.gameResult === undefined
            ? undefined
            : gameSummary(
                args.gameResult,
                this.recorder.state.id,
                this.mode,
                this.recorder.state.conditions,
              );
        this.tennis.finish(
          this.recorder.state.id,
          summary !== undefined,
          (summary as { observationTrialCount?: number })
            ?.observationTrialCount,
        );
        await this.recorder.stop({
          ...(summary === undefined ? {} : { gameResult: summary }),
          finalCalibration: {
            bias: this.calibration.bias,
            status: this.calibration.status,
          },
          finalSensorDecoding:
            this.mode === "LIVE" ? this.native.sensorDecodingMetadata() : null,
        });
        break;
      }
      case "marker":
        if (
          args.sessionId !== undefined &&
          args.sessionId !== this.recorder.state.id
        )
          throw new Error("記録のセッションが変わりました");
        this.recorder.marker(String(args.text ?? "marker").slice(0, 100));
        this.recorder.append({
          ...this.frame,
          eventMarker: String(args.text ?? "marker").slice(0, 100),
        });
        break;
      default:
        throw new Error("不明なコマンド");
    }
    this.emit("state", this.state());
    return this.state();
  }
  persistCalibration() {
    if (this.calibration.status !== "success" || !this.device) return;
    mkdirSync(this.profiles, { recursive: true });
    const id = createHash("sha256").update(this.device.id).digest("hex");
    writeFileSync(
      join(this.profiles, id + ".json"),
      JSON.stringify(
        {
          device: this.device,
          mode: this.mode,
          bias: this.calibration.bias,
          calibratedAt: new Date().toISOString(),
          note: "履歴として保存。再接続時には再校正が必要",
        },
        null,
        2,
      ),
    );
  }
}
