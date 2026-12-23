import {
  AdminParticipantDetail,
  BetDTO,
  BetInput,
  DelegatedBetInput,
  FrozenOdds,
  ParticipantSnapshot,
} from "@derby/contracts/tournament";
import { matchEstimates } from "@derby/domain";
import type pg from "pg";
import type { z } from "zod";
import { AuthError } from "../auth/security.js";
import { participantDTO } from "./mappers.js";
import {
  bracket,
  type EditionRow,
  type MatchRow,
  roster,
  sceneVersion,
} from "./persistence.js";
import { statistics } from "./statistics.js";
export type EconomyCommand =
  | {
      type: "match.presented" | "match.betting_opened";
      matchId: number;
      body: { expectedStateVersion: string };
    }
  | {
      type: "match.betting_closed";
      matchId: number;
      body: { expectedState: "betting_open" };
    }
  | { type: "bet.confirmed"; matchId: number; body: z.infer<typeof BetInput> }
  | {
      type: "bet.delegated";
      matchId: number;
      body: z.infer<typeof DelegatedBetInput>;
    };
export function currentMatch(rows: MatchRow[]) {
  return rows
    .filter((m) => !["settled", "locked"].includes(m.status))
    .sort(
      (a, b) =>
        a.round_number - b.round_number ||
        a.execution_order - b.execution_order,
    )[0];
}
export function frozenOdds(m: MatchRow) {
  if (!m.betting_opened_at) return null;
  // Subtract stored decimal probability as an integer at the approved scale.
  const units = BigInt((m.probability_a ?? "").replace(".", ""));
  const other = (10n ** 30n - units).toString().padStart(31, "0");
  return FrozenOdds.parse({
    ratingA: m.rating_a_before,
    ratingB: m.rating_b_before,
    probabilityA: m.probability_a,
    probabilityB: `${other.slice(0, -30)}.${other.slice(-30)}`,
    multiplierACents: m.multiplier_a_cents,
    multiplierBCents: m.multiplier_b_cents,
    profileA: m.profile_a_snapshot,
    profileB: m.profile_b_snapshot,
  });
}
function reject(code: string): never {
  throw new AuthError(409, code);
}
export async function applyEconomy(
  c: pg.PoolClient,
  e: EditionRow,
  command: EconomyCommand,
  actor: number,
  self: number | null,
  key: string,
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
    reject("INVALID_MATCH_STATE");
  if (command.type === "match.presented") {
    if (m.status !== "scheduled") reject("INVALID_MATCH_STATE");
    await c.query(
      "UPDATE matches SET status='presented',updated_at=now() WHERE id=$1",
      [m.id],
    );
  } else if (command.type === "match.betting_opened") {
    if (m.status !== "presented" || m.betting_opened_at)
      reject("INVALID_MATCH_STATE");
    const people = await roster(c, e.id, true),
      a = people.find((p) => p.participant_id === m.participant_a_id),
      b = people.find((p) => p.participant_id === m.participant_b_id);
    if (!a?.can_race || !b?.can_race || !a.current_rating || !b.current_rating)
      reject("INVALID_MATCH_STATE");
    const odds = matchEstimates(a.current_rating, b.current_rating);
    await c.query(
      "UPDATE matches SET status='locked',updated_at=now() WHERE edition_id=$1 AND status='settled'",
      [e.id],
    );
    await c.query(
      "UPDATE matches SET status='betting_open',rating_a_before=$2,rating_b_before=$3,probability_a=$4,multiplier_a_cents=$5,multiplier_b_cents=$6,profile_a_snapshot=$7,profile_b_snapshot=$8,betting_opened_at=clock_timestamp(),updated_at=now() WHERE id=$1",
      [
        m.id,
        a.current_rating,
        b.current_rating,
        odds.probabilityA,
        odds.multiplierACents,
        odds.multiplierBCents,
        participantDTO(a),
        participantDTO(b),
      ],
    );
  } else if (command.type === "match.betting_closed") {
    if (
      command.body.expectedState !== "betting_open" ||
      m.status !== "betting_open"
    )
      reject("BETTING_CLOSED");
    await c.query(
      "UPDATE matches SET status='betting_closed',betting_closed_at=clock_timestamp(),updated_at=now() WHERE id=$1",
      [m.id],
    );
  } else {
    if (m.status !== "betting_open") reject("BETTING_CLOSED");
    const body =
      command.type === "bet.delegated"
        ? DelegatedBetInput.parse(command.body)
        : BetInput.parse(command.body);
    const owner =
      command.type === "bet.delegated" ? command.body.ownerId : self;
    const p = (await roster(c, e.id, true)).find(
      (p) => p.participant_id === owner,
    );
    if (!p?.can_bet) reject("BETTOR_INELIGIBLE");
    const selected = body.selectedParticipantId;
    if (
      ![m.participant_a_id, m.participant_b_id].includes(selected) ||
      ([m.participant_a_id, m.participant_b_id].includes(p.participant_id) &&
        selected !== p.participant_id)
    )
      reject("INVALID_SELECTION");
    if (
      (
        await c.query(
          "SELECT 1 FROM bets WHERE edition_id=$1 AND match_id=$2 AND owner_id=$3",
          [e.id, m.id, owner],
        )
      ).rowCount
    )
      reject("BET_ALREADY_CONFIRMED");
    if (
      body.powerFactor !== 1 &&
      (
        await c.query(
          "SELECT 1 FROM bets WHERE edition_id=$1 AND owner_id=$2 AND power_factor=$3 AND status<>'voided'",
          [e.id, owner, body.powerFactor],
        )
      ).rowCount
    )
      reject("POWER_UNAVAILABLE");
    const wallet = (
      await c.query<{ available_balance: string; committed_balance: string }>(
        "SELECT available_balance,committed_balance FROM wallets WHERE edition_id=$1 AND participant_id=$2 FOR UPDATE",
        [e.id, owner],
      )
    ).rows[0];
    const amount = BigInt(body.amount);
    if (!wallet || amount > BigInt(wallet.available_balance))
      reject("INSUFFICIENT_BALANCE");
    const bet = (
      await c.query<{ id: number }>(
        "INSERT INTO bets(edition_id,match_id,owner_id,selected_participant_id,actor_account_id,origin,delegated_consent,amount,power_factor) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id",
        [
          e.id,
          m.id,
          owner,
          selected,
          actor,
          command.type === "bet.delegated" ? "delegated" : "self",
          command.type === "bet.delegated",
          body.amount,
          body.powerFactor,
        ],
      )
    ).rows[0];
    if (!bet) throw new Error("Missing bet");
    await c.query(
      "UPDATE wallets SET available_balance=$3,committed_balance=$4,updated_at=now() WHERE edition_id=$1 AND participant_id=$2",
      [
        e.id,
        owner,
        (BigInt(wallet.available_balance) - amount).toString(),
        (BigInt(wallet.committed_balance) + amount).toString(),
      ],
    );
    await c.query(
      "INSERT INTO wallet_transactions(edition_id,participant_id,kind,available_delta,committed_delta,match_id,bet_id,operation_id) VALUES($1,$2,'bet_reserved',$3,$4,$5,$6,$7)",
      [e.id, owner, (-amount).toString(), body.amount, m.id, bet.id, key],
    );
    return {
      matchId: m.id,
      bet: BetDTO.parse({
        id: bet.id,
        matchId: m.id,
        ownerId: owner,
        selectedParticipantId: selected,
        amount: body.amount,
        multiplierCents:
          selected === m.participant_a_id
            ? m.multiplier_a_cents
            : m.multiplier_b_cents,
        powerFactor: body.powerFactor,
        status: "confirmed",
        payout: null,
        revisionId: null,
      }),
    };
  }
  return { matchId: m.id };
}
export async function privateParticipant(
  c: pg.PoolClient,
  e: EditionRow,
  owner: number,
  admin = false,
) {
  const p = (await roster(c, e.id)).find((p) => p.participant_id === owner);
  if (!p) throw new AuthError(404, "RESOURCE_NOT_FOUND");
  const wallet = (
    await c.query<{ available_balance: string; committed_balance: string }>(
      "SELECT available_balance,committed_balance FROM wallets WHERE edition_id=$1 AND participant_id=$2",
      [e.id, owner],
    )
  ).rows[0];
  const history = await privateBets(c, e.id, owner);
  const current = currentMatch(await bracket(c, e.id));
  const ledger = (
    await c.query(
      // Edition writes serialize before allocating ledger IDs. Accumulate the
      // complete wallet history in that order, independently of display order.
      "SELECT id,kind,available_delta,committed_delta,(sum(available_delta) OVER (ORDER BY id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW))::text available_after,match_id,bet_id,settlement_revision_id,operation_id,created_at FROM wallet_transactions WHERE edition_id=$1 AND participant_id=$2 ORDER BY id DESC",
      [e.id, owner],
    )
  ).rows;
  const identity = participantDTO(p);
  if (
    p.can_race &&
    (
      await c.query(
        "SELECT 1 FROM settlement_revisions r JOIN matches m ON m.id=r.match_id WHERE r.edition_id=$1 AND r.is_effective AND r.kind IN ('physical','forfeit') AND r.winner_id<>$2 AND $2 IN(m.participant_a_id,m.participant_b_id) LIMIT 1",
        [e.id, owner],
      )
    ).rowCount
  )
    identity.sportingStatus = "eliminated";
  const snapshot = ParticipantSnapshot.parse({
    editionId: e.id,
    stateVersion: e.state_version,
    sceneVersion: await sceneVersion(c, e.id),
    serverTime: new Date().toISOString(),
    identity,
    wallet:
      p.can_bet && wallet
        ? {
            available: wallet.available_balance,
            committed: wallet.committed_balance,
            wealth: (
              BigInt(wallet.available_balance) +
              BigInt(wallet.committed_balance)
            ).toString(),
          }
        : null,
    powers: p.can_bet
      ? [2, 3].map((factor) => {
          const use = history.find(
            (b) => b.powerFactor === factor && b.status !== "voided",
          );
          return {
            factor,
            status: !use
              ? "available"
              : use.status === "confirmed"
                ? "reserved"
                : "consumed",
          };
        })
      : [],
    currentBet: history.find((b) => b.matchId === current?.id) ?? null,
    betHistory: history,
    walletTransactions: ledger.map((t) => ({
      id: t.id,
      kind: t.kind,
      availableDelta: t.available_delta,
      committedDelta: t.committed_delta,
      availableAfter: t.available_after,
      matchId: t.match_id,
      betId: t.bet_id,
      revisionId: t.settlement_revision_id,
      operationId: t.operation_id,
      timestamp: t.created_at.toISOString(),
    })),
    personalStatistics: {
      ...((await statistics(c, e)).leaderboard.find(
        (r) => r.participantId === owner,
      )?.statistics ?? {
        won: 0,
        lost: 0,
        accuracy: null,
        currentStreak: 0,
        maxStreak: 0,
        settledStake: "0",
        netProfit: "0",
        roi: null,
        largestRise: 0,
        largestRecovery: 0,
      }),
      confirmed: history.filter((b) => b.status === "confirmed").length,
      won: history.filter((b) => b.status === "won").length,
      lost: history.filter((b) => b.status === "lost").length,
    },
  });
  if (!admin) return snapshot;
  const account = (
    await c.query(
      "SELECT id,role,disabled_at FROM accounts WHERE participant_id=$1",
      [owner],
    )
  ).rows[0];
  return AdminParticipantDetail.parse({
    ...snapshot,
    account: account
      ? { id: account.id, role: account.role, disabled: !!account.disabled_at }
      : null,
  });
}
export async function privateBets(
  c: pg.PoolClient,
  id: number,
  owner?: number,
  match?: number,
) {
  const rows = (
    await c.query(
      "SELECT b.id,b.match_id,b.owner_id,b.selected_participant_id,b.amount,b.power_factor,b.status,b.settlement_revision_id,(SELECT t.available_delta FROM wallet_transactions t WHERE t.bet_id=b.id AND t.settlement_revision_id=b.settlement_revision_id) payout,CASE WHEN b.selected_participant_id=m.participant_a_id THEN m.multiplier_a_cents ELSE m.multiplier_b_cents END multiplier_cents FROM bets b JOIN matches m ON m.id=b.match_id WHERE b.edition_id=$1 AND ($2::int IS NULL OR b.owner_id=$2) AND ($3::int IS NULL OR b.match_id=$3) ORDER BY b.id DESC",
      [id, owner ?? null, match ?? null],
    )
  ).rows;
  return rows.map((b) =>
    BetDTO.parse({
      id: b.id,
      matchId: b.match_id,
      ownerId: b.owner_id,
      selectedParticipantId: b.selected_participant_id,
      amount: b.amount,
      multiplierCents: b.multiplier_cents,
      powerFactor: b.power_factor,
      status: b.status,
      payout: b.payout ?? null,
      revisionId: b.settlement_revision_id,
    }),
  );
}
