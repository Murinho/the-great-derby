import {
  photoDTO,
  withoutLegacyDrawings,
} from "../participants/photo-representation.js";
import type { SessionDTO } from "@derby/contracts/auth";
import type pg from "pg";
import { tokenDigest } from "../auth/credentials.js";
import { AuthError } from "../auth/security.js";
export interface EditionRow {
  final_snapshot: unknown | null;
  initial_leaderboard: unknown | null;
  id: number;
  year: number;
  title: string;
  status: "draft" | "prepared" | "in_progress" | "completed";
  state_version: string;
  bracket_confirmed_at: Date | null;
  paused_at: Date | null;
  started_at: Date | null;
  rules_version: string;
  initial_coins: number;
  elo_k: number;
  elo_scale: number;
  race_duration_seconds: number;
  countdown_seconds: number;
}
export interface RosterRow {
  participant_id: number;
  display_name: string;
  nickname: string | null;
  photo_key?: string | null;
  can_race: boolean;
  can_bet: boolean;
  initial_rating: string | null;
  current_rating: string | null;
  rating_source:
    | "new_default"
    | "historical_manual"
    | "carried_forward"
    | "custom"
    | null;
  rating_source_edition_id: number | null;
}
export interface MatchRow {
  id: number;
  round_number: number;
  bracket_position: number;
  execution_order: number;
  participant_a_id: number | null;
  participant_b_id: number | null;
  next_match_id: number | null;
  next_match_slot: 1 | 2 | null;
  status: import("@derby/contracts/tournament").EditionSnapshot["tournament"]["rounds"][number]["matches"][number]["status"];
  rating_a_before: string | null;
  rating_b_before: string | null;
  probability_a: string | null;
  multiplier_a_cents: string | null;
  multiplier_b_cents: string | null;
  profile_a_snapshot: unknown;
  profile_b_snapshot: unknown;
  betting_opened_at: Date | null;
  betting_closed_at: Date | null;
  provisional_winner_id: number | null;
  provisional_attempt_id: number | null;
  provisional_result_kind: "physical" | "forfeit" | null;
  provisional_finish_ms: number | null;
  provisional_timing_method: string | null;
  latest_revision_number?: number | null;
  attempts?: import("zod").infer<
    typeof import("@derby/contracts/tournament").AttemptDTO
  >[];
  result?:
    | import("zod").infer<
        typeof import("@derby/contracts/tournament").ResultDTO
      >
    | null;
}
export async function edition(c: pg.PoolClient, id: number, lock = false) {
  const row = (
    await c.query<EditionRow>(
      `SELECT * FROM editions WHERE id=$1${lock ? " FOR UPDATE" : ""}`,
      [id],
    )
  ).rows[0];
  if (!row) throw new AuthError(404, "EDITION_NOT_FOUND");
  return row;
}
export async function roster(c: pg.PoolClient, id: number, lock = false) {
  return (
    await c.query<RosterRow>(
      `SELECT ep.*, p.photo_key FROM edition_participants ep JOIN participants p ON p.id=ep.participant_id WHERE edition_id=$1 ORDER BY participant_id${lock ? " FOR UPDATE OF ep" : ""}`,
      [id],
    )
  ).rows;
}
export async function bracket(c: pg.PoolClient, id: number, lock = false) {
  const rows = (
    await c.query<MatchRow>(
      `SELECT * FROM matches WHERE edition_id=$1 ORDER BY id${lock ? " FOR UPDATE" : ""}`,
      [id],
    )
  ).rows;
  const photos = new Map(
    (await roster(c, id)).map((p) => [
      p.participant_id,
      photoDTO(p.participant_id, p.photo_key),
    ]),
  );
  const profile = (value: unknown) => {
    const clean = withoutLegacyDrawings(value);
    if (!clean || typeof clean !== "object" || !("id" in clean)) return clean;
    return { ...clean, photo: photos.get(Number(clean.id)) ?? null };
  };
  return rows.map((m) => ({
    ...m,
    profile_a_snapshot: profile(m.profile_a_snapshot),
    profile_b_snapshot: profile(m.profile_b_snapshot),
  }));
}
export async function sceneVersion(
  c: pg.PoolClient,
  id: number,
): Promise<string> {
  return (
    (
      await c.query<{ scene_version: string }>(
        "SELECT scene_version FROM broadcast_state WHERE edition_id=$1",
        [id],
      )
    ).rows[0]?.scene_version ?? "0"
  );
}
export async function readTransaction<T>(
  pool: pg.Pool,
  work: (c: pg.PoolClient) => Promise<T>,
) {
  const c = await pool.connect();
  try {
    await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const value = await work(c);
    await c.query("COMMIT");
    return value;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}
/** Read authorization shares the snapshot. It neither locks nor mutates accounts,
 * so read-only REPEATABLE READ cannot fail due to concurrent session resets. */
export async function authorizeRead(
  c: pg.PoolClient,
  token: string,
  id?: number,
  admin = false,
): Promise<SessionDTO> {
  const r = (
    await c.query(
      `SELECT s.kind,s.edition_id,s.expires_at,s.revoked_at,s.credential_version,a.id account_id,a.participant_id,a.role,a.disabled_at,a.credential_version account_version FROM sessions s LEFT JOIN accounts a ON a.id=s.account_id WHERE s.token_hash=$1`,
      [tokenDigest(token)],
    )
  ).rows[0];
  if (
    !r ||
    r.revoked_at ||
    (r.kind === "account" &&
      (!r.account_id ||
        r.disabled_at ||
        r.account_version !== r.credential_version))
  )
    throw new AuthError(401, "SESSION_REVOKED");
  if (r.expires_at.getTime() <= Date.now())
    throw new AuthError(401, "SESSION_EXPIRED");
  if (admin && (r.kind !== "account" || r.role !== "admin"))
    throw new AuthError(403, "PERMISSION_DENIED");
  if (r.kind === "family_viewer") {
    if (id !== undefined && r.edition_id !== id)
      throw new AuthError(404, "RESOURCE_NOT_FOUND");
    return {
      kind: "family_viewer",
      editionId: r.edition_id,
      expiresAt: r.expires_at.toISOString(),
      permissions: ["edition.read"],
    };
  }
  if (
    id !== undefined &&
    r.role !== "admin" &&
    !(
      await c.query(
        "SELECT 1 FROM edition_participants WHERE edition_id=$1 AND participant_id=$2",
        [id, r.participant_id],
      )
    ).rowCount
  )
    throw new AuthError(403, "PERMISSION_DENIED");
  return {
    kind: "account",
    accountId: r.account_id,
    participantId: r.participant_id,
    role: r.role,
    expiresAt: r.expires_at.toISOString(),
    permissions:
      r.role === "admin"
        ? ["account.read", "participants.manage"]
        : ["account.read"],
  };
}
export async function invalidateBracket(c: pg.PoolClient, id: number) {
  // Remove self references before removing the draft tree (FKs are RESTRICT).
  await bracket(c, id, true);
  await c.query(
    "UPDATE matches SET next_match_id=NULL,next_match_slot=NULL WHERE edition_id=$1",
    [id],
  );
  await c.query("DELETE FROM matches WHERE edition_id=$1", [id]);
  await c.query(
    "UPDATE editions SET status='draft',bracket_confirmed_at=NULL WHERE id=$1",
    [id],
  );
}
