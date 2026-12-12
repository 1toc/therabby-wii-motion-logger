import { useEffect, useRef, useState } from "react";
import type { Frame, IRPoint } from "../../../shared/types.js";
export function IRTracker({ frame }: { frame: Frame }) {
  const [trail, setTrail] = useState(false),
    paths = useRef<IRPoint[][]>([[], [], [], []]);
  useEffect(() => {
    if (!frame.infrared.valid || frame.quality.stale) {
      paths.current = [[], [], [], []];
      return;
    }
    for (const p of frame.infrared.points) {
      paths.current[p.index].push(p);
      if (paths.current[p.index].length > 40) paths.current[p.index].shift();
    }
  }, [frame]);
  const ir = frame.infrared;
  // Camera pixels retain their original values in labels/CSV; Y is compressed only for display.
  const screenY = (y: number) => (y * 320) / 768;
  return (
    <section className="panel infrared">
      <div className="panel-title">
        <h2>
          IRトラッキング <small>1024 × 768 px</small>
        </h2>
        <label className="check">
          <input
            type="checkbox"
            checked={trail}
            onChange={(e) => setTrail(e.target.checked)}
          />
          軌跡
        </label>
      </div>
      <div className="ir-content">
        <svg
          viewBox="0 0 1024 320"
          role="img"
          aria-label="赤外線カメラ座標（縦横別縮尺）"
        >
          <defs>
            <pattern
              id="ir-grid"
              width="128"
              height="53.3333"
              patternUnits="userSpaceOnUse"
            >
              <path
                d="M 128 0 L 0 0 0 53.3333"
                fill="none"
                stroke="#263d53"
                strokeWidth="3"
              />
            </pattern>
          </defs>
          <rect width="1024" height="320" fill="#0c1827" />
          <rect width="1024" height="320" fill="url(#ir-grid)" />
          <path
            d="M512 0V320 M0 160H1024"
            stroke="#3d5269"
            strokeDasharray="10 14"
            strokeWidth="3"
          />
          {trail &&
            paths.current.map((p, i) => (
              <polyline
                key={i}
                points={p.map((v) => `${v.x},${screenY(v.y)}`).join(" ")}
                fill="none"
                stroke="#2a7d80"
                strokeWidth="5"
              />
            ))}
          {ir.valid &&
            ir.points.map((p) => (
              <g key={p.index}>
                <circle
                  cx={p.x}
                  cy={screenY(p.y)}
                  r="22"
                  fill="#42dbbc"
                  fillOpacity=".12"
                />
                <circle cx={p.x} cy={screenY(p.y)} r="10" fill="#42dbbc" />
                <text
                  x={p.x + 25}
                  y={screenY(p.y) - 14}
                  fill="#d5fdf6"
                  fontSize="34"
                >
                  P{p.index + 1}
                </text>
              </g>
            ))}
          <text x="20" y="45" fill="#8299b1" fontSize="32">
            0, 0
          </text>
          <text x="790" y="302" fill="#8299b1" fontSize="32">
            1023, 767
          </text>
        </svg>
        <div className="ir-readout">
          <b>{ir.valid ? `${ir.pointCount} 点検出` : "IR 無効"}</b>
          {[0, 1, 2, 3].map((i) => {
            const p = ir.points.find((p) => p.index === i);
            return (
              <div key={i}>
                <span>P{i + 1}</span>
                <code>{ir.valid && p ? `${p.x}, ${p.y}` : "—, —"}</code>
              </div>
            );
          })}
          <small>
            {ir.valid ? (ir.pointCount ? "追跡中" : "光源なし") : "未受信"} ·
            最終受信
            <br />
            {ir.timestamp
              ? new Date(ir.timestamp).toLocaleTimeString("ja-JP")
              : "—"}
          </small>
        </div>
      </div>
    </section>
  );
}
