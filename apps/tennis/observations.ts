import {
  tennisAcceleration,
  type TennisEvent,
  type TennisGame,
} from "../../shared/tennis-game.js";
import type { Frame } from "../../shared/types.js";
import type { TennisObservation } from "../../shared/tennis-spatial.js";
import type { TennisScene } from "./scene.js";
import { TENNIS_PRESENTATION_VERSION } from "../../shared/tennis-presentation.js";

export class ObservationCapture {
  advice = false;
  private current: TennisObservation | null = null;
  private lastSample = -Infinity;
  reset() {
    this.current = null;
    this.lastSample = -Infinity;
  }
  receive(frame: Frame) {
    if (!this.current) return;
    this.current.receivedFrames++;
    if (!tennisAcceleration(frame)) this.current.invalidFrames++;
  }
  pause() {
    if (this.current) this.current.pauses++;
  }
  event(
    e: TennisEvent,
    game: TennisGame,
    frame: Frame,
    scene: TennisScene | null,
    now: number,
  ): TennisObservation | null {
    if (e.type === "flight_start" && game.currentFlight) {
      if (game.currentFlight.index > 500) {
        this.current = null;
        return null;
      }
      this.current = {
        flight: structuredClone(game.currentFlight),
        startedAt: new Date().toISOString(),
        promptAt: null,
        answerAt: null,
        samples: [],
        droppedSamples: 0,
        swings: [],
        invalidFrames: 0,
        receivedFrames: 0,
        pauses: 0,
      };
      this.lastSample = -Infinity;
    }
    const t = this.current;
    if (!t) return null;
    if (e.type === "prediction_prompt") t.promptAt = new Date().toISOString();
    if (
      e.type === "prediction_answer" &&
      game.currentFlight?.prediction === "answered"
    )
      t.answerAt = new Date().toISOString();
    if (
      (e.type === "hit" || e.type === "air") &&
      e.timingMs !== undefined &&
      t.swings.length < 20
    ) {
      const shot = game.shots.at(-1);
      if (shot)
        t.swings.push({
          sequence: shot.sequence,
          timestamp: shot.timestamp,
          timingMs: e.timingMs,
          impulseG: shot.impulseG,
          hit: e.type === "hit",
        });
    }
    this.sample(scene, game, frame, now, true);
    if (e.type === "flight_end" && game.currentFlight) {
      t.flight = structuredClone(game.currentFlight);
      this.current = null;
      return t;
    }
    return null;
  }
  sample(
    scene: TennisScene | null,
    game: TennisGame,
    frame: Frame,
    now: number,
    force = false,
  ) {
    const t = this.current;
    if (
      !t ||
      !scene ||
      !["incoming", "predicting", "outgoing"].includes(game.phase) ||
      (!force && (now - this.lastSample < 100 || game.phase === "predicting"))
    )
      return;
    this.lastSample = now;
    if (t.samples.length >= 40) {
      t.droppedSamples++;
      return;
    }
    const b = game.ball,
      p = scene.project(b),
      round = (n: number) => Math.round(n * 10000) / 10000;
    t.samples.push({
      activeMs: Math.round(game.activeMs),
      epochMs: Date.now(),
      sequence: frame.sequence,
      sensorTimestamp: frame.timestamp,
      phase: game.phase,
      x: round(p.x / innerWidth),
      y: round(p.y / innerHeight),
      wx: round(b.x),
      wy: round(b.y),
      wz: round(b.z),
      width: innerWidth,
      height: innerHeight,
      ballVisible: game.phase !== "predicting" && p.onScreen,
      playerCues: !game.concealPredictionCues,
      timingCues:
        this.advice &&
        !game.concealPredictionCues &&
        game.phase === "incoming" &&
        game.timeToHit <= 900 &&
        !game.awaitingContact &&
        p.visible,
      graphics: scene.graphics,
      advice: this.advice,
      presentationVersion: TENNIS_PRESENTATION_VERSION,
    });
    if (game.concealPredictionCues && !p.onScreen)
      game.excludeFlight("ball_outside_view");
  }
}
