import {
  type EditionSnapshot,
  InitialRating,
} from "@derby/contracts/tournament";
import { rosterRating } from "./roster-rating.js";

type Match = NonNullable<EditionSnapshot["currentMatch"]>;

export function latestFinalizedRace(state: EditionSnapshot): Match | null {
  let latest: Match | null = null;
  for (const round of state.tournament.rounds) {
    for (const match of round.matches) {
      const revision = match.result?.revisionId;
      // Snapshots expose only effective revisions. IDs follow commit order under
      // the Edition lock; bracket position and per-match revision numbers do not.
      if (
        revision != null &&
        ["settled", "locked"].includes(match.status) &&
        revision > (latest?.result?.revisionId ?? 0)
      )
        latest = match;
    }
  }
  return latest;
}

export function winnerPresentation(match: Match) {
  const result = match.result;
  if (!result?.revisionId || !["settled", "locked"].includes(match.status))
    return null;
  const isA = result.winnerId === result.profileA.id;
  const winner = isA
    ? result.profileA
    : result.winnerId === result.profileB.id
      ? result.profileB
      : null;
  const before = isA ? result.ratingABefore : result.ratingBBefore;
  const after = isA ? result.ratingAAfter : result.ratingBAfter;
  if (
    !winner?.displayName ||
    after == null ||
    before == null ||
    !InitialRating.safeParse(after).success ||
    !InitialRating.safeParse(before).success
  )
    return null;

  return {
    winner,
    eloRating: rosterRating(after),
  };
}
