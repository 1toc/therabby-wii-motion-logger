import * as THREE from "three";
import { ATLAS_FRAMES, POSE_BODY_X } from "./atlas.js";

// Blend in one pass with premultiplied colors. Layering transparent sprites
// would make the overlapping torso translucent during every pose change.
export class TennisActor extends THREE.Sprite {
  readonly weights = new THREE.Vector3(1, 0, 0);
  readonly reaction = new THREE.Vector2();
  readonly movement = new THREE.Vector2();
  constructor(atlas: THREE.Texture, first: number, height: number) {
    const material = new THREE.SpriteMaterial({
      map: atlas,
      transparent: true,
      alphaTest: 0.01,
      depthWrite: false,
    });
    super(material);
    const frames = ATLAS_FRAMES.slice(first, first + 3);
    // Allow the warped racket/arm to move beyond the original crop rectangle.
    const left = Math.min(...frames.map((f) => f.x - f.anchorX)) - 64;
    const right = Math.max(...frames.map((f) => f.x + f.w - f.anchorX)) + 64;
    const pixelsHigh = first === 0 ? 487 : 497;
    this.scale.set(((right - left) * height) / pixelsHigh, height, 1);
    this.center.set(-left / (right - left), 0);
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, {
        poseWeights: { value: this.weights },
        missReaction: { value: this.reaction },
        bodyMovement: { value: this.movement },
        poseBodyX: {
          value: new THREE.Vector3(
            ...(POSE_BODY_X.slice(first, first + 3) as [
              number,
              number,
              number,
            ]),
          ),
        },
        poseRects: {
          value: frames.map((f) => new THREE.Vector4(f.x, f.y, f.w, f.h)),
        },
        poseAnchors: {
          value: new THREE.Vector3(
            ...(frames.map((f) => f.anchorX) as [number, number, number]),
          ),
        },
        poseBounds: {
          value: new THREE.Vector3(left, right - left, pixelsHigh),
        },
      });
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <map_pars_fragment>",
          `#include <map_pars_fragment>
        uniform vec3 poseWeights;
        uniform vec4 poseRects[3];
        uniform vec3 poseAnchors;
        uniform vec3 poseBounds;
        uniform vec3 poseBodyX;
        uniform vec2 missReaction;
        uniform vec2 bodyMovement;
        vec4 poseSample(vec4 rect, float anchor, float bodyX) {
          vec2 pixel = vec2(vMapUv.x * poseBounds.y + poseBounds.x + anchor - rect.x, vMapUv.y * poseBounds.z);
          // Morph the upper body toward its interpolated location; leave feet
          // planted. At a full pose this displacement is exactly zero.
          pixel.x += (bodyX - dot(poseBodyX, poseWeights)) * smoothstep(160.0, 340.0, pixel.y);
          pixel.x -= missReaction.x * missReaction.y * 10.0 * smoothstep(120.0, 360.0, pixel.y);
          pixel.x -= bodyMovement.x * smoothstep(75.0, 410.0, pixel.y);
          pixel.y += bodyMovement.y * smoothstep(60.0, 395.0, pixel.y);
          if (pixel.x < 0.0 || pixel.x > rect.z || pixel.y < 0.0 || pixel.y > rect.w) return vec4(0.0);
          vec2 atlasUv = vec2((rect.x + pixel.x) / 1536.0, 1.0 - (rect.y + rect.w - pixel.y) / 1024.0);
          vec4 color = texture2D(map, atlasUv);
          return vec4(color.rgb * color.a, color.a);
        }`,
        )
        .replace(
          "#include <map_fragment>",
          `
        vec4 poseColor = poseSample(poseRects[0], poseAnchors.x, poseBodyX.x) * poseWeights.x
          + poseSample(poseRects[1], poseAnchors.y, poseBodyX.y) * poseWeights.y
          + poseSample(poseRects[2], poseAnchors.z, poseBodyX.z) * poseWeights.z;
        poseColor.rgb /= max(poseColor.a, 0.00001);
        diffuseColor *= poseColor;
      `,
        );
    };
    material.customProgramCacheKey = () => "tennis-pose-blend-v1";
  }
}
