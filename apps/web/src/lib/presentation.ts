import type { BroadcastScene } from "@derby/contracts/tournament";
export const VICTORY_LEADERBOARD_START_MS = 4000;
export const VICTORY_LEADERBOARD_END_MS = VICTORY_LEADERBOARD_START_MS + 15000;
const amount = (v: string) => BigInt(v).toLocaleString("es-MX");
export function tvWealth(value: string) {
  return value.length > 24
    ? `≈ ${value[0]}.${value.slice(1, 6)} × 10^${value.length - 1}`
    : amount(value);
}
export function presentationPhase(
  scene: BroadcastScene,
  elapsed: number,
  championship: boolean,
): BroadcastScene {
  if (scene !== "victory") return scene;
  if (elapsed < 2500) return "victory";
  if (elapsed < VICTORY_LEADERBOARD_START_MS) return "bracket";
  if (elapsed < VICTORY_LEADERBOARD_END_MS) return "leaderboard";
  return championship ? "awards" : "bracket";
}
