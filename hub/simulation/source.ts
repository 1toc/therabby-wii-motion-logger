import { emptyFrame, type Frame } from "../../shared/types.js";
export const SCENARIOS = [
  "still",
  "tilt",
  "lateral_tilt",
  "maze_control",
  "tennis_swing",
  "rotation",
  "acceleration",
  "infrared",
  "buttons",
  "disconnect",
  "invalid",
] as const;
export class SimulationSource {
  scenario: string = "still";
  sequence = 0;
  mazeTilt = { x: 0, y: 0 };
  swingAt = -Infinity;
  sample(ms: number): Frame {
    const t = ms / 1000,
      f = emptyFrame("SIMULATION", "simulation-01");
    f.sequence = ++this.sequence;
    f.timestamp = Date.now();
    f.monotonicMs = ms;
    f.connection = {
      connected: this.scenario !== "disconnect",
      motionPlusConnected: this.scenario !== "disconnect",
      batteryPercent: 82,
      error: null,
    };
    if (!f.connection.connected) {
      f.eventMarker = "simulated_disconnect";
      return f;
    }
    const angle = ["tilt", "lateral_tilt"].includes(this.scenario)
        ? Math.sin(t * 0.65) * 0.45
        : 0,
      noise = Math.sin(t * 17) * 0.001;
    f.acceleration = {
      x: this.scenario === "lateral_tilt" ? Math.sin(angle) : noise,
      y: this.scenario === "lateral_tilt" ? noise : Math.sin(angle),
      z: Math.cos(angle),
      unit: "g",
      valid: true,
      timestamp: f.timestamp,
    };
    if (this.scenario === "acceleration")
      f.acceleration.x = Math.sin(t * 3) * 0.7;
    if (this.scenario === "maze_control") {
      const x = Math.sin((this.mazeTilt.x * Math.PI) / 180),
        y = Math.sin((this.mazeTilt.y * Math.PI) / 180);
      f.acceleration = {
        x,
        y,
        z: Math.sqrt(1 - x * x - y * y),
        unit: "g",
        valid: true,
        timestamp: f.timestamp,
      };
    }
    if (this.scenario === "tennis_swing") {
      const elapsed = ms - this.swingAt,
        pulse =
          elapsed >= 0 && elapsed < 160
            ? Math.sin((elapsed / 160) * Math.PI)
            : 0;
      f.acceleration = {
        x: pulse * 2.3,
        y: pulse * 0.35,
        z: 1 + pulse * 0.25,
        unit: "g",
        valid: true,
        timestamp: f.timestamp,
      };
    }
    f.gyroscope = {
      x:
        this.scenario === "tilt"
          ? (Math.cos(t * 0.65) * 0.45 * 0.65 * 180) / Math.PI
          : 0.12,
      y:
        this.scenario === "lateral_tilt"
          ? -(Math.cos(t * 0.65) * 0.45 * 0.65 * 180) / Math.PI
          : -0.08,
      z: this.scenario === "rotation" ? Math.cos(t * 0.7) * 45 : 0.05,
      unit: "deg/s",
      valid: true,
      timestamp: f.timestamp,
    };
    const moving = this.scenario === "infrared";
    f.infrared = {
      pointCount: 2,
      points: [
        {
          index: 0,
          x: Math.round(330 + (moving ? Math.sin(t) * 150 : 0)),
          y: Math.round(360 + (moving ? Math.cos(t) * 100 : 0)),
        },
        {
          index: 1,
          x: Math.round(700 + (moving ? Math.sin(t) * 150 : 0)),
          y: 360,
        },
      ],
      valid: true,
      timestamp: f.timestamp,
    };
    if (moving && Math.floor(t) % 8 === 7) {
      f.infrared.points = [];
      f.infrared.pointCount = 0;
    }
    f.buttons = {
      values: Object.fromEntries(
        [
          "A",
          "B",
          "1",
          "2",
          "+",
          "-",
          "HOME",
          "Up",
          "Down",
          "Left",
          "Right",
        ].map((b, i) => [
          b,
          this.scenario === "buttons" && Math.floor(t) % 11 === i,
        ]),
      ),
      valid: true,
      timestamp: f.timestamp,
    };
    f.quality.stale = false;
    if (this.scenario === "invalid") {
      f.gyroscope = emptyFrame("SIMULATION").gyroscope;
      f.infrared = emptyFrame("SIMULATION").infrared;
    }
    return f;
  }
}
