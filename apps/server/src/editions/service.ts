import { withoutLegacyDrawings } from "../participants/photo-representation.js";
import { createHash, randomInt } from "node:crypto";
import {
  ELO_DEFAULT,
  ELO_K,
  ELO_RULES_VERSION,
  ELO_SCALE,
} from "@derby/contracts";
import {
  type AddRosterInput,
  AdminSnapshot,
  type BroadcastInput,
  CommandReceipt,
  type CommandType,
  type CreateEditionInput,
  type EditionPatch,
  type EditionProfilePatch,
  EditionSnapshot,
  FinalSnapshot,
  InitialRating,
  OperationDTO,
  type OrderInput,
  type RosterPatch,
  type StateChanged,
  type VersionInput,
} from "@derby/contracts/tournament";
import { drawBracket } from "@derby/domain";
import type pg from "pg";
import type { z } from "zod";
import {
  authorizeInEditionLocked,
  authorizeLocked,
  transaction,
} from "../auth/persistence.js";
import { AuthError } from "../auth/security.js";
import { updateParticipantProfile } from "../participants/profile.js";
import {
  applyBroadcast,
  broadcastDTO,
  broadcastRow,
  initializeBroadcast,
  reconcileBroadcast,
} from "./broadcast.js";
import {
  applyEconomy,
  currentMatch,
  type EconomyCommand,
  privateBets,
  privateParticipant,
} from "./economy.js";
import { requireEloModel, validateCurrentRatings } from "./elo-policy.js";
import { logicalExport } from "./export.js";
import { reconcile } from "./integrity.js";
import {
  editionDTO,
  participantDTO,
  rosterDTO,
  tournamentDTO,
  validBracket,
} from "./mappers.js";
import {
  authorizeRead,
  bracket,
  type EditionRow,
  edition,
  invalidateBracket,
  type RosterRow,
  readTransaction,
  roster,
  sceneVersion,
} from "./persistence.js";
import {
  applyRace,
  ranking as currentRanking,
  provisionalReason,
  type RaceCommand,
  raceProjections,
} from "./race.js";
import {
  applyRecovery,
  pausedForfeit,
  type RecoveryCommand,
} from "./recovery.js";
import { statistics } from "./statistics.js";
export type EditionCommand =
  | { type: "broadcast.changed"; body: BroadcastInput }
  | RecoveryCommand
  | RaceCommand
  | EconomyCommand
  | { type: "edition.updated"; body: z.infer<typeof EditionPatch> }
  | { type: "roster.added"; body: z.infer<typeof AddRosterInput> }
  | {
      type: "roster.updated";
      participantId: number;
      body: z.infer<typeof RosterPatch>;
    }
  | {
      type: "roster.removed";
      participantId: number;
      body: z.infer<typeof VersionInput>;
    }
  | {
      type: "bracket.generated" | "bracket.confirmed" | "edition.started";
      body: z.infer<typeof VersionInput>;
    }
  | { type: "bracket.ordered"; body: z.infer<typeof OrderInput> }
  | { type: "profile.updated"; body: z.infer<typeof EditionProfilePatch> };
interface RecordRow {
  actor_account_id: number;
  edition_id: number;
  operation_type: CommandType;
  payload_fingerprint: Buffer;
  response_status: 200 | 201;
  response_body: CommandReceipt;
  completed_at: Date | null;
}
/** Canonical JSON over validated inputs: omitted keys stay omitted, arrays retain
 * order, object keys sort recursively. Actor, owner, scope and preconditions count. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object")
    return `{${Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
      .join(",")}}`;
  return JSON.stringify(value);
}
function fingerprint(value: unknown) {
  return createHash("sha256").update(canonical(value)).digest();
}
function fail(code: string): never {
  throw new AuthError(409, code);
}
function draft(e: EditionRow) {
  if (e.status !== "draft" && e.status !== "prepared")
    fail("INVALID_EDITION_STATE");
}
function databaseError(e: unknown): never {
  if (
    e &&
    typeof e === "object" &&
    "code" in e &&
    e.code === "23505" &&
    "constraint" in e
  ) {
    if (e.constraint === "uq_editions_year") fail("EDITION_ALREADY_EXISTS");
    if (e.constraint === "ux_editions_one_running")
      fail("INVALID_EDITION_STATE");
    if (e.constraint === "pk_edition_participants")
      fail("PARTICIPANT_ALREADY_REGISTERED");
  }
  throw e;
}
export class EditionService {
  readonly listeners = new Set<(event: StateChanged) => void>();
  constructor(
    readonly pool: pg.Pool,
    readonly clock: () => Date = () => new Date(),
  ) {}
  publish(event: StateChanged) {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        /* committed data is authoritative even if a stream fails */
      }
    }
  }
  private async reserve(
    c: pg.PoolClient,
    key: string,
    actor: number,
    id: number | null,
    type: CommandType,
    hash: Buffer,
  ) {
    const inserted = await c.query(
      "INSERT INTO idempotency_records(operation_id,actor_account_id,edition_id,operation_type,payload_fingerprint) VALUES($1,$2,$3,$4,$5) ON CONFLICT(operation_id) DO NOTHING RETURNING operation_id",
      [key, actor, id, type, hash],
    );
    if (inserted.rowCount) return null;
    // READ COMMITTED takes a new snapshot after waiting on the unique index. No
    // effects have happened yet, including when another edition won the UUID.
    const row = (
      await c.query<RecordRow>(
        "SELECT * FROM idempotency_records WHERE operation_id=$1",
        [key],
      )
    ).rows[0];
    if (
      !row ||
      row.actor_account_id !== actor ||
      row.operation_type !== type ||
      (id !== null && row.edition_id !== id) ||
      !row.payload_fingerprint.equals(hash)
    )
      fail("IDEMPOTENCY_CONFLICT");
    if (!row.completed_at || !row.response_body)
      throw new Error("Incomplete operation record");
    return {
      status: row.response_status,
      receipt: CommandReceipt.parse(row.response_body),
      replay: true,
    };
  }
  private async complete(
    c: pg.PoolClient,
    key: string,
    actor: number,
    id: number,
    type: CommandType,
    status: 200 | 201,
    participantId?: number,
    extra: Partial<
      Pick<
        CommandReceipt["result"],
        "matchId" | "bet" | "attempt" | "revision" | "recoveryRevision"
      >
    > = {},
  ) {
    if (type !== "broadcast.changed") {
      const state = EditionSnapshot.parse(await this.snapshotRead(c, id));
      await reconcileBroadcast(c, state, type, this.clock());
    }
    const e = (
      await c.query<{ state_version: string }>(
        "UPDATE editions SET state_version=state_version+1,updated_at=now() WHERE id=$1 RETURNING state_version",
        [id],
      )
    ).rows[0];
    if (!e) throw new Error("Missing edition");
    const committedAt = (
      await c.query<{ time: Date }>("SELECT clock_timestamp() time")
    ).rows[0]?.time;
    const receipt = CommandReceipt.parse({
      operationId: key,
      committedAt: committedAt?.toISOString(),
      stateVersion: e.state_version,
      sceneVersion: await sceneVersion(c, id),
      result: {
        editionId: id,
        command: type,
        ...extra,
        ...(participantId ? { participantId } : {}),
      },
    });
    await c.query(
      "UPDATE idempotency_records SET edition_id=$2,response_status=$3,response_body=$4,resulting_version=$5,completed_at=$6 WHERE operation_id=$1",
      [key, id, status, receipt, receipt.stateVersion, committedAt],
    );
    await c.query(
      "INSERT INTO audit_logs(edition_id,actor_account_id,operation_id,action,target_type,target_id) VALUES($1,$2,$3,$4,$5,$6)",
      [
        id,
        actor,
        key,
        type,
        participantId ? "edition_participant" : "edition",
        participantId ?? id,
      ],
    );
    return { status, receipt, replay: false };
  }
  async create(
    token: string,
    key: string,
    body: z.infer<typeof CreateEditionInput>,
  ) {
    await readTransaction(this.pool, (c) =>
      authorizeRead(c, token, undefined, true),
    );
    try {
      const result = await transaction(this.pool, async (c) => {
        const auth = await authorizeLocked(c, token, [], true),
          actor = auth.account?.id;
        if (!actor) throw new AuthError(403, "PERMISSION_DENIED");
        const replay = await this.reserve(
          c,
          key,
          actor,
          null,
          "edition.created",
          fingerprint({
            actor,
            scope: null,
            owner: null,
            type: "edition.created",
            body,
          }),
        );
        if (replay) return replay;
        const e = (
          await c.query<{ id: number }>(
            "INSERT INTO editions(year,title,rules_version,elo_k,elo_scale) VALUES($1,$2,$3,$4,$5) RETURNING id",
            [body.year, body.title, ELO_RULES_VERSION, ELO_K, ELO_SCALE],
          )
        ).rows[0];
        if (!e) throw new Error("Creation failed");
        return this.complete(c, key, actor, e.id, "edition.created", 201);
      });
      if (!result.replay)
        this.publish({
          editionId: result.receipt.result.editionId,
          stateVersion: result.receipt.stateVersion,
          sceneVersion: result.receipt.sceneVersion,
        });
      return result;
    } catch (e) {
      return databaseError(e);
    }
  }
  async command(
    token: string,
    id: number,
    key: string,
    command: EditionCommand,
  ) {
    await readTransaction(this.pool, (c) =>
      authorizeRead(
        c,
        token,
        id,
        command.type !== "profile.updated" && command.type !== "bet.confirmed",
      ),
    );
    try {
      const result = await transaction(this.pool, async (c) => {
        const e = await edition(c, id, true); // First row lock, before account/session.
        const auth = await authorizeInEditionLocked(
          c,
          token,
          id,
          command.type === "profile.updated" || command.type === "bet.confirmed"
            ? "participant"
            : "admin",
        );
        const actor = auth.account?.id;
        if (!actor) throw new AuthError(403, "PERMISSION_DENIED");
        const owner =
          command.type === "profile.updated" || command.type === "bet.confirmed"
            ? auth.account?.participant_id
            : "participantId" in command
              ? command.participantId
              : command.type === "roster.added"
                ? command.body.participantId
                : null;
        const replay = await this.reserve(
          c,
          key,
          actor,
          id,
          command.type,
          fingerprint({ actor, scope: id, owner, command }),
        );
        if (replay) return replay;
        if (
          e.status === "in_progress" &&
          command.type !== "broadcast.changed" &&
          command.type !== "profile.updated"
        )
          requireEloModel(e);
        if (
          "expectedStateVersion" in command.body &&
          BigInt(command.body.expectedStateVersion) !== BigInt(e.state_version)
        )
          fail("STALE_COMMAND");
        if (command.type === "broadcast.changed") {
          const state = EditionSnapshot.parse(await this.snapshotRead(c, id));
          await applyBroadcast(c, state, command.body, this.clock());
          return this.complete(c, key, actor, id, command.type, 200);
        }
        if (
          command.type === "edition.paused" ||
          command.type === "edition.resumed" ||
          command.type === "edition.closed" ||
          command.type === "match.voided" ||
          command.type === "match.rescheduled" ||
          command.type === "settlement.reversed"
        ) {
          const extra = await applyRecovery(
            c,
            e,
            command,
            actor,
            key,
            this.clock(),
          );
          return this.complete(
            c,
            key,
            actor,
            id,
            command.type,
            200,
            undefined,
            extra,
          );
        }
        if (
          command.type === "match.betting_opened" ||
          command.type === "settlement.confirmed"
        )
          await validateCurrentRatings(c, e);
        if (e.paused_at) {
          const recoveryForfeit =
            (command.type === "result.provisional" &&
              command.body.kind === "forfeit") ||
            command.type === "settlement.confirmed";
          const m =
            "matchId" in command
              ? (await bracket(c, id)).find((m) => m.id === command.matchId)
              : null;
          if (
            !recoveryForfeit ||
            !m ||
            !(await pausedForfeit(c, id, m.id)) ||
            (command.type === "settlement.confirmed" &&
              m.provisional_result_kind !== "forfeit")
          )
            fail("EDITION_PAUSED");
        }
        if (
          command.type === "race.started" ||
          command.type === "race.cancelled" ||
          command.type === "race.repeated" ||
          command.type === "result.provisional" ||
          command.type === "settlement.confirmed"
        ) {
          const extra = await applyRace(
            c,
            e,
            command,
            actor,
            key,
            this.clock(),
          );
          return this.complete(
            c,
            key,
            actor,
            id,
            command.type,
            command.type === "race.started" ? 201 : 200,
            undefined,
            extra,
          );
        }

        if (
          command.type === "match.presented" ||
          command.type === "match.betting_opened" ||
          command.type === "match.betting_closed" ||
          command.type === "bet.confirmed" ||
          command.type === "bet.delegated"
        ) {
          const extra = await applyEconomy(
            c,
            e,
            command,
            actor,
            auth.account?.participant_id ?? null,
            key,
          );
          return this.complete(
            c,
            key,
            actor,
            id,
            command.type,
            command.type.startsWith("bet.") ? 201 : 200,
            undefined,
            extra,
          );
        }
        if (
          command.type !== "profile.updated" &&
          command.type !== "bracket.ordered"
        )
          draft(e);
        if (command.type === "edition.updated")
          await c.query("UPDATE editions SET title=$2 WHERE id=$1", [
            id,
            command.body.title,
          ]);
        else if (command.type === "roster.added") {
          const b = command.body;
          await this.validateRating(c, e, b);
          const p = (
            await c.query(
              "SELECT default_display_name,default_nickname FROM participants WHERE id=$1 FOR SHARE",
              [b.participantId],
            )
          ).rows[0];
          if (!p) throw new AuthError(404, "RESOURCE_NOT_FOUND");
          await invalidateBracket(c, id);
          await c.query(
            "INSERT INTO edition_participants(edition_id,participant_id,display_name,nickname,can_race,can_bet,initial_rating,rating_source,rating_source_edition_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)",
            [
              id,
              b.participantId,
              p.default_display_name,
              p.default_nickname,
              b.canRace,
              b.canBet,
              b.initialRating,
              b.ratingSource,
              b.ratingSourceEditionId,
            ],
          );
        } else if (
          command.type === "roster.updated" ||
          command.type === "profile.updated"
        ) {
          if (e.status === "completed") fail("INVALID_EDITION_STATE");
          const pid =
            command.type === "profile.updated"
              ? auth.account?.participant_id
              : command.participantId;
          // Approved profile rule: an admin's cosmetic save before start updates
          // permanent defaults and only this edition, under the same receipt/tx.
          // Lock the shared Participant before locking the edition roster rows.
          if (
            command.type === "roster.updated" &&
            (command.body.displayName !== undefined ||
              command.body.nickname !== undefined)
          ) {
            const current = (await roster(c, id)).find(
              (p) => p.participant_id === pid,
            );
            if (!current) throw new AuthError(404, "RESOURCE_NOT_FOUND");
            const body = command.body;
            await updateParticipantProfile(c, current.participant_id, {
              defaultDisplayName: body.displayName ?? current.display_name,
              defaultNickname:
                body.nickname === undefined ? current.nickname : body.nickname,
            });
          }
          const p = (await roster(c, id, true)).find(
            (p) => p.participant_id === pid,
          );
          if (!p) throw new AuthError(404, "RESOURCE_NOT_FOUND");
          const b = command.body;
          let next = p;
          if (command.type === "roster.updated") {
            const b = command.body;
            next = {
              ...p,
              can_race: b.canRace ?? p.can_race,
              can_bet: b.canBet ?? p.can_bet,
              initial_rating:
                b.initialRating === undefined
                  ? p.initial_rating
                  : b.initialRating,
              rating_source:
                b.ratingSource === undefined ? p.rating_source : b.ratingSource,
              rating_source_edition_id:
                b.ratingSourceEditionId === undefined
                  ? p.rating_source_edition_id
                  : b.ratingSourceEditionId,
            };
            await this.validateRating(c, e, {
              participantId: p.participant_id,
              canRace: next.can_race,
              initialRating: next.initial_rating,
              ratingSource: next.rating_source,
              ratingSourceEditionId: next.rating_source_edition_id,
            });
            if (
              next.can_race !== p.can_race ||
              next.can_bet !== p.can_bet ||
              next.initial_rating !== p.initial_rating ||
              next.rating_source !== p.rating_source ||
              next.rating_source_edition_id !== p.rating_source_edition_id
            )
              await invalidateBracket(c, id);
          }
          await c.query(
            "UPDATE edition_participants SET display_name=$3,nickname=$4,can_race=$5,can_bet=$6,initial_rating=$7,rating_source=$8,rating_source_edition_id=$9,updated_at=now() WHERE edition_id=$1 AND participant_id=$2",
            [
              id,
              pid,
              b.displayName ?? p.display_name,
              b.nickname === undefined ? p.nickname : b.nickname,
              next.can_race,
              next.can_bet,
              next.initial_rating,
              next.rating_source,
              next.rating_source_edition_id,
            ],
          );
        } else if (command.type === "roster.removed") {
          // Prepared is still pre-start, but DELETE explicitly requires draft.
          if (e.status !== "draft") fail("INVALID_EDITION_STATE");
          if (
            !(await roster(c, id, true)).some(
              (p) => p.participant_id === command.participantId,
            )
          )
            throw new AuthError(404, "RESOURCE_NOT_FOUND");
          await invalidateBracket(c, id);
          await c.query(
            "DELETE FROM edition_participants WHERE edition_id=$1 AND participant_id=$2",
            [id, command.participantId],
          );
        } else if (command.type === "bracket.generated") {
          const ids = (await roster(c, id, true))
            .filter((p) => p.can_race)
            .map((p) => p.participant_id);
          if (ids.length < 2 || ids.length > 32768) fail("INVALID_BRACKET");
          const draw = drawBracket(ids, randomInt);
          await invalidateBracket(c, id);
          const map = new Map<number, number>();
          for (const m of draw) {
            const row = (
              await c.query<{ id: number }>(
                "INSERT INTO matches(edition_id,round_number,bracket_position,execution_order,participant_a_id,participant_b_id) VALUES($1,$2,$3,$4,$5,$6) RETURNING id",
                [
                  id,
                  m.roundNumber,
                  m.bracketPosition,
                  m.executionOrder,
                  "participantId" in m.a ? m.a.participantId : null,
                  "participantId" in m.b ? m.b.participantId : null,
                ],
              )
            ).rows[0];
            if (!row) throw new Error("Draw insert failed");
            map.set(m.key, row.id);
          }
          for (const m of draw)
            for (const [i, slot] of [m.a, m.b].entries())
              if ("winnerOf" in slot)
                await c.query(
                  "UPDATE matches SET next_match_id=$2,next_match_slot=$3 WHERE id=$1",
                  [map.get(slot.winnerOf), map.get(m.key), i + 1],
                );
        } else if (
          command.type === "bracket.confirmed" ||
          command.type === "edition.started"
        ) {
          const people = await roster(c, id, true),
            matches = await bracket(c, id, true);
          if (
            !validBracket(
              matches,
              people.filter((p) => p.can_race).map((p) => p.participant_id),
            )
          )
            fail("INVALID_BRACKET");
          if (command.type === "bracket.confirmed")
            await c.query(
              "UPDATE editions SET status='prepared',bracket_confirmed_at=clock_timestamp() WHERE id=$1",
              [id],
            );
          else {
            requireEloModel(e);
            if (e.status !== "prepared" || !e.bracket_confirmed_at)
              fail("BRACKET_NOT_CONFIRMED");
            if (
              e.rules_version !== ELO_RULES_VERSION ||
              e.initial_coins !== 1000 ||
              e.elo_k !== ELO_K ||
              e.elo_scale !== ELO_SCALE ||
              e.race_duration_seconds !== 120 ||
              e.countdown_seconds !== 3
            )
              fail("INVALID_EDITION_STATE");
            for (const p of people) {
              if (
                p.can_race &&
                (!InitialRating.safeParse(p.initial_rating).success ||
                  (p.current_rating !== null &&
                    !InitialRating.safeParse(p.current_rating).success))
              )
                fail("ELO_RATING_OUT_OF_RANGE");
              await this.validateRating(c, e, {
                participantId: p.participant_id,
                canRace: p.can_race,
                initialRating: p.initial_rating,
                ratingSource: p.rating_source,
                ratingSourceEditionId: p.rating_source_edition_id,
              });
            }
            if (
              (
                await c.query(
                  "SELECT 1 FROM wallets WHERE edition_id=$1 UNION ALL SELECT 1 FROM wallet_transactions WHERE edition_id=$1",
                  [id],
                )
              ).rowCount
            )
              fail("RECONCILIATION_FAILED");
            // Unique partial index arbitrates concurrent starts of different editions,
            // including paused editions. No cross-edition row locking or deadlock cycle.
            await c.query(
              "UPDATE editions SET status='in_progress',started_at=clock_timestamp() WHERE id=$1",
              [id],
            );
            await c.query(
              "UPDATE edition_participants SET current_rating=initial_rating,updated_at=now() WHERE edition_id=$1",
              [id],
            );
            for (const p of people.filter((p) => p.can_bet)) {
              await c.query(
                "INSERT INTO wallets(edition_id,participant_id,available_balance,committed_balance,initialized_at) VALUES($1,$2,'1000','0',clock_timestamp())",
                [id, p.participant_id],
              );
              await c.query(
                "INSERT INTO wallet_transactions(edition_id,participant_id,kind,available_delta,committed_delta,operation_id) VALUES($1,$2,'initial_credit','1000','0',$3)",
                [id, p.participant_id, key],
              );
            }
            const initialLeaderboard = {
              schemaVersion: 1,
              rows: people
                .filter((p) => p.can_bet)
                .map((p) => ({
                  participantId: p.participant_id,
                  displayName: p.display_name,
                  wealth: "1000",
                  rank: 1,
                  championshipEligible: false,
                })),
            };
            await c.query(
              "UPDATE editions SET initial_leaderboard=$2 WHERE id=$1",
              [id, initialLeaderboard],
            );
            // Pre-start TV commands legitimately create presentation state.
            // Only pre-existing financial state blocks economic initialization.
            await initializeBroadcast(c, id, this.clock());
          }
        } else if (command.type === "bracket.ordered") {
          if (e.status === "completed") fail("INVALID_EDITION_STATE");
          const b = command.body,
            rows = (await bracket(c, id, true)).filter(
              (m) => m.round_number === b.roundNumber,
            );
          if (
            !rows.length ||
            rows.length !== b.orderedMatchIds.length ||
            new Set(b.orderedMatchIds).size !== rows.length ||
            rows.some((m) => !b.orderedMatchIds.includes(m.id))
          )
            fail("INVALID_BRACKET");
          const betRows = (
            await c.query<{ match_id: number }>(
              "SELECT match_id FROM bets WHERE edition_id=$1 AND match_id=ANY($2::int[]) AND status='confirmed'",
              [id, b.orderedMatchIds],
            )
          ).rows;
          const immutable = rows.filter(
            (m) =>
              m.betting_opened_at ||
              m.status !== "scheduled" ||
              betRows.some((b) => b.match_id === m.id),
          );
          if (
            immutable.some(
              (m) => b.orderedMatchIds.indexOf(m.id) + 1 !== m.execution_order,
            )
          )
            fail("INVALID_MATCH_STATE");
          // Swap through one unused positive order. Immediate unique/check
          // constraints remain valid even for long rounds and cyclic permutations.
          const positions = new Map(rows.map((m) => [m.id, m.execution_order]));
          for (const [index, matchId] of b.orderedMatchIds.entries()) {
            const desired = index + 1,
              previous = positions.get(matchId);
            if (previous === desired) continue;
            const displaced = [...positions].find(
              ([, order]) => order === desired,
            )?.[0];
            if (previous === undefined || displaced === undefined)
              fail("INVALID_BRACKET");
            await c.query("UPDATE matches SET execution_order=$2 WHERE id=$1", [
              matchId,
              rows.length + 1,
            ]);
            await c.query(
              "UPDATE matches SET execution_order=$2,updated_at=now() WHERE id=$1",
              [displaced, previous],
            );
            await c.query(
              "UPDATE matches SET execution_order=$2,updated_at=now() WHERE id=$1",
              [matchId, desired],
            );
            positions.set(displaced, previous);
            positions.set(matchId, desired);
          }
        }
        return this.complete(
          c,
          key,
          actor,
          id,
          command.type,
          command.type === "roster.added" ? 201 : 200,
          typeof owner === "number" ? owner : undefined,
        );
      });
      if (!result.replay)
        this.publish({
          editionId: id,
          stateVersion: result.receipt.stateVersion,
          sceneVersion: result.receipt.sceneVersion,
        });
      return result;
    } catch (e) {
      return databaseError(e);
    }
  }
  private async validateRating(
    c: pg.PoolClient,
    e: EditionRow,
    p: {
      participantId: number;
      canRace: boolean;
      initialRating: string | null;
      ratingSource: RosterRow["rating_source"];
      ratingSourceEditionId: number | null;
    },
  ) {
    if (!p.canRace) {
      if (
        p.initialRating !== null ||
        p.ratingSource !== null ||
        p.ratingSourceEditionId !== null
      )
        throw new AuthError(400, "VALIDATION_ERROR");
      return;
    }
    if (!InitialRating.safeParse(p.initialRating).success || !p.ratingSource)
      throw new AuthError(400, "VALIDATION_ERROR");
    if (p.ratingSource === "new_default" || p.ratingSource === "custom") {
      if (
        p.ratingSourceEditionId !== null ||
        (p.ratingSource === "new_default" &&
          p.initialRating !== `${ELO_DEFAULT}.000000000000`)
      )
        throw new AuthError(400, "VALIDATION_ERROR");
    } else {
      const source = (
        await c.query(
          "SELECT ep.current_rating,e.year,e.status FROM edition_participants ep JOIN editions e ON e.id=ep.edition_id WHERE ep.edition_id=$1 AND ep.participant_id=$2",
          [p.ratingSourceEditionId, p.participantId],
        )
      ).rows[0];
      if (
        !source ||
        source.year >= e.year ||
        source.status !== "completed" ||
        !source.current_rating ||
        (p.ratingSource === "carried_forward" &&
          p.initialRating !== source.current_rating)
      )
        throw new AuthError(400, "VALIDATION_ERROR");
    }
  }
  async list(token: string) {
    return readTransaction(this.pool, async (c) => {
      const s = await authorizeRead(c, token);
      const rows = (
        await c.query<EditionRow>(
          s.kind === "family_viewer"
            ? "SELECT * FROM editions WHERE id=$1 ORDER BY year DESC"
            : s.role === "admin"
              ? "SELECT * FROM editions ORDER BY year DESC"
              : "SELECT e.* FROM editions e JOIN edition_participants ep ON ep.edition_id=e.id WHERE ep.participant_id=$1 ORDER BY e.year DESC",
          s.kind === "family_viewer"
            ? [s.editionId]
            : s.role === "admin"
              ? []
              : [s.participantId],
        )
      ).rows;
      return rows.map(editionDTO);
    });
  }
  async broadcast(token: string, id: number) {
    return readTransaction(this.pool, async (c) => {
      await authorizeRead(c, token, id);
      const state = EditionSnapshot.parse(await this.snapshotRead(c, id));
      return broadcastDTO(state, await broadcastRow(c, id), this.clock());
    });
  }
  async snapshot(token: string, id: number, admin = false) {
    return readTransaction(this.pool, async (c) => {
      await authorizeRead(c, token, id, admin);
      return this.snapshotRead(c, id, admin);
    });
  }
  private async snapshotRead(c: pg.PoolClient, id: number, admin = false) {
    const e = await edition(c, id),
      people = await roster(c, id),
      matches = await bracket(c, id),
      scene = await sceneVersion(c, id);
    await raceProjections(c, matches, this.clock());
    const tournament = tournamentDTO(e, matches);
    const ranking = await currentRanking(c, id);
    const liveStatistics = await statistics(c, e);
    const frozen =
      e.status === "completed"
        ? FinalSnapshot.parse(withoutLegacyDrawings(e.final_snapshot))
        : null;
    const ordered = tournament.rounds.flatMap((r) => r.matches);
    const state = EditionSnapshot.parse({
      editionId: id,
      stateVersion: e.state_version,
      sceneVersion: scene,
      serverTime: this.clock().toISOString(),
      edition: editionDTO(e),
      rules: {
        rulesVersion: e.rules_version,
        initialCoins: e.initial_coins,
        eloK: e.elo_k,
        eloScale: e.elo_scale,
        raceDurationSeconds: e.race_duration_seconds,
        countdownSeconds: e.countdown_seconds,
      },
      participants:
        frozen?.participantProfiles ??
        people.map((p) => {
          const dto = participantDTO(p);
          if (p.participant_id === liveStatistics.championships.raceChampionId)
            dto.sportingStatus = "champion";
          if (
            ordered.some(
              (m) =>
                m.result?.revisionId &&
                m.result.winnerId !== p.participant_id &&
                [m.a, m.b].some(
                  (s) =>
                    s.kind === "participant" &&
                    s.participantId === p.participant_id,
                ),
            )
          )
            dto.sportingStatus = "eliminated";
          return dto;
        }),
      tournament,
      currentMatch:
        ordered.find(
          (m) => !["scheduled", "settled", "locked"].includes(m.status),
        ) ?? null,
      nextMatch: ordered.find((m) => m.status === "scheduled") ?? null,
      ranking:
        frozen?.leaderboard.map(
          ({ statistics: _statistics, delta: _delta, ...r }) => r,
        ) ?? ranking,
      championships: frozen?.championships ?? liveStatistics.championships,
      leaderboard: frozen?.leaderboard ?? liveStatistics.leaderboard,
      runnerStatistics: frozen?.finalRatings ?? liveStatistics.runnerStatistics,
    });
    // Photos remain current presentation data even for completed editions.
    const photos = new Map(
      people.map((p) => [p.participant_id, participantDTO(p).photo]),
    );
    state.participants = state.participants.map((p) => ({
      ...p,
      photo: photos.get(p.id) ?? null,
    }));
    if (!admin) return state;
    const preparing = e.status === "draft" || e.status === "prepared",
      valid = validBracket(
        matches,
        people.filter((p) => p.can_race).map((p) => p.participant_id),
      );
    const raceMatch = state.currentMatch;
    const available = {
      "start-attempt":
        !!raceMatch && ["betting_closed", "repeat"].includes(raceMatch.status),
      "cancel-countdown":
        raceMatch?.status === "attempt_active" &&
        raceMatch.attempt?.phase === "countdown",
      repeat:
        raceMatch?.status === "attempt_active" &&
        raceMatch.attempt?.phase !== "countdown",
      "provisional-result":
        !!raceMatch &&
        ([
          "presented",
          "betting_closed",
          "repeat",
          "provisional",
          "voided_pending_resolution",
        ].includes(raceMatch.status) ||
          (raceMatch.status === "attempt_active" &&
            raceMatch.attempt?.phase !== "countdown")),
      settle: raceMatch?.status === "provisional",
      configure: preparing,
      roster: preparing,
      generate: preparing && people.filter((p) => p.can_race).length >= 2,
      confirm: preparing && valid,
      order: e.status !== "completed" && matches.length > 0,
      start: e.status === "prepared" && valid && !!e.bracket_confirmed_at,
      present:
        e.status === "in_progress" &&
        currentMatch(matches)?.status === "scheduled",
      "open-betting":
        e.status === "in_progress" &&
        currentMatch(matches)?.status === "presented",
      "close-betting":
        e.status === "in_progress" &&
        currentMatch(matches)?.status === "betting_open",
    };
    const latestResult = (
      await c.query(
        "SELECT r.id,m.id match_id,m.status FROM settlement_revisions r JOIN matches m ON m.id=r.match_id WHERE r.edition_id=$1 AND r.is_effective ORDER BY r.id DESC LIMIT 1",
        [id],
      )
    ).rows[0];
    const recoveryForfeit =
      !!raceMatch && (await pausedForfeit(c, id, raceMatch.id));
    const diagnostic =
      e.status === "in_progress" ? await reconcile(c, e) : null;
    const recoveryAvailable = {
      pause: e.status === "in_progress" && !e.paused_at,
      resume:
        e.status === "in_progress" &&
        !!e.paused_at &&
        !matches.some((m) => m.status === "voided_pending_resolution") &&
        !!diagnostic?.ok,
      void:
        e.status === "in_progress" &&
        !!currentMatch(matches)?.participant_a_id &&
        !!currentMatch(matches)?.participant_b_id &&
        currentMatch(matches)?.status !== "voided_pending_resolution",
      reschedule:
        !!e.paused_at && raceMatch?.status === "voided_pending_resolution",
      rollback:
        e.status === "in_progress" && latestResult?.status === "settled",
      close:
        e.status === "in_progress" &&
        !!state.championships.raceChampionId &&
        matches.every((m) => ["settled", "locked"].includes(m.status)) &&
        !!diagnostic?.ok &&
        !(
          await c.query(
            "SELECT 1 FROM wallets WHERE edition_id=$1 AND committed_balance<>0",
            [id],
          )
        ).rowCount,
    };
    const activeBets = (
      await privateBets(c, id, undefined, state.currentMatch?.id ?? 0)
    ).filter((b) => b.status === "confirmed");
    return AdminSnapshot.parse({
      publicState: state,
      config: state.rules,
      roster: people.map((p) => ({
        ...rosterDTO(p),
        sportingStatus:
          state.participants.find((s) => s.id === p.participant_id)
            ?.sportingStatus ?? "spectator",
      })),
      allowedActions: Object.entries({
        ...available,
        ...recoveryAvailable,
      }).map(([command, enabled]) => {
        const exception =
          command in recoveryAvailable ||
          (recoveryForfeit &&
            (command === "provisional-result" ||
              (command === "settle" && raceMatch?.result?.kind === "forfeit")));
        const allowed = enabled && (!e.paused_at || exception);
        return {
          command,
          allowed,
          reason: allowed
            ? null
            : command === "resume" &&
                raceMatch?.status === "voided_pending_resolution"
              ? "Reprograma o resuelve el retiro antes de reanudar"
              : e.paused_at && !exception
                ? "Edición pausada"
                : "No disponible en el estado actual",
        };
      }),
      activeAttempt:
        state.currentMatch?.attempt?.status === "active"
          ? state.currentMatch.attempt
          : null,
      provisionalResult:
        state.currentMatch?.status === "provisional" &&
        state.currentMatch.result
          ? {
              ...state.currentMatch.result,
              reason: await provisionalReason(c, id, state.currentMatch.id),
            }
          : null,
      bettingCount: activeBets.length,
      activeBets,
      rollbackEligibility: {
        targetRevisionId: latestResult?.id ?? null,
        allowed: recoveryAvailable.rollback,
        reason: recoveryAvailable.rollback
          ? "Último resultado reversible"
          : latestResult
            ? "Resultado bloqueado por apertura, anulación, resolución posterior o cierre"
            : "No hay resultados",
      },
      recentSettlements: ordered.flatMap((m) =>
        m.result?.revisionId ? [m.result] : [],
      ),
      broadcastControl: {
        scene:
          (
            await c.query(
              "SELECT scene FROM broadcast_state WHERE edition_id=$1",
              [id],
            )
          ).rows[0]?.scene ?? null,
        sceneVersion: scene,
      },
    });
  }
  async operation(token: string, key: string) {
    return readTransaction(this.pool, async (c) => {
      const s = await authorizeRead(c, token);
      const r = (
        await c.query<RecordRow>(
          "SELECT * FROM idempotency_records WHERE operation_id=$1",
          [key],
        )
      ).rows[0];
      if (
        s.kind !== "account" ||
        !r ||
        r.actor_account_id !== s.accountId ||
        !r.completed_at
      )
        throw new AuthError(404, "OPERATION_NOT_FOUND");
      try {
        const current = await authorizeRead(
          c,
          token,
          r.edition_id,
          r.operation_type !== "profile.updated" &&
            r.operation_type !== "bet.confirmed",
        );
        if (
          (r.operation_type === "profile.updated" ||
            r.operation_type === "bet.confirmed") &&
          (current.kind !== "account" ||
            current.participantId !==
              (r.operation_type === "bet.confirmed"
                ? r.response_body.result.bet?.ownerId
                : r.response_body.result.participantId) ||
            !(
              await c.query(
                "SELECT 1 FROM edition_participants WHERE edition_id=$1 AND participant_id=$2",
                [r.edition_id, current.participantId],
              )
            ).rowCount)
        )
          throw new AuthError(404, "OPERATION_NOT_FOUND");
      } catch (e) {
        if (e instanceof AuthError && e.status !== 401)
          throw new AuthError(404, "OPERATION_NOT_FOUND");
        throw e;
      }
      return OperationDTO.parse({
        originalHttpStatus: r.response_status,
        operationType: r.operation_type,
        receipt: r.response_body,
      });
    });
  }
  async participant(token: string, id: number, target?: number) {
    return readTransaction(this.pool, async (c) => {
      const session = await authorizeRead(c, token, id, target !== undefined);
      const owner =
        target ?? (session.kind === "account" ? session.participantId : null);
      if (!owner || session.kind !== "account")
        throw new AuthError(403, "PERMISSION_DENIED");
      return privateParticipant(
        c,
        await edition(c, id),
        owner,
        target !== undefined,
      );
    });
  }
  async export(token: string, id: number) {
    return readTransaction(this.pool, async (c) => {
      await authorizeRead(c, token, id, true);
      return logicalExport(c, await edition(c, id), this.clock());
    });
  }
  async reconciliation(token: string, id: number) {
    return readTransaction(this.pool, async (c) => {
      await authorizeRead(c, token, id, true);
      return reconcile(c, await edition(c, id));
    });
  }
  async streamState(token: string, id: number) {
    return readTransaction(this.pool, async (c) => {
      await authorizeRead(c, token, id);
      const e = await edition(c, id);
      return {
        editionId: id,
        stateVersion: e.state_version,
        sceneVersion: await sceneVersion(c, id),
        serverTime: this.clock().toISOString(),
      };
    });
  }
}
