import {
  createWriteStream,
  writeFileSync,
  mkdirSync,
  type WriteStream,
} from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { COLUMNS, csvRow } from "./csv.js";
import type { Frame, RecordingState } from "../../shared/types.js";
export class Recorder {
  state: RecordingState = {
    id: null,
    state: "idle",
    samples: 0,
    durationMs: 0,
    note: "",
    conditions: "",
    error: null,
  };
  private stream: WriteStream | null = null;
  private start = 0;
  private metadata: Record<string, unknown> = {};
  private folder: string;
  private events: { timestamp: string; event: string }[] = [];
  constructor(folder: string) {
    this.folder = folder;
  }
  begin(note: string, conditions: string, metadata: Record<string, unknown>) {
    if (["recording", "paused"].includes(this.state.state))
      throw new Error("記録中です");
    mkdirSync(this.folder, { recursive: true });
    const id = randomUUID();
    this.start = performance.now();
    this.events = [];
    this.state = {
      id,
      state: "recording",
      samples: 0,
      durationMs: 0,
      note,
      conditions,
      error: null,
    };
    this.metadata = {
      schemaVersion: "0.1",
      softwareVersion: "0.1.0",
      startedAt: new Date().toISOString(),
      note,
      conditions,
      ...metadata,
    };
    this.stream = createWriteStream(join(this.folder, id + ".csv"), {
      flags: "wx",
    });
    this.stream.on("error", (e) => {
      this.state.state = "error";
      this.state.error = e.message;
    });
    this.stream.write("\uFEFF" + COLUMNS.join(",") + "\r\n");
    this.saveMetadata();
  }
  private saveMetadata() {
    if (this.state.id) {
      try {
        writeFileSync(
          join(this.folder, this.state.id + ".json"),
          JSON.stringify(
            { ...this.metadata, recording: this.state, events: this.events },
            null,
            2,
          ),
        );
      } catch (e) {
        this.state.state = "error";
        this.state.error = "メタデータを保存できません: " + String(e);
        if (this.stream && !this.stream.writableEnded) this.stream.end();
      }
    }
  }
  marker(event: string) {
    if (
      !this.state.id ||
      (!["recording", "paused"].includes(this.state.state) &&
        !["stopped", "disk_backpressure"].includes(event))
    )
      return;
    this.events.push({ timestamp: new Date().toISOString(), event });
  }
  append(f: Frame) {
    if (!this.stream || this.state.state !== "recording") return;
    this.state.durationMs = performance.now() - this.start;
    const accepted = this.stream.write(
      csvRow(f, this.state.id!, this.state.durationMs),
    );
    this.state.samples++;
    if (!accepted && this.stream.writableLength > 8 * 1024 * 1024) {
      this.state.state = "error";
      this.state.error = "ディスク書込が追いつきません。記録を停止しました";
      this.stream.end();
      this.marker("disk_backpressure");
      this.saveMetadata();
    }
  }
  pause() {
    if (this.state.state !== "recording") throw new Error("記録していません");
    this.state.state = "paused";
    this.marker("paused");
  }
  resume() {
    if (this.state.state !== "paused") throw new Error("一時停止していません");
    this.state.state = "recording";
    this.marker("resumed");
  }
  async stop(extra: Record<string, unknown> = {}) {
    if (!this.stream) return;
    const s = this.stream;
    this.stream = null;
    if (this.state.state !== "error") this.state.state = "stopped";
    this.state.durationMs = performance.now() - this.start;
    this.metadata = {
      ...this.metadata,
      ...extra,
      endedAt: new Date().toISOString(),
    };
    this.marker("stopped");
    await new Promise<void>((resolve) => {
      if (s.destroyed) resolve();
      else {
        s.once("error", () => resolve());
        s.end(() => resolve());
      }
    });
    this.saveMetadata();
  }
}
