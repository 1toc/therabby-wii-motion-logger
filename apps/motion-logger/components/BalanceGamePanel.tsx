import {
  BALANCE_LEVEL_LABELS,
  BALANCE_START,
  balanceResultCSV,
  type BalanceOptions,
} from "../../../shared/balance-game.js";
import { useBalanceGame, type BalanceHubProps } from "../src/useBalanceGame.js";
function download(value: string, type: string, filename: string) {
  const url = URL.createObjectURL(new Blob([value], { type })),
    a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function BalanceGamePanel(props: BalanceHubProps) {
  const m = useBalanceGame(props),
    { g, r, settings } = m;
  const position = m.position ?? BALANCE_START,
    paused = m.running && g?.phase === "paused";
  const source = m.done ? r?.dataSource : (g?.source ?? props.state?.mode);
  const keptMs = m.done && r ? r.keptMs : (g?.keptMs ?? 0);
  const remaining = Math.max(0, settings.durationMs - keptMs) / 1000;
  const falls = m.done && r ? r.falls : (g?.falls ?? 0);
  const otherRecording =
    !m.owns &&
    ["recording", "paused"].includes(props.state?.recording.state ?? "");
  const hint = paused
    ? g!.pauseReason
    : m.stage === "centering"
      ? "水平を確認中。そのまま動かさずにお待ちください。"
      : m.stage === "starting"
        ? "記録を開始しています…"
        : m.stage === "saving"
          ? "結果を保存しています…"
          : m.done
            ? r?.reason === "completed"
              ? "10秒キープ成功！"
              : "プレイを終了しました。"
            : m.running
              ? !g?.inputReady
                ? "加速度の受信を確認しています。"
                : g.recovering
                  ? "落下！ 水平に戻すと、新しいボールで再開します。"
                  : "そのまま水平に。穴に落とさず10秒キープ！"
              : props.state?.mode === "REPLAY"
                ? "LIVEまたはSIMULATIONに切り替えてください。"
                : m.ready
                  ? "手に持って水平に構えたら、スタートを押してください。"
                  : "機器を接続すると始められます。";
  return (
    <section
      className="maze-game balance-game panel"
      hidden={!props.visible}
      aria-labelledby="balance-title"
    >
      <div className="tilt-heading">
        <div>
          <span className="tilt-eyebrow">THERABBY PLAY / 02</span>
          <h2 id="balance-title">水平キープ</h2>
          <p className="balance-rule">
            ボールを穴に落とさず、<strong>10秒</strong>キープ。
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
      <p
        className={"maze-prompt " + (g?.recovering ? "balance-warning" : "")}
        role="status"
      >
        {hint}
      </p>
      <div className="maze-layout">
        <div className={"maze-board-wrap " + (paused ? "is-paused" : "")}>
          <div className="balance-legend">
            <span>
              <i className="balance-ball-key" />
              青いボールを守ろう
            </span>
            <span>
              <i className="balance-hole-key" />
              黒い穴に落とさない
            </span>
          </div>
          <svg
            className="maze-board balance-board"
            viewBox="0 0 600 600"
            role="img"
            aria-label="青いボールを黒い穴に落とさず保つ板"
          >
            <defs>
              <radialGradient id="balance-hole">
                <stop offset="0" stopColor="#010205" />
                <stop offset=".78" stopColor="#030811" />
                <stop offset="1" stopColor="#172a36" />
              </radialGradient>
              <radialGradient id="balance-ball" cx="35%" cy="28%">
                <stop offset="0" stopColor="#e5fcff" />
                <stop offset=".4" stopColor="#57d9ed" />
                <stop offset="1" stopColor="#078da8" />
              </radialGradient>
              <pattern
                id="balance-grid"
                width="30"
                height="30"
                patternUnits="userSpaceOnUse"
              >
                <path
                  d="M30 0H0V30"
                  fill="none"
                  stroke="#789ba5"
                  strokeWidth=".6"
                  opacity=".22"
                />
              </pattern>
            </defs>
            <rect
              x="18"
              y="18"
              width="564"
              height="564"
              rx="16"
              fill="#28434e"
              stroke="#7699a8"
              strokeWidth="3"
            />
            <rect
              x="21"
              y="21"
              width="558"
              height="558"
              rx="14"
              fill="url(#balance-grid)"
            />
            {settings.holes.map((h, i) => (
              <g key={i}>
                <circle
                  data-testid="balance-hole"
                  cx={h.x * 600}
                  cy={h.y * 600}
                  r={h.radius * 600}
                  fill="url(#balance-hole)"
                  stroke="#9ba7a7"
                  strokeWidth="2"
                />
                <ellipse
                  cx={h.x * 600}
                  cy={h.y * 600 + h.radius * 300}
                  rx={h.radius * 400}
                  ry={h.radius * 150}
                  fill="#000"
                  opacity=".5"
                />
              </g>
            ))}
            <circle
              data-testid="balance-ball"
              data-x={position.x.toFixed(4)}
              data-y={position.y.toFixed(4)}
              data-fallen={g?.recovering ? "true" : "false"}
              cx={position.x * 600}
              cy={position.y * 600}
              r={settings.ballRadius * 600 * (g?.recovering ? 0.35 : 1)}
              fill="url(#balance-ball)"
              stroke="#8ce9f2"
              strokeWidth="2"
              opacity={g?.recovering ? 0.3 : 1}
            />
            {m.running && !paused && g?.recovering && (
              <g>
                <rect
                  x="128"
                  y="264"
                  width="344"
                  height="72"
                  rx="12"
                  fill="#071421e8"
                />
                <text
                  x="300"
                  y="294"
                  textAnchor="middle"
                  fill="#ffc06b"
                  fontSize="24"
                  fontWeight="700"
                >
                  落下！
                </text>
                <text
                  x="300"
                  y="320"
                  textAnchor="middle"
                  fill="#dbeaf2"
                  fontSize="16"
                >
                  水平に戻すと、もう一度
                </text>
              </g>
            )}
          </svg>
          {source === "SIMULATION" && m.running && (
            <div className="maze-demo">
              <p>模擬操作：矢印キーで傾け、離すと水平に戻ります</p>
              <div className="maze-arrow-pad">
                {[
                  ["ArrowUp", "↑", "上に傾ける"],
                  ["ArrowLeft", "←", "左に傾ける"],
                  ["ArrowDown", "↓", "下に傾ける"],
                  ["ArrowRight", "→", "右に傾ける"],
                ].map(([key, arrow, name]) => (
                  <button
                    key={key}
                    aria-label={name}
                    disabled={paused || !m.ready}
                    className={key === "ArrowUp" ? "maze-arrow-up" : ""}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      e.currentTarget.setPointerCapture(e.pointerId);
                      m.direction(key, true);
                    }}
                    onPointerUp={() => m.direction(key, false)}
                    onPointerCancel={() => m.direction(key, false)}
                    onLostPointerCapture={() => m.direction(key, false)}
                  >
                    {arrow}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
        <aside className="maze-sidebar balance-sidebar">
          <div className="balance-countdown">
            <span>
              {m.done && r?.reason === "completed" ? "クリア！" : "あと"}
            </span>
            <strong data-testid="balance-remaining">
              {remaining.toFixed(1)}
              <small> 秒</small>
            </strong>
            <progress
              aria-label="10秒キープの進み具合"
              max={settings.durationMs}
              value={keptMs}
            />
          </div>
          <ol className="balance-instructions">
            <li>リモコンを水平に持つ</li>
            <li>傾いたら水平に戻す</li>
            <li>落ちたら、もう一度</li>
          </ol>
          <label className="balance-difficulty">
            難易度
            <select
              aria-label="水平キープの難易度"
              disabled={m.locked}
              value={m.options.difficulty}
              onChange={(e) =>
                m.setOptions({
                  difficulty: e.target.value as BalanceOptions["difficulty"],
                })
              }
            >
              <option value="easy">やさしい（穴4つ）</option>
              <option value="normal">ふつう（穴6つ）</option>
              <option value="hard">むずかしい（穴8つ）</option>
            </select>
          </label>
          <div className="maze-controls">
            {["idle", "finished"].includes(m.stage) && (
              <button
                className="primary"
                disabled={!m.ready || otherRecording}
                onClick={() => void m.start()}
              >
                {m.done ? "もう一度プレイ" : "水平に持ってスタート"}
              </button>
            )}
            {m.stage === "centering" && (
              <>
                <progress aria-label="水平の確認" value={m.progress} max="1" />
                <button onClick={m.cancel}>キャンセル</button>
              </>
            )}
            {m.running && (
              <>
                {paused ? (
                  <button
                    className="primary"
                    disabled={!m.canResume}
                    onClick={() => void m.resume()}
                  >
                    プレイを再開
                  </button>
                ) : (
                  <button onClick={m.pause}>一時停止</button>
                )}
                <button onClick={() => void m.finish()}>終了して保存</button>
              </>
            )}
            {m.stage === "save_error" && (
              <button onClick={() => void m.save()}>保存を再試行</button>
            )}
          </div>
          <dl className="maze-metrics">
            <div>
              <dt>落下回数</dt>
              <dd data-testid="balance-falls">{falls} 回</dd>
            </div>
            <div>
              <dt>最長キープ</dt>
              <dd data-testid="balance-best">
                {((m.done && r ? r.bestMs : (g?.bestMs ?? 0)) / 1000).toFixed(
                  1,
                )}{" "}
                秒
              </dd>
            </div>
            <div>
              <dt>プレイ時間</dt>
              <dd data-testid="balance-time">
                {(
                  (m.done && r
                    ? r.activeMs
                    : (g?.elapsed(performance.now()) ?? 0)) / 1000
                ).toFixed(1)}{" "}
                秒
              </dd>
            </div>
          </dl>
          {otherRecording && (
            <p className="error-text">
              別の記録が進行中です。先にその記録を終了してください。
            </p>
          )}
        </aside>
      </div>
      {(m.message || m.logError) && (
        <p className="error-text" role="alert">
          {m.message || m.logError}
        </p>
      )}
      {(g?.droppedPathSamples ?? r?.droppedPathSamples ?? 0) > 0 && (
        <p className="error-text">
          ゲーム軌跡は直近18,000点を保持しています。全期間のセンサーデータは動作CSVを確認してください。
        </p>
      )}
      {m.done && r && (
        <div className="tilt-result">
          <h3>水平キープの結果</h3>
          <p data-testid="balance-result-settings">
            難易度：{BALANCE_LEVEL_LABELS[r.settings.difficulty]} ／ 目標10秒
          </p>
          <p>
            {r.motionRecordingSaved
              ? "動作CSVと条件JSONはHubに保存済みです。"
              : "保存を確認できません。結果ファイルを保存し、記録の状態を確認してください。"}
          </p>
          <p className="muted">
            セッションID：<code>{r.sessionId}</code>
          </p>
          <div className="actions">
            <button
              className="primary"
              onClick={() =>
                download(
                  balanceResultCSV(r),
                  "text/csv;charset=utf-8",
                  `${r.sessionId}-balance.csv`,
                )
              }
            >
              結果CSVを保存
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
                  `${r.sessionId}-balance.json`,
                )
              }
            >
              結果JSONを保存
            </button>
          </div>
          {r.eventLogError && (
            <p className="error-text">
              イベント記録の確認が必要です：{r.eventLogError}
            </p>
          )}
        </div>
      )}
      <details className="tilt-help">
        <summary>操作と記録について</summary>
        <p>
          手に持って水平に構えた姿勢を基準にします。傾けるとボールが転がり、水平に戻すと止まります。ボールの中心が黒い穴に入ると落下です。落ちたら残り時間は10秒に戻り、水平に約0.8秒戻すと中央から自動で再開します。外枠はボールを受け止めます。
        </p>
        <p>
          目標は穴に落とさず10秒間保つことです。難易度で穴の数・大きさ・傾きへの反応が変わります。開始時の姿勢が基準なので、基準を作る間は動かさないでください。赤外線やジャイロ校正は使いません。
        </p>
        <p>
          記録にはプレイ時間・落下回数・最長キープ・ゲーム内の軌跡を残します。ゲーム内座標は実空間の位置ではありません。画面移動や通信断では停止し、再開を押すまで時間は進みません。操作データは同じセッションIDとsensor_sequenceで照合できます。
        </p>
      </details>
    </section>
  );
}
