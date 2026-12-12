import {
  tennisTiming,
  type TennisEvent,
  type TennisGame,
} from "../../shared/tennis-game.js";
import type { Vec3 } from "../../shared/types.js";
import type { TennisScene } from "./scene.js";
import { update, toggleClass } from "./dom.js";

// DOM overlays follow the rendered ball, while all timing comes from the simulation.
export class TennisFeedback {
  private guide: HTMLElement;
  private prompt: HTMLElement;
  private shot: HTMLElement;
  private position: Vec3 | null = null;
  private until = 0;
  constructor(host: HTMLElement) {
    host.innerHTML = `<div id="ball-guide" hidden aria-hidden="true"><span class="timing-ring"></span><span class="timing-prompt">もうすぐ</span></div><div id="shot-feedback" hidden role="status" aria-live="polite"><strong id="shot-label"></strong><small id="shot-detail"></small></div>`;
    this.guide = host.querySelector("#ball-guide")!;
    this.prompt = host.querySelector(".timing-prompt")!;
    this.shot = host.querySelector("#shot-feedback")!;
  }
  show(event: TennisEvent, position: Vec3, now: number) {
    const timing = tennisTiming(event.timingMs, event.type === "contact");
    this.shot.dataset.timing = timing.kind;
    this.shot.dataset.hit = String(event.type === "contact");
    this.shot.querySelector("#shot-label")!.textContent = timing.label;
    this.shot.querySelector("#shot-detail")!.textContent = timing.detail;
    this.position = { ...position };
    this.until = now + 1000;
  }
  clear() {
    this.until = 0;
    update(this.guide, "hidden", true);
    update(this.shot, "hidden", true);
  }
  render(
    scene: TennisScene | null,
    game: TennisGame | null,
    now: number,
    visible: boolean,
  ) {
    if (
      !scene ||
      !game ||
      !visible ||
      game.phase === "paused" ||
      game.phase === "finished"
    ) {
      this.clear();
      return;
    }
    const ball = scene.project(game.ball);
    update(
      this.guide,
      "hidden",
      game.phase !== "incoming" ||
        game.awaitingContact ||
        game.concealPredictionCues ||
        game.timeToHit > 900 ||
        !ball.visible,
    );
    if (!this.guide.hidden) {
      update(this.guide.style, "left", `${ball.x}px`);
      update(this.guide.style, "top", `${ball.y}px`);
      this.guide.style.setProperty(
        "--ring-size",
        `${48 + 48 * Math.min(1, Math.max(0, game.timeToHit / 900))}px`,
      );
      toggleClass(this.guide, "ready", game.canHit);
      update(
        this.prompt,
        "textContent",
        game.canHit ? "いま振る！" : game.timeToHit < 0 ? "遅い！" : "もうすぐ",
      );
    }
    let hidden = now >= this.until || !this.position;
    if (!hidden && this.position) {
      const p = scene.project(this.position);
      hidden = !p.visible;
      update(
        this.shot.style,
        "left",
        `${Math.max(88, Math.min(innerWidth - 88, p.x))}px`,
      );
      update(
        this.shot.style,
        "top",
        `${Math.max(180, Math.min(innerHeight - 110, p.y - 45))}px`,
      );
    }
    update(this.shot, "hidden", hidden);
  }
}
