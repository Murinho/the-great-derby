import type { BroadcastScene } from "@derby/contracts/tournament";
import { coins } from "./coins.js";
export const VICTORY_LEADERBOARD_START_MS = 4000;
export const LEADERBOARD_PAGE_SIZE = 6;
export const LEADERBOARD_PAGE_MS = 8000;
export function leaderboardPageCount(rankingCount: number) {
  return Math.max(1, Math.ceil(rankingCount / LEADERBOARD_PAGE_SIZE));
}
export function victoryLeaderboardEndMs(rankingCount: number) {
  return (
    VICTORY_LEADERBOARD_START_MS +
    leaderboardPageCount(rankingCount) * LEADERBOARD_PAGE_MS
  );
}
export function tvWealth(value: string) {
  return value.length > 24
    ? `≈ $${value[0]}.${value.slice(1, 6)} × 10^${value.length - 1}`
    : coins(value);
}
export function presentationPhase(
  scene: BroadcastScene,
  elapsed: number,
  championship: boolean,
  rankingCount: number,
): BroadcastScene {
  if (scene !== "victory") return scene;
  if (elapsed < VICTORY_LEADERBOARD_START_MS) return "victory";
  if (elapsed < victoryLeaderboardEndMs(rankingCount)) return "leaderboard";
  return championship ? "awards" : "bracket";
}
