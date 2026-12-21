import { expect, test } from "vitest";
import { predictionNet } from "../apps/web/src/lib/balance-history.js";
import {
  bettingView,
  previousBettingSummary,
} from "../apps/web/src/lib/betting-view.js";
import { coins } from "../apps/web/src/lib/coins.js";
import { bettingSummaryFixture } from "./fixtures/betting-summary.js";

test("initial waiting and completed tournament without a result", () => {
  const { state, person, match } = bettingSummaryFixture();
  match.status = "scheduled";
  expect(bettingView(state, person)).toEqual({ kind: "waiting" });
  match.status = "presented";
  state.currentMatch = match;
  expect(bettingView(state, person)).toEqual({ kind: "waiting" });
  state.edition.status = "completed";
  expect(bettingView(state, person)).toEqual({ kind: "finished" });
});

test("previous settlement coexists with a current race without bypassing revision validation", () => {
  const { state, person, next, match, bet } = bettingSummaryFixture();
  next.status = "betting_open";
  state.currentMatch = next;
  expect(bettingView(state, person)).toMatchObject({
    kind: "current",
    match: next,
  });
  expect(previousBettingSummary(state, person)).toMatchObject({
    kind: "summary",
    outcome: "won",
    raceLabel: "Carrera 1",
  });
  person.betHistory = [];
  expect(previousBettingSummary(state, person)).toMatchObject({
    outcome: "no-bet",
  });
  person.betHistory = [bet];
  bet.revisionId = 999;
  expect(previousBettingSummary(state, person)).toEqual({ kind: "updating" });
  person.stateVersion = "999";
  expect(previousBettingSummary(state, person)).toBeNull();
  person.stateVersion = state.stateVersion;
  match.status = "provisional";
  expect(previousBettingSummary(state, person)).toBeNull();
});

test.each(["won", "lost", "voided"] as const)(
  "summary uses settled %s outcome and original amounts",
  (status) => {
    const { state, person, bet } = bettingSummaryFixture();
    bet.status = status;
    bet.powerFactor = 3;
    bet.payout = status === "won" ? "800" : status === "lost" ? "0" : "200";
    const view = bettingView(state, person);
    expect(view).toMatchObject({
      kind: "summary",
      outcome: status,
      raceLabel: "Carrera 1",
      bet,
    });
    expect(predictionNet(bet)).toBe(
      status === "won" ? 600n : status === "lost" ? -200n : 0n,
    );
    // The badge follows the stored outcome, including the zero-profit boundary.
    bet.payout = bet.amount;
    expect(bettingView(state, person)).toMatchObject({ outcome: status });
    expect(coins(predictionNet(bet) ?? 0n)).toBe("0");
  },
);

test("latest race is authoritative even when the participant only bet on an older one", () => {
  const { state, person, match, next, result } = bettingSummaryFixture();
  match.status = "locked";
  next.status = "settled";
  next.result = { ...result, revisionId: 20 };
  expect(bettingView(state, person)).toMatchObject({
    kind: "summary",
    raceLabel: "Carrera 2",
    outcome: "no-bet",
    bet: null,
  });
  person.betHistory = [];
  expect(bettingView(state, person)).toMatchObject({ outcome: "no-bet" });
});

test("preparation keeps summary, opening and every later pending state supersede it, settlement replaces it", () => {
  const { state, person, next, result } = bettingSummaryFixture();
  for (const status of ["scheduled", "presented"] as const) {
    next.status = status;
    state.currentMatch = status === "presented" ? next : null;
    expect(bettingView(state, person)).toMatchObject({
      kind: "summary",
      raceLabel: "Carrera 1",
    });
  }
  for (const status of [
    "betting_open",
    "betting_closed",
    "attempt_active",
    "repeat",
    "provisional",
    "voided_pending_resolution",
  ] as const) {
    next.status = status;
    expect(bettingView(state, person)).toEqual({
      kind: "current",
      match: next,
    });
  }
  next.status = "settled";
  next.result = { ...result, revisionId: 20 };
  expect(bettingView(state, person)).toMatchObject({
    outcome: "no-bet",
    raceLabel: "Carrera 2",
  });
});

test("incomplete confirmation, settlement and mismatched snapshots never establish an outcome", () => {
  const { state, person, match, bet, result } = bettingSummaryFixture();
  bet.status = "confirmed";
  expect(bettingView(state, person)).toEqual({ kind: "updating" });
  bet.status = "won";
  bet.payout = null;
  expect(bettingView(state, person)).toEqual({ kind: "updating" });
  bet.payout = "400";
  bet.revisionId = 9;
  expect(bettingView(state, person)).toEqual({ kind: "updating" });
  bet.revisionId = result.revisionId;
  match.result = null;
  expect(bettingView(state, person)).toEqual({ kind: "updating" });
  match.result = { ...result, revisionId: null };
  expect(bettingView(state, person)).toEqual({ kind: "updating" });
  match.result = result;
  person.stateVersion = "9223372036854775807";
  expect(bettingView(state, person)).toEqual({ kind: "updating" });
  person.stateVersion = state.stateVersion;
  person.editionId = 2;
  expect(bettingView(state, person)).toEqual({ kind: "updating" });
});

test("rollback withdraws the summary; correction and completion use the effective result", () => {
  const { state, person, match, result, bet } = bettingSummaryFixture();
  match.status = "provisional";
  match.result = { ...result, revisionId: null };
  expect(bettingView(state, person)).toEqual({ kind: "current", match });
  match.status = "settled";
  match.result = { ...result, revisionId: 12, winnerId: result.profileB.id };
  bet.status = "lost";
  bet.payout = "0";
  bet.revisionId = 12;
  expect(bettingView(state, person)).toMatchObject({
    outcome: "lost",
    winner: result.profileB.displayName,
  });
  state.edition.status = "completed";
  match.status = "locked";
  expect(bettingView(state, person)).toMatchObject({
    kind: "summary",
    finished: true,
  });
  // This decision is entirely reproducible from server reads after reload.
  expect(bettingView(structuredClone(state), structuredClone(person))).toEqual(
    bettingView(state, person),
  );
});

test("refund from an earlier void survives later physical/administrative resolution", () => {
  const { state, person, match, bet } = bettingSummaryFixture();
  bet.status = "voided";
  bet.revisionId = 3;
  bet.payout = bet.amount;
  expect(bettingView(state, person)).toMatchObject({
    kind: "summary",
    outcome: "voided",
  });
  if (!match.result) throw new Error("Missing result");
  match.result.kind = "forfeit";
  match.result.ratingAAfter = null;
  match.result.ratingBAfter = null;
  expect(bettingView(state, person)).toMatchObject({ outcome: "voided" });
});

test("sequence uses round and execution order, independent of IDs, array order and bracket position", () => {
  const { state, person, match, next, result } = bettingSummaryFixture();
  next.status = "settled";
  next.roundNumber = 2;
  next.order = 1;
  next.result = { ...result, revisionId: 11 };
  state.tournament.rounds = [
    { roundNumber: 2, matches: [next] },
    { roundNumber: 1, matches: [match] },
  ];
  expect(bettingView(state, person)).toMatchObject({
    raceLabel: "Carrera 2",
    outcome: "no-bet",
  });
});
