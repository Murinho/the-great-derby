import {
  AttemptDTO,
  type AttemptInput,
  InitialRating,
  LeaderboardSnapshot,
  type ProvisionalInput,
  type RepeatInput,
  ResultDTO,
  type SettleInput,
  type StartAttemptInput,
} from "@derby/contracts/tournament";
import { attemptPhase, eloAfter, predictionPreview } from "@derby/domain";
import type pg from "pg";
import type { z } from "zod";
import { AuthError } from "../auth/security.js";
import { currentMatch } from "./economy.js";
import { participantDTO } from "./mappers.js";
import {
  bracket,
  type EditionRow,
  type MatchRow,
  roster,
} from "./persistence.js";
export type RaceCommand =
  | {
      type: "race.started";
      matchId: number;
      body: z.infer<typeof StartAttemptInput>;
    }
  | {
      type: "race.cancelled";
      matchId: number;
      body: z.infer<typeof AttemptInput>;
    }
  | {
      type: "race.repeated";
      matchId: number;
      body: z.infer<typeof RepeatInput>;
    }
  | {
      type: "result.provisional";
      matchId: number;
      body: z.infer<typeof ProvisionalInput>;
    }
  | {
      type: "settlement.confirmed";
      matchId: number;
      body: z.infer<typeof SettleInput>;
    };
function reject(code = "INVALID_MATCH_STATE"): never {
  throw new AuthError(409, code);
}
export function attemptDTO(a: Record<string, unknown>, now: Date) {
  return AttemptDTO.parse({
    id: a.id,
    attemptNumber: a.attempt_number,
    status: a.status,
    countdownStartedAt: (a.countdown_started_at as Date).toISOString(),
    startsAt: (a.starts_at as Date).toISOString(),
    deadlineAt: (a.deadline_at as Date).toISOString(),
    endedAt: (a.ended_at as Date | null)?.toISOString() ?? null,
    terminationReason: a.termination_reason,
    phase: attemptPhase(
      now.getTime(),
      (a.starts_at as Date).getTime(),
      (a.deadline_at as Date).getTime(),
      a.status === "active",
    ),
  });
}
export async function ranking(c: pg.PoolClient, editionId: number) {
  const rows = (
    await c.query(
      "SELECT w.participant_id,p.display_name,(w.available_balance+w.committed_balance)::text wealth,rank() OVER(ORDER BY w.available_balance+w.committed_balance DESC)::int rank,EXISTS(SELECT 1 FROM bets b WHERE b.edition_id=w.edition_id AND b.owner_id=w.participant_id AND b.status IN ('won','lost')) eligible FROM wallets w JOIN edition_participants p USING(edition_id,participant_id) WHERE w.edition_id=$1 AND p.can_bet ORDER BY w.available_balance+w.committed_balance DESC,w.participant_id",
      [editionId],
    )
  ).rows;
  return rows.map((r) => ({
    participantId: r.participant_id,
    displayName: r.display_name,
    wealth: r.wealth,
    rank: r.rank,
    championshipEligible: r.eligible,
  }));
}
export async function provisionalReason(
  c: pg.PoolClient,
  id: number,
  match: number,
) {
  return (
    (
      await c.query(
        "SELECT reason FROM audit_logs WHERE edition_id=$1 AND target_type='match' AND target_id=$2 AND action='result.provisional' ORDER BY id DESC LIMIT 1",
        [id, match],
      )
    ).rows[0]?.reason ?? null
  );
}
export function resultDTO(m: MatchRow, r?: Record<string, unknown>) {
  if (!m.provisional_winner_id && !r) return null;
  return ResultDTO.parse({
    kind: r?.kind ?? m.provisional_result_kind,
    winnerId: r?.winner_id ?? m.provisional_winner_id,
    attemptId: r?.attempt_id ?? m.provisional_attempt_id,
    observedFinishMs: r ? r.observed_finish_ms : m.provisional_finish_ms,
    timingMethod: r ? r.timing_method : m.provisional_timing_method,
    revisionId: r?.id ?? null,
    revisionNumber: r?.revision_number ?? m.latest_revision_number ?? null,
    ratingABefore: m.rating_a_before,
    ratingBBefore: m.rating_b_before,
    ratingAAfter: r?.elo_a_after ?? null,
    ratingBAfter: r?.elo_b_after ?? null,
    processedPredictions: r?.processed_count ?? null,
    profileA: m.profile_a_snapshot,
    profileB: m.profile_b_snapshot,
    rankingBefore: r
      ? LeaderboardSnapshot.parse(r.leaderboard_before).ranking
      : null,
    rankingAfter: r
      ? LeaderboardSnapshot.parse(r.leaderboard_after).ranking
      : null,
  });
}
export async function raceProjections(
  c: pg.PoolClient,
  rows: MatchRow[],
  now: Date,
) {
  const id = rows[0]?.id;
  if (!id) return;
  const attempts = (
    await c.query(
      "SELECT a.* FROM race_attempts a JOIN matches m ON m.id=a.match_id WHERE m.edition_id=(SELECT edition_id FROM matches WHERE id=$1) ORDER BY a.attempt_number",
      [id],
    )
  ).rows;
  const revisions = (
    await c.query(
      "SELECT r.*,(SELECT count(*)::int FROM wallet_transactions t WHERE t.settlement_revision_id=r.id) processed_count FROM settlement_revisions r JOIN matches m ON m.id=r.match_id WHERE m.edition_id=(SELECT edition_id FROM matches WHERE id=$1) AND r.is_effective",
      [id],
    )
  ).rows;
  // Include ineffective revisions too: after a reversal the next confirmation
  // must still use the latest revision number. One bounded read per projection.
  const latestRevisions = new Map<number, number>(
    (
      await c.query<{ match_id: number; n: number }>(
        "SELECT match_id,max(revision_number)::int n FROM settlement_revisions WHERE match_id=ANY($1::int[]) GROUP BY match_id",
        [rows.map((m) => m.id)],
      )
    ).rows.map((r) => [r.match_id, r.n]),
  );
  for (const m of rows) {
    m.attempts = attempts
      .filter((a) => a.match_id === m.id)
      .map((a) => attemptDTO(a, now));
    m.latest_revision_number = latestRevisions.get(m.id) ?? null;
    m.result = resultDTO(
      m,
      revisions.find((r) => r.match_id === m.id),
    );
  }
}
export async function applyRace(
  c: pg.PoolClient,
  e: EditionRow,
  command: RaceCommand,
  actor: number,
  key: string,
  now: Date,
) {
  if (e.status !== "in_progress") reject("INVALID_EDITION_STATE");
  const rows = await bracket(c, e.id, true),
    m = currentMatch(rows);
  if (
    !m ||
    m.id !== command.matchId ||
    !m.participant_a_id ||
    !m.participant_b_id
  )
    reject();
  const attempts = (
    await c.query(
      "SELECT * FROM race_attempts WHERE edition_id=$1 AND match_id=$2 ORDER BY attempt_number DESC FOR UPDATE",
      [e.id, m.id],
    )
  ).rows;
  const latest = attempts[0],
    active = attempts.find((a) => a.status === "active");
  if (command.type === "race.started") {
    if (
      !["betting_closed", "repeat"].includes(m.status) ||
      m.status !== command.body.expectedState ||
      !m.betting_closed_at ||
      active
    )
      reject();
    const start = new Date(now.getTime() + 3000),
      deadline = new Date(start.getTime() + 120000);
    const a = (
      await c.query(
        "INSERT INTO race_attempts(edition_id,match_id,attempt_number,countdown_started_at,starts_at,deadline_at,created_by_account_id) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *",
        [
          e.id,
          m.id,
          (latest?.attempt_number ?? 0) + 1,
          now,
          start,
          deadline,
          actor,
        ],
      )
    ).rows[0];
    await c.query(
      "UPDATE matches SET status='attempt_active',updated_at=$2 WHERE id=$1",
      [m.id, now],
    );
    await c.query(
      "UPDATE broadcast_state SET scene='countdown',match_id=$2,attempt_id=$3,settlement_revision_id=NULL,scene_version=scene_version+1,scene_started_at=$4,updated_at=$4 WHERE edition_id=$1",
      [e.id, m.id, a.id, now],
    );
    return { matchId: m.id, attempt: attemptDTO(a, now) };
  }
  if (command.type === "race.cancelled" || command.type === "race.repeated") {
    if (
      m.status !== "attempt_active" ||
      !active ||
      active.id !== command.body.expectedAttemptId
    )
      reject("STALE_COMMAND");
    const before = now < active.starts_at;
    if (command.type === "race.repeated" && before) reject();
    const cancelled = command.type === "race.cancelled" && before;
    const reason =
      command.type === "race.repeated" ? command.body.reason : "false_start";
    if (
      command.type === "race.repeated" &&
      reason === "timeout" &&
      now < active.deadline_at
    )
      reject();
    await c.query(
      "UPDATE race_attempts SET status=$2,ended_at=$3,termination_reason=$4 WHERE id=$1",
      [
        active.id,
        cancelled ? "cancelled_before_start" : "repeated",
        now,
        reason,
      ],
    );
    await c.query("UPDATE matches SET status=$2,updated_at=$3 WHERE id=$1", [
      m.id,
      cancelled ? "betting_closed" : "repeat",
      now,
    ]);
    await c.query(
      "INSERT INTO audit_logs(edition_id,actor_account_id,operation_id,action,target_type,target_id,reason,metadata) VALUES($1,$2,$3,'race.repeated','match',$4,$5,$6)",
      [
        e.id,
        actor,
        key,
        m.id,
        reason,
        {
          explanation:
            command.type === "race.repeated"
              ? (command.body.explanation ?? null)
              : null,
          attemptId: active.id,
        },
      ],
    );
    await c.query(
      "UPDATE broadcast_state SET scene=$2,match_id=$3,attempt_id=NULL,settlement_revision_id=NULL,scene_version=scene_version+1,scene_started_at=$4,updated_at=$4 WHERE edition_id=$1",
      [e.id, cancelled ? "betting_closed" : "repeat", m.id, now],
    );
    return { matchId: m.id };
  }
  if (command.type === "result.provisional") {
    const b = command.body;
    if (![m.participant_a_id, m.participant_b_id].includes(b.winnerId))
      reject("INVALID_SELECTION");
    if ((latest?.id ?? null) !== b.expectedAttemptId) reject("STALE_COMMAND");
    if (b.kind === "physical") {
      if (
        !["attempt_active", "provisional"].includes(m.status) ||
        !latest ||
        !["active", "completed"].includes(latest.status) ||
        now < latest.starts_at
      )
        reject();
      if (
        b.observedFinishMs !== null &&
        b.observedFinishMs >
          Math.min(120000, now.getTime() - latest.starts_at.getTime())
      )
        reject("INVALID_FINISH_TIME");
    } else {
      if (
        ![
          "scheduled",
          "presented",
          "betting_closed",
          "repeat",
          "attempt_active",
          "provisional",
          "voided_pending_resolution",
        ].includes(m.status) ||
        (m.betting_opened_at && !m.betting_closed_at)
      )
        reject();
    }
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
      "UPDATE matches SET status='provisional',provisional_winner_id=$2,provisional_attempt_id=$3,provisional_result_kind=$4,provisional_finish_ms=$5,provisional_timing_method=$6,updated_at=$7 WHERE id=$1",
      [
        m.id,
        b.winnerId,
        b.expectedAttemptId,
        b.kind,
        b.kind === "physical" ? b.observedFinishMs : null,
        b.kind === "physical" ? b.timingMethod : null,
        now,
      ],
    );
    await c.query(
      "INSERT INTO audit_logs(edition_id,actor_account_id,operation_id,action,target_type,target_id,reason,metadata) VALUES($1,$2,$3,'result.provisional','match',$4,$5,$6)",
      [
        e.id,
        actor,
        key,
        m.id,
        b.kind === "forfeit" ? b.reason : null,
        { kind: b.kind, winnerId: b.winnerId, attemptId: b.expectedAttemptId },
      ],
    );
    await c.query(
      "UPDATE broadcast_state SET scene='betting_closed',match_id=$2,attempt_id=$3,settlement_revision_id=NULL,scene_version=scene_version+1,scene_started_at=$4,updated_at=$4 WHERE edition_id=$1",
      [e.id, m.id, b.expectedAttemptId, now],
    );
    return { matchId: m.id };
  }
  if (command.type !== "settlement.confirmed") reject();
  const b = command.body;
  const revisionNumber = (
    await c.query(
      "SELECT COALESCE(max(revision_number),0)::int n FROM settlement_revisions WHERE edition_id=$1 AND match_id=$2",
      [e.id, m.id],
    )
  ).rows[0].n;
  if (
    m.status !== "provisional" ||
    m.provisional_winner_id !== b.expectedWinnerId ||
    m.provisional_attempt_id !== b.expectedAttemptId ||
    revisionNumber !== b.expectedRevision
  )
    reject("STALE_COMMAND");
  const physical = m.provisional_result_kind === "physical";
  if (
    physical &&
    (!latest ||
      !["active", "completed"].includes(latest.status) ||
      latest.id !== m.provisional_attempt_id ||
      now < latest.starts_at)
  )
    reject();
  const before = await ranking(c, e.id);
  if (!m.rating_a_before || !m.rating_b_before) reject();
  if (
    physical &&
    (!InitialRating.safeParse(m.rating_a_before).success ||
      !InitialRating.safeParse(m.rating_b_before).success)
  )
    throw new AuthError(409, "ELO_RATING_OUT_OF_RANGE");
  const elo = physical
    ? eloAfter(
        m.rating_a_before,
        m.rating_b_before,
        m.provisional_winner_id === m.participant_a_id ? "a" : "b",
      )
    : null;
  const reason = physical ? null : await provisionalReason(c, e.id, m.id);
  if (!physical && !reason) reject();
  // Administrative resolution without a betting window is also a rollback boundary.
  await c.query(
    "UPDATE matches SET status='locked',updated_at=$2 WHERE edition_id=$1 AND status='settled'",
    [e.id, now],
  );
  const r = (
    await c.query(
      "INSERT INTO settlement_revisions(edition_id,match_id,revision_number,kind,is_effective,winner_id,attempt_id,elo_a_after,elo_b_after,observed_finish_ms,timing_method,leaderboard_before,leaderboard_after,reason,operation_id) VALUES($1,$2,$3,$4,true,$5,$6,$7,$8,$9,$10,$11,$11,$12,$13) RETURNING *",
      [
        e.id,
        m.id,
        revisionNumber + 1,
        m.provisional_result_kind,
        m.provisional_winner_id,
        m.provisional_attempt_id,
        elo?.ratingA ?? null,
        elo?.ratingB ?? null,
        m.provisional_finish_ms,
        m.provisional_timing_method,
        { schemaVersion: 1, ranking: before },
        reason,
        key,
      ],
    )
  ).rows[0];
  const bets = (
    await c.query(
      "SELECT * FROM bets WHERE edition_id=$1 AND match_id=$2 AND status='confirmed' ORDER BY owner_id,id FOR UPDATE",
      [e.id, m.id],
    )
  ).rows;
  for (const bet of bets) {
    const won = bet.selected_participant_id === m.provisional_winner_id;
    const payout = !physical
      ? BigInt(bet.amount)
      : won
        ? predictionPreview(
            BigInt(bet.amount),
            BigInt(
              bet.selected_participant_id === m.participant_a_id
                ? (m.multiplier_a_cents ?? reject())
                : (m.multiplier_b_cents ?? reject()),
            ),
            bet.power_factor,
          ).totalReturn
        : 0n;
    await c.query(
      "UPDATE wallets SET available_balance=available_balance+$3,committed_balance=committed_balance-$4,updated_at=$5 WHERE edition_id=$1 AND participant_id=$2",
      [e.id, bet.owner_id, payout.toString(), bet.amount, now],
    );
    await c.query(
      "INSERT INTO wallet_transactions(edition_id,participant_id,kind,available_delta,committed_delta,match_id,bet_id,settlement_revision_id,operation_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)",
      [
        e.id,
        bet.owner_id,
        !physical ? "bet_refunded" : won ? "bet_won" : "bet_lost",
        payout.toString(),
        (-BigInt(bet.amount)).toString(),
        m.id,
        bet.id,
        r.id,
        key,
      ],
    );
    await c.query(
      "UPDATE bets SET status=$2,settlement_revision_id=$3 WHERE id=$1",
      [bet.id, !physical ? "voided" : won ? "won" : "lost", r.id],
    );
  }
  if (elo)
    await c.query(
      "UPDATE edition_participants SET current_rating=CASE participant_id WHEN $2 THEN $4::numeric ELSE $5::numeric END WHERE edition_id=$1 AND participant_id IN($2,$3)",
      [e.id, m.participant_a_id, m.participant_b_id, elo.ratingA, elo.ratingB],
    );
  if (m.next_match_id)
    await c.query(
      `UPDATE matches SET ${m.next_match_slot === 1 ? "participant_a_id" : "participant_b_id"}=$2,updated_at=$3 WHERE id=$1 AND edition_id=$4`,
      [m.next_match_id, m.provisional_winner_id, now, e.id],
    );
  if (active)
    await c.query(
      "UPDATE race_attempts SET status=$2,ended_at=$3,termination_reason=$4 WHERE id=$1",
      [active.id, physical ? "completed" : "abandoned", now, reason],
    );
  await c.query(
    "UPDATE matches SET status='settled',updated_at=$2 WHERE id=$1",
    [m.id, now],
  );
  r.leaderboard_after = { schemaVersion: 1, ranking: await ranking(c, e.id) };
  r.processed_count = bets.length;
  await c.query(
    "UPDATE settlement_revisions SET leaderboard_after=$2 WHERE id=$1",
    [r.id, r.leaderboard_after],
  );
  await c.query(
    "UPDATE broadcast_state SET scene='victory',match_id=$2,attempt_id=$3,settlement_revision_id=$4,scene_version=scene_version+1,scene_started_at=$5,updated_at=$5 WHERE edition_id=$1",
    [e.id, m.id, m.provisional_attempt_id, r.id, now],
  );
  return { matchId: m.id, revision: resultDTO(m, r) ?? reject() };
}
