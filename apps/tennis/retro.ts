import type { TennisGame } from "../../shared/tennis-game.js";
import type { Vec3 } from "../../shared/types.js";
import { missLook } from "../../shared/tennis-miss.js";

type Point = { x: number; y: number };
type Project = (point: Vec3) => Point;
const ink = "#182048",
  white = "#fff0c0";

// Original pixel art and a small palette, drawn at 240 lines. The game and
// camera stay shared with the modern view; only this presentation is replaced.
export class RetroCourt {
  readonly canvas = document.createElement("canvas");
  private backdrop = document.createElement("canvas");
  private ctx: CanvasRenderingContext2D;
  private width = 1;
  private height = 1;
  private lastGame: TennisGame | null = null;
  private positions = [0, 0];
  private movedAt = [-Infinity, -Infinity];
  private reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  constructor(host: HTMLElement) {
    this.canvas.className = "retro-court";
    this.canvas.hidden = true;
    this.canvas.setAttribute("aria-label", "レトロ表示のテニスコート");
    this.ctx = this.canvas.getContext("2d", { alpha: false })!;
    host.append(this.canvas);
  }
  quantize(p: Point): Point {
    return {
      x:
        (Math.round((p.x * this.canvas.width) / this.width) * this.width) /
        this.canvas.width,
      y:
        (Math.round((p.y * this.canvas.height) / this.height) * this.height) /
        this.canvas.height,
    };
  }
  private pixel(p: Point): Point {
    return {
      x: Math.round((p.x * this.canvas.width) / this.width),
      y: Math.round((p.y * this.canvas.height) / this.height),
    };
  }
  fit(width: number, height: number, project: Project) {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    const columns = Math.max(1, Math.round((240 * this.width) / this.height));
    if (this.canvas.width !== columns || this.canvas.height !== 240) {
      this.canvas.height = this.backdrop.height = 240;
      this.canvas.width = this.backdrop.width = columns;
    }
    const c = this.backdrop.getContext("2d")!;
    c.fillStyle = "#68a800";
    c.fillRect(0, 0, this.canvas.width, 240);
    const horizon = Math.max(20, this.pixel(project({ x: 0, y: 0, z: -18 })).y);
    c.fillStyle = ink;
    c.fillRect(0, 0, this.canvas.width, horizon);
    for (let y = 6; y < horizon - 4; y += 8) {
      for (let x = y % 16 ? 4 : 0; x < this.canvas.width; x += 12) {
        c.fillStyle = (x + y) % 3 ? "#b8d8f8" : "#f87858";
        c.fillRect(x, y, 3, 2);
        c.fillRect(x - 1, y + 2, 5, 3);
      }
      this.line(
        c,
        { x: 0, y: y + 6 },
        { x: this.canvas.width, y: y + 6 },
        "#405080",
      );
    }
    const point = (x: number, z: number) =>
      this.pixel(project({ x, y: 0.03, z }));
    this.polygon(
      c,
      [
        point(-5.485, -11.885),
        point(5.485, -11.885),
        point(5.485, 11.885),
        point(-5.485, 11.885),
      ],
      "#c87838",
    );
    for (const x of [-5.485, -4.115, 4.115, 5.485])
      this.line(c, point(x, -11.885), point(x, 11.885), white);
    for (const z of [-11.885, 11.885])
      this.line(c, point(-5.485, z), point(5.485, z), white);
    for (const z of [-6.4, 6.4])
      this.line(c, point(-4.115, z), point(4.115, z), white);
    this.line(c, point(0, -6.4), point(0, 6.4), white);
  }
  private line(c: CanvasRenderingContext2D, a: Point, b: Point, color: string) {
    let x = Math.round(a.x),
      y = Math.round(a.y);
    const endX = Math.round(b.x),
      endY = Math.round(b.y);
    const dx = Math.abs(endX - x),
      dy = -Math.abs(endY - y);
    const sx = x < endX ? 1 : -1,
      sy = y < endY ? 1 : -1;
    let error = dx + dy;
    c.fillStyle = color;
    for (;;) {
      c.fillRect(x, y, 1, 1);
      if (x === endX && y === endY) break;
      const e = error * 2;
      if (e >= dy) {
        error += dy;
        x += sx;
      }
      if (e <= dx) {
        error += dx;
        y += sy;
      }
    }
  }
  private polygon(c: CanvasRenderingContext2D, points: Point[], color: string) {
    c.fillStyle = color;
    for (
      let y = Math.max(0, Math.ceil(Math.min(...points.map((p) => p.y))));
      y <= Math.min(239, Math.max(...points.map((p) => p.y)));
      y++
    ) {
      const xs: number[] = [];
      points.forEach((a, i) => {
        const b = points[(i + 1) % points.length];
        if ((a.y <= y && b.y > y) || (b.y <= y && a.y > y))
          xs.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y));
      });
      xs.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2)
        c.fillRect(
          Math.ceil(xs[i]),
          y,
          Math.floor(xs[i + 1]) - Math.ceil(xs[i]) + 1,
          1,
        );
    }
  }
  private athlete(
    contact: Point,
    feet: Point,
    age: number,
    time: number,
    moving: boolean,
    opponent: boolean,
    reaction: number,
    direction: number,
  ) {
    const c = this.ctx;
    const s = Math.max(1, Math.min(4, Math.round((feet.y - contact.y) / 16)));
    const x = Math.max(
        6 * s,
        Math.min(this.canvas.width - 6 * s, contact.x - 10 * s),
      ),
      y = feet.y;
    const stride = moving ? (Math.floor(time / 120) % 2 ? 1 : -1) : 0;
    const skin = "#f8b878",
      shirt = opponent ? "#f85858" : "#38b8f8";
    const rect = (
      px: number,
      py: number,
      w: number,
      h: number,
      color: string,
    ) => {
      c.fillStyle = color;
      c.fillRect(Math.round(x + px * s), Math.round(y + py * s), w * s, h * s);
    };
    rect(-5, 0, 11, 1, "#704020");
    const turn = Math.round(reaction * direction * 2);
    rect(-3 + turn, -20, 6, 1, ink);
    rect(-4 + turn, -19, 7, 2, white);
    rect(-3 + turn, -17, 6, 4, skin);
    rect(-3 + turn, -17, 2, 3, "#784020");
    if (opponent || reaction > 0.4)
      rect((direction < 0 ? -2 : 1) + turn, -16, 1, 1, ink);
    rect(-4, -13, 8, 7, shirt);
    rect(-4, -7, 8, 3, white);
    rect(-4, -6, 3, 2, ink);
    rect(1, -6, 3, 2, ink);
    rect(-4 - stride, -4, 2, 4, skin);
    rect(2 + stride, -4, 2, 4, skin);
    rect(-5 - stride, -1, 4, 2, white);
    rect(2 + stride, -1, 4, 2, white);
    rect(-6, -12, 2, 5, skin);
    const hit = age >= 0 && age < 130,
      follow = age >= 130 && age < 380;
    const racketX = hit
      ? (contact.x - x) / s
      : follow
        ? -6
        : reaction > 0.2
          ? 6
          : 7;
    const racketY = hit
      ? Math.round((contact.y - feet.y) / s)
      : follow
        ? -18
        : reaction > 0.2
          ? -8
          : -11;
    const handX = hit
      ? Math.sign(racketX) * Math.min(7, Math.abs(racketX))
      : follow
        ? -1
        : 4;
    const handY = hit ? racketY + 2 : follow ? -13 : -8;
    this.line(
      c,
      { x: x + 3 * s, y: y - 11 * s },
      { x: x + handX * s, y: y + handY * s },
      skin,
    );
    rect(handX - 1, handY - 1, 2, 2, skin);
    this.line(
      c,
      { x: x + handX * s, y: y + handY * s },
      { x: x + racketX * s, y: y + racketY * s },
      white,
    );
    const ring = [".###.", "#...#", "#.#.#", "#...#", ".###."];
    ring.forEach((row, j) =>
      [...row].forEach((ch, i) => {
        if (ch === "#") rect(racketX + i - 2, racketY + j - 2, 1, 1, white);
      }),
    );
  }
  render(
    game: TennisGame | null,
    time: number,
    world: Project,
    view: Project,
    ball: Point,
    impact: Point | null,
  ) {
    const c = this.ctx;
    c.drawImage(this.backdrop, 0, 0);
    if (game !== this.lastGame) {
      this.lastGame = game;
      this.positions = [game?.playerX ?? 0, game?.opponentX ?? 0];
      this.movedAt = [-Infinity, -Infinity];
    }
    const point = (p: Vec3) => this.pixel(world(p));
    const player = (opponent: boolean) => {
      if (game?.concealPredictionCues) return;
      const x = (opponent ? game?.opponentX : game?.playerX) ?? 0;
      const i = opponent ? 1 : 0;
      if (Math.abs(x - this.positions[i]) > 0.002) this.movedAt[i] = time;
      this.positions[i] = x;
      const z = opponent ? -10 : 12.2;
      const contact = this.pixel(view({ x, y: 1.8, z }));
      const feet = point({ x, y: 0, z: opponent ? -10.1 : 12.8 });
      const age =
        time -
        ((opponent ? game?.opponentSwingAt : game?.playerSwingAt) ?? -Infinity);
      const moving = !!game && time - this.movedAt[i] < 160;
      const reaction =
        !this.reducedMotion.matches &&
        game?.miss?.receiver === (opponent ? "opponent" : "player")
          ? missLook(game.miss, time)
          : 0;
      this.athlete(contact, feet, age, time, moving, opponent, reaction, 1);
    };
    player(true);
    for (let y = 0; y <= 1.05; y += 0.21)
      this.line(
        c,
        point({ x: -5.7, y, z: 0 }),
        point({ x: 5.7, y, z: 0 }),
        y > 1 ? white : ink,
      );
    for (let x = -5.7; x <= 5.7; x += 0.38)
      this.line(c, point({ x, y: 0, z: 0 }), point({ x, y: 1.05, z: 0 }), ink);
    player(false);
    if (game?.phase !== "predicting" && (game?.ballOpacity ?? 1) > 0.35) {
      const p = this.pixel(ball);
      const ground = this.pixel(
        view({
          ...(game?.ball ?? { x: 1.4, y: 1.8, z: 5 }),
          y: 0.045,
        }),
      );
      c.fillStyle = "#704020";
      c.fillRect(ground.x - 2, ground.y, 5, 1);
      c.fillStyle = "#f8f858";
      c.fillRect(p.x - 1, p.y - 1, 3, 3);
      c.fillStyle = white;
      c.fillRect(p.x - 1, p.y - 1, 2, 1);
    }
    if (impact) {
      const p = this.pixel(impact);
      for (const [dx, dy] of [
        [-4, 0],
        [4, 0],
        [0, -4],
        [0, 4],
      ]) {
        c.fillStyle = white;
        c.fillRect(p.x + dx, p.y + dy, 2, 2);
      }
    }
  }
  dispose() {
    this.canvas.remove();
  }
}
