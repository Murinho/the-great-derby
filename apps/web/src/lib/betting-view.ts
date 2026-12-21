import type {
  BetDTO,
  EditionSnapshot,
  ParticipantSnapshot,
} from "@derby/contracts/tournament";
import type { z } from "zod";

type Match = NonNullable<EditionSnapshot["currentMatch"]>;
type Bet = z.infer<typeof BetDTO>;
type Person = z.infer<typeof ParticipantSnapshot>;

export type BettingView =
  | { kind: "waiting" | "finished" | "updating" }
  | { kind: "current"; match: Match }
  | {
      kind: "summary";
      raceLabel: string;
      winner: string;
      selected: string | null;
      bet: Bet | null;
      outcome: "won" | "lost" | "voided" | "no-bet";
      finished: boolean;
      hasNext: boolean;
    };

/** Select the latest relevant race before looking up this participant's bet.
 * Presentation does not advance the competition; every later lifecycle state
 * does, including a rollback or an official void with no effective winner.
 */
export function bettingView(
  state: EditionSnapshot,
  person: Person,
): BettingView {
  if (
    state.editionId !== person.editionId ||
    state.stateVersion !== person.stateVersion
  )
    return { kind: "updating" };

  const races = state.tournament.rounds
    .flatMap((round) => round.matches)
    .sort((a, b) => a.roundNumber - b.roundNumber || a.order - b.order);
  const match = races.findLast(
    (race) => !["scheduled", "presented"].includes(race.status),
  );
  const finished = state.edition.status === "completed";
  if (!match) return { kind: finished ? "finished" : "waiting" };
  if (!["settled", "locked"].includes(match.status))
    return { kind: "current", match };

  return settledSummary(person, races, match, finished);
}

/** Keep the preceding settlement alongside an active race, using the same
 * version/revision checks as the resting summary. Never skip corrected history. */
export function previousBettingSummary(
  state: EditionSnapshot,
  person: Person,
): BettingView | null {
  if (
    state.editionId !== person.editionId ||
    state.stateVersion !== person.stateVersion
  )
    return null;
  const races = state.tournament.rounds
    .flatMap((r) => r.matches)
    .sort((a, b) => a.roundNumber - b.roundNumber || a.order - b.order);
  const currentIndex = races.findLastIndex(
    (r) => !["scheduled", "presented"].includes(r.status),
  );
  const current = races[currentIndex];
  if (!current || ["settled", "locked"].includes(current.status)) return null;
  const previous = races
    .slice(0, currentIndex)
    .findLast((r) => !["scheduled", "presented"].includes(r.status));
  if (!previous || !["settled", "locked"].includes(previous.status))
    return null;
  return settledSummary(person, races, previous, false);
}

function settledSummary(
  person: Person,
  races: Match[],
  match: Match,
  finished: boolean,
): BettingView {
  const result = match.result;
  if (!result?.revisionId) return { kind: "updating" };
  const profiles = [result.profileA, result.profileB];
  const winner = profiles.find((profile) => profile.id === result.winnerId);
  if (!winner) return { kind: "updating" };
  // betHistory is complete, not paginated. Only a matching-version absence
  // establishes no participation; currentBet may refer to a different race.
  const bet = person.betHistory.find((bet) => bet.matchId === match.id) ?? null;
  const selected = bet
    ? profiles.find((profile) => profile.id === bet.selectedParticipantId)
    : null;
  const outcome = bet?.status ?? "no-bet";
  if (outcome === "confirmed") return { kind: "updating" };
  if (
    bet &&
    (bet.ownerId !== person.identity.id ||
      bet.payout === null ||
      bet.revisionId === null ||
      !selected ||
      // An earlier official refund survives subsequent physical settlement.
      (bet.status !== "voided" && bet.revisionId !== result.revisionId))
  )
    return { kind: "updating" };

  return {
    kind: "summary",
    // Human sequence follows round/execution order, never database identifiers.
    raceLabel: `Carrera ${races.indexOf(match) + 1}`,
    winner: winner.displayName,
    selected: selected?.displayName ?? null,
    bet,
    outcome,
    finished,
    hasNext: races.indexOf(match) < races.length - 1,
  };
}
