import {
  BetDTO,
  ParticipantSnapshot,
} from "../../packages/contracts/src/tournament.js";
import { raceResultFixture } from "./race-result.js";

/** Read-only UI projections, never persisted as tournament or financial data. */
export function bettingSummaryFixture() {
  const { state, match } = raceResultFixture();
  const result = match.result;
  const own = state.participants[2];
  const statistics = state.leaderboard[0]?.statistics;
  if (!own || !statistics || !result)
    throw new Error("Missing fixture participant or result");
  state.currentMatch = null;
  state.nextMatch = null;
  match.id = 407;
  result.profileA.displayName = "Corredora de ensayo";
  const bet = BetDTO.parse({
    id: 91,
    matchId: match.id,
    ownerId: own.id,
    selectedParticipantId: result.winnerId,
    amount: "200",
    multiplierCents: "200",
    powerFactor: 1,
    status: "won",
    payout: "400",
    revisionId: result.revisionId,
  });
  const person = ParticipantSnapshot.parse({
    editionId: state.editionId,
    stateVersion: state.stateVersion,
    sceneVersion: state.sceneVersion,
    serverTime: state.serverTime,
    identity: own,
    wallet: { available: "1200", committed: "0", wealth: "1200" },
    powers: [],
    currentBet: null,
    betHistory: [bet],
    walletTransactions: [],
    personalStatistics: { ...statistics, confirmed: 0 },
  });
  const next = {
    ...match,
    id: 23,
    order: 2,
    bracketPosition: 2,
    status: "scheduled" as typeof match.status,
    result: null as typeof match.result,
  };
  state.tournament.rounds[0]?.matches.push(next);
  const savedBet = person.betHistory[0];
  if (!savedBet) throw new Error("Missing fixture bet");
  return { state, person, match, next, result, bet: savedBet };
}
