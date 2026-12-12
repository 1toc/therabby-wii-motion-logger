import { useEffect, useRef, useState } from "react";
import type { Frame, HubState } from "../../../shared/types.js";
import {
  accelerometerTilt,
  createGameSettings,
  DEFAULT_GAME_OPTIONS,
  gameResultCSV,
  NeutralWindow,
  TILT_GAME,
  TARGET_WIDTH_LABELS,
  readGameSettings,
  TiltGame,
  type GameAttempt,
  type GameResult,
  type GameSource,
  type GameOptions,
  type GameSettings,
} from "../../../shared/tilt-game.js";

type Props = {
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
const CACHE_KEY = "therabby.tilt-game.last.v1";
const OPTIONS_KEY = "therabby.tilt-game.options.v1";
const time = (ms: number) => `${(ms / 1000).toFixed(1)} 秒`;
function restoreOptions(): GameOptions {
  try {
    const s = readGameSettings(
      JSON.parse(
        localStorage.getItem(OPTIONS_KEY) ??
          JSON.stringify(DEFAULT_GAME_OPTIONS),
      ),
    );
    return {
      fullScaleDegrees: s.fullScaleDegrees,
      targetWidth: s.targetWidth,
      targetCount: s.targetCount,
    };
  } catch {
    return DEFAULT_GAME_OPTIONS;
  }
}
const settingsLabel = (s: GameSettings) =>
  `感度 ${s.fullScaleDegrees}° / 枠 ${TARGET_WIDTH_LABELS[s.targetWidth]} / 目標 ${s.targetCount}回`;
function restoreResult(): GameResult | null {
  try {
    const r = JSON.parse(localStorage.getItem(CACHE_KEY) ?? "null");
    const valid =
      r?.game === "tilt-target" &&
      r.version === 1 &&
      typeof r.sessionId === "string" &&
      Array.isArray(r.attempts) &&
      ["LIVE", "SIMULATION"].includes(r.dataSource);
    return valid ? { ...r, settings: readGameSettings(r.settings) } : null;
  } catch {
    return null;
  }
}
function download(text: string, type: string, filename: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function TiltGamePanel(props: Props) {
  const [, redraw] = useState(0);
  const [options, setOptions] = useState<GameOptions>(restoreOptions);
  const pendingSettings = useRef(TILT_GAME);
  const [restored] = useState(restoreResult);
  const result = useRef<GameResult | null>(restored);
  const stage = useRef<Stage>(
    restored
      ? restored.motionRecordingSaved
        ? "finished"
        : "save_error"
      : "idle",
  );
  const engine = useRef<TiltGame | null>(null),
    neutral = useRef(new NeutralWindow());
  const context = useRef(props);
  context.current = props;
  const sample = useRef<{ frame: Frame; at: number } | null>(null);
  const identity = useRef<{ source: GameSource; deviceId: string } | null>(
    null,
  );
  const ownedId = useRef<string | null>(restored?.sessionId ?? null),
    startedAt = useRef("");
  const message = useRef(""),
    feedback = useRef(""),
    logError = useRef<string | null>(null);
  const queue = useRef(Promise.resolve()),
    finishing = useRef(false);
  const refresh = () => redraw((n) => n + 1);
  const live = () => {
    const c = context.current,
      s = sample.current;
    return !!(
      c.visible &&
      c.inputEnabled &&
      c.online &&
      !document.hidden &&
      c.state?.connected &&
      c.state.mode !== "REPLAY" &&
      s &&
      performance.now() - s.at <= TILT_GAME.freshnessMs &&
      s.frame.dataSource === c.state.mode &&
      accelerometerTilt(s.frame) !== null
    );
  };
  const ownsRecording = () =>
    context.current.state?.recording.id === ownedId.current &&
    ownedId.current !== null;
  function log(text: string) {
    queue.current = queue.current
      .then(async () => {
        if (
          !ownsRecording() ||
          !["recording", "paused"].includes(
            context.current.state!.recording.state,
          )
        )
          throw new Error("ゲームの記録が終了または変更されました");
        await context.current.command("marker", {
          text,
          sessionId: ownedId.current,
        });
      })
      .catch((e) => {
        logError.current = String(e);
        engine.current?.pause(
          performance.now(),
          "記録に失敗しました。終了して保存状況を確認してください。",
        );
        refresh();
      });
    return queue.current;
  }
  function pause(reason: string) {
    const g = engine.current;
    if (stage.current !== "running" || g?.phase !== "playing") return;
    g.pause(performance.now(), reason);
    void log(`tilt_pause:ms=${Math.round(g.elapsed(performance.now()))}`);
    refresh();
  }
  async function beginRecording(neutralDegrees: number) {
    stage.current = "starting";
    refresh();
    const id = identity.current!;
    try {
      const state = (await context.current.command("record.start", {
        note: "傾けてターゲット / tilt-target v1",
        conditions: JSON.stringify({
          game: "tilt-target",
          input: "accelerometer",
          neutralDegrees,
          ...pendingSettings.current,
          positiveTilt: "right edge down moves ball right",
          pause: "sensor CSV continues; active game timer excludes pauses",
        }),
      })) as HubState;
      if (!state.recording.id || state.recording.state !== "recording")
        throw new Error("記録を開始できませんでした");
      ownedId.current = state.recording.id;
      startedAt.current = new Date().toISOString();
      engine.current = new TiltGame(
        id.source,
        id.deviceId,
        neutralDegrees,
        performance.now(),
        pendingSettings.current,
      );
      stage.current = "running";
      // The result arrives with the current state; retain it until the next React render.
      context.current = { ...context.current, state };
      await log(
        `tilt_start:neutral=${neutralDegrees.toFixed(3)}:seq=${sample.current?.frame.sequence ?? -1}`,
      );
      if (!live() || sample.current?.frame.deviceId !== id.deviceId)
        pause("画面と接続を確認して、再開を押してください。");
    } catch (e) {
      message.current = String(e);
      stage.current = "idle";
    }
    refresh();
  }
  async function start() {
    if (!live()) return;
    const c = context.current;
    if (["recording", "paused"].includes(c.state!.recording.state)) {
      message.current =
        "別の記録中です。上部の「終了」で記録を終えてから開始してください。";
      refresh();
      return;
    }
    result.current = null;
    pendingSettings.current = createGameSettings(options);
    engine.current = null;
    ownedId.current = null;
    logError.current = null;
    message.current = "";
    feedback.current = "";
    finishing.current = false;
    queue.current = Promise.resolve();
    neutral.current.reset();
    identity.current = {
      source: c.state!.mode as GameSource,
      deviceId: sample.current!.frame.deviceId,
    };
    if (c.state!.mode === "SIMULATION") {
      stage.current = "starting";
      refresh();
      try {
        await c.command("scenario", { scenario: "still" });
      } catch (e) {
        message.current = String(e);
        stage.current = "idle";
        refresh();
        return;
      }
    }
    stage.current = "centering";
    refresh();
  }
  function attempt(a: GameAttempt | null) {
    if (!a) return;
    const g = engine.current!;
    feedback.current = a.hit
      ? `成功！ ${g.hits} / ${g.settings.targetCount}`
      : "枠の外でした。ボール全体を枠に入れて、もう一度。";
    void log(
      `tilt_${a.hit ? "hit" : "miss"}:seq=${a.sequence}:ms=${a.activeMs}:x=${a.ballX.toFixed(3)}:t=${a.targetX}`,
    );
    if (g.phase === "finished") void finish("completed");
    refresh();
  }
  function confirmOnScreen() {
    if (
      !live() ||
      !ownsRecording() ||
      context.current.state?.recording.state !== "recording"
    )
      return;
    attempt(engine.current?.confirm(performance.now()) ?? null);
  }
  async function finish(reason: GameResult["reason"]) {
    const g = engine.current;
    if (!g || finishing.current || !ownedId.current) return;
    finishing.current = true;
    g.finish(performance.now());
    stage.current = "saving";
    refresh();
    const draft: GameResult = {
      game: "tilt-target",
      version: 1,
      sessionId: ownedId.current,
      dataSource: g.source,
      deviceId: g.deviceId,
      startedAt: startedAt.current,
      endedAt: new Date().toISOString(),
      neutralDegrees: g.neutralDegrees,
      settings: g.settings,
      successCount: g.hits,
      missCount: g.misses,
      activeMs: Math.round(g.elapsed(performance.now())),
      reason,
      attempts: [...g.attempts],
      eventLogError: null,
      motionRecordingSaved: false,
    };
    result.current = draft;
    await log(
      `tilt_end:${reason}:h=${g.hits}:m=${g.misses}:ms=${draft.activeMs}`,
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
      if (ownsRecording()) {
        const current = context.current.state!.recording;
        if (["recording", "paused"].includes(current.state)) {
          r.eventLogError = logError.current;
          const { attempts: _attempts, ...summary } = r;
          const s = (await context.current.command("record.stop", {
            sessionId: r.sessionId,
            gameResult: summary,
          })) as HubState;
          if (
            s.recording.id !== r.sessionId ||
            s.recording.state !== "stopped" ||
            s.recording.error
          )
            throw new Error(
              s.recording.error ?? "記録の終了を確認できませんでした",
            );
        } else if (current.state === "error")
          throw new Error(current.error ?? "記録エラー");
      } else {
        // Do not stop a newer session owned by another screen/client.
        throw new Error(
          "記録が切り替わりました。ゲーム結果を保存し、記録・再生から元のCSVを確認してください。",
        );
      }
      r.eventLogError = logError.current;
      r.motionRecordingSaved = true;
      stage.current = "finished";
      message.current = "";
    } catch (e) {
      stage.current = "save_error";
      message.current = String(e);
      r.eventLogError = logError.current ?? String(e);
    }
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(r));
    } catch {
      message.current +=
        " ブラウザーに結果を保持できません。結果CSVを保存してください。";
    }
    refresh();
  }
  async function resume() {
    const g = engine.current,
      s = sample.current;
    if (!g || !s || !live() || !ownsRecording() || logError.current) return;
    try {
      if (context.current.state!.recording.state === "paused") {
        const state = (await context.current.command(
          "record.resume",
        )) as HubState;
        context.current = { ...context.current, state };
      }
      if (context.current.state!.recording.state !== "recording") return;
      if (!live() || !g.resume(sample.current!.frame, performance.now()))
        return;
      feedback.current = "";
      await log(`tilt_resume:ms=${Math.round(g.elapsed(performance.now()))}`);
    } catch (e) {
      message.current = String(e);
    }
    refresh();
  }
  const callbacks = useRef({ receive: (_f: Frame) => {}, tick: () => {} });
  callbacks.current = {
    receive(f) {
      // Only a new sequence refreshes freshness; repeated frames cannot keep input alive.
      if (
        !sample.current ||
        f.sequence !== sample.current.frame.sequence ||
        f.deviceId !== sample.current.frame.deviceId ||
        f.dataSource !== sample.current.frame.dataSource
      )
        sample.current = { frame: f, at: performance.now() };
      if (stage.current === "centering") {
        const id = identity.current!;
        if (
          !live() ||
          f.deviceId !== id.deviceId ||
          f.dataSource !== id.source
        ) {
          stage.current = "idle";
          message.current =
            "接続または画面が変わりました。もう一度開始してください。";
          refresh();
          return;
        }
        const angle = neutral.current.add(f, performance.now());
        if (angle !== null) void beginRecording(angle);
      } else if (
        stage.current === "running" &&
        context.current.visible &&
        context.current.inputEnabled &&
        !document.hidden
      ) {
        if (
          !ownsRecording() ||
          context.current.state?.recording.state !== "recording"
        ) {
          pause("動作記録が停止中です。記録を確認して再開してください。");
          return;
        }
        const g = engine.current!,
          previous = g.phase;
        attempt(g.receive(f, performance.now()));
        if (previous === "playing" && g.phase === "paused")
          void log(`tilt_pause:ms=${Math.round(g.elapsed(performance.now()))}`);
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
          !context.current.inputEnabled ||
          !context.current.visible ||
          document.hidden
        )
          pause("画面を離れたため一時停止しました。");
        else if (!context.current.online || !context.current.state?.connected)
          pause("接続が切れました。接続を確認して再開してください。");
        else if (
          !ownsRecording() ||
          ["stopped", "idle", "error"].includes(
            context.current.state!.recording.state,
          )
        )
          void finish("recording_ended");
        else if (context.current.state!.recording.state === "paused")
          pause("動作記録が一時停止されています。再開を押してください。");
        const previous = g.phase;
        g.tick(performance.now());
        if (previous === "playing" && g.phase === "paused")
          void log(`tilt_pause:ms=${Math.round(g.elapsed(performance.now()))}`);
      }
      if (
        context.current.visible ||
        ["running", "saving", "starting"].includes(stage.current)
      )
        refresh();
    },
  };
  useEffect(
    () => props.subscribeFrames((f) => callbacks.current.receive(f)),
    [props.subscribeFrames],
  );
  useEffect(() => {
    try {
      localStorage.setItem(OPTIONS_KEY, JSON.stringify(options));
    } catch {
      /* Gameplay still uses the selected settings. */
    }
  }, [options]);
  useEffect(() => {
    const timer = setInterval(() => callbacks.current.tick(), 50);
    const hidden = () => {
      if (document.hidden) callbacks.current.tick();
    };
    document.addEventListener("visibilitychange", hidden);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, []);

  const g = engine.current,
    r = result.current,
    currentStage = stage.current;
  const running = currentStage === "running",
    paused = running && g?.phase === "paused";
  const done = ["finished", "save_error"].includes(currentStage),
    ready = live();
  const settingsLocked = !["idle", "finished"].includes(currentStage);
  const displaySettings =
    done && r
      ? r.settings
      : (g?.settings ??
        (settingsLocked
          ? pendingSettings.current
          : createGameSettings(options)));
  const anotherRecording =
    props.state?.recording.id !== ownedId.current &&
    ["recording", "paused"].includes(props.state?.recording.state ?? "");
  const source =
    running || done ? (g?.source ?? r?.dataSource) : props.state?.mode;
  const ballX = g?.ballX ?? 0,
    targetX = g?.targetX ?? TILT_GAME.targets[0];
  const hint = paused
    ? g!.pauseReason
    : currentStage === "centering"
      ? "Aボタン面を上にして水平に持ち、約1秒そのまま。"
      : currentStage === "starting"
        ? "動作記録を開始しています…"
        : currentStage === "saving"
          ? "結果と動作記録を保存しています…"
          : running
            ? !g!.inputReady
              ? "加速度を確認中。ゆっくり傾けてください。"
              : g!.inTarget
                ? "枠内です。Aボタンで決定！"
                : targetX > ballX
                  ? "右側の縁を下げて、ボールを右へ。"
                  : "左側の縁を下げて、ボールを左へ。"
            : done
              ? r?.reason === "completed"
                ? `${displaySettings.targetCount === 10 ? "10個" : "5つ"}のターゲットをクリアしました！`
                : "ゲームを終了しました。"
              : props.state?.mode === "REPLAY"
                ? "LIVEまたはSIMULATIONに切り替えてください。"
                : !ready
                  ? "LIVEで接続し、加速度とボタンの受信を確認してください。"
                  : "先端を画面へ向け、Aボタン面を上にして構えてください。";
  return (
    <section
      className="tilt-game panel"
      hidden={!props.visible}
      aria-labelledby="tilt-game-title"
    >
      <div className="tilt-heading">
        <div>
          <span className="tilt-eyebrow">THERABBY PLAY / 01</span>
          <h2 id="tilt-game-title">傾けてターゲット</h2>
          <p>
            左右に傾ける → 枠に入れる → <kbd>A</kbd> で決定
          </p>
        </div>
        <span
          className={
            "source-badge " + (source === "SIMULATION" ? "simulation" : "")
          }
        >
          {source === "SIMULATION"
            ? "SIMULATION / 模擬データ"
            : source === "REPLAY"
              ? "REPLAY / 操作不可"
              : "LIVE / 実機データ"}
        </span>
      </div>
      <details className="tilt-settings" open={!settingsLocked}>
        <summary>
          {settingsLocked
            ? `今回の設定：${settingsLabel(displaySettings)}`
            : done
              ? "次のプレイ設定"
              : "プレイ設定"}
        </summary>
        <fieldset disabled={settingsLocked}>
          <legend className="visually-hidden">難易度設定</legend>
          <label>
            操作感度
            <select
              aria-label="操作感度"
              value={options.fullScaleDegrees}
              onChange={(e) =>
                setOptions((current) => ({
                  ...current,
                  fullScaleDegrees: Number(
                    e.target.value,
                  ) as GameOptions["fullScaleDegrees"],
                }))
              }
            >
              <option value="10">少ない傾き（10°で端へ）</option>
              <option value="15">中間（15°で端へ）</option>
              <option value="20">標準（20°で端へ）</option>
            </select>
          </label>
          <label>
            目標枠の幅
            <select
              aria-label="目標枠の幅"
              value={options.targetWidth}
              onChange={(e) =>
                setOptions((current) => ({
                  ...current,
                  targetWidth: e.target.value as GameOptions["targetWidth"],
                }))
              }
            >
              <option value="wide">広い</option>
              <option value="standard">標準</option>
              <option value="narrow">狭い</option>
            </select>
          </label>
          <label>
            目標回数
            <select
              aria-label="目標回数"
              value={options.targetCount}
              onChange={(e) =>
                setOptions((current) => ({
                  ...current,
                  targetCount: Number(
                    e.target.value,
                  ) as GameOptions["targetCount"],
                }))
              }
            >
              <option value="5">5回</option>
              <option value="10">10回</option>
            </select>
          </label>
        </fieldset>
        <p>
          {settingsLocked
            ? "プレイ中は設定を固定します。変更は終了後にできます。"
            : "感度の角度を小さくすると、少ない傾きでボールが端まで動きます。設定は次の開始時に適用します。"}
        </p>
      </details>
      {["idle", "finished"].includes(currentStage) && (
        <div className="tilt-setup-actions">
          <button
            className="primary"
            disabled={!ready || !!anotherRecording}
            onClick={start}
          >
            {done ? "もう一度プレイ" : "中立を設定して開始"}
          </button>
        </div>
      )}
      <div className="tilt-score">
        <div>
          <span>成功</span>
          <strong data-testid="tilt-score">
            {r && done ? r.successCount : (g?.hits ?? 0)}
            <small> / {displaySettings.targetCount}</small>
          </strong>
        </div>
        <div>
          <span>プレイ時間</span>
          <strong data-testid="tilt-time">
            {time(
              r && done ? r.activeMs : (g?.elapsed(performance.now()) ?? 0),
            )}
          </strong>
        </div>
        <div>
          <span>枠外での決定</span>
          <strong data-testid="tilt-misses">
            {r && done ? r.missCount : (g?.misses ?? 0)}
          </strong>
        </div>
      </div>
      <p
        className={"tilt-prompt " + (running && g?.inTarget ? "on-target" : "")}
        role="status"
      >
        {hint}
      </p>
      <div className={"tilt-field " + (paused ? "is-paused" : "")}>
        <svg
          viewBox="0 0 1000 240"
          role="img"
          aria-label="左右に動くボールと目標枠"
        >
          <path
            d="M80 138H920"
            stroke="var(--line)"
            strokeWidth="8"
            strokeLinecap="round"
          />
          {[80, 290, 500, 710, 920].map((x) => (
            <path
              key={x}
              d={`M${x} 125V151`}
              stroke="var(--muted)"
              opacity=".5"
            />
          ))}
          <path
            d="M500 38V190"
            stroke="var(--muted)"
            strokeDasharray="4 7"
            opacity=".35"
          />
          <rect
            data-testid="tilt-target"
            data-x={targetX}
            x={500 + targetX * 420 - displaySettings.targetHalfWidth * 420}
            y="88"
            width={displaySettings.targetHalfWidth * 840}
            height="100"
            rx="14"
            fill="var(--teal)"
            fillOpacity={g?.inTarget ? ".28" : ".1"}
            stroke="var(--teal)"
            strokeWidth="3"
          />
          <circle
            data-testid="tilt-ball"
            data-x={ballX.toFixed(3)}
            cx={500 + ballX * 420}
            cy="138"
            r="24"
            fill="#edf6ff"
            stroke={g?.inTarget ? "var(--teal)" : "#8da5bd"}
            strokeWidth="5"
          />
          <circle cx={493 + ballX * 420} cy="131" r="6" fill="#b6ccdf" />
        </svg>
        <div className="tilt-directions">
          <span>← 左の縁を下げる</span>
          <span>中立</span>
          <span>右の縁を下げる →</span>
        </div>
      </div>
      {currentStage === "centering" && (
        <progress
          aria-label="中立設定の進み具合"
          value={neutral.current.progress}
          max="1"
        />
      )}
      {feedback.current && running && (
        <p className="tilt-feedback" aria-live="polite">
          {feedback.current}
        </p>
      )}
      <div className="tilt-controls">
        {currentStage === "centering" && (
          <button
            onClick={() => {
              stage.current = "idle";
              neutral.current.reset();
              refresh();
            }}
          >
            中立設定をキャンセル
          </button>
        )}
        {running && (
          <>
            <button
              className="primary"
              disabled={
                paused ||
                !ready ||
                !g?.inputReady ||
                props.state?.recording.state !== "recording"
              }
              onClick={confirmOnScreen}
            >
              枠内で決定（A）
            </button>
            {paused ? (
              <button
                disabled={
                  !ready ||
                  !g?.eligible(sample.current!.frame) ||
                  !!logError.current
                }
                onClick={() => void resume()}
              >
                ゲームを再開
              </button>
            ) : (
              <button
                onClick={() =>
                  pause("一時停止中です。構え直して再開してください。")
                }
              >
                ゲームを一時停止
              </button>
            )}
            <button onClick={() => void finish("manual")}>終了して保存</button>
            {g?.source === "SIMULATION" && (
              <button
                disabled={paused}
                onClick={() => {
                  void props
                    .command("scenario", {
                      scenario:
                        props.state?.scenario === "lateral_tilt"
                          ? "still"
                          : "lateral_tilt",
                    })
                    .catch((e) => {
                      message.current = String(e);
                      refresh();
                    });
                }}
              >
                {props.state?.scenario === "lateral_tilt"
                  ? "模擬の動きを止める"
                  : "模擬で左右に動かす"}
              </button>
            )}
          </>
        )}
        {currentStage === "save_error" && (
          <button onClick={() => void save()}>記録の終了を再試行</button>
        )}
      </div>
      {anotherRecording && (
        <p className="muted">
          別の動作記録が進行中です。先に上部の「終了」で記録を終えてください。
        </p>
      )}
      {(message.current || logError.current) && (
        <p className="error-text" role="alert">
          {message.current || logError.current}
        </p>
      )}
      {done && r && (
        <div className="tilt-result">
          <h3>ゲーム結果</h3>
          <p data-testid="tilt-result-settings">
            今回の設定：{settingsLabel(r.settings)}
          </p>
          <p>
            {currentStage === "finished"
              ? "動作CSVと条件JSONはHubに保存済みです。"
              : "保存状態の確認が必要です。ゲーム結果は下のボタンから保存できます。"}
          </p>
          <p className="muted">
            セッションID：<code>{r.sessionId}</code>
          </p>
          <div className="actions">
            <button
              className="primary"
              onClick={() =>
                download(
                  gameResultCSV(r),
                  "text/csv;charset=utf-8",
                  `${r.sessionId}-game.csv`,
                )
              }
            >
              ゲーム結果CSVを保存
            </button>
            <a
              className="button"
              href={`/recordings/${r.sessionId}.csv`}
              download
            >
              動作CSVを保存
            </a>
            <a
              className="button"
              href={`/recordings/${r.sessionId}.json`}
              download
            >
              記録条件JSONを保存
            </a>
            <button
              onClick={() =>
                download(
                  JSON.stringify(r, null, 2),
                  "application/json",
                  `${r.sessionId}-game.json`,
                )
              }
            >
              ゲーム結果JSONを保存
            </button>
          </div>
          {r.eventLogError && (
            <p className="error-text">
              イベント記録の一部を確認できません：{r.eventLogError}
            </p>
          )}
        </div>
      )}
      <details className="tilt-help">
        <summary>操作と記録について</summary>
        <p>
          ストラップを装着し、先端を画面へ向けたまま左右の縁を下げます。ボール全体が枠に入ったらAボタンを一度離してから押してください。画面の決定ボタンでも操作できます。選んだ目標回数まで成功すると終了です。
        </p>
        <p>
          開始時の傾きを中立とし、操作感度で選んだ角度でボールが端まで動きます。加速度から傾きを求めるため、急な振り動作や上下反転には向きません。MotionPlus・赤外線・3D姿勢の校正はこのゲームには不要です。
        </p>
        <p>
          プレイ時間は一時停止を除きます。動作CSVは停止中も記録を続け、開始・成功・枠外・停止・再開・終了をイベントとして残します。ゲーム結果CSVのsensor_sequenceで、Aを押した時点の動作CSVと照合できます。SIMULATIONの結果には模擬データと明記します。
        </p>
      </details>
    </section>
  );
}
