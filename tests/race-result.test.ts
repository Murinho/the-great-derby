import { expect, test } from "vitest";
import {
  latestFinalizedRace,
  winnerPresentation,
} from "../apps/web/src/lib/race-result.js";
import { eloAfter } from "../packages/domain/src/economy.js";
import { raceResultFixture } from "./fixtures/race-result.js";

test.each([
  ["1515.263693206478", "1515"],
  ["1515.499999999999", "1515"],
  ["1515.500000000000", "1516"],
  ["1484.500000000000", "1485"],
  ["1499.500000000001", "1500"],
  ["1499.500000000000", "1500"],
  ["1500.000000000000", "1500"],
  ["1500.000000000001", "1500"],
  ["1500.500000000000", "1501"],
])("rounds %s exactly for display as %s", (after, expected) => {
  const { match, result } = raceResultFixture();
  result.ratingAAfter = after;
  match.result = result;
  expect(winnerPresentation(match)?.eloRating).toBe(expected);
  expect(result.ratingAAfter).toBe(after);
});

test("uses the winning side's frozen ratings and profile from the same result", () => {
  const { match, result } = raceResultFixture();
  result.winnerId = result.profileB.id;
  result.profileB.rating = "4000.000000000000";
  result.ratingBBefore = "1600.000000000000";
  result.ratingBAfter = "1617.850000000000";
  match.result = result;
  expect(winnerPresentation(match)).toEqual({
    winner: result.profileB,
    eloRating: "1618",
  });
});

test.each(["a", "b"] as const)(
  "winner %s keeps the resulting Elo at both boundaries instead of displaying its zero change as the rating",
  (side) => {
    for (const [winnerBefore, loserBefore, expected] of [
      ["1800.000000000000", "1500.000000000000", "1800"],
      ["1799.999999999999", "1500.000000000000", "1800"],
      ["1200.000000000000", "1200.000000000000", "1200"],
      ["1500.000000000000", "1200.000000000000", "1500"],
    ] as const) {
      const { match, result } = raceResultFixture();
      result.winnerId = side === "a" ? result.profileA.id : result.profileB.id;
      result.ratingABefore = side === "a" ? winnerBefore : loserBefore;
      result.ratingBBefore = side === "a" ? loserBefore : winnerBefore;
      const after = eloAfter(result.ratingABefore, result.ratingBBefore, side);
      result.ratingAAfter = after.ratingA;
      result.ratingBAfter = after.ratingB;
      match.result = result;
      expect(winnerPresentation(match)).toMatchObject({
        eloRating: expected,
      });
    }
  },
);

test.each(["ratingABefore", "ratingAAfter"] as const)(
  "omits a result with invalid %s rather than inventing a valid rating",
  (field) => {
    for (const value of [
      "0.000000000000",
      "1199.999999999999",
      "1800.000000000001",
      "99999999.999999999999",
      "NaN",
      "1500.0000000000001",
    ]) {
      const { match, result } = raceResultFixture();
      result[field] = value;
      match.result = result;
      expect(winnerPresentation(match)).toBeNull();
    }
  },
);

test("rounds the resulting Elo independently of the previous Elo", () => {
  const { match, result } = raceResultFixture();
  result.ratingABefore = "1500.750000000000";
  result.ratingAAfter = "1516.249999999999";
  match.result = result;
  expect(winnerPresentation(match)?.eloRating).toBe("1516");
  expect(result.ratingABefore).toBe("1500.750000000000");
  expect(result.ratingAAfter).toBe("1516.249999999999");
});

test("selects the latest effective revision independently of bracket order", () => {
  const { state, match, result } = raceResultFixture();
  const older = {
    ...match,
    id: 2,
    status: "locked" as const,
    result: { ...result, revisionId: 9, revisionNumber: 5 },
  };
  const provisional = {
    ...match,
    id: 3,
    status: "provisional" as const,
    result: { ...result, revisionId: null, revisionNumber: 20 },
  };
  state.tournament.rounds = [
    { roundNumber: 1, matches: [match, older, provisional] },
  ];
  expect(latestFinalizedRace(state)).toBe(match);
  match.status = "provisional";
  match.result = { ...result, revisionId: null };
  expect(latestFinalizedRace(state)).toBe(older);
  match.status = "settled";
  match.result = { ...result, revisionId: 12, winnerId: result.profileB.id };
  const corrected = latestFinalizedRace(state);
  if (!corrected) throw new Error("Missing corrected result");
  expect(winnerPresentation(corrected)?.winner.id).toBe(result.profileB.id);
  state.tournament.rounds = [];
  expect(latestFinalizedRace(state)).toBeNull();
});

test("omits provisional, invalidated or incomplete results without substituting ratings", () => {
  const { match, result } = raceResultFixture();
  expect(winnerPresentation({ ...match, result: null })).toBeNull();
  expect(winnerPresentation({ ...match, status: "provisional" })).toBeNull();
  for (const patch of [
    { revisionId: null },
    { winnerId: 9999 },
    { ratingAAfter: null },
    { kind: "forfeit" as const, ratingAAfter: null, ratingBAfter: null },
  ])
    expect(
      winnerPresentation({ ...match, result: { ...result, ...patch } }),
    ).toBeNull();
});
