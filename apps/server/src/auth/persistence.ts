import {
  AccountDTO,
  Character,
  DEFAULT_CHARACTER,
  ParticipantDTO,
  type SessionDTO,
} from "@derby/contracts/auth";
import type pg from "pg";
import { tokenDigest } from "./credentials.js";
import { AuthError } from "./security.js";
export interface AccountRow {
  id: number;
  participant_id: number | null;
  access_code_digest: Buffer;
  pin_hash: string;
  role: "player" | "admin";
  credential_version: number;
  failed_login_attempts: number;
  locked_until: Date | null;
  disabled_at: Date | null;
}
export interface SessionRow {
  id: number;
  account_id: number | null;
  edition_id: number | null;
  kind: "account" | "family_viewer";
  credential_version: number | null;
  expires_at: Date;
  revoked_at: Date | null;
}
export async function transaction<T>(
  pool: pg.Pool,
  work: (c: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    const result = await work(c);
    await c.query("COMMIT");
    return result;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}
export function accountDTO(a: AccountRow) {
  return AccountDTO.parse({
    id: a.id,
    participantId: a.participant_id,
    role: a.role,
    disabledAt: a.disabled_at?.toISOString() ?? null,
  });
}
export async function directory(c: pg.PoolClient, digest?: Buffer) {
  const result = await c.query(
    `SELECT p.id,p.default_display_name,p.default_nickname,p.default_character,a.id AS account_id,a.role,a.disabled_at FROM participants p LEFT JOIN accounts a ON a.participant_id=p.id ${digest ? "WHERE a.access_code_digest=$1" : ""} ORDER BY p.id`,
    digest ? [digest] : [],
  );
  return result.rows.map((p) =>
    ParticipantDTO.parse({
      id: p.id,
      defaultDisplayName: p.default_display_name,
      defaultNickname: p.default_nickname,
      defaultCharacter: Character.safeParse(p.default_character).success
        ? p.default_character
        : DEFAULT_CHARACTER,
      account: p.account_id
        ? {
            id: p.account_id,
            participantId: p.id,
            role: p.role,
            disabledAt: p.disabled_at?.toISOString() ?? null,
          }
        : null,
    }),
  );
}
export async function findSession(
  c: pg.PoolClient,
  token: string,
): Promise<SessionRow> {
  const s = (
    await c.query<SessionRow>("SELECT * FROM sessions WHERE token_hash=$1", [
      tokenDigest(token),
    ])
  ).rows[0];
  if (!s) throw new AuthError(401, "SESSION_REVOKED");
  return s;
}
// Caller takes Edition first for future competitive commands, then accounts in ID order.
export async function authorizeLocked(
  c: pg.PoolClient,
  token: string,
  targetIds: number[] = [],
  admin = false,
): Promise<{
  session: SessionRow;
  account: AccountRow | null;
  dto: SessionDTO;
}> {
  const hint = await findSession(c, token);
  const ids = [
    ...new Set([...targetIds, ...(hint.account_id ? [hint.account_id] : [])]),
  ].sort((a, b) => a - b);
  const locked = ids.length
    ? (
        await c.query<AccountRow>(
          "SELECT * FROM accounts WHERE id=ANY($1::int[]) ORDER BY id FOR UPDATE",
          [ids],
        )
      ).rows
    : [];
  const session = (
    await c.query<SessionRow>("SELECT * FROM sessions WHERE id=$1 FOR UPDATE", [
      hint.id,
    ])
  ).rows[0];
  if (!session || session.revoked_at)
    throw new AuthError(401, "SESSION_REVOKED");
  if (session.expires_at.getTime() <= Date.now())
    throw new AuthError(401, "SESSION_EXPIRED");
  const account = locked.find((a) => a.id === session.account_id) ?? null;
  let dto: SessionDTO;
  if (session.kind === "account") {
    if (
      !account ||
      account.disabled_at ||
      account.credential_version !== session.credential_version
    )
      throw new AuthError(401, "SESSION_REVOKED");
    dto = {
      kind: "account",
      accountId: account.id,
      participantId: account.participant_id,
      role: account.role,
      expiresAt: session.expires_at.toISOString(),
      permissions:
        account.role === "admin"
          ? ["account.read", "participants.manage"]
          : ["account.read"],
    };
  } else {
    if (
      !(
        await c.query("SELECT id FROM editions WHERE id=$1", [
          session.edition_id,
        ])
      ).rowCount
    )
      throw new AuthError(401, "SESSION_REVOKED");
    dto = {
      kind: "family_viewer",
      editionId: session.edition_id as number,
      expiresAt: session.expires_at.toISOString(),
      permissions: ["edition.read"],
    };
  }
  if (admin && (dto.kind !== "account" || dto.role !== "admin"))
    throw new AuthError(403, "PERMISSION_DENIED");
  return { session, account, dto };
}
export async function audit(
  c: pg.PoolClient,
  actor: number | null,
  action: string,
  target: number,
  type = "account",
) {
  await c.query(
    "INSERT INTO audit_logs(actor_account_id,action,target_type,target_id) VALUES($1,$2,$3,$4)",
    [actor, action, type, target],
  );
}

/** Caller must already hold its Edition row lock. This helper never locks Edition.
 * Revalidate within the same command transaction; never reuse an earlier HTTP guard.
 */
export async function authorizeInEditionLocked(
  c: pg.PoolClient,
  token: string,
  editionId: number,
  access: "read" | "participant" | "admin",
) {
  const authorized = await authorizeLocked(c, token, [], access === "admin");
  const { dto } = authorized;
  if (dto.kind === "family_viewer") {
    if (dto.editionId !== editionId)
      throw new AuthError(404, "RESOURCE_NOT_FOUND");
    if (access !== "read") throw new AuthError(403, "PERMISSION_DENIED");
  } else if (access === "participant" || dto.role !== "admin") {
    if (
      dto.participantId === null ||
      !(
        await c.query(
          "SELECT 1 FROM edition_participants WHERE edition_id=$1 AND participant_id=$2",
          [editionId, dto.participantId],
        )
      ).rowCount
    )
      throw new AuthError(403, "PERMISSION_DENIED");
  }
  return authorized;
}
