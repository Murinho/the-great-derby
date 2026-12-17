import { test, expect } from "vitest";
import { attemptPhase } from "../packages/domain/src/index.js";
import {
  ProvisionalInput,
  RepeatInput,
  SettleInput,
} from "../packages/contracts/src/tournament.js";
test("phase boundaries use persisted epoch values and never create a result", () => {
  expect(attemptPhase(2999, 3000, 123000)).toBe("countdown");
  expect(attemptPhase(3000, 3000, 123000)).toBe("racing");
  expect(attemptPhase(122999, 3000, 123000)).toBe("racing");
  expect(attemptPhase(123000, 3000, 123000)).toBe("expired");
  expect(attemptPhase(200000, 3000, 123000, false)).toBe("ended");
});
test("physical/forfeit are strict and measured time is paired, bounded and optional", () => {
  const p = {
    kind: "physical",
    winnerId: 1,
    expectedAttemptId: 1,
    expectedStateVersion: "1",
    observedFinishMs: null,
    timingMethod: null,
  };
  expect(ProvisionalInput.safeParse(p).success).toBe(true);
  for (const value of [
    { ...p, observedFinishMs: 119000 },
    { ...p, timingMethod: "cronómetro" },
    { ...p, observedFinishMs: 120001, timingMethod: "cronómetro" },
    { ...p, reason: "extra" },
    { ...p, winnerId: null },
    { ...p, expectedAttemptId: null },
  ])
    expect(ProvisionalInput.safeParse(value).success).toBe(false);
  expect(
    ProvisionalInput.safeParse({
      ...p,
      observedFinishMs: 120000,
      timingMethod: "cronómetro",
    }).success,
  ).toBe(true);
  expect(
    ProvisionalInput.safeParse({
      kind: "forfeit",
      winnerId: 1,
      expectedAttemptId: null,
      expectedStateVersion: "1",
      reason: "Retiro",
    }).success,
  ).toBe(true);
});
test("retry other requires explanation; settlement revision is a number, version stays exact", () => {
  expect(
    RepeatInput.safeParse({
      expectedStateVersion: "1",
      expectedAttemptId: 1,
      reason: "other",
    }).success,
  ).toBe(false);
  expect(
    SettleInput.safeParse({
      expectedStateVersion: "9223372036854775807",
      expectedRevision: 0,
      expectedWinnerId: 1,
      expectedAttemptId: null,
    }).success,
  ).toBe(true);
  expect(
    SettleInput.safeParse({
      expectedStateVersion: 1,
      expectedRevision: "1",
      expectedWinnerId: 1,
      expectedAttemptId: null,
    }).success,
  ).toBe(false);
});
