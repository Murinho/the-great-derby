import { expect, test } from "vitest";
import fc from "fast-check";
import {
  eloAfter,
  matchEstimates,
  predictionPreview,
} from "../packages/domain/src/index.js";
import {
  BetInput,
  DelegatedBetInput,
} from "../packages/contracts/src/tournament.js";
test("equal Elo, exact fixed scales and conserved ±16", () => {
  expect(matchEstimates("1500.000000000000", "1500.000000000000")).toEqual({
    probabilityA: "0.500000000000000000000000000000",
    probabilityB: "0.500000000000000000000000000000",
    multiplierACents: "200",
    multiplierBCents: "200",
  });
  expect(eloAfter("1500.000000000000", "1500.000000000000", "a")).toEqual({
    ratingA: "1516.000000000000",
    ratingB: "1484.000000000000",
  });
});
test("exact payout examples, one final floor and unbounded money", () => {
  expect(
    ([1, 2, 3] as const).map(
      (b) => predictionPreview(100n, 180n, b).totalReturn,
    ),
  ).toEqual([180n, 260n, 340n]);
  expect(
    ([1, 2, 3] as const).map((b) => predictionPreview(3n, 150n, b).totalReturn),
  ).toEqual([4n, 6n, 7n]);
  expect(predictionPreview(1n, 101n, 3).totalReturn).toBe(1n);
  expect(predictionPreview(100n, 110n, 1).netGain).toBe(10n);
  const huge = 10n ** 267n;
  expect(predictionPreview(huge, 200n, 3)).toEqual({
    totalReturn: 4n * huge,
    netGain: 3n * huge,
    losingReturn: 0n,
    loss: huge,
  });
  for (const a of [0n, -1n])
    expect(() => predictionPreview(a, 100n, 1)).toThrow();
});
test("symmetric odds and conserved rating sum across evolved boundaries", () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 68, max: 4192 }),
      fc.integer({ min: 68, max: 4192 }),
      (a, b) => {
        const ra = `${a}.000000000000`,
          rb = `${b}.000000000000`;
        const x = matchEstimates(ra, rb),
          y = matchEstimates(rb, ra);
        expect(x.multiplierACents).toBe(y.multiplierBCents);
        expect(
          BigInt(x.probabilityA.replace(".", "")) +
            BigInt(x.probabilityB.replace(".", "")),
        ).toBe(10n ** 30n);
        const result = eloAfter(ra, rb, "a");
        expect(
          BigInt(result.ratingA.replace(".", "")) +
            BigInt(result.ratingB.replace(".", "")),
        ).toBe(BigInt(a + b) * 10n ** 12n);
      },
    ),
  );
});
test("canonical stakes, strict payload, explicit consent", () => {
  const input = { selectedParticipantId: 1, amount: "1000", powerFactor: 1 };
  for (const amount of ["0", "-1", "1.2", "01", "1e3", " 1", "1 ", "+1"])
    expect(BetInput.safeParse({ ...input, amount }).success).toBe(false);
  expect(
    BetInput.safeParse({ ...input, amount: "9".repeat(268) }).success,
  ).toBe(true);
  expect(BetInput.safeParse({ ...input, multiplierCents: "200" }).success).toBe(
    false,
  );
  for (const delegatedConsent of [false, undefined])
    expect(
      DelegatedBetInput.safeParse({ ...input, ownerId: 2, delegatedConsent })
        .success,
    ).toBe(false);
});

test("60-digit odds agree with a 100-digit reference around half-up boundaries", async () => {
  const { Decimal } = await import("decimal.js");
  const Ref = Decimal.clone({
    precision: 100,
    rounding: Decimal.ROUND_HALF_UP,
  });
  for (const target of ["1.005", "1.015", "1.995", "2.005", "999.995"]) {
    const boundary = new Ref(target).minus(1).log(10).mul(400);
    for (const offset of ["-0.000000000001", "0.000000000001"]) {
      const b = new Ref(1500).plus(boundary).plus(offset).toFixed(12),
        a = "1500.000000000000";
      const ratio = new Ref(10).pow(new Ref(b).minus(a).div(400));
      const actual = matchEstimates(a, b);
      expect(actual.multiplierACents).toBe(ratio.plus(1).mul(100).toFixed(0));
      expect(actual.multiplierBCents).toBe(
        new Ref(1).div(ratio).plus(1).mul(100).toFixed(0),
      );
    }
  }
});
