import { AccessCode, ProfileInput } from "@derby/contracts/auth";
import type pg from "pg";
import {
  accessCodeDigest,
  CredentialHasher,
  generateAccessCode,
  generateStrongCredential,
} from "./credentials.js";
import {
  type AccountRow,
  audit,
  authorizeLocked,
  transaction,
} from "./persistence.js";
import { AuthError, type AuthSettings } from "./security.js";

export async function bootstrapAdmin(
  pool: pg.Pool,
  settings: AuthSettings,
  name: string | null,
) {
  const profile =
    name === null
      ? null
      : ProfileInput.parse({
          defaultDisplayName: name,
          defaultNickname: null,
        });
  const accessCode = generateAccessCode(),
    pin = generateStrongCredential();
  const hash = await new CredentialHasher(settings.pepper).hash(pin);
  await transaction(pool, async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(2026,2)");
    if (
      (await c.query("SELECT 1 FROM accounts WHERE role='admin' LIMIT 1"))
        .rowCount
    )
      throw new Error("Administrator already initialized");
    const participantId = profile
      ? (
          await c.query<{ id: number }>(
            "INSERT INTO participants(default_display_name) VALUES($1) RETURNING id",
            [profile.defaultDisplayName],
          )
        ).rows[0]?.id
      : null;
    const account = (
      await c.query<{ id: number }>(
        "INSERT INTO accounts(participant_id,access_code_digest,pin_hash,role) VALUES($1,$2,$3,'admin') RETURNING id",
        [participantId, accessCodeDigest(accessCode, settings.hmacKey), hash],
      )
    ).rows[0];
    if (!account) throw new Error("Administrator creation failed");
    await audit(c, account.id, "admin.bootstrapped", account.id);
  });
  // Never resolve credentials until COMMIT has completed successfully.
  return { accessCode, pin };
}
export async function revokeFamilySessions(pool: pg.Pool) {
  await pool.query(
    "UPDATE sessions SET revoked_at=now() WHERE kind='family_viewer' AND revoked_at IS NULL",
  );
}

/** Trusted maintenance only; no public role-management endpoint. */
export async function promoteAdmin(
  pool: pg.Pool,
  settings: AuthSettings,
  actorToken: string,
  targetAccountId: number,
  targetAccessCode: string,
) {
  const digest = accessCodeDigest(
    AccessCode.parse(targetAccessCode),
    settings.hmacKey,
  );
  const pin = generateStrongCredential();
  const hash = await new CredentialHasher(settings.pepper).hash(pin);
  await transaction(pool, async (c) => {
    const { account: actor } = await authorizeLocked(
      c,
      actorToken,
      [targetAccountId],
      true,
    );
    const target = (
      await c.query<AccountRow>("SELECT * FROM accounts WHERE id=$1", [
        targetAccountId,
      ])
    ).rows[0];
    if (!target?.access_code_digest.equals(digest))
      throw new AuthError(404, "RESOURCE_NOT_FOUND");
    // A retry must never rotate a credential for an already-promoted account.
    if (target.role !== "player" || target.disabled_at)
      throw new AuthError(409, "ACCOUNT_NOT_PROMOTABLE");
    await c.query(
      "UPDATE accounts SET role='admin',pin_hash=$2,credential_version=credential_version+1,failed_login_attempts=0,locked_until=NULL,updated_at=now() WHERE id=$1",
      [targetAccountId, hash],
    );
    await c.query(
      "UPDATE sessions SET revoked_at=now() WHERE account_id=$1 AND revoked_at IS NULL",
      [targetAccountId],
    );
    await audit(
      c,
      actor?.id ?? null,
      "account.promoted_to_admin",
      targetAccountId,
    );
  });
  // The participant, enrollments and all competitive data remain untouched.
  // Do not deliver the credential before the transaction's COMMIT succeeds.
  return { accessCode: targetAccessCode, pin };
}
