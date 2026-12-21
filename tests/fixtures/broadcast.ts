import { DEFAULT_CHARACTER } from "../../packages/contracts/src/auth.js";
import {
  BroadcastSnapshot,
  EditionSnapshot,
} from "../../packages/contracts/src/tournament.js";
/** Isolated visual fixtures; never imported by application code or database seeds. */
export function visualBroadcast(
  scene: "leaderboard" | "bracket" | "awards" | "coin_champion",
  variant = "normal",
) {
  const participants = Array.from({ length: 32 }, (_, i) => ({
    id: i + 1,
    displayName:
      i === 0
        ? "Nombre de ensayo extraordinariamente largo"
        : `Participante ficticio ${i + 1}`,
    nickname: null,
    character: { ...DEFAULT_CHARACTER, uniform: i % 2 ? "green" : "burgundy" },
    canRace: true,
    canBet: true,
    rating: "1500.000000000000",
    sportingStatus: "competing",
  }));
  const ranking = participants.map((p, i) => ({
    participantId: p.id,
    displayName: p.displayName,
    wealth:
      i === 0 && variant === "huge"
        ? `1${"0".repeat(267)}`
        : i === 0
          ? "1200"
          : i <= 2
            ? "1100"
            : String(1040 - i * 10),
    rank: i === 0 ? 1 : i === 1 || i === 2 ? 2 : i + 1,
    championshipEligible: true,
  }));
  let id = 0;
  const rounds = Array.from({ length: 5 }, (_, round) => ({
    roundNumber: round + 1,
    matches: Array.from({ length: 16 / 2 ** round }, (_, i) => ({
      id: ++id,
      roundNumber: round + 1,
      bracketPosition: i + 1,
      order: i + 1,
      a:
        round === 0
          ? { kind: "participant", participantId: i * 2 + 1 }
          : {
              kind: "winner",
              matchId:
                round === 1
                  ? i * 2 + 1
                  : round === 2
                    ? 17 + i * 2
                    : round === 3
                      ? 25 + i * 2
                      : 29,
            },
      b:
        round === 0
          ? { kind: "participant", participantId: i * 2 + 2 }
          : {
              kind: "winner",
              matchId:
                round === 1
                  ? i * 2 + 2
                  : round === 2
                    ? 18 + i * 2
                    : round === 3
                      ? 26 + i * 2
                      : 30,
            },
      status: "scheduled",
      odds: null,
      result: null,
      attempt: null,
      attempts: [],
    })),
  }));
  const state = EditionSnapshot.parse({
    editionId: 1,
    stateVersion: "9007199254740993",
    sceneVersion: "9007199254740993",
    serverTime: "2026-12-18T00:00:00.000Z",
    edition: {
      id: 1,
      year: 2026,
      title: "Ficción visual aislada",
      status: "completed",
      pausedAt: null,
    },
    rules: {
      rulesVersion: "1.1",
      initialCoins: 1000,
      eloK: 32,
      eloScale: 1000,
      raceDurationSeconds: 120,
      countdownSeconds: 3,
    },
    participants,
    tournament: { confirmedAt: null, rounds, byes: [] },
    currentMatch: null,
    nextMatch: null,
    ranking,
    leaderboard: ranking.map((r) => ({
      ...r,
      delta: 0,
      statistics: {
        won: 0,
        lost: 0,
        accuracy: null,
        currentStreak: 0,
        maxStreak: 0,
        settledStake: "0",
        netProfit: "0",
        roi: null,
        largestRise: 0,
        largestRecovery: 0,
      },
    })),
    runnerStatistics: [],
    championships: {
      final: true,
      raceChampionId: 1,
      raceRunnerUpId: 2,
      coinChampionIds:
        variant === "none"
          ? []
          : variant === "dual"
            ? [1]
            : variant === "many"
              ? [2, 3, 4, 5, 6, 7]
              : [2, 3],
      doubleCrownIds: variant === "dual" ? [1] : [],
    },
  });
  return BroadcastSnapshot.parse({
    editionId: 1,
    stateVersion: state.stateVersion,
    sceneVersion: state.sceneVersion,
    serverTime: state.serverTime,
    sceneStartedAt: state.serverTime,
    mode: "manual",
    scene,
    sceneData:
      scene === "bracket"
        ? { scene, tournament: state.tournament }
        : scene === "leaderboard"
          ? { scene, ranking, transition: null }
          : { scene, championships: state.championships },
    refs: {
      matchId: null,
      attemptId: null,
      revisionId: null,
      participantId: null,
    },
    currentCompetitionState: state,
    eligibility: [],
  });
}
