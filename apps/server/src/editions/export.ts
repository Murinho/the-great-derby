import { withoutLegacyDrawings } from "../participants/photo-representation.js";
import { FinalSnapshot, LogicalExport } from "@derby/contracts/tournament";
import type pg from "pg";
import { privateBets } from "./economy.js";
import { reconcile } from "./integrity.js";
import { editionDTO, rosterDTO, tournamentDTO } from "./mappers.js";
import {
  bracket,
  type EditionRow,
  roster,
  sceneVersion,
} from "./persistence.js";
import { raceProjections } from "./race.js";
import { statistics } from "./statistics.js";
export async function logicalExport(
  c: pg.PoolClient,
  e: EditionRow,
  now: Date,
) {
  const people = await roster(c, e.id),
    matches = await bracket(c, e.id),
    data = await statistics(c, e),
    frozen =
      e.status === "completed"
        ? FinalSnapshot.parse(withoutLegacyDrawings(e.final_snapshot))
        : null;
  await raceProjections(c, matches, now);
  const wallets = (
    await c.query(
      "SELECT participant_id,available_balance,committed_balance FROM wallets WHERE edition_id=$1 ORDER BY participant_id",
      [e.id],
    )
  ).rows;
  const ledger = (
    await c.query(
      "SELECT id,participant_id,kind,available_delta,committed_delta,match_id,bet_id,settlement_revision_id,compensates_transaction_id,operation_id,created_at FROM wallet_transactions WHERE edition_id=$1 ORDER BY id",
      [e.id],
    )
  ).rows;
  const revisions = (
    await c.query(
      "SELECT * FROM settlement_revisions WHERE edition_id=$1 ORDER BY id",
      [e.id],
    )
  ).rows;
  // No metadata or request payloads: audit fields are an explicit allowlist.
  const audit = (
    await c.query(
      "SELECT id,actor_account_id,operation_id,action,target_type,target_id,reason,created_at FROM audit_logs WHERE edition_id=$1 ORDER BY id",
      [e.id],
    )
  ).rows;
  return LogicalExport.parse({
    initialLeaderboard: e.initial_leaderboard
      ? {
          schemaVersion: 1,
          ranking:
            (e.initial_leaderboard as { ranking?: unknown; rows?: unknown })
              .ranking ?? (e.initial_leaderboard as { rows?: unknown }).rows,
        }
      : null,
    schemaVersion: 1,
    editionId: e.id,
    stateVersion: e.state_version,
    sceneVersion: await sceneVersion(c, e.id),
    exportedAt: now.toISOString(),
    edition: editionDTO(e),
    rules: {
      rulesVersion: e.rules_version,
      initialCoins: e.initial_coins,
      eloK: e.elo_k,
      eloScale: e.elo_scale,
      raceDurationSeconds: e.race_duration_seconds,
      countdownSeconds: e.countdown_seconds,
    },
    participants: people.map(rosterDTO),
    tournament: tournamentDTO(e, matches),
    matches: matches.map((m) => ({
      id: m.id,
      nextMatchId: m.next_match_id,
      nextMatchSlot: m.next_match_slot,
      ratingABefore: m.rating_a_before,
      ratingBBefore: m.rating_b_before,
      profileA: m.profile_a_snapshot,
      profileB: m.profile_b_snapshot,
      bettingOpenedAt: m.betting_opened_at?.toISOString() ?? null,
      bettingClosedAt: m.betting_closed_at?.toISOString() ?? null,
    })),
    wallets: wallets.map((w) => ({
      participantId: w.participant_id,
      available: w.available_balance,
      committed: w.committed_balance,
    })),
    bets: await privateBets(c, e.id),
    ledger: ledger.map((t) => ({
      id: t.id,
      participantId: t.participant_id,
      kind: t.kind,
      availableDelta: t.available_delta,
      committedDelta: t.committed_delta,
      matchId: t.match_id,
      betId: t.bet_id,
      revisionId: t.settlement_revision_id,
      compensatesTransactionId: t.compensates_transaction_id,
      operationId: t.operation_id,
      timestamp: t.created_at.toISOString(),
    })),
    revisions: revisions.map((r) => ({
      id: r.id,
      matchId: r.match_id,
      revisionNumber: r.revision_number,
      kind: r.kind,
      effective: r.is_effective,
      winnerId: r.winner_id,
      attemptId: r.attempt_id,
      ratingAAfter: r.elo_a_after,
      ratingBAfter: r.elo_b_after,
      observedFinishMs: r.observed_finish_ms,
      timingMethod: r.timing_method,
      reversesRevisionId: r.reverses_revision_id,
      reason: r.reason,
      rankingBefore: r.leaderboard_before,
      rankingAfter: r.leaderboard_after,
      operationId: r.operation_id,
      timestamp: r.created_at.toISOString(),
    })),
    leaderboard: frozen?.leaderboard ?? data.leaderboard,
    runnerStatistics: frozen?.finalRatings ?? data.runnerStatistics,
    championships: frozen?.championships ?? data.championships,
    finalSnapshot: frozen,
    reconciliation: await reconcile(c, e),
    audit: audit.map((a) => ({
      id: a.id,
      actorAccountId: a.actor_account_id,
      operationId: a.operation_id,
      action: a.action,
      targetType: a.target_type,
      targetId: a.target_id,
      reason: a.reason,
      timestamp: a.created_at.toISOString(),
    })),
  });
}
