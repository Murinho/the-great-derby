import {
  MatchDTO,
  ResultDTO,
} from "../../packages/contracts/src/tournament.js";
import { visualBroadcast } from "./broadcast.js";

/** Isolated presentation data; never used by the application or persisted. */
export function raceResultFixture() {
  const state = visualBroadcast("bracket").currentCompetitionState;
  const [profileA, profileB] = state.participants;
  if (!profileA || !profileB) throw new Error("Missing fixture profiles");
  const result = ResultDTO.parse({
    kind: "physical",
    winnerId: profileA.id,
    attemptId: 1,
    observedFinishMs: 12000,
    timingMethod: "Ensayo",
    revisionId: 10,
    revisionNumber: 1,
    ratingABefore: "1500.000000000000",
    ratingBBefore: "1500.000000000000",
    ratingAAfter: "1515.263693206478",
    ratingBAfter: "1484.736306793522",
    processedPredictions: 2,
    profileA: { ...profileA, displayName: "Ganador de ensayo" },
    profileB,
    rankingBefore: [],
    rankingAfter: [],
  });
  const match = MatchDTO.parse({
    ...state.tournament.rounds[0]?.matches[0],
    status: "settled",
    result,
  });
  state.tournament.rounds = [{ roundNumber: 1, matches: [match] }];
  state.edition.status = "in_progress";
  return { state, match, result };
}
