import { useEffect, useRef, useState } from "react";
import {
  emptyFrame,
  type DeviceInfo,
  type Frame,
  type Source,
} from "../../../shared/types.js";
import { replayFrames } from "../../../hub/recording/csv.js";
import { useHub } from "./useHub.js";
import { Graph } from "../components/Graph.js";
import { OrientationViewer } from "../components/OrientationViewer.js";
import { IRTracker } from "../components/IRTracker.js";
import { ButtonMonitor, duration } from "../components/ButtonMonitor.js";
import { TestPanel } from "../components/TestPanel.js";
import { FrontAlignment } from "../components/FrontAlignment.js";
import { TiltGamePanel } from "../components/TiltGamePanel.js";
import { BalanceGamePanel } from "../components/BalanceGamePanel.js";
const scenarios: Record<string, string> = {
  still: "静止",
  tilt: "左右への傾き",
  lateral_tilt: "ゲーム用・左右の傾き",
  maze_control: "ゲーム用・手動入力",
  tennis_swing: "テニス用・スイング",
  rotation: "回旋",
  acceleration: "加速度変化",
  infrared: "IR移動・消失",
  buttons: "ボタン操作",
  disconnect: "通信切断",
  invalid: "センサー無効化",
};
export function App() {
  const hub = useHub(),
    { frame, state } = hub,
    [tab, setTab] = useState("ダッシュボード"),
    [devices, setDevices] = useState<DeviceInfo[]>([]),
    [selected, setSelected] = useState(""),
    [seconds, setSeconds] = useState(10),
    [paused, setPaused] = useState(false),
    [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(""),
    [safety, setSafety] = useState(
      () => localStorage.getItem("therabby.safety.v1") !== "acknowledged",
    ),
    [calibration, setCalibration] = useState(false),
    [note, setNote] = useState(""),
    [conditions, setConditions] = useState("");
  const [replay, setReplay] = useState<Frame[]>([]),
    [playing, setPlaying] = useState(false),
    [position, setPosition] = useState(0),
    [speed, setSpeed] = useState(1);
  const [frontAlignment, setFrontAlignment] = useState(false);
  const [game, setGame] = useState<"tilt" | "balance">("tilt");
  const clock = useRef({ wall: 0, elapsed: 0 }),
    replayIndex = useRef(0);
  const mode = state?.mode ?? "LIVE",
    recording = state?.recording,
    active = recording?.state === "recording" || recording?.state === "paused";
  async function run(action: string, args: Record<string, unknown> = {}) {
    setBusy(true);
    hub.setError("");
    try {
      return await hub.command(action, args);
    } catch (e) {
      hub.setError(String(e));
      return null;
    } finally {
      setBusy(false);
    }
  }
  async function changeMode(next: Source) {
    setPlaying(false);
    const r = await run("mode", { mode: next });
    if (r) {
      hub.external.current = next === "REPLAY";
      hub.history.current = [];
      hub.push(emptyFrame(next));
      setPosition(0);
      setReplay([]);
      setNotice(
        next === "SIMULATION"
          ? "模擬データです。「接続」でデモを開始できます。"
          : "",
      );
    }
  }
  async function search() {
    const list = await run("discover");
    if (Array.isArray(list)) {
      setDevices(list);
      setSelected(list[0]?.path ?? "");
      setNotice(
        list.length
          ? `${list.length}台のHID機器を検出しました（実機検証待ち）`
          : "ペアリング済みのWiiリモコンは見つかりません。接続ガイドを確認してください。",
      );
    }
  }
  async function record() {
    if (recording?.state === "recording") await run("record.pause");
    else if (recording?.state === "paused") await run("record.resume");
    else await run("record.start", { note, conditions });
  }
  async function exportCSV() {
    if (active) await run("record.stop");
    const id = state?.recording.id;
    if (id) {
      const a = document.createElement("a");
      a.href = `/recordings/${id}.csv`;
      a.download = `${id}.csv`;
      a.click();
      setTab("記録・再生");
      setNotice("CSVを出力しました。メタデータJSONも保存してください。");
    } else hub.setError("先に記録を開始・終了してください");
  }
  const seek = (ms: number) => {
    setPosition(ms);
    clock.current = { wall: performance.now(), elapsed: ms };
    const i = Math.max(
      0,
      replay.findLastIndex((f) => f.monotonicMs <= ms),
    );
    replayIndex.current = i + 1;
    hub.history.current = replay.slice(Math.max(0, i - 1000), i + 1);
    if (replay[i]) hub.push(replay[i]);
  };
  async function load(text: string) {
    try {
      const rows = replayFrames(text);
      setPlaying(false);
      setReplay(rows);
      setPosition(rows[0].monotonicMs);
      replayIndex.current = 1;
      hub.history.current = [];
      hub.push(rows[0]);
      hub.setError("");
      setNotice(
        `CSV ${rows.length}行を読み込みました。元データ: ${[...new Set(rows.map((f) => f.recordedSource))].join(", ")}`,
      );
    } catch (e) {
      hub.setError(String(e));
    }
  }
  useEffect(() => {
    if (!playing || !replay.length) return;
    clock.current = { wall: performance.now(), elapsed: position };
    const timer = setInterval(() => {
      const ms = Math.min(
        replay.at(-1)!.monotonicMs,
        clock.current.elapsed +
          (performance.now() - clock.current.wall) * speed,
      );
      setPosition(ms);
      while (
        replayIndex.current < replay.length &&
        replay[replayIndex.current].monotonicMs <= ms
      ) {
        hub.push(replay[replayIndex.current++]);
      }
      if (ms >= replay.at(-1)!.monotonicMs) setPlaying(false);
    }, 25);
    return () => clearInterval(timer);
  }, [playing, speed, replay]);
  return (
    <div className="app">
      <header className="app-header">
        <div className="brand">
          <h1>THERABBY MOTION LOGGER</h1>
          <p>Wii Rehabilitation Project / Experimental Prototype</p>
        </div>
        <div className="header-status">
          <span className={"source source-" + frame.dataSource}>
            {frame.dataSource === "SIMULATION"
              ? "SIMULATION / 模擬データ"
              : frame.dataSource === "REPLAY"
                ? `REPLAY / 記録再生${frame.recordedSource === "SIMULATION" ? "・元は模擬データ" : ""}`
                : "LIVE / 実機データ"}
          </span>
          <span className="connection">
            <i
              className={
                hub.online && frame.connection.connected ? "dot online" : "dot"
              }
            />
            {!hub.online
              ? "Hub未接続"
              : frame.connection.connected
                ? "受信中"
                : "未接続"}
            <span className="battery">
              電池{" "}
              {frame.connection.batteryPercent === null
                ? "—"
                : frame.connection.batteryPercent + "%"}
            </span>
          </span>
        </div>
      </header>
      <div className="toolbar">
        <div className="mode-switch">
          {(["LIVE", "SIMULATION", "REPLAY"] as const).map((m) => (
            <button
              key={m}
              className={mode === m ? "selected" : ""}
              disabled={busy || active || !hub.online}
              onClick={() => void changeMode(m)}
            >
              {m}
            </button>
          ))}
        </div>
        <span className="toolbar-divider" />
        <button
          disabled={busy || !hub.online || mode !== "LIVE"}
          onClick={() => void search()}
        >
          ⌕ 機器検索
        </button>
        <button
          disabled={
            busy || !hub.online || mode === "REPLAY" || state?.connected
          }
          onClick={() => void run("connect", { path: selected || undefined })}
        >
          接続
        </button>
        <button
          disabled={busy || !hub.online || !state?.connected}
          onClick={() => void run("disconnect")}
        >
          切断
        </button>
        <button
          disabled={busy || !frame.gyroscope.valid || mode === "REPLAY"}
          onClick={async () => {
            if (await run("calibrate")) setCalibration(true);
          }}
        >
          ◎ 校正
        </button>
        <button
          disabled={
            busy ||
            !frame.orientation.valid ||
            mode === "REPLAY" ||
            (mode === "LIVE" && state?.calibration.status !== "success")
          }
          onClick={() => void run("zero")}
        >
          ↺ 姿勢リセット
        </button>
        <button
          disabled={
            busy ||
            !hub.online ||
            !state?.connected ||
            !frame.orientation.valid ||
            frame.quality.stale ||
            mode === "REPLAY" ||
            (mode === "LIVE" && state?.calibration.status !== "success")
          }
          title={
            mode === "LIVE" && state?.calibration.status !== "success"
              ? "先に机上で「◎ 校正」を完了してください"
              : "画面中央の目印へ向けて正面を設定します"
          }
          onClick={() => setFrontAlignment(true)}
        >
          ⊕ 正面を合わせる
        </button>
        <div className="toolbar-spacer" />
        <button
          className={
            recording?.state === "recording" ? "recording primary" : "primary"
          }
          disabled={busy || mode === "REPLAY" || !state?.connected}
          onClick={() => void record()}
        >
          {recording?.state === "recording"
            ? "Ⅱ 記録一時停止"
            : recording?.state === "paused"
              ? "▶ 記録再開"
              : "● 記録開始"}
        </button>
        {active && (
          <button onClick={() => void run("record.stop")} disabled={busy}>
            ■ 終了
          </button>
        )}
        <button
          disabled={busy || !recording?.id}
          onClick={() => void exportCSV()}
        >
          ↓ CSV出力
        </button>
      </div>
      <nav className="tabs" aria-label="メインナビゲーション">
        {[
          "ダッシュボード",
          "ミニゲーム",
          "動作テスト",
          "記録・再生",
          "接続ガイド",
        ].map((t) => (
          <button
            key={t}
            className={tab === t ? "active" : ""}
            onClick={() => setTab(t)}
          >
            {t}
          </button>
        ))}
        <span>
          HUB v0.1 <i className={hub.online ? "dot online" : "dot"} />
        </span>
      </nav>
      <div className="status-strip">
        <div>
          {mode === "SIMULATION" ? (
            <label>
              模擬シナリオ{" "}
              <select
                aria-label="模擬シナリオ"
                value={state?.scenario ?? "still"}
                disabled={busy}
                onChange={(e) =>
                  void run("scenario", { scenario: e.target.value })
                }
              >
                {Object.entries(scenarios).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
          ) : mode === "LIVE" ? (
            <span>
              {state?.device?.name ?? "Wiiリモコン未選択"} · MotionPlus{" "}
              {frame.connection.motionPlusConnected ? "検出" : "未確認"} ·
              実機検証待ち
            </span>
          ) : (
            <span>記録データの再生 · 元のデータソースを保持</span>
          )}
          {devices.length > 0 && mode === "LIVE" && (
            <select
              aria-label="接続機器"
              value={selected}
              onChange={(e) => setSelected(e.target.value)}
            >
              {devices.map((d) => (
                <option key={d.path} value={d.path}>
                  {d.name} {d.path.slice(-12)}
                </option>
              ))}
            </select>
          )}
        </div>
        <div className="graph-tools">
          <label>
            表示時間{" "}
            <select
              aria-label="表示時間"
              value={seconds}
              onChange={(e) => setSeconds(Number(e.target.value))}
            >
              {[5, 10, 30].map((v) => (
                <option key={v} value={v}>
                  {v} 秒
                </option>
              ))}
            </select>
          </label>
          <button onClick={() => setPaused((v) => !v)}>
            {paused ? "▶ グラフ再開" : "Ⅱ グラフ停止"}
          </button>
        </div>
      </div>
      {(hub.error || notice) && (
        <div
          role={hub.error ? "alert" : "status"}
          className={"message " + (hub.error ? "error" : "")}
        >
          <span>{hub.error || notice}</span>
          <button
            aria-label="メッセージを閉じる"
            onClick={() => {
              hub.setError("");
              setNotice("");
            }}
          >
            ×
          </button>
        </div>
      )}
      <main>
        {tab === "ミニゲーム" && (
          <nav className="game-picker" aria-label="ゲーム選択">
            <button
              aria-pressed={game === "tilt"}
              disabled={active && game !== "tilt"}
              onClick={() => setGame("tilt")}
            >
              傾けてターゲット
            </button>
            <button
              aria-pressed={game === "balance"}
              disabled={active && game !== "balance"}
              onClick={() => setGame("balance")}
            >
              水平キープ
            </button>
            <a
              className={"button" + (active ? " disabled" : "")}
              aria-disabled={active}
              href="/tennis/"
              onClick={(e) => {
                if (active) e.preventDefault();
              }}
            >
              テニス
            </a>
            {active && <span>ゲームの切り替えは記録終了後にできます</span>}
          </nav>
        )}
        <TiltGamePanel
          visible={tab === "ミニゲーム" && game === "tilt"}
          inputEnabled={!safety && !calibration && !frontAlignment && !busy}
          online={hub.online}
          state={state}
          command={hub.command}
          subscribeFrames={hub.subscribeFrames}
        />
        <BalanceGamePanel
          visible={tab === "ミニゲーム" && game === "balance"}
          inputEnabled={!safety && !calibration && !frontAlignment && !busy}
          online={hub.online}
          state={state}
          command={hub.command}
          subscribeFrames={hub.subscribeFrames}
        />
        {tab === "ダッシュボード" && (
          <div className="dashboard">
            <div className="top-grid">
              <OrientationViewer frame={frame} />
              <div className="graphs">
                <Graph
                  kind="acceleration"
                  frame={frame}
                  history={hub.history}
                  seconds={seconds}
                  paused={paused}
                />
                <Graph
                  kind="gyroscope"
                  frame={frame}
                  history={hub.history}
                  seconds={seconds}
                  paused={paused}
                />
              </div>
            </div>
            <div className="bottom-grid">
              <IRTracker frame={frame} />
              <ButtonMonitor frame={frame} recording={recording} />
            </div>
          </div>
        )}
        {tab === "動作テスト" && (
          <>
            <TestPanel frame={frame} zero={() => void run("zero")} />
            <div className="test-ir">
              <IRTracker frame={frame} />
            </div>
          </>
        )}
        {tab === "記録・再生" && (
          <div className="record-layout">
            <section className="panel">
              <div className="panel-title">
                <h2>セッション記録</h2>
                <span className="label">{recording?.state ?? "idle"}</span>
              </div>
              <div className="form-body">
                <label>
                  メモ（個人情報を入力しない）
                  <textarea
                    value={note}
                    disabled={active}
                    onChange={(e) => setNote(e.target.value)}
                    maxLength={4000}
                    placeholder="例：講演デモ / 机上で静止後、左右へ回旋"
                  />
                </label>
                <label>
                  計測条件
                  <textarea
                    value={conditions}
                    disabled={active}
                    onChange={(e) => setConditions(e.target.value)}
                    maxLength={4000}
                    placeholder="機種・装着方法・センサーバー・机上/手持ち など"
                  />
                </label>
                <dl className="record-details">
                  <div>
                    <dt>セッションID</dt>
                    <dd>{recording?.id ?? "—"}</dd>
                  </div>
                  <div>
                    <dt>時間 / データ数</dt>
                    <dd>
                      {duration(recording?.durationMs ?? 0)} /{" "}
                      {recording?.samples ?? 0}
                    </dd>
                  </div>
                  <div>
                    <dt>保存エラー</dt>
                    <dd>{recording?.error ?? "なし"}</dd>
                  </div>
                </dl>
                <div className="actions">
                  <button
                    className="primary"
                    onClick={() => void record()}
                    disabled={busy || mode === "REPLAY" || !state?.connected}
                  >
                    {recording?.state === "recording"
                      ? "一時停止"
                      : recording?.state === "paused"
                        ? "再開"
                        : "記録開始"}
                  </button>
                  <button
                    disabled={!active || busy}
                    onClick={() => void run("record.stop")}
                  >
                    記録終了
                  </button>
                  {recording?.id && (
                    <>
                      <a
                        className="button"
                        href={`/recordings/${recording.id}.csv`}
                        download
                      >
                        CSV保存
                      </a>
                      <a
                        className="button"
                        href={`/recordings/${recording.id}.json`}
                        download
                      >
                        メタデータJSON
                      </a>
                    </>
                  )}
                </div>
                <p className="muted">
                  Hub側で受信単位に保存。停止/再開はJSONイベントに記録。切断行は空欄と無効フラグで保存されます。
                </p>
              </div>
            </section>
            <section className="panel">
              <div className="panel-title">
                <h2>CSV 再生</h2>
                <small>最大200,000行 / 40 MB</small>
              </div>
              <div className="form-body">
                <p>REPLAYモードを選択して、Therabby形式のCSVを読み込みます。</p>
                <div className="actions">
                  <button
                    disabled={active || busy || mode === "REPLAY"}
                    onClick={() => void changeMode("REPLAY")}
                  >
                    REPLAYに切替
                  </button>
                  <label
                    className={
                      "button file-button " +
                      (mode !== "REPLAY" ? "disabled" : "")
                    }
                  >
                    CSVを選択
                    <input
                      aria-label="再生CSVを選択"
                      type="file"
                      accept=".csv"
                      disabled={mode !== "REPLAY"}
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (f) {
                          if (f.size > 40 * 1024 * 1024) {
                            hub.setError("40 MB以下のCSVを選択してください");
                            return;
                          }
                          await load(await f.text());
                        }
                        e.target.value = "";
                      }}
                    />
                  </label>
                  <button
                    disabled={mode !== "REPLAY"}
                    onClick={async () => {
                      const res = await fetch("/sample-demo.csv");
                      if (res.ok) await load(await res.text());
                      else
                        hub.setError(
                          "サンプルがありません。npm run sample を実行して再ビルドしてください",
                        );
                    }}
                  >
                    模擬サンプル
                  </button>
                </div>
                <div className="replay-controls">
                  <button
                    className="primary"
                    disabled={!replay.length}
                    onClick={() => {
                      if (!playing && position >= replay.at(-1)!.monotonicMs)
                        seek(replay[0].monotonicMs);
                      setPlaying((v) => !v);
                    }}
                  >
                    {playing ? "Ⅱ 一時停止" : "▶ 再生"}
                  </button>
                  <label>
                    速度
                    <select
                      aria-label="再生速度"
                      value={speed}
                      onChange={(e) => setSpeed(Number(e.target.value))}
                    >
                      {[0.25, 0.5, 1, 2, 4].map((v) => (
                        <option key={v} value={v}>
                          {v}×
                        </option>
                      ))}
                    </select>
                  </label>
                  <code>
                    {duration(position)} /{" "}
                    {duration(replay.at(-1)?.monotonicMs ?? 0)}
                  </code>
                </div>
                <input
                  aria-label="再生位置"
                  className="seek"
                  type="range"
                  min={replay[0]?.monotonicMs ?? 0}
                  max={replay.at(-1)?.monotonicMs ?? 1}
                  value={position}
                  step="10"
                  disabled={!replay.length}
                  onChange={(e) => seek(Number(e.target.value))}
                />
                <p className="muted">
                  再生中もダッシュボード・動作テストで確認できます。記録済みの推定姿勢を再現します。
                </p>
              </div>
            </section>
            <OrientationViewer frame={frame} />
            <IRTracker frame={frame} />
          </div>
        )}
        {tab === "接続ガイド" && (
          <section className="panel guide">
            <div className="panel-title">
              <h2>接続と操作ガイド</h2>
              <span className="label">実機検証待ち</span>
            </div>
            <div className="guide-columns">
              <div>
                <h3>LIVE / 実機接続</h3>
                <ol>
                  <li>Dolphinなど、リモコンを使用する別アプリを終了します。</li>
                  <li>
                    Bluetooth Classic HIDに対応したWindows環境を使用します。
                  </li>
                  <li>
                    MotionPlusを装着し、リモコンのSYNCボタンを押してWindowsでペアリングします。
                  </li>
                  <li>
                    「LIVE」→「機器検索」→機器を選択→「接続」。検索はペアリング済みHIDが対象です。
                  </li>
                  <li>
                    加速度、MotionPlus、IRの有効表示を個別に確認します。光源なしとIR受信無効は別の状態です。
                  </li>
                  <li>
                    机上で「校正」。完了後に「姿勢リセット」で現在姿勢を0°にします。
                  </li>
                </ol>
                <p>
                  PIN入力が必要な場合や-TR機種の接続可否は環境依存です。本アプリはBluetooth自動ペアリング、Dolphinのpassthroughには対応していません。
                </p>
              </div>
              <div>
                <h3>SIMULATION / 講演デモ</h3>
                <ol>
                  <li>
                    「SIMULATION」を選び「接続」。常に模擬データ表示を確認します。
                  </li>
                  <li>
                    「静止」で校正後、「左右への傾き」「回旋」「IR移動・消失」を選択します。
                  </li>
                  <li>記録開始→終了→CSV出力。JSONも保存します。</li>
                  <li>
                    「REPLAY」でCSVを読み込み、再生・シーク・速度変更を試せます。
                  </li>
                </ol>
                <h3>注意と測定限界</h3>
                <p>
                  研究・技術検証用プロトタイプ。医療機器としての有効性と測定精度は未検証です。推定姿勢は関節角度ではなく、Yawにはドリフトがあります。IRはカメラ座標であり実空間3D位置ではありません。
                </p>
                <p>
                  ストラップを装着し、落下・衝突を避けてください。疲労や体調悪化時は中止してください。臨床使用前に安全性・再現性・測定妥当性の検証が必要です。患者の個人情報を入力しないでください。
                </p>
              </div>
            </div>
          </section>
        )}
      </main>
      <footer>
        <span className="warning-symbol">△</span>
        <span>
          研究・技術検証用 / 測定精度未検証 · 推定姿勢は関節角度ではありません ·
          Yawドリフトあり
        </span>
        <span className="footer-quality">
          {frame.quality.stale ? "データ無効 / 未受信" : "データ受信中"} ·
          不正レポート {frame.quality.invalidReports}
        </span>
      </footer>
      {safety && (
        <div className="modal-backdrop">
          <section
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="safety-title"
          >
            <span className="modal-symbol">△</span>
            <h2 id="safety-title">研究・技術検証用プロトタイプ</h2>
            <p>Therabby Wii Hub & Motion Logger v0.1</p>
            <p>
              医療機器としての有効性と測定精度は未検証です。センサーの推定姿勢は身体の関節角度ではありません。臨床使用前には安全性・再現性・測定妥当性の検証が必要です。
            </p>
            <p>
              落下・衝突を避け、疲労や体調悪化時は中止してください。実在する患者の個人情報を入力しないでください。データはこのPCに保存します。
            </p>
            <button
              className="primary"
              onClick={() => {
                localStorage.setItem("therabby.safety.v1", "acknowledged");
                setSafety(false);
              }}
            >
              内容を確認して開始
            </button>
          </section>
        </div>
      )}
      {frontAlignment && mode !== "REPLAY" && (
        <FrontAlignment
          frame={frame}
          online={hub.online}
          subscribeFrames={hub.subscribeFrames}
          command={hub.command}
          onCancel={() => setFrontAlignment(false)}
          onComplete={() => {
            setFrontAlignment(false);
            setNotice(
              "正面を設定しました。ずれたら「正面を合わせる」で合わせ直せます。",
            );
          }}
        />
      )}
      {calibration && (
        <div className="modal-backdrop">
          <section
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="calibration-title"
          >
            <h2 id="calibration-title">静止ジャイロ校正</h2>
            <p>リモコンを机に置き、動かさずにお待ちください。</p>
            <progress max="1" value={state?.calibration.progress ?? 0} />
            <p
              className={
                state?.calibration.status === "failed" ? "error-text" : "teal"
              }
            >
              {state?.calibration.message}
            </p>
            <p className="muted">
              校正は静止バイアスを補正します。絶対精度やYawドリフトの解消を保証するものではありません。
            </p>
            <div className="actions">
              {state?.calibration.status === "failed" && (
                <button onClick={() => void run("calibrate")}>再試行</button>
              )}
              <button className="primary" onClick={() => setCalibration(false)}>
                閉じる
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
