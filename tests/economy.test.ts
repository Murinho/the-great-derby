import fc from "fast-check";
import { expect, test } from "vitest";
import {
  BetInput,
  DelegatedBetInput,
} from "../packages/contracts/src/tournament.js";
import {
  eloAfter,
  matchEstimates,
  predictionPreview,
} from "../packages/domain/src/index.js";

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
      fc.integer({ min: 1200, max: 1800 }),
      fc.integer({ min: 1200, max: 1800 }),
      (a, b) => {
        const ra = `${a}.000000000000`,
          rb = `${b}.000000000000`;
        const x = matchEstimates(ra, rb),
          y = matchEstimates(rb, ra);
        expect(x.multiplierACents).toBe(y.multiplierBCents);
        expect(x.probabilityA).toBe(y.probabilityB);
        expect(
          BigInt(x.probabilityA.replace(".", "")) +
            BigInt(x.probabilityB.replace(".", "")),
        ).toBe(10n ** 30n);
        expect(BigInt(x.multiplierACents)).toBeLessThanOrEqual(500n);
        expect(BigInt(x.multiplierBCents)).toBeLessThanOrEqual(500n);
        const result = eloAfter(ra, rb, "a");
        const swapped = eloAfter(rb, ra, "b");
        expect(result).toEqual({
          ratingA: swapped.ratingB,
          ratingB: swapped.ratingA,
        });
        expect(BigInt(result.ratingA.replace(".", ""))).toBeGreaterThanOrEqual(
          BigInt(ra.replace(".", "")),
        );
        expect(BigInt(result.ratingB.replace(".", ""))).toBeLessThanOrEqual(
          BigInt(rb.replace(".", "")),
        );
        expect(BigInt(result.ratingA.replace(".", ""))).toBeLessThanOrEqual(
          1800n * 10n ** 12n,
        );
        expect(BigInt(result.ratingB.replace(".", ""))).toBeGreaterThanOrEqual(
          1200n * 10n ** 12n,
        );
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

test("fractional Elo remains bounded and conserved for either winning side", () => {
  const scale = 10n ** 12n;
  const min = 1200n * scale;
  const max = 1800n * scale;
  const fixed = (value: bigint) =>
    `${value / scale}.${(value % scale).toString().padStart(12, "0")}`;
  fc.assert(
    fc.property(
      fc.bigInt({ min, max }),
      fc.bigInt({ min, max }),
      fc.constantFrom("a" as const, "b" as const),
      (a, b, winner) => {
        const result = eloAfter(fixed(a), fixed(b), winner);
        const afterA = BigInt(result.ratingA.replace(".", ""));
        const afterB = BigInt(result.ratingB.replace(".", ""));
        for (const value of [afterA, afterB]) {
          expect(value).toBeGreaterThanOrEqual(min);
          expect(value).toBeLessThanOrEqual(max);
        }
        expect(afterA + afterB).toBe(a + b);
        expect(winner === "a" ? afterA - a : afterB - b).toBeGreaterThanOrEqual(
          0n,
        );
        expect(winner === "a" ? afterA - a : afterB - b).toBeLessThanOrEqual(
          32n * scale,
        );
      },
    ),
  );
});

test("60-digit odds agree with a 100-digit reference around half-up boundaries", async () => {
  const { Decimal } = await import("decimal.js");
  const Ref = Decimal.clone({
    precision: 100,
    rounding: Decimal.ROUND_HALF_UP,
  });
  for (const target of ["1.505", "1.995", "2.005"]) {
    const boundary = new Ref(target).minus(1).log(10).mul(1000);
    for (const offset of ["-0.000000000001", "0.000000000001"]) {
      const b = new Ref(1500).plus(boundary).plus(offset).toFixed(12),
        a = "1500.000000000000";
      const ratio = new Ref(10).pow(new Ref(b).minus(a).div(1000));
      const actual = matchEstimates(a, b);
      expect(actual.multiplierACents).toBe(ratio.plus(1).mul(100).toFixed(0));
      expect(actual.multiplierBCents).toBe(
        new Ref(1).div(ratio).plus(1).mul(100).toFixed(0),
      );
    }
  }
});

test("approved gap quotes are monotone with no margin", () => {
  const quotes = [
    [0, "200", "200"],
    [100, "179", "226"],
    [200, "163", "258"],
    [300, "150", "300"],
    [400, "140", "351"],
    [600, "125", "498"],
  ] as const;
  for (const [gap, favorite, underdog] of quotes) {
    const x = matchEstimates(`${1200 + gap}.000000000000`, "1200.000000000000");
    expect(x.multiplierACents).toBe(favorite);
    expect(x.multiplierBCents).toBe(underdog);
  }
});
test("expected wins, upsets and bounded shared transfers", () => {
  expect(eloAfter("1700.000000000000", "1300.000000000000", "a")).toEqual({
    ratingA: "1709.111911966426",
    ratingB: "1290.888088033574",
  });
  expect(eloAfter("1300.000000000000", "1700.000000000000", "a")).toEqual({
    ratingA: "1322.888088033574",
    ratingB: "1677.111911966426",
  });
  for (const [a, b] of [
    ["1800.000000000000", "1500.000000000000"],
    ["1500.000000000000", "1200.000000000000"],
  ] as const)
    expect(eloAfter(a, b, "a")).toEqual({ ratingA: a, ratingB: b });
  expect(eloAfter("1799.999999999999", "1500.000000000000", "a")).toEqual({
    ratingA: "1800.000000000000",
    ratingB: "1499.999999999999",
  });
  expect(eloAfter("1500.000000000000", "1200.250000000000", "a")).toEqual({
    ratingA: "1500.250000000000",
    ratingB: "1200.000000000000",
  });
});
test("power-ups boost net profit beyond the base ceiling", () => {
  expect(
    ([1, 2, 3] as const).map(
      (b) => predictionPreview(100n, 500n, b).totalReturn,
    ),
  ).toEqual([500n, 900n, 1300n]);
});
test("preliminary victory carries its new Elo into the next duel", () => {
  const next = matchEstimates(
    eloAfter("1500.000000000000", "1500.000000000000", "a").ratingA,
    "1500.000000000000",
  );
  expect(next.probabilityA.slice(0, 6)).toBe("0.5092");
});
test("new calculations reject invalid persisted ratings", () => {
  for (const value of [
    "0.000000000000",
    "-1.000000000000",
    "1199.999999999999",
    "1800.000000000001",
    "NaN",
    "Infinity",
    "1500",
    "1500.0000000000001",
  ]) {
    for (const [a, b] of [
      [value, "1500.000000000000"],
      ["1500.000000000000", value],
    ] as const) {
      expect(() => matchEstimates(a, b)).toThrow();
      expect(() => eloAfter(a, b, "a")).toThrow();
      expect(() => eloAfter(a, b, "b")).toThrow();
    }
  }
});
