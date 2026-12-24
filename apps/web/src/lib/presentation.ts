import type { BroadcastScene } from "@derby/contracts/tournament";
import { coins } from "./coins.js";
export const VICTORY_LEADERBOARD_START_MS = 4000;
export const VICTORY_LEADERBOARD_END_MS = VICTORY_LEADERBOARD_START_MS + 15000;
export function tvWealth(value: string) {
  return value.length > 24
    ? `≈ $${value[0]}.${value.slice(1, 6)} × 10^${value.length - 1}`
    : coins(value);
}
export function presentationPhase(
  scene: BroadcastScene,
  elapsed: number,
  championship: boolean,
): BroadcastScene {
  if (scene !== "victory") return scene;
  if (elapsed < VICTORY_LEADERBOARD_START_MS) return "victory";
  if (elapsed < VICTORY_LEADERBOARD_END_MS) return "leaderboard";
  return championship ? "awards" : "bracket";
}
