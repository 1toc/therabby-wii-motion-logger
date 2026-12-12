import { mkdirSync, writeFileSync, copyFileSync } from "node:fs";
import { SimulationSource } from "../hub/simulation/source.js";
import { OrientationEstimator } from "../hub/orientation/estimator.js";
import { COLUMNS, csvRow } from "../hub/recording/csv.js";
import type { Vec3 } from "../shared/types.js";
const sim = new SimulationSource(),
  estimator = new OrientationEstimator();
let csv = "\uFEFF" + COLUMNS.join(",") + "\r\n";
for (let i = 0; i < 1200; i++) {
  sim.scenario = i < 300 ? "still" : i < 700 ? "tilt" : "rotation";
  const f = sim.sample(i * 10);
  f.timestamp = Date.UTC(2026, 11, 5) + i * 10;
  f.acceleration.timestamp = f.timestamp;
  f.gyroscope.timestamp = f.timestamp;
  f.infrared.timestamp = f.timestamp;
  f.buttons.timestamp = f.timestamp;
  f.orientation = estimator.update(
    f.acceleration as Vec3,
    f.gyroscope as Vec3,
    i * 10,
  );
  f.orientation.timestamp = f.timestamp;
  f.quality.sampleRateHz = 100;
  f.eventMarker = i === 0 ? "SIMULATION_DEMO" : "";
  csv += csvRow(f, "simulation-demo", i * 10);
}
mkdirSync("sample-data", { recursive: true });
mkdirSync("apps/motion-logger/public", { recursive: true });
writeFileSync("sample-data/simulation-demo.csv", csv);
copyFileSync(
  "sample-data/simulation-demo.csv",
  "apps/motion-logger/public/sample-demo.csv",
);
writeFileSync(
  "sample-data/simulation-demo.json",
  JSON.stringify(
    {
      schemaVersion: "0.1",
      softwareVersion: "0.1.0",
      dataSource: "SIMULATION",
      note: "架空の講演用デモ。患者データではありません。測定精度の根拠には使用できません。",
      conditions: "100Hz生成、12秒、静止/傾き/回旋",
      calibration: "uncalibrated",
    },
    null,
    2,
  ),
);
console.log("SIMULATION sample: 1200 rows / 12 seconds");
