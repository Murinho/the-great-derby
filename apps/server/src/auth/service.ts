import { randomBytes } from "node:crypto";
import {
  AdminCredential,
  type CreateParticipantInput,
  PlayerPin,
  type ProfilePatch,
  type ResetCredentialsInput,
  type SessionDTO,
} from "@derby/contracts/auth";
import type pg from "pg";
import type { z } from "zod";
import {
  accessCodeDigest,
  CredentialHasher,
  generateSessionToken,
  tokenDigest,
} from "./credentials.js";
import {
  type AccountRow,
  accountDTO,
  audit,
  authorizeLocked,
  directory,
  transaction,
} from "./persistence.js";
import {
  AuthError,
  type AuthSettings,
  backoff,
  IdentityLimiter,
  WindowLimiter,
} from "./security.js";
export class AuthService {
  readonly hasher: CredentialHasher;
  private dummy = "";
  private familyHash = "";
  private readonly ip = new WindowLimiter(120, 300_000);
  private readonly unknown = new IdentityLimiter();
  private readonly family = new IdentityLimiter();
  constructor(
    readonly pool: pg.Pool,
    readonly settings: AuthSettings,
    hasher = new CredentialHasher(settings.pepper),
  ) {
    this.hasher = hasher;
  }
  async initialize() {
    this.dummy = await this.hasher.hash(randomBytes(24).toString("base64url"));
    this.familyHash = await this.hasher.hash(this.settings.familyKey);
  }
  digest(code: string) {
    return accessCodeDigest(code, this.settings.hmacKey);
  }
  async session(token: string) {
    return transaction(
      this.pool,
      async (c) => (await authorizeLocked(c, token)).dto,
    );
  }
  async login(code: string, pin: string, ip: string) {
    this.ip.take(ip);
    const digest = this.digest(code),
      key = digest.toString("hex");
    const hint = (
      await this.pool.query<AccountRow>(
        "SELECT * FROM accounts WHERE access_code_digest=$1",
        [digest],
      )
    ).rows[0];
    // All identities perform one hash verification, including locked and disabled accounts.
    const valid = await this.hasher.verify(pin, hint?.pin_hash ?? this.dummy);
    if (!hint) {
      this.unknown.check(key);
      this.unknown.fail(key);
      throw new AuthError(401, "INVALID_CREDENTIALS");
    }
    const result = await transaction(this.pool, async (c) => {
      const a = (
        await c.query<AccountRow>(
          "SELECT * FROM accounts WHERE id=$1 FOR UPDATE",
          [hint.id],
        )
      ).rows[0];
      if (!a) return { error: new AuthError(401, "INVALID_CREDENTIALS") };
      if (a.locked_until && a.locked_until.getTime() > Date.now())
        return {
          error: new AuthError(
            429,
            "RATE_LIMITED",
            Math.ceil((a.locked_until.getTime() - Date.now()) / 1000),
          ),
        };
      if (
        !valid ||
        a.disabled_at ||
        a.credential_version !== hint.credential_version ||
        !a.access_code_digest.equals(digest) ||
        !(a.role === "player" ? PlayerPin : AdminCredential).safeParse(pin)
          .success
      ) {
        const failures = a.failed_login_attempts + 1,
          seconds = backoff(failures);
        await c.query(
          "UPDATE accounts SET failed_login_attempts=$2,locked_until=$3,updated_at=now() WHERE id=$1",
          [
            a.id,
            failures,
            seconds ? new Date(Date.now() + seconds * 1000) : null,
          ],
        );
        return { error: new AuthError(401, "INVALID_CREDENTIALS") };
      }
      await c.query(
        "UPDATE accounts SET failed_login_attempts=0,locked_until=NULL,updated_at=now() WHERE id=$1",
        [a.id],
      );
      return { value: await this.issue(c, a) };
    });
    if (result.error) throw result.error;
    return result.value as { token: string; dto: SessionDTO };
  }
  private async issue(
    c: pg.PoolClient,
    a: AccountRow | null,
    editionId?: number,
  ) {
    const token = generateSessionToken(),
      expiresAt = new Date(
        Date.now() + (a?.role === "player" ? 7 : 1) * 86400_000,
      );
    await c.query(
      "INSERT INTO sessions(token_hash,account_id,edition_id,kind,credential_version,expires_at) VALUES($1,$2,$3,$4,$5,$6)",
      [
        tokenDigest(token),
        a?.id ?? null,
        editionId ?? null,
        a ? "account" : "family_viewer",
        a?.credential_version ?? null,
        expiresAt,
      ],
    );
    const dto: SessionDTO = a
      ? {
          kind: "account",
          accountId: a.id,
          participantId: a.participant_id,
          role: a.role,
          expiresAt: expiresAt.toISOString(),
          permissions:
            a.role === "admin"
              ? ["account.read", "participants.manage"]
              : ["account.read"],
        }
      : {
          kind: "family_viewer",
          editionId: editionId as number,
          expiresAt: expiresAt.toISOString(),
          permissions: ["edition.read"],
        };
    return { token, dto };
  }
  async familyLogin(editionId: number, key: string, ip: string) {
    this.ip.take(ip);
    this.family.check("family");
    const valid = await this.hasher.verify(key, this.familyHash);
    if (!valid) {
      this.family.fail("family");
      throw new AuthError(401, "INVALID_CREDENTIALS");
    }
    return transaction(this.pool, async (c) => {
      if (
        !(
          await c.query("SELECT id FROM editions WHERE id=$1 FOR KEY SHARE", [
            editionId,
          ])
        ).rowCount
      )
        throw new AuthError(404, "EDITION_NOT_FOUND");
      return this.issue(c, null, editionId);
    });
  }
  async logout(token: string) {
    await transaction(this.pool, async (c) => {
      const { session } = await authorizeLocked(c, token);
      await c.query("UPDATE sessions SET revoked_at=now() WHERE id=$1", [
        session.id,
      ]);
    });
  }
  async list(token: string, code?: string) {
    return transaction(this.pool, async (c) => {
      await authorizeLocked(c, token, [], true);
      const rows = await directory(c, code ? this.digest(code) : undefined);
      if (code && !rows.length) throw new AuthError(404, "RESOURCE_NOT_FOUND");
      return rows;
    });
  }
  async create(token: string, input: z.infer<typeof CreateParticipantInput>) {
    await this.requireAdmin(token);
    const hash = await this.hasher.hash(input.pin);
    return transaction(this.pool, async (c) => {
      const { account } = await authorizeLocked(c, token, [], true);
      const p = (
        await c.query<{ id: number }>(
          "INSERT INTO participants(default_display_name,default_nickname,default_character) VALUES($1,$2,$3) RETURNING id",
          [
            input.defaultDisplayName,
            input.defaultNickname,
            input.defaultCharacter,
          ],
        )
      ).rows[0];
      if (!p) throw new Error("Participant creation failed");
      await c.query(
        "INSERT INTO accounts(participant_id,access_code_digest,pin_hash) VALUES($1,$2,$3)",
        [p.id, this.digest(input.accessCode), hash],
      );
      await audit(
        c,
        account?.id ?? null,
        "participant.created",
        p.id,
        "participant",
      );
      return (await directory(c)).find((v) => v.id === p.id);
    });
  }
  async requireAdmin(token: string) {
    return transaction(this.pool, async (c) => {
      await authorizeLocked(c, token, [], true);
    });
  }
  async profile(
    token: string,
    id: number,
    input: z.infer<typeof ProfilePatch>,
  ) {
    return transaction(this.pool, async (c) => {
      const { account } = await authorizeLocked(c, token, [], true);
      const current = (
        await c.query("SELECT * FROM participants WHERE id=$1 FOR UPDATE", [id])
      ).rows[0];
      if (!current) throw new AuthError(404, "RESOURCE_NOT_FOUND");
      await c.query(
        "UPDATE participants SET default_display_name=$2,default_nickname=$3,default_character=$4,updated_at=now() WHERE id=$1",
        [
          id,
          input.defaultDisplayName ?? current.default_display_name,
          input.defaultNickname === undefined
            ? current.default_nickname
            : input.defaultNickname,
          input.defaultCharacter ?? current.default_character,
        ],
      );
      await audit(
        c,
        account?.id ?? null,
        "participant.updated",
        id,
        "participant",
      );
      return (await directory(c)).find((v) => v.id === id);
    });
  }
  async accountCommand(
    token: string,
    id: number,
    command: "availability" | "reset" | "revoke",
    input: { enabled?: boolean } & Partial<
      z.infer<typeof ResetCredentialsInput>
    > = {},
  ) {
    await this.requireAdmin(token);
    const hash =
      command === "reset" && input.pin
        ? await this.hasher.hash(input.pin)
        : undefined;
    return transaction(this.pool, async (c) => {
      const actor = await authorizeLocked(c, token, [id], true);
      const target = (
        await c.query<AccountRow>("SELECT * FROM accounts WHERE id=$1", [id])
      ).rows[0];
      if (!target) throw new AuthError(404, "RESOURCE_NOT_FOUND");
      if (command === "reset") {
        if (
          !(target.role === "player" ? PlayerPin : AdminCredential).safeParse(
            input.pin,
          ).success
        )
          throw new AuthError(400, "VALIDATION_ERROR");
        await c.query(
          "UPDATE accounts SET pin_hash=$2,access_code_digest=$3,credential_version=credential_version+1,failed_login_attempts=0,locked_until=NULL,updated_at=now() WHERE id=$1",
          [
            id,
            hash,
            input.accessCode
              ? this.digest(input.accessCode)
              : target.access_code_digest,
          ],
        );
      }
      if (command === "availability")
        await c.query(
          "UPDATE accounts SET disabled_at=$2,updated_at=now() WHERE id=$1",
          [id, input.enabled ? null : new Date()],
        );
      if (command !== "availability" || !input.enabled)
        await c.query(
          "UPDATE sessions SET revoked_at=now() WHERE account_id=$1 AND revoked_at IS NULL",
          [id],
        );
      await audit(
        c,
        actor.account?.id ?? null,
        command === "reset" ? "credentials.reset" : `account.${command}`,
        id,
      );
      return command === "availability"
        ? accountDTO(
            (
              await c.query<AccountRow>("SELECT * FROM accounts WHERE id=$1", [
                id,
              ])
            ).rows[0] as AccountRow,
          )
        : { confirmed: true as const };
    });
  }
}
