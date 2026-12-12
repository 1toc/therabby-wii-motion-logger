import * as THREE from "three";
import { ATLAS_FRAMES, RACKET_CONTACTS } from "./atlas.js";
import type { TennisGame } from "../../shared/tennis-game.js";
import type { Vec3 } from "../../shared/types.js";
import { smoothSwingWeights, swingWeights } from "./animation.js";
import { TennisActor } from "./actor.js";
import { RetroCourt } from "./retro.js";
import type { TennisGraphics } from "../../shared/tennis-presentation.js";
import { ease, missLook } from "../../shared/tennis-miss.js";
import { HighCourt } from "./high-court.js";

type Movement = { x: number; lean: number; step: number };

export class TennisScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(36, 1, 0.1, 200);
  ready = false;
  graphics: TennisGraphics = "modern";
  private retro: RetroCourt;
  private high: HighCourt | null = null;
  private park: THREE.Mesh<
    THREE.PlaneGeometry,
    THREE.MeshBasicMaterial
  > | null = null;
  private surfaces: THREE.Mesh<THREE.BoxGeometry, THREE.MeshBasicMaterial>[];
  private moves: Movement[] = [
    { x: 0, lean: 0, step: 0 },
    { x: 0, lean: 0, step: 0 },
  ];
  private lastTime = 0;
  private lastGame: TennisGame | null = null;
  private projection = new THREE.Vector3();
  private player = new THREE.Group();
  private opponent = new THREE.Group();
  private sprites: THREE.Texture[] = [];
  private ball = new THREE.Group();
  private impact = new THREE.Mesh(
    new THREE.RingGeometry(0.24, 0.31, 40),
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      depthTest: false,
    }),
  );
  private impactAt = -Infinity;
  private reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  private ballShadow: THREE.Mesh;
  private playerShadow: THREE.Mesh;
  private opponentShadow: THREE.Mesh;
  private resize: ResizeObserver;
  private lost = false;
  private spatialMode = false;
  private nearOffset = new THREE.Vector3();
  private farOffset = new THREE.Vector3();
  private viewPosition = new THREE.Vector3();
  private afterLoad: () => void;
  constructor(
    private host: HTMLElement,
    onFault: (message: string) => void,
    onReady: () => void,
  ) {
    this.afterLoad = onReady;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.append(this.renderer.domElement);
    this.retro = new RetroCourt(host);
    this.renderer.domElement.setAttribute("aria-label", "テニスコート");
    this.renderer.domElement.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      this.lost = true;
      this.ready = false;
      onFault("描画が停止しました。復旧後に再開してください。");
    });
    this.renderer.domElement.addEventListener("webglcontextrestored", () => {
      this.lost = false;
      this.ready = true;
      onReady();
    });
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x659b82, 2.4));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(-8, 18, 6);
    this.scene.add(sun);
    const ground = this.box(100, 0.05, 100, 0x9acb90);
    ground.position.y = -0.08;
    const surrounds = this.box(17, 0.04, 31, 0x69c7b1);
    surrounds.position.y = -0.025;
    const court = this.box(10.97, 0.025, 23.77, 0x76d5bf);
    this.surfaces = [ground, surrounds, court];
    const white = 0xf3fffb;
    for (const x of [-5.485, -4.115, 4.115, 5.485]) {
      const line = this.box(0.055, 0.025, 23.77, white);
      line.position.set(x, 0.028, 0);
    }
    for (const z of [-11.885, 11.885]) {
      const line = this.box(10.97, 0.025, 0.06, white);
      line.position.set(0, 0.028, z);
    }
    for (const z of [-6.4, 6.4]) {
      const line = this.box(8.23, 0.025, 0.05, white);
      line.position.set(0, 0.028, z);
    }
    for (const z of [-3.2, 3.2]) {
      const line = this.box(0.05, 0.025, 6.4, white);
      line.position.set(0, 0.028, z);
    }
    const netPositions: number[] = [];
    for (let x = -5.6; x <= 5.6; x += 0.2)
      netPositions.push(x, 0.04, 0, x, 1.02, 0);
    for (let y = 0.04; y <= 1.02; y += 0.12)
      netPositions.push(-5.6, y, 0, 5.6, y, 0);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(netPositions, 3),
    );
    this.scene.add(
      new THREE.LineSegments(
        geo,
        new THREE.LineBasicMaterial({
          color: 0x294b48,
          transparent: true,
          opacity: 0.7,
        }),
      ),
    );
    const tape = this.box(11.4, 0.065, 0.06, white);
    tape.position.y = 1.05;
    for (const x of [-5.7, 5.7]) {
      const post = new THREE.Mesh(
        new THREE.CylinderGeometry(0.09, 0.11, 1.2, 12),
        new THREE.MeshStandardMaterial({ color: 0x099b92 }),
      );
      post.position.set(x, 0.6, 0);
      this.scene.add(post);
    }
    const ballMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 24, 16),
      new THREE.MeshStandardMaterial({
        color: 0xf2ff22,
        roughness: 0.55,
        transparent: true,
      }),
    );
    this.ball.add(ballMesh);
    for (const rotation of [0, Math.PI / 2]) {
      const seam = new THREE.Mesh(
        new THREE.TorusGeometry(0.159, 0.009, 6, 48),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true }),
      );
      seam.rotation.y = rotation;
      this.ball.add(seam);
    }
    this.ball.renderOrder = 20;
    this.scene.add(this.ball);
    this.impact.renderOrder = 30;
    this.scene.add(this.impact);
    this.ballShadow = this.shadow(0.24, 0.15);
    this.playerShadow = this.shadow(0.65, 0.13);
    this.playerShadow.position.set(0, 0.045, 12.8);
    this.opponentShadow = this.shadow(0.55, 0.13);
    this.opponentShadow.position.set(0, 0.045, -10.1);
    this.player.position.set(0, 0, 12.8);
    this.opponent.position.set(0, 0, -10.1);
    this.scene.add(this.player, this.opponent);
    this.resize = new ResizeObserver(() => this.fit());
    this.resize.observe(host);
    this.fit();
    const loader = new THREE.TextureLoader();
    let loaded = 0;
    const done = () => {
      if (++loaded === 2) {
        // Prepare shaders and upload textures before enabling Start. In retro
        // mode the WebGL canvas is hidden, so it otherwise stays cold until a
        // mid-rally switch to modern graphics.
        if (!this.lost) this.renderer.render(this.scene, this.camera);
        this.ready = true;
        this.afterLoad();
      }
    };
    loader.load(
      "/tennis/park.png",
      (texture) => {
        texture.colorSpace = THREE.SRGBColorSpace;
        this.scene.background = new THREE.Color(0x86d7ef);
        texture.wrapS = THREE.RepeatWrapping;
        // Keep the tree line at the court horizon; the source has a deep lawn.
        texture.repeat.set(2, 0.7);
        texture.offset.y = 0.3;
        const park = new THREE.Mesh(
          new THREE.PlaneGeometry(80, 18.7),
          new THREE.MeshBasicMaterial({ map: texture }),
        );
        park.position.set(0, 9.3, -18.1);
        this.park = park;
        park.visible = this.graphics !== "high";
        this.scene.add(park);
        done();
      },
      undefined,
      () => onFault("背景画像を読み込めませんでした。更新してください。"),
    );
    loader.load(
      "/tennis/players.png",
      (texture) => {
        texture.colorSpace = THREE.SRGBColorSpace;
        this.sprites = [texture];
        this.addPoses(this.player, 0, 4.8);
        this.addPoses(this.opponent, 3, 3);
        done();
      },
      undefined,
      () => onFault("選手画像を読み込めませんでした。更新してください。"),
    );
  }
  private box(w: number, h: number, d: number, color: number) {
    const m = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d),
      new THREE.MeshBasicMaterial({ color }),
    );
    this.scene.add(m);
    return m;
  }
  private shadow(radius: number, opacity: number) {
    const m = new THREE.Mesh(
      new THREE.CircleGeometry(radius, 32),
      new THREE.MeshBasicMaterial({
        color: 0x173f40,
        transparent: true,
        opacity,
        depthWrite: false,
      }),
    );
    m.rotation.x = -Math.PI / 2;
    m.position.y = 0.045;
    this.scene.add(m);
    return m;
  }
  private addPoses(actor: THREE.Group, first: number, height: number) {
    actor.add(new TennisActor(this.sprites[0], first, height));
  }
  private animate(
    actor: THREE.Group,
    age: number,
    reaction: number,
    direction: number,
    movement: Movement,
    delta: number,
    time: number,
  ) {
    const reduced = this.reducedMotion.matches;
    const high = this.graphics === "high" && !reduced;
    const weights = high ? smoothSwingWeights(age) : swingWeights(age, reduced);
    const sprite = actor.children[0] as TennisActor;
    sprite.weights.set(...weights);
    sprite.reaction.set(reaction, direction);
    sprite.material.rotation = reaction * direction * 0.055;
    if (!high) {
      sprite.movement.set(0, 0);
      return;
    }
    if (delta > 0) {
      const distance = actor.position.x - movement.x;
      const target =
        THREE.MathUtils.clamp(distance / delta, -0.01, 0.01) * 1250;
      movement.lean += (target - movement.lean) * (1 - Math.exp(-delta / 76));
      movement.step += Math.abs(distance) * 3.1;
    }
    movement.x = actor.position.x;
    // Keep the foot anchor and the full contact pose at their recorded positions.
    const stride = Math.abs(movement.lean) / 12.5;
    sprite.movement.set(
      movement.lean * weights[0],
      (2 +
        Math.sin(time / 370) * 1.9 +
        stride * (8 + 5 * Math.sin(movement.step))) *
        weights[0],
    );
  }
  private frameMiss(game: TennisGame | null) {
    const base = this.baseFov(this.host.clientWidth, this.host.clientHeight);
    const miss = game?.miss;
    const age = miss && game ? game.activeMs - miss.startedMs : 0;
    const zoom = miss
      ? ease(age / 280) * (1 - ease((age - miss.durationMs - 350) / 650))
      : 0;
    const amount = this.reducedMotion.matches ? (zoom > 0 ? 1 : 0) : zoom;
    const fov = base + amount * (miss?.receiver === "player" ? 12 : 5);
    if (Math.abs(this.camera.fov - fov) > 0.0001) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
      if (this.graphics === "retro")
        this.retro.fit(this.host.clientWidth, this.host.clientHeight, (p) =>
          this.projectWorld(p),
        );
    }
  }
  private baseFov(width: number, height: number) {
    if (width < height) return 54;
    return this.graphics === "high" ? 41 : 36;
  }
  private fit() {
    const w = this.host.clientWidth,
      h = this.host.clientHeight;
    this.fitRenderer();
    this.camera.aspect = w / Math.max(1, h);
    this.camera.fov = this.baseFov(w, h);
    this.camera.position.set(0, w < h ? 14 : 10.5, w < h ? 29 : 25);
    this.camera.lookAt(0, 0, w < h ? 1 : 5);
    this.camera.updateProjectionMatrix();
    for (const [c, target] of [
      [RACKET_CONTACTS.player, this.nearOffset],
      [RACKET_CONTACTS.opponent, this.farOffset],
    ] as const) {
      const f = ATLAS_FRAMES[c.frame];
      const scale = c.height / (c.frame < 3 ? 487 : 497);
      target
        .set((c.x - f.anchorX) * scale, (f.y + f.h - c.y) * scale, 0)
        .applyQuaternion(this.camera.quaternion);
      target.y -= 1.8;
      target.z += c.feetZ - c.modelZ;
    }
    this.retro.fit(w, h, (p) => this.projectWorld(p));
  }
  private fitRenderer() {
    const width = this.host.clientWidth;
    const height = this.host.clientHeight;
    // Bound the extra fill cost even on 4K and high-density displays.
    const ratio =
      this.graphics === "high"
        ? Math.min(
            Math.max(1.25, devicePixelRatio),
            2,
            Math.sqrt(3_700_000 / Math.max(1, width * height)),
          )
        : Math.min(devicePixelRatio, 2);
    if (this.renderer.getPixelRatio() !== ratio)
      this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(width, height);
  }
  setGraphics(mode: TennisGraphics) {
    if (this.graphics === mode) return;
    this.graphics = mode;
    const high = mode === "high";
    if (high && !this.high) {
      this.high = new HighCourt();
      this.scene.add(this.high.scenery);
    }
    if (this.high) this.high.scenery.visible = high;
    if (this.park) this.park.visible = !high;
    const colors = high
      ? [0x587860, 0x377975, 0x3a7398]
      : [0x9acb90, 0x69c7b1, 0x76d5bf];
    this.surfaces.forEach(({ material }, index) => {
      material.color.setHex(colors[index]);
      const map = high ? this.high!.surface : null;
      if (material.map !== map) {
        material.map = map;
        material.needsUpdate = true;
      }
    });
    for (const shadow of [
      this.playerShadow,
      this.opponentShadow,
      this.ballShadow,
    ]) {
      const material = shadow.material as THREE.MeshBasicMaterial;
      material.map = high ? this.high!.shadow : null;
      material.color.setHex(high ? 0x122b48 : 0x173f40);
      material.opacity = high ? 0.45 : 0.13;
      material.needsUpdate = true;
      shadow.scale.set(high ? 2.4 : 1, high ? 1.6 : 1, 1);
    }
    this.frameMiss(this.lastGame);
    this.lastGame = null;
    for (const motion of this.moves) motion.lean = motion.step = 0;
    this.fitRenderer();
    this.renderer.domElement.hidden = mode === "retro";
    this.retro.canvas.hidden = mode !== "retro";
    if (mode === "retro")
      this.retro.fit(this.host.clientWidth, this.host.clientHeight, (p) =>
        this.projectWorld(p),
      );
  }
  render(game: TennisGame | null, now: number) {
    if (this.lost) return;
    this.frameMiss(game);
    this.spatialMode = !!game?.settings.spatialProtocol;
    const opacity = game?.ballOpacity ?? 1;
    this.ball.visible = game?.phase !== "predicting" && opacity > 0;
    for (const child of this.ball.children)
      ((child as THREE.Mesh).material as THREE.Material).opacity = opacity;
    const high = this.graphics === "high";
    this.ballShadow.visible = this.ball.visible;
    this.player.visible =
      this.opponent.visible =
      this.playerShadow.visible =
      this.opponentShadow.visible =
        !game?.concealPredictionCues;
    const time = game?.activeMs ?? now;
    const delta =
      game === this.lastGame
        ? THREE.MathUtils.clamp(time - this.lastTime, 0, 50)
        : 0;
    this.lastTime = time;
    this.lastGame = game;
    if (!game || game.phase === "paused" || game.phase === "finished")
      this.impactAt = -Infinity;
    const b = this.ballViewPosition(game?.ball ?? { x: 1.4, y: 1.8, z: 5 });
    this.ball.position.set(b.x, b.y, b.z);
    this.ball.rotation.set(time * 0.002, time * 0.001, 0);
    const shadowSize = 1 + b.y * 0.15;
    (this.ballShadow.material as THREE.MeshBasicMaterial).opacity =
      (high ? 0.65 / (1 + b.y * 0.38) : 0.15) * opacity;
    if (high) {
      this.ballShadow.position.set(b.x + b.y * 0.18, 0.045, b.z - b.y * 0.12);
      this.ballShadow.scale.set(shadowSize * 1.6, shadowSize * 1.28, 1);
    } else {
      this.ballShadow.position.set(b.x, 0.045, b.z);
      this.ballShadow.scale.setScalar(shadowSize);
    }
    const impactAge = time - this.impactAt;
    const impactVisible =
      !!game &&
      game.phase !== "paused" &&
      game.phase !== "finished" &&
      impactAge >= 0 &&
      impactAge < 240;
    this.impact.visible = impactVisible;
    if (impactVisible) {
      this.impact.quaternion.copy(this.camera.quaternion);
      this.impact.scale.setScalar(
        this.reducedMotion.matches ? 1.4 : 1 + impactAge / 100,
      );
      this.impact.material.opacity = 1 - impactAge / 240;
    }
    this.player.position.x =
      (game?.playerX ?? 0) - (this.spatialMode ? ((969 - 768) * 4.8) / 487 : 0);
    this.opponent.position.x =
      (game?.opponentX ?? 0) - (this.spatialMode ? ((978 - 768) * 3) / 497 : 0);
    const look = this.reducedMotion.matches
      ? 0
      : missLook(game?.miss ?? null, time);
    // Both atlas actors hold their racket to screen-right of the foot anchor.
    const direction = 1;
    const playerLook = game?.miss?.receiver === "player" ? look : 0;
    const opponentLook = game?.miss?.receiver === "opponent" ? look : 0;
    this.player.position.x += direction * playerLook * 0.2;
    // Leave a clear view of the escaping ball rather than covering it with
    // the billboard racket. This is a single small watching step, not AI input.
    this.opponent.position.x -= opponentLook * 0.75;
    this.playerShadow.position.x = this.player.position.x;
    this.opponentShadow.position.x = this.opponent.position.x;
    if (this.sprites.length) {
      this.animate(
        this.player,
        game ? time - game.playerSwingAt : Infinity,
        playerLook,
        direction,
        this.moves[0],
        delta,
        time,
      );
      this.animate(
        this.opponent,
        game ? time - game.opponentSwingAt : Infinity,
        opponentLook,
        direction,
        this.moves[1],
        delta,
        time,
      );
    }
    if (this.graphics === "retro") {
      this.retro.render(
        game,
        time,
        (p) => this.projectWorld(p),
        (p) => this.project(p),
        this.project(game?.ball ?? { x: 1.4, y: 1.8, z: 5 }),
        impactVisible ? this.projectWorld(this.impact.position) : null,
      );
    } else this.renderer.render(this.scene, this.camera);
  }
  showImpact(position: Vec3, activeMs: number) {
    const p = this.ballViewPosition(position);
    this.impact.position.copy(p);
    this.impactAt = activeMs;
  }
  project(position: Vec3) {
    const p = this.projectWorld(this.ballViewPosition(position));
    return this.graphics === "retro" ? { ...p, ...this.retro.quantize(p) } : p;
  }
  private projectWorld(position: Vec3) {
    const p = this.projection
      .set(position.x, position.y, position.z)
      .project(this.camera);
    return {
      x: ((p.x + 1) * this.host.clientWidth) / 2,
      y: ((1 - p.y) * this.host.clientHeight) / 2,
      visible:
        p.z >= -1 && p.z <= 1 && Math.abs(p.x) <= 1.15 && Math.abs(p.y) <= 1.15,
      onScreen:
        p.z >= -1 && p.z <= 1 && Math.abs(p.x) <= 1 && Math.abs(p.y) <= 1,
    };
  }
  private ballViewPosition(position: Vec3) {
    // Sprite art is billboarded. Map the virtual flight endpoints to the racket
    // faces in that art so contact, pose, sound and overlays share one location.
    const t = Math.min(1, Math.max(0, (position.z + 10) / 22.2));
    const adjustment = this.viewPosition
      .copy(this.farOffset)
      .lerp(this.nearOffset, t);
    if (this.spatialMode) adjustment.x = 0;
    // Keep the bounce on the ground while lifting the two contact endpoints.
    adjustment.y *= Math.min(1, Math.max(0, (position.y - 0.13) / 1.67));
    return adjustment.set(
      adjustment.x + position.x,
      adjustment.y + position.y,
      adjustment.z + position.z,
    );
  }
  dispose() {
    this.retro.dispose();
    this.resize.disconnect();
    this.scene.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) {
        o.geometry.dispose();
        const materials = Array.isArray(o.material) ? o.material : [o.material];
        materials.forEach((m) => m.dispose());
      }
      if (o instanceof THREE.Sprite) o.material.dispose();
    });
    this.park?.material.map?.dispose();
    this.high?.dispose();
    this.sprites.forEach((t) => t.dispose());
    this.renderer.dispose();
  }
}
