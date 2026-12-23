import { expect, test } from "vitest";
import {
  participantBracketLayout,
  participantConnector,
  participantRoute,
} from "../apps/web/src/lib/participant-bracket.js";
import { bracketBroadcast } from "./fixtures/tv-bracket.js";

for (const n of [2, 3, 5, 8, 9, 12, 16, 17, 24, 25, 32]) {
  test(`${n} entrants preserve pairings, byes, feeders and mirrored geometry after settlement`, () => {
    const before = bracketBroadcast(n).currentCompetitionState;
    const after = bracketBroadcast(n, true).currentCompetitionState;
    const a = participantBracketLayout(before.tournament);
    const b = participantBracketLayout(after.tournament);
    const capacity = 2 ** Math.ceil(Math.log2(n));
    expect(a.nodes.filter((v) => v.match)).toHaveLength(n - 1);
    expect(a.nodes.filter((v) => !v.match)).toHaveLength(capacity - n);
    expect(new Set(a.nodes.map((v) => v.key)).size).toBe(a.nodes.length);
    const entrants = a.nodes.flatMap((v) =>
      v.participantId
        ? [v.participantId]
        : v.round === 1 && v.match
          ? [v.match.a, v.match.b].flatMap((s) =>
              s.kind === "participant" ? [s.participantId] : [],
            )
          : [],
    );
    expect(new Set(entrants).size).toBe(n);
    expect(entrants).toHaveLength(n);
    expect(a.edges).toHaveLength(a.nodes.length - 1);
    for (const e of a.edges) {
      expect(e.to.round).toBe(e.from.round + 1);
      if (e.from.match) {
        const slot = e.slot === 1 ? e.to.match?.a : e.to.match?.b;
        expect(slot).toEqual({ kind: "winner", matchId: e.from.match.id });
      } else {
        expect(before.tournament.byes).toContainEqual(
          expect.objectContaining({
            participantId: e.from.participantId,
            destinationMatchId: e.to.match?.id,
            destinationSlot: e.slot,
          }),
        );
      }
      expect(participantConnector(e.from, e.to)).toContain(
        `H ${e.to.x + e.to.width / 2}`,
      );
    }
    const geometry = (layout: typeof a) =>
      layout.nodes.map(({ key, x, y, width, height }) => ({
        key,
        x,
        y,
        width,
        height,
      }));
    expect(geometry(b)).toEqual(geometry(a));
    const final = a.nodes.find((v) => v.final);
    if (!final) throw new Error("Missing final");
    expect(final.y + final.height / 2).toBe(a.height / 2);
    expect(a.headings.filter((h) => h.label.includes("16vos"))).toHaveLength(
      capacity === 32 ? 2 : 0,
    );
    expect(a.headings).toHaveLength((Math.log2(capacity) - 1) * 2);
    if (n === 17)
      expect(a.nodes.filter((v) => v.match && v.round === 1)).toHaveLength(1);
    if (n === 25)
      expect(a.nodes.filter((v) => v.match && v.round === 1)).toHaveLength(9);
  });
}
test("route distinguishes confirmed byes, possible future and elimination; corrections recompute it", () => {
  const state = bracketBroadcast(5).currentCompetitionState;
  const bye = state.tournament.byes[0];
  if (!bye) throw new Error("Missing bye");
  let layout = participantBracketLayout(state.tournament);
  expect(participantRoute(layout, bye.participantId).confirmed.size).toBe(1);
  expect(
    participantRoute(layout, bye.participantId).possible.size,
  ).toBeGreaterThan(0);
  expect(participantRoute(layout, null).cards.size).toBe(0);
  expect(participantRoute(layout, 999).possible.size).toBe(0);
  const finished = bracketBroadcast(5, true).currentCompetitionState;
  layout = participantBracketLayout(finished.tournament);
  const loser = layout.nodes.find(
    (v) =>
      v.match?.a.kind === "participant" && v.match.b.kind === "participant",
  )?.match;
  if (loser?.b.kind !== "participant") throw new Error("fixture");
  expect(participantRoute(layout, loser.b.participantId).possible.size).toBe(0);
  const champion = participantRoute(
    layout,
    finished.championships.raceChampionId,
  );
  expect(champion.possible.size).toBe(0);
  expect(champion.confirmed.size).toBeGreaterThan(0);
  expect(
    participantRoute(
      participantBracketLayout(state.tournament),
      bye.participantId,
    ).possible.size,
  ).toBeGreaterThan(0);
});
