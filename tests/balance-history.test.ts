import { expect, test } from "vitest";
import {
  BetDTO,
  ParticipantSnapshot,
} from "../packages/contracts/src/tournament.js";
import {
  amountTone,
  movementPresentation,
  predictionNet,
} from "../apps/web/src/lib/balance-history.js";

const bet = BetDTO.parse({
  id: 1,
  matchId: 1,
  ownerId: 1,
  selectedParticipantId: 2,
  amount: "1133",
  multiplierCents: "278",
  powerFactor: 3,
  status: "won",
  payout: "7183",
  revisionId: 1,
});

test("prediction net uses the authoritative payout, including pending, refunds and exact large amounts", () => {
  expect(predictionNet(bet)).toBe(6050n);
  expect(
    predictionNet({ ...bet, status: "lost", amount: "7182", payout: "0" }),
  ).toBe(-7182n);
  expect(
    predictionNet({ ...bet, status: "confirmed", payout: null }),
  ).toBeNull();
  expect(predictionNet({ ...bet, status: "voided", payout: "1133" })).toBe(0n);
  expect(
    predictionNet({
      ...bet,
      amount: "9007199254740993",
      payout: "9007199254741000",
    }),
  ).toBe(7n);
  expect(predictionNet({ ...bet, payout: null })).toBeNull();
});

const movement = ParticipantSnapshot.shape.walletTransactions.element.parse({
  id: 1,
  kind: "bet_won",
  availableDelta: "7183",
  committedDelta: "-1133",
  availableAfter: "16050",
  matchId: 1,
  betId: 1,
  revisionId: 1,
  operationId: "550e8400-e29b-41d4-a716-446655440000",
  timestamp: "2026-12-20T00:00:00.000Z",
});

test("settlement change is net gain/loss, independently of the available wallet credit", () => {
  expect(movementPresentation(movement)).toMatchObject({
    amount: 6050n,
    badge: "Ganado",
    signed: true,
  });
  expect(
    movementPresentation({
      ...movement,
      kind: "bet_lost",
      availableDelta: "0",
      committedDelta: "-7182",
    }),
  ).toMatchObject({ amount: -7182n, badge: "Perdido", signed: true });
  expect(
    movementPresentation({
      ...movement,
      availableDelta: "9007199254741000",
      committedDelta: "-9007199254740993",
    }).amount,
  ).toBe(7n);
});

test("reservation, refund, initial credit and reversal retain their different wallet meanings", () => {
  expect(
    movementPresentation({
      ...movement,
      kind: "bet_reserved",
      availableDelta: "-1133",
      committedDelta: "1133",
    }),
  ).toMatchObject({
    label: "Reservado",
    amount: 1133n,
    signed: false,
    badge: null,
  });
  expect(
    movementPresentation({
      ...movement,
      kind: "bet_refunded",
      availableDelta: "300",
      committedDelta: "-300",
    }),
  ).toMatchObject({ amount: 300n, badge: null });
  expect(
    movementPresentation({
      ...movement,
      kind: "initial_credit",
      availableDelta: "1000",
      committedDelta: "0",
    }),
  ).toMatchObject({ amount: 1000n, badge: null });
  expect(
    movementPresentation({
      ...movement,
      kind: "settlement_reversed",
      availableDelta: "-7183",
      committedDelta: "1133",
    }),
  ).toMatchObject({ label: "Cambio disponible", amount: -7183n, badge: null });
  expect(
    movementPresentation({
      ...movement,
      kind: "settlement_reversed",
      availableDelta: "0",
      committedDelta: "7182",
    }).amount,
  ).toBe(0n);
  expect([amountTone(300n), amountTone(-300n), amountTone(0n)]).toEqual([
    "gain",
    "loss",
    "neutral",
  ]);
});

test("historical available balance is mandatory and exact in the private contract", () => {
  expect(
    ParticipantSnapshot.shape.walletTransactions.element.safeParse({
      ...movement,
      availableAfter: undefined,
    }).success,
  ).toBe(false);
  expect(
    ParticipantSnapshot.shape.walletTransactions.element.safeParse({
      ...movement,
      availableAfter: "-1",
    }).success,
  ).toBe(false);
  expect(
    ParticipantSnapshot.shape.walletTransactions.element.parse({
      ...movement,
      availableAfter: "9007199254740993",
    }).availableAfter,
  ).toBe("9007199254740993");
});
