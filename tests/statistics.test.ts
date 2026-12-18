import { expect, test } from "vitest";
import {
  PauseInput,
  RollbackInput,
  VoidInput,
} from "../packages/contracts/src/tournament.js";
import {
  bettorStatistics,
  financialChampions,
  percentage,
} from "../packages/domain/src/index.js";

test("valid bets only, abstention preserves streak, null denominators and exact ratios", () => {
  expect(bettorStatistics([], [1])).toMatchObject({
    accuracy: null,
    roi: null,
    settledStake: "0",
    netProfit: "0",
  });
  const rows = [true, true, false, true].map((won) => ({
    won,
    amount: "100",
    payout: won ? "300" : "0",
  }));
  expect(bettorStatistics(rows, [1, 2, 2, 4, 1])).toEqual({
    won: 3,
    lost: 1,
    accuracy: "75.00",
    currentStreak: 1,
    maxStreak: 2,
    settledStake: "400",
    netProfit: "500",
    roi: "125.00",
    largestRise: 3,
    largestRecovery: 3,
  });
  expect(percentage(10n ** 200n, 10n ** 200n)).toBe("100.00");
  expect(percentage(-1n, 3n)).toBe("-33.33");
});
test("independent eligible shared championship, abstainer remains above, zero and double crown", () => {
  const rows = [
    { participantId: 1, wealth: "2000", championshipEligible: false },
    { participantId: 2, wealth: "0", championshipEligible: true },
    { participantId: 3, wealth: "0", championshipEligible: true },
  ];
  expect(financialChampions(rows)).toEqual([2, 3]);
  expect(
    financialChampions(
      rows.map((r) => ({ ...r, championshipEligible: false })),
    ),
  ).toEqual([]);
});
test("recovery payloads are strict; confirmations and target references are mandatory", () => {
  const v = {
    expectedStateVersion: "9007199254740993",
    reason: "Interrupción",
  };
  expect(PauseInput.parse(v)).toEqual(v);
  for (const body of [
    { ...v, confirm: true },
    { ...v, expectedAttemptId: null, confirm: false },
    { ...v, expectedAttemptId: null, confirm: true, extra: 1 },
  ])
    expect(VoidInput.safeParse(body).success).toBe(false);
  expect(
    VoidInput.safeParse({ ...v, expectedAttemptId: null, confirm: true })
      .success,
  ).toBe(true);
  expect(
    RollbackInput.safeParse({ ...v, targetRevisionId: 1, confirm: true })
      .success,
  ).toBe(true);
});
