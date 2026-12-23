import type { ParticipantSnapshot } from "@derby/contracts/tournament";
import { useEffect, useState } from "react";
import type { z } from "zod";

/** The workspace is keyed by account and edition; only a read cursor is stored. */
export function useBalanceNotification(
  actor: number,
  editionId: number,
  person: z.infer<typeof ParticipantSnapshot> | undefined,
  viewingBalance: boolean,
) {
  const storageKey = `derby.balance-viewed:${actor}:${editionId}`;
  const [viewed, setViewed] = useState(() => {
    try {
      const value = Number(localStorage.getItem(storageKey));
      return Number.isSafeInteger(value) && value >= 0 ? value : 0;
    } catch {
      return 0;
    }
  });
  // Immutable ledger IDs also distinguish a corrected race's new settlement.
  // Initial credit, stake reservation and rollback are not finished predictions.
  const latest =
    person?.walletTransactions.reduce(
      (last, movement) =>
        ["bet_won", "bet_lost", "bet_refunded"].includes(movement.kind)
          ? Math.max(last, movement.id)
          : last,
      0,
    ) ?? 0;

  useEffect(() => {
    // A click during loading acknowledges the updates once Saldo renders them.
    if (!viewingBalance || latest <= viewed) return;
    setViewed(latest);
    try {
      localStorage.setItem(storageKey, String(latest));
    } catch {
      // The indicator still clears for this workspace without browser storage.
    }
  }, [latest, viewed, viewingBalance, storageKey]);

  return latest > viewed;
}
