export const TENNIS_GRAPHICS = ["modern", "high", "retro"] as const;
export type TennisGraphics = (typeof TENNIS_GRAPHICS)[number];
export function isTennisGraphics(value: unknown): value is TennisGraphics {
  return TENNIS_GRAPHICS.some((mode) => mode === value);
}
export const TENNIS_PRESENTATION_VERSION = 2;
export function recordedPresentation(
  samples: Iterable<{ presentationVersion?: number }>,
) {
  const versions = new Set(
    Array.from(samples, (s) => String(s.presentationVersion ?? 1)),
  );
  return versions.size > 1
    ? "mixed"
    : (versions.values().next().value ?? "unknown");
}
export const graphicsLabel = (mode: string) =>
  (
    ({
      modern: "通常",
      high: "高画質",
      retro: "レトロ",
      mixed: "グラフィック途中切替",
      unknown: "未記録",
    }) as Record<string, string>
  )[mode] ?? mode;
export function recordedGraphics(
  samples: Iterable<{ graphics?: TennisGraphics }>,
) {
  const modes = new Set(Array.from(samples, (s) => s.graphics ?? "modern"));
  return modes.size > 1 ? "mixed" : (modes.values().next().value ?? "unknown");
}

export const adviceLabel = (mode: string) =>
  (
    ({
      on: "あり",
      off: "なし",
      mixed: "途中切替",
      unknown: "未記録",
    }) as Record<string, string>
  )[mode] ?? mode;
export function recordedAdvice(samples: Iterable<{ advice?: boolean }>) {
  // Older versions always displayed coaching hints.
  const modes = new Set(
    Array.from(samples, (s) => (s.advice === false ? "off" : "on")),
  );
  return modes.size > 1 ? "mixed" : (modes.values().next().value ?? "unknown");
}
