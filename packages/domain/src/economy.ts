import {
  BASE_ODDS_MAX,
  ELO_K,
  ELO_MAX,
  ELO_MIN,
  ELO_SCALE,
} from "@derby/contracts";
import { Decimal } from "decimal.js";

// Local constructor: callers cannot change the numerical policy through Decimal.set.
const Exact = Decimal.clone({ precision: 60, rounding: Decimal.ROUND_HALF_UP });
function rating(value: string) {
  if (!/^(0|[1-9][0-9]{0,7})\.[0-9]{12}$/.test(value))
    throw new Error("Invalid rating");
  const result = new Exact(value);
  if (result.lt(ELO_MIN) || result.gt(ELO_MAX))
    throw new Error("Invalid rating");
  return result;
}
function probability(a: Decimal, b: Decimal) {
  return new Exact(1).div(new Exact(10).pow(b.minus(a).div(ELO_SCALE)).plus(1));
}
export function matchEstimates(a: string, b: string) {
  const pa = probability(rating(a), rating(b));
  const pb = new Exact(1).minus(pa);
  const storedA = pa.toDecimalPlaces(30);
  const odds = (p: Decimal) =>
    Exact.min(BASE_ODDS_MAX, new Exact(1).div(p)).mul(100).toFixed(0);
  return {
    probabilityA: storedA.toFixed(30),
    probabilityB: new Exact(1).minus(storedA).toFixed(30),
    multiplierACents: odds(pa),
    multiplierBCents: odds(pb),
  };
}
export function eloAfter(a: string, b: string, winner: "a" | "b") {
  const ra = rating(a),
    rb = rating(b);
  const rw = winner === "a" ? ra : rb,
    rl = winner === "a" ? rb : ra;
  const roundedDelta = new Exact(1)
    .minus(probability(rw, rl))
    .mul(ELO_K)
    .toDecimalPlaces(12);
  const delta = Exact.min(
    roundedDelta,
    new Exact(ELO_MAX).minus(rw),
    rl.minus(ELO_MIN),
  );
  const signed = winner === "a" ? delta : delta.neg();
  return {
    ratingA: ra.plus(signed).toFixed(12),
    ratingB: rb.minus(signed).toFixed(12),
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
