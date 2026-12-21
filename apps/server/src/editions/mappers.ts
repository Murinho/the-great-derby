import { Character, DEFAULT_CHARACTER } from "@derby/contracts/auth";
import {
  EditionDTO,
  MatchDTO,
  PublicParticipant,
  RosterDTO,
  TournamentDTO,
} from "@derby/contracts/tournament";
import { frozenOdds } from "./economy.js";
import type { EditionRow, MatchRow, RosterRow } from "./persistence.js";
export function editionDTO(e: EditionRow) {
  return EditionDTO.parse({
    id: e.id,
    year: e.year,
    title: e.title,
    status: e.status,
    pausedAt: e.paused_at?.toISOString() ?? null,
  });
}
export function participantDTO(p: RosterRow) {
  return PublicParticipant.parse({
    id: p.participant_id,
    displayName: p.display_name,
    nickname: p.nickname,
    character: Character.safeParse(p.character).success
      ? p.character
      : DEFAULT_CHARACTER,
    canRace: p.can_race,
    canBet: p.can_bet,
    rating: p.current_rating ?? p.initial_rating,
    sportingStatus: p.can_race ? "competing" : "spectator",
  });
}
export function rosterDTO(p: RosterRow) {
  return RosterDTO.parse({
    ...participantDTO(p),
    initialRating: p.initial_rating,
    ratingSource: p.rating_source,
    ratingSourceEditionId: p.rating_source_edition_id,
  });
}
export function tournamentDTO(e: EditionRow, rows: MatchRow[]) {
  const matches = rows.map((m) => {
    function slot(side: 1 | 2) {
      const participantId =
        side === 1 ? m.participant_a_id : m.participant_b_id;
      if (participantId !== null)
        return { kind: "participant" as const, participantId };
      const source = rows.find(
        (s) => s.next_match_id === m.id && s.next_match_slot === side,
      );
      if (!source) throw new Error("Invalid bracket slot");
      return { kind: "winner" as const, matchId: source.id };
    }
    return MatchDTO.parse({
      id: m.id,
      roundNumber: m.round_number,
      bracketPosition: m.bracket_position,
      order: m.execution_order,
      a: slot(1),
      b: slot(2),
      status: m.status,
      odds: frozenOdds(m),
      result: m.result ?? null,
      attempt: m.attempts?.at(-1) ?? null,
      attempts: m.attempts ?? [],
    });
  });
  const roundNumbers = [...new Set(matches.map((m) => m.roundNumber))].sort(
    (a, b) => a - b,
  );
  const byes = matches
    .filter((m) => m.roundNumber === 2)
    .flatMap((m) =>
      [m.a, m.b].flatMap((s, i) =>
        s.kind === "participant" &&
        !rows.some(
          (source) =>
            source.next_match_id === m.id && source.next_match_slot === i + 1,
        )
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
    );
  return TournamentDTO.parse({
    confirmedAt: e.bracket_confirmed_at?.toISOString() ?? null,
    rounds: roundNumbers.map((roundNumber) => ({
      roundNumber,
      matches: matches
        .filter((m) => m.roundNumber === roundNumber)
        .sort((a, b) => a.order - b.order),
    })),
    byes,
  });
}
/** Validate persisted topology, not merely the original draw. All initial slots
 * occur once; each nonfinal match has its unique next-round destination. */
export function validBracket(rows: MatchRow[], ids: number[]) {
  if (ids.length < 2 || ids.length > 32768 || rows.length !== ids.length - 1)
    return false;
  const size = 2 ** Math.ceil(Math.log2(ids.length)),
    last = Math.log2(size);
  const leaves: number[] = [];
  for (const m of rows) {
    if (
      m.status !== "scheduled" ||
      m.betting_opened_at ||
      m.round_number < 1 ||
      m.round_number > last ||
      m.bracket_position < 1 ||
      m.bracket_position > size / 2 ** m.round_number
    )
      return false;
    for (const [side, id] of [
      [1, m.participant_a_id],
      [2, m.participant_b_id],
    ]) {
      const upstream = rows.filter(
        (s) => s.next_match_id === m.id && s.next_match_slot === side,
      );
      if (id !== null) {
        if (
          upstream.length ||
          m.round_number > 2 ||
          (m.round_number === 2 && ids.length === size)
        )
          return false;
        leaves.push(id as number);
      } else if (upstream.length !== 1) return false;
    }
    if (m.round_number === last) {
      if (m.next_match_id !== null || m.next_match_slot !== null) return false;
    } else {
      const next = rows.find((n) => n.id === m.next_match_id);
      if (
        !next ||
        next.round_number !== m.round_number + 1 ||
        next.bracket_position !== Math.ceil(m.bracket_position / 2) ||
        m.next_match_slot !== (m.bracket_position % 2 ? 1 : 2)
      )
        return false;
    }
  }
  return (
    rows.filter((m) => m.round_number === last).length === 1 &&
    new Set(leaves).size === ids.length &&
    leaves.length === ids.length &&
    ids.every((id) => leaves.includes(id)) &&
    rows.filter((m) => m.round_number === 1).length === ids.length - size / 2
  );
}
