import type { BetDTO, ParticipantSnapshot } from "@derby/contracts/tournament";
import type { z } from "zod";

type Bet = z.infer<typeof BetDTO>;
type Movement = z.infer<
  typeof ParticipantSnapshot
>["walletTransactions"][number];

export function predictionNet(bet: Bet): bigint | null {
  return bet.status === "confirmed" || bet.payout === null
    ? null
    : BigInt(bet.payout) - BigInt(bet.amount);
}

export function amountTone(amount: bigint) {
  return amount > 0n ? "gain" : amount < 0n ? "loss" : "neutral";
}

export function movementPresentation(movement: Movement) {
  const available = BigInt(movement.availableDelta);
  const committed = BigInt(movement.committedDelta);
  switch (movement.kind) {
    case "bet_reserved":
      return {
        title: "Reserva del pronóstico",
        label: "Reservado",
        amount: committed,
        signed: false,
        badge: null,
      };
    case "bet_won":
    case "bet_lost":
      return {
        title: "Después de carrera",
        label: "Cambio",
        // A settlement releases the stake from committed balance. Its wallet
        // credit alone is neither the profit on a win nor the loss on a loss.
        amount: available + committed,
        signed: true,
        badge: movement.kind === "bet_won" ? "Ganado" : "Perdido",
      };
    case "bet_refunded":
      return {
        title: "Devolución de pronóstico",
        label: "Cambio",
        amount: available,
        signed: true,
        badge: null,
      };
    case "initial_credit":
      return {
        title: "Crédito inicial",
        label: "Cambio",
        amount: available,
        signed: true,
        badge: null,
      };
    case "settlement_reversed":
      return {
        title: "Compensación de liquidación",
        label: "Cambio disponible",
        amount: available,
        signed: true,
        badge: null,
      };
  }
}
