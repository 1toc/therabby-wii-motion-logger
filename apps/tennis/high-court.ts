import * as THREE from "three";

function canvasTexture(
  width: number,
  height: number,
  paint: (ctx: CanvasRenderingContext2D) => void,
) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  paint(canvas.getContext("2d")!);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export class HighCourt {
  readonly scenery = new THREE.Group();
  readonly surface: THREE.CanvasTexture;
  readonly shadow: THREE.CanvasTexture;
  private textures: THREE.Texture[];

  constructor() {
    this.surface = canvasTexture(512, 512, (ctx) => {
      const random = makeRandom();
      const pixels = ctx.createImageData(512, 512);
      for (let i = 0; i < pixels.data.length; i += 4) {
        const grain = 225 + random() * 30;
        pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = grain;
        pixels.data[i + 3] = 255;
      }
      ctx.putImageData(pixels, 0, 0);
    });
    this.surface.anisotropy = 4;
    this.shadow = canvasTexture(128, 128, (ctx) => {
      const gradient = ctx.createRadialGradient(64, 64, 4, 64, 64, 63);
      gradient.addColorStop(0, "#ffffff");
      gradient.addColorStop(0.48, "#ffffffa0");
      gradient.addColorStop(1, "#ffffff00");
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, 128, 128);
    });
    const horizon = canvasTexture(1024, 256, (ctx) => {
      const sky = ctx.createLinearGradient(0, 0, 0, 256);
      sky.addColorStop(0, "#5e91b9");
      sky.addColorStop(0.62, "#becbd8");
      sky.addColorStop(1, "#ffe0ac");
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, 1024, 256);
      const glow = ctx.createRadialGradient(288, 162, 2, 288, 162, 100);
      glow.addColorStop(0, "#fff4c6");
      glow.addColorStop(0.24, "#ffe4bf99");
      glow.addColorStop(1, "#ffe4bf00");
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, 1024, 256);
      for (const [layer, color] of [
        "#a3afb8",
        "#889fa9",
        "#6d9297",
      ].entries()) {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(0, 256);
        for (let x = 0; x <= 1024; x += 8) {
          const y =
            206 +
            layer * 12 +
            12 * Math.sin(x / (54 + layer * 17) + layer) +
            8 * Math.cos(x / 27 + layer);
          ctx.lineTo(x, y);
        }
        ctx.lineTo(1024, 256);
        ctx.fill();
      }
    });
    const screen = canvasTexture(1024, 80, (ctx) => {
      ctx.fillStyle = "#274e52";
      ctx.fillRect(0, 0, 1024, 80);
      ctx.strokeStyle = "#688b84";
      ctx.strokeRect(4, 4, 1016, 72);
      ctx.fillStyle = "#d2ded4";
      ctx.font = "bold 22px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (const x of [170, 512, 854]) ctx.fillText("T H E R A B B Y", x, 42);
    });
    this.textures = [this.surface, this.shadow, horizon, screen];

    const sky = new THREE.Mesh(
      new THREE.PlaneGeometry(150, 37.5),
      new THREE.MeshBasicMaterial({ map: horizon, fog: false }),
    );
    sky.position.set(0, 18, -53);
    this.scenery.add(sky);
    const back = new THREE.Mesh(
      new THREE.PlaneGeometry(35, 1.8),
      new THREE.MeshBasicMaterial({ map: screen }),
    );
    back.position.set(0, 0.9, -16.8);
    this.scenery.add(back);

    // All posts and foliage in each layer share a draw call.
    const posts = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.075, 3, 0.075),
      new THREE.MeshBasicMaterial({ color: 0x34585a }),
      15,
    );
    const dummy = new THREE.Object3D();
    for (let i = 0; i < posts.count; i++) {
      dummy.position.set((i - 7) * 2.5, 1.5, -16.9);
      dummy.updateMatrix();
      posts.setMatrixAt(i, dummy.matrix);
    }
    this.scenery.add(posts);
    const rail = new THREE.Mesh(
      new THREE.BoxGeometry(35, 0.055, 0.08),
      new THREE.MeshBasicMaterial({ color: 0x476a67 }),
    );
    rail.position.set(0, 2.96, -16.9);
    this.scenery.add(rail);

    const random = makeRandom();
    const crowns = new THREE.InstancedMesh(
      new THREE.IcosahedronGeometry(1, 1),
      new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true }),
      94,
    );
    const palette = [0x355f4d, 0x477753, 0x668657, 0x46736a, 0x657f64];
    const color = new THREE.Color();
    for (let i = 0; i < crowns.count; i++) {
      const row = i < 47 ? 0 : 1;
      const size = 0.85 + random() * 1.4;
      dummy.position.set(
        ((i % 47) - 23) * 1.62 + random(),
        1.1 + row * 1.8 + random() * 1.2,
        -19 - row * 8 - random() * 1.8,
      );
      dummy.scale.set(size, size * (1.05 + random() * 0.6), size * 0.8);
      dummy.rotation.y = random() * Math.PI;
      dummy.updateMatrix();
      crowns.setMatrixAt(i, dummy.matrix);
      crowns.setColorAt(i, color.setHex(palette[i % palette.length]));
    }
    this.scenery.add(crowns);
    this.scenery.visible = false;
  }

  dispose() {
    this.scenery.traverse((object) => {
      if (object instanceof THREE.InstancedMesh) object.dispose();
    });
    for (const texture of this.textures) texture.dispose();
  }
}

function makeRandom() {
  let state = 71;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
