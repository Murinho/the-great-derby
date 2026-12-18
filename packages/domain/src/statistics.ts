/** Exact ratios in percentage points, with two decimal places. No denominator is
 * represented by null, including universal abstention. */
export function percentage(numerator: bigint, denominator: bigint) {
  if (denominator === 0n) return null;
  const negative = numerator < 0n;
  const units = ((negative ? -numerator : numerator) * 10000n) / denominator;
  return `${negative && units !== 0n ? "-" : ""}${units / 100n}.${(units % 100n).toString().padStart(2, "0")}`;
}
export function bettorStatistics(
  bets: readonly { won: boolean; amount: string; payout: string }[],
  ranks: readonly number[],
) {
  let currentStreak = 0,
    maxStreak = 0,
    stake = 0n,
    returns = 0n;
  for (const bet of bets) {
    currentStreak = bet.won ? currentStreak + 1 : 0;
    maxStreak = Math.max(maxStreak, currentStreak);
    stake += BigInt(bet.amount);
    returns += BigInt(bet.payout);
  }
  let worst = ranks[0] ?? 0,
    largestRise = 0,
    largestRecovery = 0;
  ranks.forEach((rank, i) => {
    largestRise = Math.max(largestRise, (ranks[i - 1] ?? rank) - rank);
    largestRecovery = Math.max(largestRecovery, worst - rank);
    worst = Math.max(worst, rank);
  });
  const won = bets.filter((b) => b.won).length,
    profit = returns - stake;
  return {
    won,
    lost: bets.length - won,
    accuracy: percentage(BigInt(won), BigInt(bets.length)),
    currentStreak,
    maxStreak,
    settledStake: stake.toString(),
    netProfit: profit.toString(),
    roi: percentage(profit, stake),
    largestRise,
    largestRecovery,
  };
}
export function financialChampions(
  rows: readonly {
    participantId: number;
    wealth: string;
    championshipEligible: boolean;
  }[],
) {
  const eligible = rows.filter((r) => r.championshipEligible);
  if (!eligible.length) return [];
  const maximum = eligible.reduce(
    (max, row) => (BigInt(row.wealth) > max ? BigInt(row.wealth) : max),
    0n,
  );
  return eligible
    .filter((r) => BigInt(r.wealth) === maximum)
    .map((r) => r.participantId);
}
