import { Decimal } from "decimal.js";

// Local constructor: callers cannot change the numerical policy through Decimal.set.
const Exact = Decimal.clone({ precision: 60, rounding: Decimal.ROUND_HALF_UP });
function rating(value: string) {
  if (
    !/^-?(0|[1-9][0-9]{0,7})\.[0-9]{12}$/.test(value) ||
    value === "-0.000000000000"
  )
    throw new Error("Invalid rating");
  return new Exact(value);
}
export function matchEstimates(a: string, b: string) {
  const difference = rating(b).minus(rating(a)).div(400);
  const ratio = new Exact(10).pow(difference);
  const probabilityA = new Exact(1).div(ratio.plus(1)).toDecimalPlaces(30);
  return {
    probabilityA: probabilityA.toFixed(30),
    probabilityB: new Exact(1).minus(probabilityA).toFixed(30),
    multiplierACents: ratio.plus(1).mul(100).toFixed(0),
    multiplierBCents: new Exact(10)
      .pow(difference.neg())
      .plus(1)
      .mul(100)
      .toFixed(0),
  };
}
export function eloAfter(a: string, b: string, winner: "a" | "b") {
  const ra = rating(a),
    rb = rating(b);
  // Use the unrounded expectation for the single rounded, conserved delta.
  const expected = new Exact(1).div(
    new Exact(10).pow(rb.minus(ra).div(400)).plus(1),
  );
  const delta = new Exact(winner === "a" ? 1 : 0)
    .minus(expected)
    .mul(32)
    .toDecimalPlaces(12);
  return {
    ratingA: ra.plus(delta).toFixed(12),
    ratingB: rb.minus(delta).toFixed(12),
  };
}
export function predictionPreview(
  amount: bigint,
  multiplierCents: bigint,
  powerFactor: 1 | 2 | 3,
) {
  if (
    amount <= 0n ||
    multiplierCents < 100n ||
    ![1, 2, 3].includes(powerFactor)
  )
    throw new Error("Invalid prediction");
  const totalReturn =
    (100n * amount + BigInt(powerFactor) * amount * (multiplierCents - 100n)) /
    100n;
  return {
    totalReturn,
    netGain: totalReturn - amount,
    losingReturn: 0n,
    loss: amount,
  };
}
