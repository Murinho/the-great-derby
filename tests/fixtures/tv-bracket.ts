import { MatchDTO } from "../../packages/contracts/src/tournament.js";
import { drawBracket } from "../../packages/domain/src/index.js";
import { visualBroadcast } from "./broadcast.js";
import { raceResultFixture } from "./race-result.js";

export function bracketBroadcast(n: number, finished = false) {
  const snapshot = visualBroadcast("bracket");
  const state = snapshot.currentCompetitionState;
  state.participants = state.participants.slice(0, n);
  const draw = drawBracket(
    state.participants.map((p) => p.id),
    (max) => max - 1,
  );
  const matches = draw.map((m) =>
    MatchDTO.parse({
      id: m.key + 100,
      roundNumber: m.roundNumber,
      bracketPosition: m.bracketPosition,
      order: m.executionOrder,
      a:
        "participantId" in m.a
          ? { kind: "participant", participantId: m.a.participantId }
          : { kind: "winner", matchId: m.a.winnerOf + 100 },
      b:
        "participantId" in m.b
          ? { kind: "participant", participantId: m.b.participantId }
          : { kind: "winner", matchId: m.b.winnerOf + 100 },
      status: "scheduled",
      odds: null,
      result: null,
      attempt: null,
    }),
  );
  state.tournament = {
    confirmedAt: state.serverTime,
    rounds: [...new Set(matches.map((m) => m.roundNumber))].map(
      (roundNumber) => ({
        roundNumber,
        matches: matches.filter((m) => m.roundNumber === roundNumber),
      }),
    ),
    byes: matches
      .filter((m) => m.roundNumber === 2)
      .flatMap((m) =>
        [m.a, m.b].flatMap((s, i) =>
          s.kind === "participant"
            ? [
                {
                  participantId: s.participantId,
                  roundNumber: 1 as const,
                  destinationMatchId: m.id,
                  destinationSlot: (i + 1) as 1 | 2,
                },
              ]
            : [],
        ),
      ),
  };
  state.edition.status = finished ? "completed" : "in_progress";
  state.championships = {
    final: finished,
    raceChampionId: finished ? 1 : null,
    raceRunnerUpId: finished ? 2 : null,
    coinChampionIds: [],
    doubleCrownIds: [],
  };
  if (finished) {
    const winners = new Map<number, number>();
    const template = raceResultFixture().result;
    for (const m of matches) {
      for (const side of ["a", "b"] as const) {
        const s = m[side];
        if (s.kind === "winner")
          m[side] = {
            kind: "participant",
            participantId: winners.get(s.matchId) as number,
          };
      }
      if (m.a.kind !== "participant" || m.b.kind !== "participant")
        throw new Error("Fixture topology");
      const profileA = state.participants.find(
        (p) => p.id === (m.a.kind === "participant" ? m.a.participantId : 0),
      );
      const profileB = state.participants.find(
        (p) => p.id === (m.b.kind === "participant" ? m.b.participantId : 0),
      );
      if (!profileA || !profileB) throw new Error("Fixture profiles");
      winners.set(m.id, profileA.id);
      m.status = "settled";
      m.result = {
        ...template,
        winnerId: profileA.id,
        profileA,
        profileB,
        revisionId: m.id,
      };
    }
    state.championships.raceChampionId =
      winners.get(matches.at(-1)?.id ?? 0) ?? null;
    const finalSlot = matches.at(-1)?.b;
    state.championships.raceRunnerUpId =
      finalSlot?.kind === "participant" ? finalSlot.participantId : null;
  }
  snapshot.sceneData = { scene: "bracket", tournament: state.tournament };
  return snapshot;
}
