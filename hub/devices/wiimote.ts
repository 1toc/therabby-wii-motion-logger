import { EventEmitter } from "node:events";
import * as HID from "node-hid";
import {
  emptyFrame,
  vector,
  type DeviceInfo,
  type Frame,
} from "../../shared/types.js";
import {
  parseButtons,
  parseAcceleration,
  parseAccelCalibration,
  parseBasicIR,
  parseMotionPlus,
  parseMotionPlusCalibration,
  readMemory,
  writeMemory,
  type AccelCalibration,
  type MotionPlusCalibration,
} from "../sensors/decoder.js";
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
export interface DeviceAdapter {
  connect(path: string): Promise<void>;
  disconnect(): Promise<void>;
  on(event: "frame", listener: (frame: Frame) => void): unknown;
}
export class WiimoteDevice extends EventEmitter implements DeviceAdapter {
  constructor(
    private open: (path: string) => Promise<HID.HIDAsync> = (path) =>
      HID.HIDAsync.open(path),
  ) {
    super();
  }
  private handle: HID.HIDAsync | null = null;
  private calibration: AccelCalibration | null = null;
  private active = false;
  private sequence = 0;
  private id = "";
  private battery: number | null = null;
  private pending: {
    accept: (b: Buffer) => void;
    reject: (e: Error) => void;
  } | null = null;
  private closing = false;
  private initialized = false;
  private generation = 0;
  private closeTask: Promise<void> = Promise.resolve();
  private invalidGyroSince: number | null = null;
  private recovery: Promise<void> | null = null;
  private nextRecoveryAt = 0;
  private seenMotionPlus = false;
  private extensionStatus: boolean | null = null;
  private awaitingRecoveredSample = false;
  private motionPlusCalibration: MotionPlusCalibration | null = null;
  private motionPlusCalibrationHex: string | null = null;
  sensorDecodingMetadata() {
    return {
      motionPlusConversion: this.motionPlusCalibration
        ? "per_axis_factory_fast_slow_crc32"
        : "nominal_13.768_fast_ratio_2000_440",
      motionPlusCalibrationHex: this.motionPlusCalibrationHex,
      orientationIntegration: "quaternion_exponential_map",
    };
  }
  static async discover(): Promise<DeviceInfo[]> {
    return (await HID.devicesAsync(0x057e, 0))
      .filter((d) => [0x0306, 0x0330].includes(d.productId) && d.path)
      .map((d) => ({
        id: d.serialNumber || d.path!,
        name: d.product || "Nintendo Wii Remote",
        path: d.path!,
        vendorId: d.vendorId,
        productId: d.productId,
        verifiedHardware: false,
      }));
  }
  private async output(bytes: number[]) {
    const handle = this.handle,
      generation = this.generation;
    if (!handle || this.closing) throw new Error("HID disconnected");
    const count = await handle.write(bytes);
    if (
      this.closing ||
      generation !== this.generation ||
      handle !== this.handle
    )
      throw new Error("HID session changed");
    if (count < bytes.length)
      throw new Error(`HID short write: ${count}/${bytes.length}`);
  }
  private request(
    bytes: number[],
    match: (b: Buffer) => Uint8Array | null,
  ): Promise<Uint8Array> {
    if (this.pending)
      return Promise.reject(new Error("HID transaction already pending"));
    return new Promise((resolve, reject) => {
      const done = () => {
        clearTimeout(timer);
        if (this.pending === transaction) this.pending = null;
      };
      const timer = setTimeout(() => {
        done();
        reject(new Error(`HID response timeout: 0x${bytes[0].toString(16)}`));
      }, 1500);
      const transaction = {
        accept: (b: Buffer) => {
          try {
            const result = match(b);
            if (result) {
              done();
              resolve(result);
            }
          } catch (e) {
            done();
            reject(e);
          }
        },
        reject: (e: Error) => {
          done();
          reject(e);
        },
      };
      this.pending = transaction;
      this.output(bytes).catch((e) => {
        done();
        reject(e);
      });
    });
  }
  private async write(address: number, data: number[]) {
    await this.request(writeMemory(address, data), (b) => {
      if (b[0] !== 0x22 || b[3] !== 0x16) return null;
      if (b[4]) throw new Error(`HID register write error ${b[4]}`);
      return b;
    });
    await delay(55);
  }
  private async read(address: number, length: number, register = true) {
    // All v0.1 reads fit within one <=16 byte response. Do not accept an unrelated address.
    return this.request(readMemory(address, length, register), (b) => {
      if (
        b[0] !== 0x21 ||
        b.length < 6 ||
        ((b[4] << 8) | b[5]) !== (address & 0xffff)
      )
        return null;
      if (b[3] & 15) throw new Error(`HID memory read error ${b[3] & 15}`);
      const count = (b[3] >> 4) + 1;
      if (count < length || b.length < 6 + count)
        throw new Error("Short HID memory response");
      return b.subarray(6, 6 + length);
    });
  }
  private async initializeMotionPlus(force: boolean, generation: number) {
    const check = () => {
      if (this.closing || generation !== this.generation)
        throw new Error("HID session changed");
    };
    const read = async (address: number) => {
      check();
      const value = await this.read(address, 6);
      check();
      return value;
    };
    const write = async (address: number, value: number) => {
      check();
      await this.write(address, [value]);
      check();
    };
    const isActive = (id: Uint8Array) =>
      id[2] === 0xa4 && id[4] === 4 && id[5] === 5;
    if (force) {
      // An active ID alone is insufficient: some units keep reporting FF after
      // a stream interruption. Deactivate, then activate the actual sensor again.
      let active = false;
      try {
        active = isActive(await read(0xa400fa));
      } catch {
        check();
      }
      if (active) await write(0xa400f0, 0x55);
    }
    let inactive: Uint8Array | null = null;
    try {
      inactive = await read(0xa600fa);
    } catch {
      check();
    }
    if (inactive?.[2] === 0xa6 && inactive[5] === 5) {
      await write(0xa600f0, 0x55);
      await write(0xa600fe, 0x04);
    }
    if (!isActive(await read(0xa400fa)))
      throw new Error("MotionPlus identifier not active");
    const previousConversion = JSON.stringify(this.motionPlusCalibration);
    try {
      check();
      const first = await this.read(0xa40020, 16);
      check();
      const second = await this.read(0xa40030, 16);
      check();
      const bytes = Uint8Array.from([...first, ...second]);
      this.motionPlusCalibration = parseMotionPlusCalibration(bytes);
      this.motionPlusCalibrationHex = Buffer.from(bytes).toString("hex");
    } catch (error) {
      check();
      this.motionPlusCalibration = null;
      this.motionPlusCalibrationHex = null;
      this.emit(
        "warning",
        new Error(
          `MotionPlusの工場校正値を使用できません。公称換算で継続します: ${String(error)}`,
        ),
      );
    }
    // UID/checksum bytes can differ without changing any zero or scale.
    // Only a semantic conversion change invalidates the existing bias.
    if (previousConversion !== JSON.stringify(this.motionPlusCalibration))
      this.emit("motionplus-calibration-changed");
    return true;
  }
  private scheduleMotionPlusRecovery() {
    const now = performance.now();
    if (
      this.closing ||
      !this.initialized ||
      this.pending ||
      this.recovery ||
      now < this.nextRecoveryAt
    )
      return;
    const generation = this.generation;
    this.nextRecoveryAt = now + 2000;
    this.active = false;
    const operation = (async () => {
      try {
        await this.initializeMotionPlus(true, generation);
        if (this.closing || generation !== this.generation) return;
        this.active = true;
        this.seenMotionPlus = true;
        this.invalidGyroSince = null;
        this.awaitingRecoveredSample = true;
        await this.output([0x12, 0x04, 0x37]);
        this.emit("motionplus-reinitialized");
      } catch (error) {
        if (!this.closing && generation === this.generation)
          this.emit(
            "warning",
            new Error(
              `MotionPlusの受信を復旧できません。装着状態を確認してください: ${String(error)}`,
            ),
          );
      } finally {
        if (generation === this.generation)
          this.nextRecoveryAt = performance.now() + 2000;
      }
    })();
    this.recovery = operation;
    void operation.finally(() => {
      if (this.recovery === operation) this.recovery = null;
    });
  }
  async connect(path: string) {
    const generation = ++this.generation;
    this.closing = true;
    this.initialized = false;
    this.pending?.reject(new Error("HID session changed"));
    const check = () => {
      if (generation !== this.generation)
        throw new Error("HID session changed");
    };
    await this.closeHandle();
    check();
    this.closing = false;
    this.initialized = false;
    this.active = false;
    this.calibration = null;
    this.battery = null;
    this.invalidGyroSince = null;
    this.recovery = null;
    this.nextRecoveryAt = 0;
    this.seenMotionPlus = false;
    this.extensionStatus = null;
    this.awaitingRecoveredSample = false;
    this.motionPlusCalibration = null;
    this.motionPlusCalibrationHex = null;
    this.id = path;
    this.sequence = 0;
    const handle = await this.open(path);
    if (generation !== this.generation || this.closing) {
      await handle.close();
      throw new Error("HID session changed");
    }
    this.handle = handle;
    handle.on("data", (b) => {
      if (
        !this.closing &&
        generation === this.generation &&
        handle === this.handle
      )
        this.receive(b);
    });
    handle.on("error", (e) => {
      if (
        this.closing ||
        generation !== this.generation ||
        handle !== this.handle
      )
        return;
      this.initialized = false;
      this.pending?.reject(e);
      this.emit("fault", e);
    });
    const sessionOutput = async (bytes: number[]) => {
      check();
      await this.output(bytes);
      check();
    };
    const sessionWrite = async (address: number, data: number[]) => {
      check();
      await this.write(address, data);
      check();
    };
    const sessionRead = async (
      address: number,
      length: number,
      register = true,
    ) => {
      check();
      const data = await this.read(address, length, register);
      check();
      return data;
    };
    try {
      await sessionOutput([0x11, 0x10]);
      await sessionOutput([0x15, 0]);
      try {
        this.calibration = parseAccelCalibration(
          await sessionRead(0x16, 10, false),
        );
      } catch (e) {
        check();
        this.emit(
          "warning",
          new Error(`加速度の工場校正値が読めません: ${String(e)}`),
        );
      }
      try {
        const active = await this.initializeMotionPlus(false, generation);
        check();
        this.active = active;
        this.seenMotionPlus = this.active;
      } catch (e) {
        check();
        this.active = false;
        if (!this.active)
          this.emit(
            "warning",
            new Error(`MotionPlusは未確認です: ${String(e)}`),
          );
      }
      // Basic IR mode is compatible with report 0x37 and its 6 extension bytes.
      let irReady = false;
      try {
        await sessionOutput([0x13, 0x04]);
        await delay(55);
        await sessionOutput([0x1a, 0x04]);
        await delay(55);
        await sessionWrite(0xb00030, [0x08]);
        await sessionWrite(
          0xb00000,
          [0x02, 0x00, 0x00, 0x71, 0x01, 0x00, 0xaa, 0x00, 0x64],
        );
        await sessionWrite(0xb0001a, [0x63, 0x03]);
        await sessionWrite(0xb00033, [0x01]);
        await sessionWrite(0xb00030, [0x08]);
        irReady = true;
      } catch (e) {
        check();
        this.emit(
          "warning",
          new Error(`IR初期化失敗。加速度/拡張のみ継続: ${String(e)}`),
        );
      }
      this.irReady = irReady;
      await sessionOutput([0x12, 0x04, 0x37]);
      check();
      this.initialized = true;
    } catch (e) {
      if (generation === this.generation) await this.disconnect();
      throw e;
    }
  }
  private irReady = false;
  private receive(b: Buffer) {
    if (this.closing) return;
    this.pending?.accept(b);
    if (b[0] === 0x20 && b.length >= 7) {
      this.battery = Math.min(100, Math.round((b[6] / 192) * 100));
      const attached = !!(b[3] & 2),
        changed =
          this.extensionStatus !== null && attached !== this.extensionStatus;
      this.extensionStatus = attached;
      if (this.initialized) {
        const generation = this.generation;
        this.output([0x12, 0x04, 0x37]).catch((e) => {
          if (!this.closing && generation === this.generation)
            this.emit("fault", e);
        });
        if (changed) this.scheduleMotionPlusRecovery();
      }
      return;
    }
    if (!this.initialized || b[0] !== 0x37) return;
    if (b.length < 22) {
      this.emit("invalid", "Short 0x37 report");
      return;
    }
    try {
      const f = emptyFrame("LIVE", this.id);
      f.timestamp = Date.now();
      f.monotonicMs = performance.now();
      f.sequence = ++this.sequence;
      f.quality.stale = false;
      f.connection = {
        connected: true,
        motionPlusConnected: this.active,
        batteryPercent: this.battery,
        error: null,
      };
      f.buttons = {
        values: parseButtons(b.subarray(1, 3)),
        valid: true,
        timestamp: f.timestamp,
      };
      if (this.calibration)
        f.acceleration = {
          ...parseAcceleration(b.subarray(1, 6), this.calibration),
          unit: "g",
          valid: true,
          timestamp: f.timestamp,
        };
      if (this.irReady) {
        const points = parseBasicIR(b.subarray(6, 16));
        f.infrared = {
          pointCount: points.length,
          points,
          valid: true,
          timestamp: f.timestamp,
        };
      }
      const g = this.active
        ? parseMotionPlus(
            b.subarray(16, 22),
            undefined,
            this.motionPlusCalibration,
          )
        : null;
      if (g) {
        this.invalidGyroSince = null;
        if (this.awaitingRecoveredSample) {
          this.awaitingRecoveredSample = false;
          this.emit("motionplus-recovered");
        }
      } else if (this.seenMotionPlus) {
        this.invalidGyroSince ??= f.monotonicMs;
        if (f.monotonicMs - this.invalidGyroSince >= 250)
          this.scheduleMotionPlusRecovery();
      }
      f.gyroscope = g
        ? { ...g.rate, unit: "deg/s", valid: true, timestamp: f.timestamp }
        : vector("deg/s");
      f.extension.type = this.active ? "motion_plus" : null;
      this.emit("frame", f);
    } catch (e) {
      this.emit("invalid", String(e));
    }
  }
  async disconnect() {
    this.generation++;
    this.closing = true;
    this.initialized = false;
    this.pending?.reject(new Error("HID disconnected"));
    await this.closeHandle();
  }
  private closeHandle() {
    const h = this.handle;
    this.handle = null;
    if (h) {
      h.removeAllListeners();
      this.closeTask = this.closeTask.catch(() => {}).then(() => h.close());
    }
    return h ? this.closeTask : this.closeTask.catch(() => {});
  }
}
