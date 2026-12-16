import { DEFAULT_CHARACTER, ProfileInput } from "@derby/contracts/auth";
import type pg from "pg";
import {
  accessCodeDigest,
  CredentialHasher,
  generateAccessCode,
  generateStrongCredential,
} from "./credentials.js";
import { audit, transaction } from "./persistence.js";
import type { AuthSettings } from "./security.js";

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
          defaultCharacter: DEFAULT_CHARACTER,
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
            "INSERT INTO participants(default_display_name,default_character) VALUES($1,$2) RETURNING id",
            [profile.defaultDisplayName, profile.defaultCharacter],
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
