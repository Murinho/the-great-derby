import { randomInt } from "node:crypto";
import fc from "fast-check";
import { expect, test } from "vitest";
import { validBracket } from "../apps/server/src/editions/mappers.js";
import { canonical } from "../apps/server/src/editions/service.js";
import {
  DeleteHeaders,
  InitialRating,
  RosterPatch,
} from "../packages/contracts/src/tournament.js";
import { drawBracket } from "../packages/domain/src/index.js";

for (let n = 2; n <= 64; n++)
  test(`draw properties, N=${n}`, () => {
    fc.assert(
      fc.property(fc.integer(), (seed) => {
        let value = seed >>> 0;
        const rng = (max: number) => {
          value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
          return value % max;
        };
        const ids = Array.from({ length: n }, (_, i) => i + 1),
          draw = drawBracket(ids, rng),
          size = 2 ** Math.ceil(Math.log2(n));
        expect(draw).toHaveLength(n - 1);
        const leaves = draw
          .flatMap((m) => [m.a, m.b])
          .filter((s) => "participantId" in s)
          .map((s) => s.participantId);
        expect([...leaves].sort((a, b) => a - b)).toEqual(ids);
        expect(draw.filter((m) => m.roundNumber === 1)).toHaveLength(
          n - size / 2,
        );
        expect(
          draw
            .filter((m) => m.roundNumber === 2)
            .flatMap((m) => [m.a, m.b])
            .filter((s) => "participantId" in s),
        ).toHaveLength(n === size ? 0 : size - n);
        const winners = new Map<number, number>();
        for (const m of draw) {
          const resolve = (s: typeof m.a) =>
            "participantId" in s ? s.participantId : winners.get(s.winnerOf);
          const a = resolve(m.a),
            b = resolve(m.b);
          expect(a).toBeTruthy();
          expect(b).toBeTruthy();
          expect(a).not.toBe(b);
          winners.set(m.key, a as number);
          for (const s of [m.a, m.b])
            if ("winnerOf" in s)
              expect(draw.find((p) => p.key === s.winnerOf)?.roundNumber).toBe(
                m.roundNumber - 1,
              );
        }
        const rows = draw.map((m) => {
          const parent = draw.find((p) =>
            [p.a, p.b].some((s) => "winnerOf" in s && s.winnerOf === m.key),
          );
          return {
            id: m.key,
            round_number: m.roundNumber,
            bracket_position: m.bracketPosition,
            execution_order: m.executionOrder,
            participant_a_id: "participantId" in m.a ? m.a.participantId : null,
            participant_b_id: "participantId" in m.b ? m.b.participantId : null,
            next_match_id: parent?.key ?? null,
            next_match_slot: parent
              ? "winnerOf" in parent.a && parent.a.winnerOf === m.key
                ? (1 as const)
                : (2 as const)
              : null,
            status: "scheduled" as const,
            betting_opened_at: null,
            rating_a_before: null,
            rating_b_before: null,
            probability_a: null,
            multiplier_a_cents: null,
            multiplier_b_cents: null,
            profile_a_snapshot: null,
            profile_b_snapshot: null,
            betting_closed_at: null,
            provisional_winner_id: null,
            provisional_attempt_id: null,
            provisional_result_kind: null,
            provisional_finish_ms: null,
            provisional_timing_method: null,
          };
        });
        expect(validBracket(rows, ids)).toBe(true);
        if (rows[0])
          expect(
            validBracket(
              rows.map((m, i) => (i ? m : { ...m, participant_a_id: 999 })),
              ids,
            ),
          ).toBe(false);
        for (const round of new Set(draw.map((m) => m.roundNumber))) {
          const matches = draw.filter((m) => m.roundNumber === round);
          expect(new Set(matches.map((m) => m.bracketPosition)).size).toBe(
            matches.length,
          );
          expect(new Set(matches.map((m) => m.executionOrder)).size).toBe(
            matches.length,
          );
        }
      }),
      { numRuns: 40 },
    );
  });
test("unbiased integer-source Fisher-Yates enumerates every two-person order once", () => {
  expect(drawBracket([1, 2], () => 0)[0]?.a).toEqual({ participantId: 2 });
  expect(drawBracket([1, 2], (max) => max - 1)[0]?.a).toEqual({
    participantId: 1,
  });
  for (const ids of [
    [],
    [1],
    [1, 1],
    [0, 1],
    Array.from({ length: 32769 }, (_, i) => i + 1),
  ])
    expect(() => drawBracket(ids, randomInt)).toThrow();
  expect(() => drawBracket([1, 2], () => 2)).toThrow();
});
test("strict exact contracts and canonical intent fingerprint inputs", () => {
  for (const rating of [
    "1200.000000000000",
    "1800.000000000000",
    "1500.000000000001",
  ])
    expect(InitialRating.safeParse(rating).success).toBe(true);
  for (const rating of [
    "1199.999999999999",
    "1800.000000000001",
    "1500.0000000000001",
    "NaN",
    "1.5e3",
    1500,
  ])
    expect(InitialRating.safeParse(rating).success).toBe(false);
  expect(canonical({ b: [2, { z: 1, a: null }], a: 1 })).toBe(
    canonical({ a: 1, b: [2, { a: null, z: 1 }] }),
  );
  expect(canonical({ a: 1 })).not.toBe(canonical({ a: "1" }));
  expect(RosterPatch.safeParse({ expectedStateVersion: "0" }).success).toBe(
    false,
  );
  expect(
    RosterPatch.safeParse({ expectedStateVersion: "0", wallet: "1000" })
      .success,
  ).toBe(false);
  for (const value of ["0", 'W/"0"', '"00"', '"9223372036854775808"'])
    expect(
      DeleteHeaders.safeParse({
        "if-match": value,
        "idempotency-key": "11234567-89ab-4cde-8f01-234567890abc",
      }).success,
    ).toBe(false);
});
