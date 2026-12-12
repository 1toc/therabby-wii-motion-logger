import { useEffect, useRef, useState } from "react";
import type { Frame, HubState } from "../../../shared/types.js";
import {
  createBalanceSettings,
  DEFAULT_BALANCE_OPTIONS,
  balanceAngles,
  BalanceGame,
  BalanceNeutralWindow,
  readBalanceSettings,
  type BalanceEvent,
  type BalanceOptions,
  type BalanceResult,
} from "../../../shared/balance-game.js";

export type BalanceHubProps = {
  visible: boolean;
  inputEnabled: boolean;
  online: boolean;
  state: HubState | null;
  command: (action: string, args?: Record<string, unknown>) => Promise<any>;
  subscribeFrames: (listener: (frame: Frame) => void) => () => void;
};
type Stage =
  | "idle"
  | "centering"
  | "starting"
  | "running"
  | "saving"
  | "finished"
  | "save_error";
const OPTIONS_KEY = "therabby.balance.options.v1",
  RESULT_KEY = "therabby.balance.last.v1";
function restoreOptions(): BalanceOptions {
  try {
    const s = readBalanceSettings(
      JSON.parse(
        localStorage.getItem(OPTIONS_KEY) ??
          JSON.stringify(DEFAULT_BALANCE_OPTIONS),
      ),
    );
    return { difficulty: s.difficulty };
  } catch {
    return DEFAULT_BALANCE_OPTIONS;
  }
}
function restoreResult(): BalanceResult | null {
  try {
    const r = JSON.parse(localStorage.getItem(RESULT_KEY) ?? "null");
    if (
      r?.game !== "balance-holes" ||
      r.version !== 1 ||
      !["LIVE", "SIMULATION"].includes(r.dataSource) ||
      typeof r.sessionId !== "string" ||
      !Array.isArray(r.path) ||
      !r.finalPosition ||
      !Number.isFinite(r.activeMs)
    )
      return null;
    return { ...r, settings: readBalanceSettings(r.settings) };
  } catch {
    return null;
  }
}

export function useBalanceGame(props: BalanceHubProps) {
  const [, redraw] = useState(0),
    [options, setOptions] = useState<BalanceOptions>(restoreOptions),
    [restored] = useState(restoreResult);
  const ctx = useRef(props);
  ctx.current = props;
  const stage = useRef<Stage>(
    restored
      ? restored.motionRecordingSaved
        ? "finished"
        : "save_error"
      : "idle",
  );
  const result = useRef<BalanceResult | null>(restored),
    engine = useRef<BalanceGame | null>(null);
  const sample = useRef<{ frame: Frame; at: number } | null>(null),
    neutral = useRef(new BalanceNeutralWindow());
  const pending = useRef({
    settings: createBalanceSettings(),
    source: "LIVE" as "LIVE" | "SIMULATION",
    deviceId: "",
  });
  const owned = useRef<string | null>(restored?.sessionId ?? null),
    startedAt = useRef(""),
    ending = useRef(false);
  const queue = useRef(Promise.resolve()),
    message = useRef(""),
    feedback = useRef(""),
    logError = useRef<string | null>(null);
  const held = useRef(new Set<string>()),
    demo = useRef({ x: 0, y: 0 });
  const refresh = () => redraw((n) => n + 1);
  const live = () =>
    !!(
      ctx.current.visible &&
      ctx.current.inputEnabled &&
      ctx.current.online &&
      !document.hidden &&
      ctx.current.state?.connected &&
      ctx.current.state.mode !== "REPLAY" &&
      sample.current &&
      performance.now() - sample.current.at <= 500 &&
      sample.current.frame.dataSource === ctx.current.state.mode &&
      balanceAngles(sample.current.frame)
    );
  const owns = () =>
    !!owned.current && ctx.current.state?.recording.id === owned.current;
  const recording = () =>
    owns() && ctx.current.state?.recording.state === "recording";
  function log(text: string) {
    queue.current = queue.current
      .then(async () => {
        if (
          !owns() ||
          !["recording", "paused"].includes(ctx.current.state!.recording.state)
        )
          throw new Error("水平キープの記録が終了または変更されました");
        await ctx.current.command("marker", { sessionId: owned.current, text });
      })
      .catch((e) => {
        logError.current = String(e);
        engine.current?.pause(
          performance.now(),
          "イベントを記録できません。終了して保存状態を確認してください。",
        );
        refresh();
      });
    return queue.current;
  }
  async function sendDemo(x: number, y: number) {
    if (demo.current.x === x && demo.current.y === y) return;
    demo.current = { x, y };
    if (ctx.current.state?.mode !== "SIMULATION") return;
    try {
      await ctx.current.command("simulation.tilt", { x, y });
    } catch (e) {
      message.current = String(e);
      engine.current?.pause(
        performance.now(),
        "模擬入力に失敗しました。再開前に接続を確認してください。",
      );
      refresh();
    }
  }
  async function stopDemo() {
    held.current.clear();
    await sendDemo(0, 0);
  }
  function pause(reason: string) {
    const g = engine.current;
    if (stage.current !== "running" || g?.phase !== "playing") return;
    g.pause(performance.now(), reason);
    void stopDemo();
    void log(`balance_pause:ms=${Math.round(g.elapsed(performance.now()))}`);
    refresh();
  }
  async function beginRecording(center: { x: number; y: number }) {
    stage.current = "starting";
    refresh();
    const p = pending.current;
    try {
      const state = (await ctx.current.command("record.start", {
        note: "水平キープ / balance-holes v1",
        conditions: JSON.stringify({
          game: "balance-holes",
          input: "accelerometer_2d",
          ...p.settings,
          neutral: center,
          axes: "right edge down => right; IR tip down => up",
          pause: "raw sensor CSV continues; active game time excludes pauses",
        }),
      })) as HubState;
      if (!state.recording.id || state.recording.state !== "recording")
        throw new Error("記録を開始できません");
      owned.current = state.recording.id;
      ctx.current = { ...ctx.current, state };
      startedAt.current = new Date().toISOString();
      engine.current = new BalanceGame(
        p.source,
        p.deviceId,
        center,
        performance.now(),
        p.settings,
      );
      await log(
        `balance_start:nx=${center.x.toFixed(3)}:ny=${center.y.toFixed(3)}:seq=${sample.current?.frame.sequence}`,
      );
      if (p.source === "SIMULATION")
        await ctx.current.command("simulation.tilt", { x: 0, y: 0 });
      stage.current = "running";
      if (!live() || sample.current?.frame.deviceId !== p.deviceId)
        pause("接続と画面を確認して再開してください。");
    } catch (e) {
      message.current = String(e);
      if (owned.current && engine.current) {
        stage.current = "running";
        pause("開始処理を確認できません。終了して保存を確認してください。");
      } else stage.current = "idle";
    }
    refresh();
  }
  async function start() {
    if (!live()) return;
    if (["recording", "paused"].includes(ctx.current.state!.recording.state)) {
      message.current =
        "別の記録中です。先にそのゲームや記録を終了してください。";
      refresh();
      return;
    }
    pending.current = {
      settings: createBalanceSettings(options),
      source: ctx.current.state!.mode as "LIVE" | "SIMULATION",
      deviceId: sample.current!.frame.deviceId,
    };
    owned.current = null;
    result.current = null;
    engine.current = null;
    queue.current = Promise.resolve();
    ending.current = false;
    message.current = "";
    feedback.current = "";
    logError.current = null;
    neutral.current.reset();
    held.current.clear();
    demo.current = { x: 0, y: 0 };
    if (pending.current.source === "SIMULATION") {
      stage.current = "starting";
      refresh();
      try {
        await ctx.current.command("scenario", { scenario: "still" });
      } catch (e) {
        stage.current = "idle";
        message.current = String(e);
        refresh();
        return;
      }
    }
    stage.current = "centering";
    refresh();
  }
  function events(items: BalanceEvent[]) {
    for (const e of items) {
      void log(
        `balance_${e.type}:seq=${e.sequence}:ms=${e.activeMs}:x=${e.x.toFixed(3)}:y=${e.y.toFixed(3)}`,
      );
      if (e.type === "fall")
        feedback.current = `落下しました（${engine.current!.falls}回）。水平に戻すと再開します。`;
      if (e.type === "retry")
        feedback.current =
          "新しいボールです。水平を保って10秒キープしましょう。";
      if (e.type === "pause") void stopDemo();
      if (e.type === "complete") void finish("completed");
    }
  }
  async function finish(reason: BalanceResult["reason"]) {
    const g = engine.current;
    if (!g || !owned.current || ending.current) return;
    ending.current = true;
    g.finish(performance.now());
    stage.current = "saving";
    refresh();
    result.current = {
      game: "balance-holes",
      version: 1,
      sessionId: owned.current,
      dataSource: g.source,
      deviceId: g.deviceId,
      startedAt: startedAt.current,
      endedAt: new Date().toISOString(),
      settings: g.settings,
      neutral: { ...g.neutral },
      finalPosition: { ...g.position },
      activeMs: Math.round(g.elapsed(performance.now())),
      falls: g.falls,
      keptMs: g.keptMs,
      bestMs: g.bestMs,
      reason,
      path: [...g.path],
      droppedPathSamples: g.droppedPathSamples,
      motionRecordingSaved: false,
      eventLogError: null,
    };
    await stopDemo();
    await log(
      `balance_end:${reason}:falls=${g.falls}:ms=${result.current.activeMs}`,
    );
    await save();
  }
  async function save() {
    const r = result.current;
    if (!r) return;
    stage.current = "saving";
    refresh();
    try {
      await queue.current;
      if (!owns())
        throw new Error(
          "記録が切り替わりました。結果CSVを保存し、元の動作CSVを確認してください。",
        );
      const current = ctx.current.state!.recording;
      if (["recording", "paused"].includes(current.state)) {
        r.eventLogError = logError.current;
        const { path: _path, ...summary } = r;
        const state = (await ctx.current.command("record.stop", {
          sessionId: r.sessionId,
          gameResult: summary,
        })) as HubState;
        if (
          state.recording.id !== r.sessionId ||
          state.recording.state !== "stopped" ||
          state.recording.error
        )
          throw new Error(
            state.recording.error ?? "保存の完了を確認できません",
          );
      } else if (current.state === "error")
        throw new Error(current.error ?? "保存エラー");
      r.motionRecordingSaved = true;
      r.eventLogError = logError.current;
      stage.current = "finished";
      message.current = "";
    } catch (e) {
      stage.current = "save_error";
      message.current = String(e);
      r.eventLogError = logError.current ?? String(e);
    }
    try {
      localStorage.setItem(RESULT_KEY, JSON.stringify(r));
    } catch {
      message.current +=
        " ブラウザーに結果を保持できません。結果CSVを保存してください。";
    }
    refresh();
  }
  async function resume() {
    const g = engine.current;
    if (!g || !live() || !owns() || logError.current) return;
    try {
      if (ctx.current.state!.recording.state === "paused") {
        const state = (await ctx.current.command("record.resume")) as HubState;
        ctx.current = { ...ctx.current, state };
      }
      if (!recording() || !live()) return;
      if (g.source === "SIMULATION") {
        // Reassert neutral even when a previous key-release command was lost.
        await ctx.current.command("simulation.tilt", { x: 0, y: 0 });
        held.current.clear();
        demo.current = { x: 0, y: 0 };
      }
      if (
        !recording() ||
        !live() ||
        !g.resume(sample.current!.frame, performance.now())
      )
        return;
      feedback.current = "";
      await log(
        `balance_resume:ms=${Math.round(g.elapsed(performance.now()))}`,
      );
    } catch (e) {
      message.current = String(e);
    }
    refresh();
  }
  function direction(key: string, down: boolean) {
    if (
      down &&
      (!live() ||
        !recording() ||
        engine.current?.source !== "SIMULATION" ||
        engine.current.phase !== "playing")
    )
      return;
    if (down) held.current.add(key);
    else held.current.delete(key);
    const amplitude = engine.current?.settings.fullScaleDegrees ?? 15;
    const x =
      (Number(held.current.has("ArrowRight")) -
        Number(held.current.has("ArrowLeft"))) *
      amplitude;
    const y =
      (Number(held.current.has("ArrowUp")) -
        Number(held.current.has("ArrowDown"))) *
      amplitude;
    void sendDemo(x, y);
  }
  const handlers = useRef({
    receive: (_f: Frame) => {},
    tick: () => {},
    key: (_e: KeyboardEvent) => {},
    blur: () => {},
  });
  handlers.current = {
    receive(f) {
      if (
        !sample.current ||
        f.sequence !== sample.current.frame.sequence ||
        f.deviceId !== sample.current.frame.deviceId ||
        f.dataSource !== sample.current.frame.dataSource
      )
        sample.current = { frame: f, at: performance.now() };
      if (stage.current === "centering") {
        if (
          !live() ||
          f.deviceId !== pending.current.deviceId ||
          f.dataSource !== pending.current.source
        ) {
          stage.current = "idle";
          message.current = "受信と接続を確認して、もう一度開始してください。";
          refresh();
          return;
        }
        const center = neutral.current.add(f, performance.now());
        if (center) void beginRecording(center);
      } else if (
        stage.current === "running" &&
        ctx.current.visible &&
        ctx.current.inputEnabled &&
        !document.hidden
      ) {
        if (!recording()) {
          pause("動作記録が停止中です。確認して再開してください。");
          return;
        }
        events(engine.current!.receive(f, performance.now()));
      }
    },
    tick() {
      if (stage.current === "centering" && !live()) {
        stage.current = "idle";
        message.current = "受信を確認して、もう一度開始してください。";
      }
      if (stage.current === "running") {
        const g = engine.current!;
        if (
          !ctx.current.visible ||
          !ctx.current.inputEnabled ||
          document.hidden
        )
          pause("画面を離れたため一時停止しました。");
        else if (!ctx.current.online || !ctx.current.state?.connected)
          pause("接続が切れました。確認して再開してください。");
        else if (
          !owns() ||
          ["stopped", "idle", "error"].includes(
            ctx.current.state!.recording.state,
          )
        )
          void finish("recording_ended");
        else if (!recording())
          pause("動作記録が一時停止されています。再開を押してください。");
        const previous = g.phase;
        g.tick(performance.now());
        if (previous === "playing" && g.phase === "paused") {
          void stopDemo();
          void log(
            `balance_pause:ms=${Math.round(g.elapsed(performance.now()))}`,
          );
        }
      }
      if (
        ctx.current.visible ||
        ["running", "saving", "starting"].includes(stage.current)
      )
        refresh();
    },
    key(e) {
      if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key))
        return;
      if (e.type === "keyup" && held.current.has(e.key)) {
        e.preventDefault();
        direction(e.key, false);
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        e.type !== "keydown" ||
        e.repeat ||
        !live() ||
        engine.current?.source !== "SIMULATION" ||
        engine.current.phase !== "playing" ||
        ["INPUT", "SELECT", "TEXTAREA"].includes(target?.tagName ?? "") ||
        target?.isContentEditable
      )
        return;
      e.preventDefault();
      direction(e.key, true);
    },
    blur() {
      pause("画面を離れたため一時停止しました。");
      void stopDemo();
    },
  };
  useEffect(
    () => props.subscribeFrames((f) => handlers.current.receive(f)),
    [props.subscribeFrames],
  );
  useEffect(() => {
    try {
      localStorage.setItem(OPTIONS_KEY, JSON.stringify(options));
    } catch {
      /* Selected options remain usable. */
    }
  }, [options]);
  useEffect(() => {
    const timer = setInterval(() => handlers.current.tick(), 50);
    const key = (e: KeyboardEvent) => handlers.current.key(e),
      blur = () => handlers.current.blur(),
      hidden = () => {
        if (document.hidden) handlers.current.blur();
      };
    window.addEventListener("keydown", key);
    window.addEventListener("keyup", key);
    window.addEventListener("blur", blur);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      clearInterval(timer);
      window.removeEventListener("keydown", key);
      window.removeEventListener("keyup", key);
      window.removeEventListener("blur", blur);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, []);
  const g = engine.current,
    r = result.current,
    done = ["finished", "save_error"].includes(stage.current),
    running = stage.current === "running";
  const locked = !["idle", "finished"].includes(stage.current);
  return {
    options,
    setOptions,
    stage: stage.current,
    g,
    r,
    done,
    running,
    locked,
    ready: live(),
    settings:
      done && r
        ? r.settings
        : (g?.settings ??
          (locked ? pending.current.settings : createBalanceSettings(options))),
    position: g?.position ?? r?.finalPosition,
    message: message.current,
    logError: logError.current,
    feedback: feedback.current,
    progress: neutral.current.progress,
    owns: owns(),
    start,
    resume,
    pause: () => pause("一時停止中です。構え直して再開してください。"),
    canResume:
      live() &&
      !!sample.current &&
      !!g?.eligible(sample.current.frame) &&
      owns() &&
      !logError.current,
    finish: () => finish("manual"),
    save,
    direction,
    cancel: () => {
      stage.current = "idle";
      neutral.current.reset();
      refresh();
    },
  };
}
