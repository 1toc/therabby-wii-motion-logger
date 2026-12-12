import type { Source } from "./types.js";
import { gameSummary } from "./tilt-game.js";
import { mazeSummary } from "./maze-game.js";
import { balanceSummary } from "./balance-game.js";
import { tennisSummary } from "./tennis-game.js";

export function recordedGameSummary(
  value: unknown,
  id: string | null,
  source: Source,
  conditions: string,
) {
  if ((value as { game?: unknown } | null)?.game === "swing-tennis")
    return tennisSummary(value, id, source, conditions);
  if ((value as { game?: unknown } | null)?.game === "balance-holes")
    return balanceSummary(value, id, source, conditions);
  if ((value as { game?: unknown } | null)?.game === "ball-maze")
    return mazeSummary(value, id, source, conditions);
  return gameSummary(value, id, source, conditions);
}
