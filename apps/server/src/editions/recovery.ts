import {
  FinalSnapshot,
  type PauseInput,
  type RollbackInput,
  type VersionInput,
  type VoidInput,
} from "@derby/contracts/tournament";
import type pg from "pg";
import type { z } from "zod";
import { AuthError } from "../auth/security.js";
import { currentMatch } from "./economy.js";
import { reconcile } from "./integrity.js";
import { participantDTO } from "./mappers.js";
import {
  bracket,
  type EditionRow,
  roster,
  sceneVersion,
} from "./persistence.js";
import { ranking } from "./race.js";
import { statistics } from "./statistics.js";
export type RecoveryCommand =
  | { type: "edition.paused"; body: z.infer<typeof PauseInput> }
  | {
      type: "edition.resumed" | "edition.closed";
      body: z.infer<typeof VersionInput>;
    }
  | { type: "match.voided"; matchId: number; body: z.infer<typeof VoidInput> }
  | {
      type: "match.rescheduled";
      matchId: number;
      body: z.infer<typeof VersionInput>;
    }
  | {
      type: "settlement.reversed";
      matchId: number;
      body: z.infer<typeof RollbackInput>;
    };
function reject(code = "INVALID_MATCH_STATE"): never {
  throw new AuthError(409, code);
}
export async function neutral(c: pg.PoolClient, id: number, now: Date) {
  await c.query(
    "UPDATE broadcast_state SET scene='intermission',match_id=NULL,attempt_id=NULL,settlement_revision_id=NULL,scene_version=scene_version+1,scene_started_at=$2,updated_at=$2 WHERE edition_id=$1",
    [id, now],
  );
}
export async function pausedForfeit(
  c: pg.PoolClient,
  id: number,
  match: number,
) {
  return !!(
    await c.query(
      "SELECT 1 FROM settlement_revisions WHERE edition_id=$1 AND match_id=$2 AND kind='void' LIMIT 1",
      [id, match],
    )
  ).rowCount;
}
export async function applyRecovery(
  c: pg.PoolClient,
  e: EditionRow,
  command: RecoveryCommand,
  actor: number,
  key: string,
  now: Date,
) {
  if (e.status !== "in_progress") reject("INVALID_EDITION_STATE");
  const rows = await bracket(c, e.id, true),
    m = currentMatch(rows);
  if (command.type === "edition.paused") {
    if (e.paused_at) reject("EDITION_PAUSED");
    await c.query("UPDATE editions SET paused_at=$2 WHERE id=$1", [e.id, now]);
    await c.query(
      "INSERT INTO audit_logs(edition_id,actor_account_id,operation_id,action,target_type,target_id,reason) VALUES($1,$2,$3,'edition.paused','edition',$1,$4)",
      [e.id, actor, key, command.body.reason],
    );
    await neutral(c, e.id, now);
    return {};
  }
  if (command.type === "edition.resumed") {
    if (
      !e.paused_at ||
      rows.some((m) => m.status === "voided_pending_resolution")
    )
      reject("INVALID_EDITION_STATE");
    if (!(await reconcile(c, e)).ok) reject("RECONCILIATION_FAILED");
    await c.query("UPDATE editions SET paused_at=NULL WHERE id=$1", [e.id]);
    await neutral(c, e.id, now);
    return {};
  }
  if (command.type === "edition.closed") {
    const data = await statistics(c, e);
    if (
      !data.championships.raceChampionId ||
      !rows.length ||
      rows.some((m) => !["settled", "locked"].includes(m.status))
    )
      reject("INVALID_EDITION_STATE");
    if (
      (
        await c.query(
          "SELECT 1 FROM wallets WHERE edition_id=$1 AND committed_balance<>0",
          [e.id],
        )
      ).rowCount
    )
      reject("RESERVATIONS_PENDING");
    if (!(await reconcile(c, e)).ok) reject("RECONCILIATION_FAILED");
    await c.query(
      "UPDATE matches SET status='locked',updated_at=$2 WHERE edition_id=$1 AND status='settled'",
      [e.id, now],
    );
    await neutral(c, e.id, now);
    const final = FinalSnapshot.parse({
      schemaVersion: 1,
      stateVersion: (BigInt(e.state_version) + 1n).toString(),
      sceneVersion: await sceneVersion(c, e.id),
      championships: { ...data.championships, final: true },
      leaderboard: data.leaderboard,
      finalRatings: data.runnerStatistics.map((r) => ({
        ...r,
        finalElo: r.currentElo,
      })),
      participantProfiles: (await roster(c, e.id)).map((p) => {
        const dto = participantDTO(p);
        dto.sportingStatus =
          p.participant_id === data.championships.raceChampionId
            ? "champion"
            : p.can_race
              ? "eliminated"
              : "spectator";
        return dto;
      }),
      achievements: [],
    });
    await c.query(
      "UPDATE editions SET status='completed',paused_at=NULL,closed_at=$2,final_snapshot=$3 WHERE id=$1",
      [e.id, now, final],
    );
    return {};
  }
  if (command.type === "settlement.reversed") {
    const target = rows.find((m) => m.id === command.matchId);
    const r = (
      await c.query(
        "SELECT * FROM settlement_revisions WHERE edition_id=$1 AND match_id=$2 AND id=$3 AND is_effective AND kind IN ('physical','forfeit') FOR UPDATE",
        [e.id, command.matchId, command.body.targetRevisionId],
      )
    ).rows[0];
    if (target?.status !== "settled" || !r) reject("ROLLBACK_LOCKED");
    const latest = (
      await c.query(
        "SELECT id FROM settlement_revisions WHERE edition_id=$1 AND is_effective ORDER BY id DESC LIMIT 1",
        [e.id],
      )
    ).rows[0];
    if (latest?.id !== r.id) reject("ROLLBACK_LOCKED");
    // Invalidate preparation first, before restoring the one-active-match row.
    const later = rows.filter(
      (n) => n.id !== target.id && !["locked", "settled"].includes(n.status),
    );
    if (
      later.some(
        (n) =>
          !["scheduled", "presented", "provisional"].includes(n.status) ||
          n.betting_opened_at ||
          n.betting_closed_at,
      )
    )
      reject("ROLLBACK_LOCKED");
    for (const n of later) {
      await c.query(
        "UPDATE matches SET status='scheduled',rating_a_before=NULL,rating_b_before=NULL,profile_a_snapshot=NULL,profile_b_snapshot=NULL,provisional_winner_id=NULL,provisional_attempt_id=NULL,provisional_result_kind=NULL,provisional_finish_ms=NULL,provisional_timing_method=NULL,updated_at=$2 WHERE id=$1",
        [n.id, now],
      );
    }
    const before = { schemaVersion: 1, ranking: await ranking(c, e.id) };
    const revision = (
      await c.query(
        "INSERT INTO settlement_revisions(edition_id,match_id,revision_number,kind,is_effective,leaderboard_before,leaderboard_after,reverses_revision_id,reason,operation_id) SELECT $1,$2,COALESCE(max(revision_number),0)+1,'reversal',false,$3,$3,$4,$5,$6 FROM settlement_revisions WHERE edition_id=$1 AND match_id=$2 RETURNING *",
        [e.id, target.id, before, r.id, command.body.reason, key],
      )
    ).rows[0];
    const movements = (
      await c.query(
        "SELECT * FROM wallet_transactions WHERE edition_id=$1 AND settlement_revision_id=$2 ORDER BY participant_id,id",
        [e.id, r.id],
      )
    ).rows;
    for (const t of movements) {
      if (!["bet_won", "bet_lost", "bet_refunded"].includes(t.kind))
        reject("RECONCILIATION_FAILED");
      await c.query(
        "UPDATE wallets SET available_balance=available_balance-$3,committed_balance=committed_balance-$4,updated_at=$5 WHERE edition_id=$1 AND participant_id=$2",
        [e.id, t.participant_id, t.available_delta, t.committed_delta, now],
      );
      await c.query(
        "INSERT INTO wallet_transactions(edition_id,participant_id,kind,available_delta,committed_delta,match_id,bet_id,settlement_revision_id,compensates_transaction_id,operation_id) VALUES($1,$2,'settlement_reversed',$3,$4,$5,$6,$7,$8,$9)",
        [
          e.id,
          t.participant_id,
          (-BigInt(t.available_delta)).toString(),
          (-BigInt(t.committed_delta)).toString(),
          target.id,
          t.bet_id,
          revision.id,
          t.id,
          key,
        ],
      );
    }
    await c.query(
      "UPDATE bets SET status='confirmed',settlement_revision_id=NULL WHERE edition_id=$1 AND match_id=$2 AND settlement_revision_id=$3",
      [e.id, target.id, r.id],
    );
    if (r.kind === "physical")
      await c.query(
        "UPDATE edition_participants SET current_rating=CASE participant_id WHEN $2 THEN $4::numeric ELSE $5::numeric END WHERE edition_id=$1 AND participant_id IN($2,$3)",
        [
          e.id,
          target.participant_a_id,
          target.participant_b_id,
          target.rating_a_before,
          target.rating_b_before,
        ],
      );
    if (target.next_match_id)
      await c.query(
        `UPDATE matches SET ${target.next_match_slot === 1 ? "participant_a_id" : "participant_b_id"}=NULL,updated_at=$2 WHERE edition_id=$3 AND id=$1`,
        [target.next_match_id, now, e.id],
      );
    await c.query(
      "UPDATE settlement_revisions SET is_effective=false WHERE id=$1",
      [r.id],
    );
    await c.query(
      "UPDATE matches SET status='provisional',updated_at=$2 WHERE id=$1",
      [target.id, now],
    );
    await c.query(
      "UPDATE settlement_revisions SET leaderboard_after=$2 WHERE id=$1",
      [revision.id, { schemaVersion: 1, ranking: await ranking(c, e.id) }],
    );
    // Keep the current forfeit reason usable after a rollback, including corrections.
    if (r.kind === "forfeit")
      await c.query(
        "INSERT INTO audit_logs(edition_id,actor_account_id,operation_id,action,target_type,target_id,reason) VALUES($1,$2,$3,'result.provisional','match',$4,$5)",
        [e.id, actor, key, target.id, r.reason],
      );
    await neutral(c, e.id, now);
    return {
      matchId: target.id,
      recoveryRevision: {
        id: revision.id,
        revisionNumber: revision.revision_number,
        kind: "reversal" as const,
        reversesRevisionId: r.id,
      },
    };
  }
  if (!("matchId" in command)) reject();
  if (
    !m ||
    m.id !== command.matchId ||
    !m.participant_a_id ||
    !m.participant_b_id
  )
    reject();
  if (command.type === "match.rescheduled") {
    if (!e.paused_at || m.status !== "voided_pending_resolution") reject();
    await c.query(
      "UPDATE matches SET status='repeat',updated_at=$2 WHERE id=$1",
      [m.id, now],
    );
    await neutral(c, e.id, now);
    return { matchId: m.id };
  }
  if (command.type !== "match.voided") reject();
  if (m.status === "voided_pending_resolution") reject();
  const attempt = (
    await c.query(
      "SELECT * FROM race_attempts WHERE edition_id=$1 AND match_id=$2 ORDER BY attempt_number DESC LIMIT 1 FOR UPDATE",
      [e.id, m.id],
    )
  ).rows[0];
  if ((attempt?.id ?? null) !== command.body.expectedAttemptId)
    reject("STALE_COMMAND");
  if (!m.rating_a_before || !m.rating_b_before) {
    const people = await roster(c, e.id, true),
      a = people.find((p) => p.participant_id === m.participant_a_id),
      b = people.find((p) => p.participant_id === m.participant_b_id);
    if (!a?.current_rating || !b?.current_rating) reject();
    await c.query(
      "UPDATE matches SET rating_a_before=$2,rating_b_before=$3,profile_a_snapshot=$4,profile_b_snapshot=$5 WHERE id=$1",
      [
        m.id,
        a.current_rating,
        b.current_rating,
        participantDTO(a),
        participantDTO(b),
      ],
    );
  }
  await c.query(
    "UPDATE matches SET status='locked',updated_at=$2 WHERE edition_id=$1 AND status='settled'",
    [e.id, now],
  );
  const before = { schemaVersion: 1, ranking: await ranking(c, e.id) };
  const revision = (
    await c.query(
      "INSERT INTO settlement_revisions(edition_id,match_id,revision_number,kind,is_effective,attempt_id,leaderboard_before,leaderboard_after,reason,operation_id) SELECT $1,$2,COALESCE(max(revision_number),0)+1,'void',false,$3,$4,$4,$5,$6 FROM settlement_revisions WHERE edition_id=$1 AND match_id=$2 RETURNING *",
      [e.id, m.id, attempt?.id ?? null, before, command.body.reason, key],
    )
  ).rows[0];
  const bets = (
    await c.query(
      "SELECT * FROM bets WHERE edition_id=$1 AND match_id=$2 AND status='confirmed' ORDER BY owner_id,id FOR UPDATE",
      [e.id, m.id],
    )
  ).rows;
  for (const bet of bets) {
    await c.query(
      "UPDATE wallets SET available_balance=available_balance+$3,committed_balance=committed_balance-$3,updated_at=$4 WHERE edition_id=$1 AND participant_id=$2",
      [e.id, bet.owner_id, bet.amount, now],
    );
    await c.query(
      "INSERT INTO wallet_transactions(edition_id,participant_id,kind,available_delta,committed_delta,match_id,bet_id,settlement_revision_id,operation_id) VALUES($1,$2,'bet_refunded',$3,$4,$5,$6,$7,$8)",
      [
        e.id,
        bet.owner_id,
        bet.amount,
        (-BigInt(bet.amount)).toString(),
        m.id,
        bet.id,
        revision.id,
        key,
      ],
    );
    await c.query(
      "UPDATE bets SET status='voided',settlement_revision_id=$2 WHERE id=$1",
      [bet.id, revision.id],
    );
  }
  if (attempt?.status === "active")
    await c.query(
      "UPDATE race_attempts SET status='abandoned',ended_at=$2,termination_reason=$3 WHERE id=$1",
      [attempt.id, now, command.body.reason],
    );
  await c.query(
    "UPDATE matches SET status='voided_pending_resolution',betting_closed_at=COALESCE(betting_closed_at,$2),provisional_winner_id=NULL,provisional_attempt_id=NULL,provisional_result_kind=NULL,provisional_finish_ms=NULL,provisional_timing_method=NULL,updated_at=$2 WHERE id=$1",
    [m.id, now],
  );
  await c.query(
    "UPDATE editions SET paused_at=COALESCE(paused_at,$2) WHERE id=$1",
    [e.id, now],
  );
  await c.query(
    "INSERT INTO audit_logs(edition_id,actor_account_id,operation_id,action,target_type,target_id,reason) VALUES($1,$2,$3,'match.voided','match',$4,$5)",
    [e.id, actor, key, m.id, command.body.reason],
  );
  await c.query(
    "UPDATE settlement_revisions SET leaderboard_after=$2 WHERE id=$1",
    [revision.id, { schemaVersion: 1, ranking: await ranking(c, e.id) }],
  );
  await neutral(c, e.id, now);
  return {
    matchId: m.id,
    recoveryRevision: {
      id: revision.id,
      revisionNumber: revision.revision_number,
      kind: "void" as const,
      reversesRevisionId: null,
    },
  };
}
