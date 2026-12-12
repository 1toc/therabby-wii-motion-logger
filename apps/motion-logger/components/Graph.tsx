import { useEffect, useRef, type RefObject } from "react";
import type { Frame } from "../../../shared/types.js";
export const fmt = (n: number | null | undefined, d = 2) =>
  n === null || n === undefined || !Number.isFinite(n) ? "—" : n.toFixed(d);
export function Graph({
  kind,
  frame,
  history,
  seconds,
  paused,
}: {
  kind: "acceleration" | "gyroscope";
  frame: Frame;
  history: RefObject<Frame[]>;
  seconds: number;
  paused: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null),
    frozen = useRef<Frame[]>([]);
  const gyro = kind === "gyroscope",
    v = frame[kind];
  useEffect(() => {
    if (!paused) frozen.current = history.current.slice();
    const rows = frozen.current,
      c = canvas.current;
    if (!c) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const box = c.getBoundingClientRect(),
      dpr = Math.min(devicePixelRatio, 2);
    c.width = box.width * dpr;
    c.height = box.height * dpr;
    ctx.scale(dpr, dpr);
    const w = box.width,
      h = box.height,
      left = 40,
      right = w - 12,
      top = 8,
      bottom = h - 20,
      range = gyro ? 180 : 2,
      end = rows.at(-1)?.monotonicMs ?? 0,
      start = end - seconds * 1000;
    ctx.font = "10px Consolas, monospace";
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const y = top + ((bottom - top) * i) / 4;
      ctx.strokeStyle = "#26364a";
      ctx.beginPath();
      ctx.moveTo(left, y);
      ctx.lineTo(right, y);
      ctx.stroke();
      ctx.fillStyle = "#8e9fb4";
      ctx.fillText(String(range - (i * range) / 2), 4, y + 3);
    }
    for (let i = 0; i <= 5; i++) {
      const x = left + ((right - left) * i) / 5;
      ctx.strokeStyle = "#1e2d40";
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(x, bottom);
      ctx.stroke();
      ctx.fillStyle = "#8e9fb4";
      ctx.fillText(
        `${Math.round(-seconds + (i * seconds) / 5)}s`,
        x - 8,
        h - 4,
      );
    }
    ["x", "y", "z"].forEach((axis, i) => {
      ctx.strokeStyle = ["#40d4e8", "#f4ad55", "#bb92ff"][i];
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      let drawing = false,
        lastTime: number | null = null;
      for (const f of rows) {
        if (f.monotonicMs < start) continue;
        const sensor = f[kind],
          val = sensor[axis as "x"];
        if (
          !sensor.valid ||
          val === null ||
          f.quality.stale ||
          (lastTime !== null && f.monotonicMs - lastTime > 150)
        ) {
          drawing = false;
        }
        lastTime = f.monotonicMs;
        if (!sensor.valid || val === null || f.quality.stale) continue;
        const x =
            left +
            ((f.monotonicMs - start) / (seconds * 1000)) * (right - left),
          y =
            top +
            ((range - Math.max(-range, Math.min(range, val))) / (range * 2)) *
              (bottom - top);
        if (drawing) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
        drawing = true;
      }
      ctx.stroke();
    });
  }, [frame, history, seconds, paused, kind, gyro]);
  return (
    <section className="panel graph">
      <div className="panel-title">
        <h2>
          {gyro ? "角速度" : "加速度"} <small>{gyro ? "deg/s" : "g"}</small>
        </h2>
        <div className="series">
          {(["x", "y", "z"] as const).map((a, i) => (
            <span key={a} className={"axis-" + i}>
              {a.toUpperCase()} <b>{fmt(v.valid ? v[a] : null)}</b>
            </span>
          ))}
        </div>
      </div>
      <canvas
        ref={canvas}
        aria-label={
          gyro ? "角速度リアルタイムグラフ" : "加速度リアルタイムグラフ"
        }
      />
      {!v.valid && (
        <span className="graph-invalid">
          {gyro ? "ジャイロ無効 / MotionPlusと接続を確認" : "加速度データなし"}
        </span>
      )}
    </section>
  );
}
