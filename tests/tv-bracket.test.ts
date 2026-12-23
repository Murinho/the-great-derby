import { expect, test } from "vitest";
import {
  connectorPath,
  matchRoundLabel,
  roundLabel,
  tvBracketLayout,
} from "../apps/web/src/lib/tv-bracket.js";
import { bracketBroadcast } from "./fixtures/tv-bracket.js";

test("TV match stage follows the final round, including sparse draws and reversed execution", () => {
  const stages = [
    "Final",
    "Semifinal",
    "Cuartos de final",
    "Octavos de final",
    "16vos de final",
    "32vos de final",
  ];
  for (const n of [2, 3, 5, 9, 17, 32]) {
    const tournament = bracketBroadcast(n).currentCompetitionState.tournament;
    const finalRound = Math.ceil(Math.log2(n));
    tournament.rounds.reverse();
    for (const round of tournament.rounds) {
      round.matches.reverse();
      for (const match of round.matches)
        expect(matchRoundLabel(tournament, match.roundNumber)).toBe(
          stages[finalRound - match.roundNumber],
        );
    }
  }
  // The label also supports larger bracket capacities without a hardcoded limit.
  expect(
    matchRoundLabel(
      {
        confirmedAt: null,
        rounds: [{ roundNumber: 6, matches: [] }],
        byes: [],
      },
      1,
    ),
  ).toBe("32vos de final");
});

for (const n of [2, 3, 5, 8, 9, 12, 16, 17, 24, 25, 32]) {
  test(`TV persisted draw geometry, N=${n}`, () => {
    const state = bracketBroadcast(n).currentCompetitionState;
    const layout = tvBracketLayout(state.tournament);
    const capacity = 2 ** Math.ceil(Math.log2(n));
    const races = layout.nodes.filter((node) => node.match);
    const byes = layout.nodes.filter((node) => !node.match);
    expect(races).toHaveLength(n - 1);
    expect(byes).toHaveLength(capacity - n);
    expect(new Set(layout.nodes.map((node) => node.key)).size).toBe(
      layout.nodes.length,
    );
    expect(layout.edges).toHaveLength(layout.nodes.length - 1);
    expect(layout.headings[0]?.label).toBe(roundLabel(capacity));
    expect(layout.headings.at(-1)?.label).toBe(roundLabel(capacity));
    for (const node of layout.nodes) {
      expect(node.x).toBeGreaterThanOrEqual(0);
      expect(node.x + node.width).toBeLessThanOrEqual(100.00001);
      expect(node.y).toBeGreaterThanOrEqual(0);
      expect(node.y + node.height).toBeLessThanOrEqual(layout.height);
    }
    for (const edge of layout.edges) {
      const from = edge.from.match,
        to = edge.to.match;
      expect(to).toBeDefined();
      if (from && to) {
        expect(to.roundNumber).toBe(from.roundNumber + 1);
        expect(to.bracketPosition).toBe(Math.ceil(from.bracketPosition / 2));
        const slot = edge.slot === 1 ? to.a : to.b;
        expect(slot).toEqual({ kind: "winner", matchId: from.id });
      }
      expect(connectorPath(edge.from, edge.to, edge.slot)).toMatch(
        /^M .* H .* V .* H /,
      );
    }
    const entrants = races.flatMap((node) =>
      node.match
        ? [node.match.a, node.match.b].flatMap((s) =>
            s.kind === "participant" ? [s.participantId] : [],
          )
        : [],
    );
    expect([...entrants].sort((a, b) => a - b)).toEqual(
      state.participants.map((p) => p.id),
    );
    const positions = (l: typeof layout) =>
      l.nodes
        .map(({ key, x, y, width, height }) => ({ key, x, y, width, height }))
        .sort((a, b) => a.key.localeCompare(b.key));
    expect(
      positions(
        tvBracketLayout(
          bracketBroadcast(n, true).currentCompetitionState.tournament,
        ),
      ),
    ).toEqual(positions(layout));
    for (const r of state.tournament.rounds) r.matches.reverse();
    state.tournament.rounds.reverse();
    expect(positions(tvBracketLayout(state.tournament))).toEqual(
      positions(layout),
    );
  });
}
test("sparse 17 entrants retain 16vos and pending slots are not byes", () => {
  const t = bracketBroadcast(17).currentCompetitionState.tournament;
  expect(t.rounds[0]?.matches).toHaveLength(1);
  expect(tvBracketLayout(t).headings[0]?.label).toBe("16vos");
  t.byes = [];
  expect(tvBracketLayout(t).nodes.every((n) => n.match)).toBe(true);
});

test("read model never reclassifies advanced winners as first-round byes", async () => {
  const { tournamentDTO } = await import(
    "../apps/server/src/editions/mappers.js"
  );
  const edition: import("../apps/server/src/editions/persistence.js").EditionRow =
    {
      id: 1,
      year: 2026,
      title: "Ensayo",
      status: "in_progress",
      state_version: "1",
      bracket_confirmed_at: null,
      paused_at: null,
      started_at: null,
      rules_version: "1",
      initial_coins: 1000,
      elo_k: 32,
      elo_scale: 400,
      race_duration_seconds: 120,
      countdown_seconds: 3,
      final_snapshot: null,
      initial_leaderboard: null,
    };
  for (const n of [3, 5, 16, 17, 25]) {
    const state = bracketBroadcast(n).currentCompetitionState;
    const matches = state.tournament.rounds.flatMap((r) => r.matches);
    const rows: import("../apps/server/src/editions/persistence.js").MatchRow[] =
      matches.map((m) => {
        const parent = matches.find((p) =>
          [p.a, p.b].some((s) => s.kind === "winner" && s.matchId === m.id),
        );
        return {
          id: m.id,
          round_number: m.roundNumber,
          bracket_position: m.bracketPosition,
          execution_order: m.order,
          participant_a_id:
            m.a.kind === "participant" ? m.a.participantId : null,
          participant_b_id:
            m.b.kind === "participant" ? m.b.participantId : null,
          next_match_id: parent?.id ?? null,
          next_match_slot: parent
            ? parent.a.kind === "winner" && parent.a.matchId === m.id
              ? 1
              : 2
            : null,
          status: "scheduled",
          rating_a_before: null,
          rating_b_before: null,
          probability_a: null,
          multiplier_a_cents: null,
          multiplier_b_cents: null,
          profile_a_snapshot: null,
          profile_b_snapshot: null,
          betting_opened_at: null,
          betting_closed_at: null,
          provisional_winner_id: null,
          provisional_attempt_id: null,
          provisional_result_kind: null,
          provisional_finish_ms: null,
          provisional_timing_method: null,
        };
      });
    const before = tournamentDTO(edition, rows);
    for (const row of rows) {
      if (row.next_match_id === null) continue;
      const parent = rows.find((p) => p.id === row.next_match_id);
      if (!parent || !row.participant_a_id)
        throw new Error("Fixture advancement");
      if (row.next_match_slot === 1)
        parent.participant_a_id = row.participant_a_id;
      else parent.participant_b_id = row.participant_a_id;
    }
    expect(tournamentDTO(edition, rows).byes).toEqual(before.byes);
    expect(before.byes).toHaveLength(2 ** Math.ceil(Math.log2(n)) - n);
  }
});
