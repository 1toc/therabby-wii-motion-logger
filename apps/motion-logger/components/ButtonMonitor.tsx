import type { Frame, RecordingState } from "../../../shared/types.js";
import { fmt } from "./Graph.js";
export const duration = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};
export function ButtonMonitor({
  frame,
  recording,
}: {
  frame: Frame;
  recording: RecordingState | undefined;
}) {
  const valid = frame.buttons.valid;
  return (
    <section className="panel monitor">
      <div className="panel-title">
        <h2>Wii ボタンモニター</h2>
        <small>{valid ? "入力受信中" : "入力無効"}</small>
      </div>
      <div className="monitor-content">
        <div className="buttons-display">
          {[
            "A",
            "B",
            "+",
            "-",
            "HOME",
            "Up",
            "Down",
            "Left",
            "Right",
            "1",
            "2",
          ].map((b) => (
            <span
              key={b}
              className={valid && frame.buttons.values[b] ? "pressed" : ""}
            >
              {(
                { Up: "↑", Down: "↓", Left: "←", Right: "→" } as Record<
                  string,
                  string
                >
              )[b] ?? b}
            </span>
          ))}
        </div>
        <dl className="metrics">
          <div>
            <dt>受信周波数</dt>
            <dd>
              {fmt(frame.quality.sampleRateHz, 1)} <small>Hz</small>
            </dd>
          </div>
          <div>
            <dt>記録時間</dt>
            <dd>{duration(recording?.durationMs ?? 0)}</dd>
          </div>
          <div>
            <dt>記録データ数</dt>
            <dd>{recording?.samples ?? 0}</dd>
          </div>
          <div>
            <dt>校正状態</dt>
            <dd className={frame.quality.calibrated ? "teal" : "muted"}>
              {frame.quality.calibrated
                ? "校正済み"
                : frame.quality.calibrationStatus === "collecting"
                  ? "校正中"
                  : "未校正"}
            </dd>
          </div>
        </dl>
      </div>
    </section>
  );
}
