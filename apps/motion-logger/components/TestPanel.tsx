import { useEffect, useRef, useState } from "react";
import type { Frame } from "../../../shared/types.js";
import { fmt } from "./Graph.js";
import { duration } from "./ButtonMonitor.js";
import { RunningStatistics } from "../../../shared/utilities/statistics.js";
export function TestPanel({ frame, zero }: { frame: Frame; zero: () => void }) {
  const [running, setRunning] = useState(false),
    [target, setTarget] = useState(45),
    [tolerance, setTolerance] = useState(5),
    [direction, setDirection] = useState(1),
    [axis, setAxis] = useState<"pitch" | "roll" | "yaw">("roll");
  const stats = useRef(new RunningStatistics(6)),
    peak = useRef(0),
    received = useRef(0),
    start = useRef(0),
    previousCount = useRef<number | null>(null),
    losses = useRef(0),
    lastTime = useRef(0),
    stableSince = useRef<number | null>(null);
  const [summary, setSummary] = useState({
    elapsed: 0,
    peak: 0,
    n: 0,
    mean: [0, 0, 0, 0, 0, 0],
    sd: [0, 0, 0, 0, 0, 0],
    losses: 0,
  });
  useEffect(() => {
    if (!running || frame.timestamp === lastTime.current) return;
    lastTime.current = frame.timestamp;
    if (performance.now() - start.current >= 600000) {
      setRunning(false);
      return;
    }
    received.current++;
    if (
      previousCount.current !== null &&
      previousCount.current > 0 &&
      frame.infrared.valid &&
      frame.infrared.pointCount === 0
    )
      losses.current++;
    previousCount.current = frame.infrared.valid
      ? frame.infrared.pointCount
      : null;
    if (frame.acceleration.valid && frame.gyroscope.valid) {
      stats.current.add([
        frame.acceleration.x!,
        frame.acceleration.y!,
        frame.acceleration.z!,
        frame.gyroscope.x!,
        frame.gyroscope.y!,
        frame.gyroscope.z!,
      ]);
      peak.current = Math.max(
        peak.current,
        Math.hypot(frame.gyroscope.x!, frame.gyroscope.y!, frame.gyroscope.z!),
      );
    }
    setSummary({
      elapsed: performance.now() - start.current,
      peak: peak.current,
      n: stats.current.count,
      mean: [...stats.current.mean],
      sd: stats.current.sd,
      losses: losses.current,
    });
  }, [frame, running]);
  const angle = frame.orientation.valid ? frame.orientation[axis] : null,
    error = angle === null ? null : angle - target * direction;
  const sensorsReady =
    frame.connection.connected &&
    !frame.quality.stale &&
    frame.gyroscope.valid &&
    frame.infrared.valid &&
    frame.orientation.valid &&
    frame.quality.calibrated;
  useEffect(() => {
    if (sensorsReady) stableSince.current ??= performance.now();
    else stableSince.current = null;
  }, [sensorsReady, frame]);
  const stable =
    sensorsReady &&
    stableSince.current !== null &&
    performance.now() - stableSince.current >= 1000;
  const inRegion = frame.infrared.points.some(
    (p) => p.x >= 256 && p.x <= 768 && p.y >= 192 && p.y <= 576,
  );
  const success =
    running &&
    stable &&
    inRegion &&
    error !== null &&
    Math.abs(error) <= tolerance;
  return (
    <div className="test-layout">
      <section className="panel test-controls">
        <div className="panel-title">
          <h2>動作テスト</h2>
          <small>リモコンの推定回転を確認</small>
        </div>
        <div className="form-body">
          <p>
            机上の静止、回旋、IRの動作確認用です。身体機能の評価スコアではありません。
          </p>
          <div className="form-row">
            <label>
              回転軸
              <select
                value={axis}
                onChange={(e) => setAxis(e.target.value as typeof axis)}
              >
                <option value="roll">Roll / Y（長軸回旋）</option>
                <option value="pitch">Pitch / X</option>
                <option value="yaw">Yaw / Z</option>
              </select>
            </label>
            <label>
              目標角度
              <select
                value={target}
                onChange={(e) => setTarget(Number(e.target.value))}
              >
                {[30, 45, 90].map((v) => (
                  <option key={v} value={v}>
                    {v} °
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="form-row">
            <label>
              方向
              <select
                value={direction}
                onChange={(e) => setDirection(Number(e.target.value))}
              >
                <option value={1}>＋方向</option>
                <option value={-1}>−方向</option>
              </select>
            </label>
            <label>
              許容範囲（°）
              <input
                type="number"
                min="1"
                max="30"
                value={tolerance}
                onChange={(e) =>
                  setTolerance(
                    Math.max(1, Math.min(30, Number(e.target.value))),
                  )
                }
              />
            </label>
          </div>
          <div className="actions">
            <button onClick={zero} disabled={!frame.orientation.valid}>
              現在の姿勢を0°にする
            </button>
            <button
              className="primary"
              onClick={() => {
                if (running) {
                  setRunning(false);
                  return;
                }
                stats.current = new RunningStatistics(6);
                peak.current = 0;
                received.current = 0;
                start.current = performance.now();
                losses.current = 0;
                previousCount.current = null;
                setRunning(true);
              }}
            >
              {running ? "テスト終了" : "テスト開始"}
            </button>
          </div>
          <p className="muted">
            テストは最大10分。統計は画面受信データ（約20
            Hz）で算出し、CSV記録はHub受信頻度で保存します。
          </p>
        </div>
      </section>
      <section className="panel">
        <div className="panel-title">
          <h2>01 / 静止テスト</h2>
          <code>{duration(summary.elapsed)}</code>
        </div>
        <div className="form-body">
          <table>
            <thead>
              <tr>
                <th>センサー</th>
                <th>平均 X / Y / Z</th>
                <th>標準偏差 X / Y / Z</th>
              </tr>
            </thead>
            <tbody>
              {["加速度 g", "角速度 deg/s"].map((s, i) => (
                <tr key={s}>
                  <td>{s}</td>
                  <td>
                    {summary.n
                      ? summary.mean
                          .slice(i * 3, i * 3 + 3)
                          .map((v) => fmt(v, 3))
                          .join(" / ")
                      : "—"}
                  </td>
                  <td>
                    {summary.n
                      ? summary.sd
                          .slice(i * 3, i * 3 + 3)
                          .map((v) => fmt(v, 3))
                          .join(" / ")
                      : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted">有効サンプル {summary.n} · 欠損は統計から除外</p>
        </div>
      </section>
      <section className="panel">
        <div className="panel-title">
          <h2>02 / 回旋テスト</h2>
          <small>{frame.orientation.valid ? "推定値" : "無効"}</small>
        </div>
        <div className="test-numbers">
          <div>
            <span>現在角度</span>
            <strong>{fmt(angle, 1)}°</strong>
          </div>
          <div>
            <span>目標</span>
            <strong>{target * direction}°</strong>
          </div>
          <div>
            <span>誤差</span>
            <strong>{fmt(error, 1)}°</strong>
          </div>
          <div>
            <span>最大角速度（合成）</span>
            <strong>
              {fmt(summary.peak, 1)}
              <small> deg/s</small>
            </strong>
          </div>
        </div>
        <p className="panel-note">
          基準姿勢を設定して開始してください。前腕の回内・回外角度ではありません。
        </p>
      </section>
      <section className="panel">
        <div className="panel-title">
          <h2>03 / IR Tracking Test</h2>
        </div>
        <div className="test-numbers">
          <div>
            <span>検出点</span>
            <strong>
              {frame.infrared.valid ? frame.infrared.pointCount : "—"}
            </strong>
          </div>
          <div>
            <span>光源消失回数</span>
            <strong>{summary.losses}</strong>
          </div>
        </div>
        <p className="panel-note">
          有効受信中に「1点以上→0点」になった回数。受信無効と区別します。点インデックスは個体IDではありません。
        </p>
      </section>
      <section className="panel target-preview">
        <div className="panel-title">
          <h2>04 / Motion Target Preview</h2>
          <small>条件付き試作</small>
        </div>
        <div className={"target-result " + (success ? "success" : "")}>
          {success
            ? "✓ 条件達成"
            : !stable
              ? "校正済みの有効なIR・ジャイロが必要です"
              : !running
                ? "テスト開始を押してください"
                : !inRegion
                  ? "IR光源をカメラ中央の範囲へ"
                  : "指定角度へ回旋してください"}
        </div>
        <p className="panel-note">
          IR領域 X 256–768 / Y 192–576
          と回旋角度を判定。実空間の到達位置・距離は測定しません。実機での同時取得は未検証です。
        </p>
      </section>
    </div>
  );
}
