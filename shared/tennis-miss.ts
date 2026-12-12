import type { Vec3 } from "./types.js";

export type TennisMiss = Readonly<{
  receiver: "player" | "opponent";
  scorer: "YOU" | "COM";
  startedMs: number;
  from: Vec3;
  velocity: Vec3;
  firstBounceMs: number;
  secondBounceMs: number;
  rebound: number;
  durationMs: number;
}>;
const ground = 0.13,
  gravity = 11;

export function createMiss(
  from: Vec3,
  scorer: "YOU" | "COM",
  startedMs: number,
  vx: number,
): TennisMiss {
  const vy = scorer === "COM" ? -2 : 0.7;
  const landingSpeed = Math.sqrt(
    vy * vy + 2 * gravity * Math.max(0, from.y - ground),
  );
  const firstBounceMs = ((vy + landingSpeed) / gravity) * 1000;
  const rebound = landingSpeed * 0.36;
  const secondBounceMs = firstBounceMs + ((2 * rebound) / gravity) * 1000;
  return Object.freeze({
    receiver: scorer === "COM" ? "player" : "opponent",
    scorer,
    startedMs,
    from: { ...from },
    velocity: {
      x: Math.max(-2.5, Math.min(2.5, vx)),
      y: vy,
      z: scorer === "COM" ? 4.5 : -5.5,
    },
    firstBounceMs,
    secondBounceMs,
    rebound,
    durationMs: Math.max(1100, Math.ceil(secondBounceMs + 350)),
  });
}

// Analytic flight -> first landing -> smaller bounce -> frictional roll.
// Sampling does not mutate state, so pause and different refresh rates agree.
export function missBall(miss: TennisMiss, ageMs: number): Vec3 {
  const t = Math.max(0, Math.min(miss.durationMs, ageMs)) / 1000;
  const first = miss.firstBounceMs / 1000,
    second = miss.secondBounceMs / 1000;
  const after = Math.max(0, t - first);
  const distance = Math.min(t, first) + (1 - Math.exp(-3.2 * after)) / 3.2;
  const y =
    t < first
      ? miss.from.y + miss.velocity.y * t - (gravity * t * t) / 2
      : t < second
        ? ground + miss.rebound * after - (gravity * after * after) / 2
        : ground;
  return {
    x: miss.from.x + miss.velocity.x * distance,
    y: Math.max(ground, y),
    z: miss.from.z + miss.velocity.z * distance,
  };
}

export const ease = (n: number) => {
  const t = Math.max(0, Math.min(1, n));
  return t * t * (3 - 2 * t);
};
export function missLook(miss: TennisMiss | null, activeMs: number) {
  if (!miss) return 0;
  const age = activeMs - miss.startedMs;
  return (
    ease((age - 60) / 220) * (1 - ease((age - miss.durationMs + 100) / 650))
  );
}
