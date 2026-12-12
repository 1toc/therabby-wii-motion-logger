import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { readTennisSettings } from "../../shared/tennis-game.js";
import {
  readTennisContext,
  readTennisObservation,
  type TennisAssessment,
} from "../../shared/tennis-spatial.js";
import type { Source } from "../../shared/types.js";

export class TennisStore {
  private active: TennisAssessment | null = null;
  private flightMs = 0;
  constructor(private folder: string) {}
  begin(
    sessionId: string,
    source: Source,
    deviceId: string,
    conditions: string,
  ) {
    this.active = null;
    let c;
    try {
      c = JSON.parse(conditions);
    } catch {
      return;
    }
    if (c.game !== "swing-tennis" || !c.spatialProtocol) return;
    const settings = readTennisSettings(c),
      protocol = settings.spatialProtocol!;
    if (source === "REPLAY")
      throw new Error("再生データを予測課題へ記録できません");
    this.flightMs = settings.flightMs;
    this.active = {
      schemaVersion: 1,
      sessionId,
      dataSource: source,
      deviceId,
      startedAt: new Date().toISOString(),
      endedAt: null,
      state: "recording",
      difficulty: settings.difficulty,
      protocol,
      context: readTennisContext(c.context),
      trials: [],
      activeMs: 0,
      clientReported: true,
    };
    this.persist();
  }
  append(id: unknown, value: unknown, source: Source, maxSequence: number) {
    const a = this.active;
    if (
      !a ||
      id !== a.sessionId ||
      a.state !== "recording" ||
      source !== a.dataSource
    )
      throw new Error("予測課題の記録ID・ソースが一致しません");
    const t = readTennisObservation(value, a.protocol, this.flightMs);
    if (
      t.samples.some((s) => s.sequence > maxSequence) ||
      t.swings.some((s) => s.sequence > maxSequence)
    )
      throw new Error("未来のセンサー連番は記録できません");
    const previous = a.trials[t.flight.index - 1];
    if (previous) {
      if (JSON.stringify(previous) !== JSON.stringify(t))
        throw new Error("保存済みの配球記録は変更できません");
      return { trials: a.trials.length };
    }
    if (
      t.flight.index !== a.trials.length + 1 ||
      a.trials.length >= a.protocol.maxTrials
    )
      throw new Error("配球の順序または記録上限が不正です");
    const previousActiveMs = a.activeMs;
    a.trials.push(t);
    a.activeMs = Math.max(a.activeMs, t.flight.endedMs!);
    try {
      this.persist();
    } catch (e) {
      a.trials.pop();
      a.activeMs = previousActiveMs;
      throw e;
    }
    return { trials: a.trials.length };
  }
  finish(sessionId: string | null, complete: boolean, expectedCount?: number) {
    if (
      !this.active ||
      this.active.sessionId !== sessionId ||
      this.active.state !== "recording"
    )
      return;
    if (complete && expectedCount !== this.active.trials.length)
      throw new Error("配球記録の件数を確認できません");
    this.active.state = complete ? "complete" : "incomplete";
    this.active.endedAt = new Date().toISOString();
    try {
      this.persist();
    } catch (e) {
      this.active.state = "recording";
      this.active.endedAt = null;
      throw e;
    }
  }
  private persist() {
    if (!this.active) return;
    mkdirSync(this.folder, { recursive: true });
    const path = join(this.folder, `${this.active.sessionId}-tennis.json`);
    writeFileSync(path + ".tmp", JSON.stringify(this.active, null, 2));
    renameSync(path + ".tmp", path);
  }
  list() {
    if (!existsSync(this.folder)) return [];
    return readdirSync(this.folder)
      .filter((n) => /^[a-f0-9-]{36}-tennis\.json$/.test(n))
      .flatMap((name) => {
        try {
          return [{ name, time: statSync(join(this.folder, name)).mtimeMs }];
        } catch {
          return [];
        }
      })
      .sort((a, b) => b.time - a.time)
      .slice(0, 200)
      .flatMap(({ name }) => {
        try {
          const path = join(this.folder, name);
          if (statSync(path).size > 12 * 1024 * 1024) return [];
          const a = JSON.parse(readFileSync(path, "utf8")) as TennisAssessment;
          if (
            !a.context ||
            !Array.isArray(a.trials) ||
            !["LIVE", "SIMULATION"].includes(a.dataSource)
          )
            return [];
          return [
            {
              sessionId: a.sessionId,
              dataSource: a.dataSource,
              startedAt: a.startedAt,
              state: a.state,
              difficulty: a.difficulty,
              playMode: a.protocol.mode === "rally" ? "rally" : "prediction",
              context: a.context,
              trials: a.trials.length,
            },
          ];
        } catch {
          return [];
        }
      });
  }
}
