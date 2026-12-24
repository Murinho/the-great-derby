import { execFile } from "node:child_process";
import { Writable } from "node:stream";
import { promisify } from "node:util";
import pg from "pg";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "vitest";
import { buildApp } from "../../apps/server/src/app.js";
import {
  generateAccessCode,
  tokenDigest,
} from "../../apps/server/src/auth/credentials.js";
import {
  bootstrapAdmin,
  promoteAdmin,
  revokeFamilySessions,
} from "../../apps/server/src/auth/maintenance.js";
import {
  authorizeInEditionLocked,
  transaction,
} from "../../apps/server/src/auth/persistence.js";
import { AuthService } from "../../apps/server/src/auth/service.js";
import { parseConfig } from "../../apps/server/src/config.js";
const LEGACY_DRAWING = {};

export function registerAuthCases(url: string | undefined) {
  if (!url || !new URL(url).pathname.endsWith("_test"))
    throw new Error("Dedicated test database required");
  const settings = {
    origin: "https://derby.test",
    hmacKey: "test-hmac-".padEnd(32, "h"),
    pepper: "test-pepper-".padEnd(32, "p"),
    familyKey: "fictional-family-secret-123",
  };
  describe("M02 security and maintenance", () => {
    let pool: pg.Pool, service: AuthService;
    beforeAll(() => {
      pool = new pg.Pool({
        connectionString: url,
        max: 8,
        application_name: "m02-security-tests",
      });
    });
    beforeEach(async () => {
      await pool.query(
        "TRUNCATE accounts,participants,editions RESTART IDENTITY CASCADE",
      );
      service = new AuthService(pool, settings);
      await service.initialize();
    });
    afterAll(async () => pool.end());
    async function admin(name: string | null = null) {
      const creds = await bootstrapAdmin(pool, settings, name);
      const session = await service.login(
        creds.accessCode,
        creds.pin,
        "admin-ip",
      );
      return { ...session, ...creds };
    }
    async function player(token: string) {
      const accessCode = generateAccessCode(),
        pin = "000042";
      const p = await service.create(token, {
        defaultDisplayName: "Ficción",
        defaultNickname: null,

        accessCode,
        pin,
      });
      if (!p?.account) throw new Error("Fixture failed");
      const s = await service.login(accessCode, pin, "player-ip");
      return { ...s, ...p, accountId: p.account.id, accessCode, pin };
    }
    async function waitBlocked(blocker: pg.PoolClient) {
      for (let i = 0; i < 200; i++) {
        await blocker.query("SELECT pg_stat_clear_snapshot()");
        const result = await blocker.query(
          "SELECT 1 FROM pg_stat_activity WHERE application_name='m02-security-tests' AND pg_backend_pid()=ANY(pg_blocking_pids(pid))",
        );
        if (result.rowCount) return;
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      throw new Error("Expected competing connection to block");
    }
    test.each([null, "Admin ficticio"])(
      "bootstrap concurrent initialization has one committed winner (%s)",
      async (name) => {
        const outcomes = await Promise.allSettled([
          bootstrapAdmin(pool, settings, name),
          bootstrapAdmin(pool, settings, name),
        ]);
        expect(outcomes.filter((r) => r.status === "fulfilled")).toHaveLength(
          1,
        );
        expect(
          (await pool.query("SELECT count(*)::int n FROM accounts")).rows[0].n,
        ).toBe(1);
        expect(
          (await pool.query("SELECT count(*)::int n FROM participants")).rows[0]
            .n,
        ).toBe(name ? 1 : 0);
        const success = outcomes.find((r) => r.status === "fulfilled");
        if (success?.status !== "fulfilled") throw new Error("No winner");
        expect(
          (
            await service.login(
              success.value.accessCode,
              success.value.pin,
              "bootstrap-ip",
            )
          ).dto,
        ).toMatchObject({ kind: "account", role: "admin" });
      },
    );
    test("private terminal bootstrap and family rotation scripts", async () => {
      const env = {
        ...process.env,
        DATABASE_URL: url,
        APP_ORIGIN: settings.origin,
        AUTH_HMAC_KEY: settings.hmacKey,
        AUTH_PEPPER: settings.pepper,
        FAMILY_ACCESS_KEY: settings.familyKey,
      };
      await promisify(execFile)(
        "python3",
        ["tests/fixtures/maintenance-pty.py"],
        { env: { ...env, MAINTENANCE_TEST_MODE: "bootstrap" }, timeout: 30000 },
      );
      const account = (
        await pool.query(
          "SELECT a.id,p.default_display_name FROM accounts a JOIN participants p ON p.id=a.participant_id WHERE a.role='admin'",
        )
      ).rows[0];
      expect(account.default_display_name).toBe("Admin CLI ficticio");
      const edition = (
        await pool.query(
          "INSERT INTO editions(year,title,rules_version) VALUES(2099,'Ficción','1') RETURNING id",
        )
      ).rows[0].id;
      const family = await service.familyLogin(
        edition,
        settings.familyKey,
        "cli-family-ip",
      );
      await promisify(execFile)(
        "python3",
        ["tests/fixtures/maintenance-pty.py"],
        { env: { ...env, MAINTENANCE_TEST_MODE: "rotate" }, timeout: 20000 },
      );
      await expect(service.session(family.token)).rejects.toMatchObject({
        code: "SESSION_REVOKED",
      });
      const rejected = await promisify(execFile)(
        "pnpm",
        ["exec", "tsx", "scripts/bootstrap-admin.ts"],
        { env },
      ).catch((error) => error);
      expect(rejected.code).toBe(1);
      expect(rejected.stderr).not.toContain(" at ");
      expect(rejected.stdout).not.toContain("Credencial:");
    }, 60000);
    test("bootstrap commit failure rolls back participant, account and audit and returns no credentials", async () => {
      await pool.query(
        "CREATE FUNCTION reject_bootstrap_commit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture commit rejection'; END $$",
      );
      await pool.query(
        "CREATE CONSTRAINT TRIGGER reject_bootstrap_commit AFTER INSERT ON audit_logs DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION reject_bootstrap_commit()",
      );
      try {
        await expect(
          bootstrapAdmin(pool, settings, "Ficción"),
        ).rejects.toThrow();
        expect(
          (
            await pool.query(
              "SELECT (SELECT count(*) FROM participants)::int p,(SELECT count(*) FROM accounts)::int a,(SELECT count(*) FROM audit_logs)::int l",
            )
          ).rows[0],
        ).toEqual({ p: 0, a: 0, l: 0 });
      } finally {
        await pool.query(
          "DROP TRIGGER reject_bootstrap_commit ON audit_logs; DROP FUNCTION reject_bootstrap_commit()",
        );
      }
      await expect(
        bootstrapAdmin(pool, settings, null),
      ).resolves.toHaveProperty("pin");
    });
    test.each(["reset", "revoke", "availability"] as const)(
      "%s ordered before an admin command rejects stale actor with no profile effect",
      async (command) => {
        const a = await admin("Admin A"),
          b = await player(a.token);
        await pool.query("UPDATE accounts SET role='admin' WHERE id=$1", [
          b.accountId,
        ]);
        // Existing account session resolves role from PG; it never trusts the client.
        const actorId = a.dto.kind === "account" ? a.dto.accountId : 0;
        const blocker = await pool.connect();
        let mutation: Promise<unknown> | undefined;
        let commandResult: Promise<unknown> | undefined;
        try {
          await blocker.query("BEGIN");
          await blocker.query(
            "SELECT id FROM accounts WHERE id=$1 FOR UPDATE",
            [actorId],
          );
          commandResult = service.accountCommand(
            b.token,
            actorId,
            command,
            command === "reset"
              ? { pin: "replacement-admin-credential-123" }
              : command === "availability"
                ? { enabled: false }
                : {},
          );
          const completedCommand = commandResult.catch((error) => error);
          await waitBlocked(blocker);
          mutation = service.profile(a.token, b.id, {
            defaultDisplayName: "Forbidden stale write",
          });
          const observed = mutation.catch((error) => error);
          await blocker.query("COMMIT");
          expect(await completedCommand).not.toBeInstanceOf(Error);
          expect(await observed).toMatchObject({ code: "SESSION_REVOKED" });
          expect(
            (
              await pool.query(
                "SELECT default_display_name FROM participants WHERE id=$1",
                [b.id],
              )
            ).rows[0].default_display_name,
          ).toBe("Ficción");
        } finally {
          await blocker.query("ROLLBACK");
          blocker.release();
          await mutation?.catch(() => {});
          await commandResult?.catch(() => {});
        }
      },
    );
    test("two admins revoking each other have deterministic lock order and cannot both act after revocation", async () => {
      const a = await admin("Admin A"),
        b = await player(a.token);
      await pool.query("UPDATE accounts SET role='admin' WHERE id=$1", [
        b.accountId,
      ]);
      const id = a.dto.kind === "account" ? a.dto.accountId : 0;
      const outcomes = await Promise.allSettled([
        service.accountCommand(a.token, b.accountId, "revoke"),
        service.accountCommand(b.token, id, "revoke"),
      ]);
      expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(1);
      const failed = outcomes.find((o) => o.status === "rejected");
      if (failed?.status !== "rejected") throw new Error("Missing rejection");
      expect(failed.reason).toMatchObject({ code: "SESSION_REVOKED" });
    });
    test("admin promotion preserves the participant and enrollment, rotates credentials and grants global access", async () => {
      const a = await admin("Admin A");
      const p = await player(a.token);
      const edition = (
        await pool.query(
          "INSERT INTO editions(year,title,rules_version) VALUES(2099,'Ficción promoción','1') RETURNING id",
        )
      ).rows[0].id;
      await pool.query(
        "INSERT INTO edition_participants(edition_id,participant_id,display_name,character,can_bet) VALUES($1,$2,'Ficción histórica',$3,true)",
        [edition, p.id, LEGACY_DRAWING],
      );
      await pool.query(
        "INSERT INTO wallets(edition_id,participant_id,available_balance,committed_balance,initialized_at) VALUES($1,$2,0,0,now())",
        [edition, p.id],
      );
      const before = (
        await pool.query(
          "SELECT * FROM edition_participants WHERE participant_id=$1",
          [p.id],
        )
      ).rows;
      const walletBefore = (
        await pool.query("SELECT * FROM wallets WHERE participant_id=$1", [
          p.id,
        ])
      ).rows;
      const promoted = await promoteAdmin(
        pool,
        settings,
        a.token,
        p.accountId,
        p.accessCode,
      );
      expect(promoted.accessCode).toBe(p.accessCode);
      expect(promoted.pin.length).toBeGreaterThanOrEqual(20);
      await expect(service.session(p.token)).rejects.toMatchObject({
        code: "SESSION_REVOKED",
      });
      await expect(
        service.login(p.accessCode, p.pin, "old-pin"),
      ).rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });
      const login = await service.login(
        promoted.accessCode,
        promoted.pin,
        "promoted-admin",
      );
      expect(login.dto).toMatchObject({
        kind: "account",
        role: "admin",
        participantId: p.id,
      });
      await transaction(pool, async (c) => {
        await authorizeInEditionLocked(c, login.token, edition, "participant");
        const otherEdition = (
          await c.query(
            "INSERT INTO editions(year,title,rules_version) VALUES(2098,'Otra edición','1') RETURNING id",
          )
        ).rows[0].id;
        await authorizeInEditionLocked(c, login.token, otherEdition, "admin");
      });
      expect(
        (
          await pool.query(
            "SELECT * FROM edition_participants WHERE participant_id=$1",
            [p.id],
          )
        ).rows,
      ).toEqual(before);
      expect(
        (
          await pool.query("SELECT * FROM wallets WHERE participant_id=$1", [
            p.id,
          ])
        ).rows,
      ).toEqual(walletBefore);
      expect(
        (await pool.query("SELECT count(*)::int n FROM participants")).rows[0]
          .n,
      ).toBe(2);
      const audit = (
        await pool.query(
          "SELECT actor_account_id,target_id,metadata FROM audit_logs WHERE action='account.promoted_to_admin'",
        )
      ).rows;
      expect(audit).toEqual([
        {
          actor_account_id: a.dto.kind === "account" ? a.dto.accountId : 0,
          target_id: p.accountId,
          metadata: {},
        },
      ]);
      expect(JSON.stringify(audit)).not.toContain(promoted.pin);
      await expect(service.session(a.token)).resolves.toMatchObject({
        role: "admin",
      });
    });
    test("admin promotion rejects non-admin, disabled targets, mismatched code and repeated promotion", async () => {
      const a = await admin();
      const p = await player(a.token);
      await expect(
        promoteAdmin(pool, settings, p.token, p.accountId, p.accessCode),
      ).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
      await expect(
        promoteAdmin(
          pool,
          settings,
          a.token,
          p.accountId,
          generateAccessCode(),
        ),
      ).rejects.toMatchObject({ code: "RESOURCE_NOT_FOUND" });
      await service.accountCommand(a.token, p.accountId, "availability", {
        enabled: false,
      });
      await expect(
        promoteAdmin(pool, settings, a.token, p.accountId, p.accessCode),
      ).rejects.toMatchObject({ code: "ACCOUNT_NOT_PROMOTABLE" });
      await service.accountCommand(a.token, p.accountId, "availability", {
        enabled: true,
      });
      const promoted = await promoteAdmin(
        pool,
        settings,
        a.token,
        p.accountId,
        p.accessCode,
      );
      await expect(
        promoteAdmin(pool, settings, a.token, p.accountId, p.accessCode),
      ).rejects.toMatchObject({ code: "ACCOUNT_NOT_PROMOTABLE" });
      await expect(
        service.login(promoted.accessCode, promoted.pin, "still-valid"),
      ).resolves.toMatchObject({ dto: { role: "admin" } });
      expect(
        (
          await pool.query(
            "SELECT count(*)::int n FROM audit_logs WHERE action='account.promoted_to_admin'",
          )
        ).rows[0].n,
      ).toBe(1);
    });
    test("admin promotion requires a currently authorized actor", async () => {
      const a = await admin();
      const p = await player(a.token);
      await service.logout(a.token);
      await expect(
        promoteAdmin(pool, settings, a.token, p.accountId, p.accessCode),
      ).rejects.toMatchObject({ code: "SESSION_REVOKED" });
      await expect(service.session(p.token)).resolves.toMatchObject({
        role: "player",
      });
    });
    test("admin promotion concurrency commits once and preserves the winning credential", async () => {
      const a = await admin();
      const p = await player(a.token);
      const outcomes = await Promise.allSettled([
        promoteAdmin(pool, settings, a.token, p.accountId, p.accessCode),
        promoteAdmin(pool, settings, a.token, p.accountId, p.accessCode),
      ]);
      expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(1);
      const success = outcomes.find((o) => o.status === "fulfilled");
      if (success?.status !== "fulfilled") throw new Error("Missing promotion");
      await expect(
        service.login(success.value.accessCode, success.value.pin, "winner"),
      ).resolves.toMatchObject({ dto: { role: "admin" } });
      expect(
        (
          await pool.query(
            "SELECT count(*)::int n FROM audit_logs WHERE action='account.promoted_to_admin'",
          )
        ).rows[0].n,
      ).toBe(1);
    });
    test("admin promotion commit failure rolls back role, credential, revocation and audit", async () => {
      const a = await admin();
      const p = await player(a.token);
      const before = (
        await pool.query("SELECT * FROM accounts WHERE id=$1", [p.accountId])
      ).rows;
      await pool.query(
        "CREATE FUNCTION reject_promotion_commit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='account.promoted_to_admin' THEN RAISE EXCEPTION 'fixture commit rejection'; END IF; RETURN NEW; END $$",
      );
      await pool.query(
        "CREATE CONSTRAINT TRIGGER reject_promotion_commit AFTER INSERT ON audit_logs DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION reject_promotion_commit()",
      );
      try {
        await expect(
          promoteAdmin(pool, settings, a.token, p.accountId, p.accessCode),
        ).rejects.toThrow();
        expect(
          (
            await pool.query("SELECT * FROM accounts WHERE id=$1", [
              p.accountId,
            ])
          ).rows,
        ).toEqual(before);
        expect(
          (
            await pool.query(
              "SELECT count(*)::int n FROM audit_logs WHERE action='account.promoted_to_admin'",
            )
          ).rows[0].n,
        ).toBe(0);
        await expect(service.session(p.token)).resolves.toMatchObject({
          role: "player",
        });
        await expect(
          service.login(p.accessCode, p.pin, "unchanged-pin"),
        ).resolves.toMatchObject({ dto: { role: "player" } });
      } finally {
        await pool.query(
          "DROP TRIGGER reject_promotion_commit ON audit_logs; DROP FUNCTION reject_promotion_commit()",
        );
      }
    });
    test("admin promotion private terminal hides input, confirms target and cleans up its own session", async () => {
      const a = await admin();
      const p = await player(a.token);
      const env = {
        ...process.env,
        DATABASE_URL: url,
        APP_ORIGIN: settings.origin,
        AUTH_HMAC_KEY: settings.hmacKey,
        AUTH_PEPPER: settings.pepper,
        FAMILY_ACCESS_KEY: settings.familyKey,
        MAINTENANCE_TEST_MODE: "promote",
        FIXTURE_ADMIN_CODE: a.accessCode,
        FIXTURE_ADMIN_PIN: a.pin,
        FIXTURE_TARGET_CODE: p.accessCode,
        FIXTURE_TARGET_ID: String(p.accountId),
      };
      await promisify(execFile)(
        "python3",
        ["tests/fixtures/maintenance-pty.py"],
        { env, timeout: 30000 },
      );
      expect(
        (
          await pool.query("SELECT role FROM accounts WHERE id=$1", [
            p.accountId,
          ])
        ).rows[0].role,
      ).toBe("admin");
      expect(
        (
          await pool.query(
            "SELECT count(*)::int n FROM sessions WHERE account_id=$1 AND revoked_at IS NULL",
            [a.dto.kind === "account" ? a.dto.accountId : 0],
          )
        ).rows[0].n,
      ).toBe(1);
      const rejected = await promisify(execFile)(
        "pnpm",
        ["auth:promote-admin"],
        { env },
      ).catch((error) => error);
      expect(rejected.code).toBe(1);
      expect(rejected.stderr).not.toContain(" at ");
      expect(rejected.stdout).not.toContain("Nueva credencial:");
    }, 60000);
    test("family rotation revokes persisted sessions across restart, rejects old key and keeps accounts", async () => {
      const a = await admin();
      const edition = (
        await pool.query(
          "INSERT INTO editions(year,title,rules_version) VALUES(2099,'Ficción','1') RETURNING id",
        )
      ).rows[0].id;
      const family = await service.familyLogin(
        edition,
        settings.familyKey,
        "family-ip",
      );
      await revokeFamilySessions(pool);
      const restarted = new AuthService(pool, {
        ...settings,
        familyKey: "rotated-fictional-family-secret",
      });
      await restarted.initialize();
      await expect(restarted.session(family.token)).rejects.toMatchObject({
        code: "SESSION_REVOKED",
      });
      await expect(
        restarted.familyLogin(edition, settings.familyKey, "old-family-ip"),
      ).rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });
      expect(
        (
          await restarted.familyLogin(
            edition,
            "rotated-fictional-family-secret",
            "new-family-ip",
          )
        ).dto,
      ).toMatchObject({ kind: "family_viewer", editionId: edition });
      await expect(restarted.session(a.token)).resolves.toMatchObject({
        kind: "account",
      });
    });
    test("edition guard validates family read scope and participant membership after Edition lock", async () => {
      const a = await admin(),
        p = await player(a.token);
      const edition = (
        await pool.query(
          "INSERT INTO editions(year,title,rules_version) VALUES(2099,'Ficción','1') RETURNING id",
        )
      ).rows[0].id;
      const family = await service.familyLogin(
        edition,
        settings.familyKey,
        "family-ip",
      );
      const authorize = (
        token: string,
        id: number,
        access: "read" | "participant" | "admin",
      ) =>
        transaction(pool, async (c) => {
          await c.query("SELECT id FROM editions WHERE id=$1 FOR UPDATE", [id]);
          return authorizeInEditionLocked(c, token, id, access);
        });
      await expect(
        authorize(family.token, edition, "read"),
      ).resolves.toHaveProperty("dto");
      await expect(
        authorize(family.token, edition + 1, "read"),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        authorize(family.token, edition, "participant"),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        authorize(family.token, edition, "admin"),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        authorize(p.token, edition, "participant"),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        authorize(a.token, edition, "participant"),
      ).rejects.toMatchObject({ status: 403 });
      await pool.query(
        "INSERT INTO edition_participants(edition_id,participant_id,display_name,character) VALUES($1,$2,'Ficción',$3)",
        [edition, p.id, LEGACY_DRAWING],
      );
      await expect(
        authorize(p.token, edition, "participant"),
      ).resolves.toHaveProperty("dto");
      await service.accountCommand(a.token, p.accountId, "revoke");
      await expect(
        authorize(p.token, edition, "participant"),
      ).rejects.toMatchObject({ status: 401 });
    });
    test("shared NAT permits 120 login attempts, unknown identities back off without enumeration", async () => {
      const a = await admin();
      const p = await player(a.token);
      for (let i = 0; i < 120; i++) {
        // Distinct known/unknown identities share the same IP budget.
        if (i % 2 === 0)
          await expect(
            service.login(p.accessCode, p.pin, "shared-nat"),
          ).resolves.toHaveProperty("token");
        else
          await expect(
            service.login(generateAccessCode(), "000000", "shared-nat"),
          ).rejects.toMatchObject({ status: 401, code: "INVALID_CREDENTIALS" });
      }
      await expect(
        service.login(p.accessCode, p.pin, "shared-nat"),
      ).rejects.toMatchObject({ status: 429, retryAfter: expect.any(Number) });
      const unknown = generateAccessCode();
      for (let i = 0; i < 5; i++)
        await expect(
          service.login(unknown, "000000", `ip-${i}`),
        ).rejects.toMatchObject({ status: 401 });
      await expect(
        service.login(unknown, "000000", "another-ip"),
      ).rejects.toMatchObject({ status: 429 });
      await expect(
        service.login(p.accessCode, p.pin, "new-nat"),
      ).resolves.toHaveProperty("token");
    }, 15_000);
    test("all credential routes share four global slots without transactions waiting on hashes", async () => {
      const { argon2 } = await import("node:crypto");
      const { CredentialHasher } = await import(
        "../../apps/server/src/auth/credentials.js"
      );
      let holding = false;
      const releases: Array<() => void> = [];
      let reached: () => void = () => {};
      const fourReady = new Promise<void>((resolve) => {
        reached = resolve;
      });
      const hasher = new CredentialHasher(
        settings.pepper,
        (algorithm, params, done) =>
          argon2(algorithm, params, (err, key) => {
            if (holding) {
              releases.push(() => done(err, key));
              if (releases.length === 4) reached();
            } else done(err, key);
          }),
      );
      const limited = new AuthService(pool, settings, hasher);
      await limited.initialize();
      const a = await admin(),
        p = await player(a.token);
      const edition = (
        await pool.query(
          "INSERT INTO editions(year,title,rules_version) VALUES(2099,'Ficción','1') RETURNING id",
        )
      ).rows[0].id;
      const app = buildApp(
        parseConfig({ NODE_ENV: "test", DATABASE_URL: url }),
        async () => {},
        async () => {},
        undefined,
        limited,
      );
      await app.ready();
      const input = {
        defaultDisplayName: "Concurrente",
        defaultNickname: null,

        accessCode: generateAccessCode(),
        pin: "000042",
      };
      holding = true;
      const active = [
        limited.login(p.accessCode, p.pin, "ip-one"),
        limited.familyLogin(edition, settings.familyKey, "ip-two"),
        limited.create(a.token, input),
        limited.accountCommand(a.token, p.accountId, "reset", {
          pin: "000043",
        }),
      ];
      const settled = Promise.allSettled(active);
      try {
        await fourReady;
        expect(
          (
            await pool.query(
              "SELECT count(*)::int n FROM pg_stat_activity WHERE application_name='m02-security-tests' AND state='idle in transaction'",
            )
          ).rows[0].n,
        ).toBe(0);
        const cookie = `__Host-derby_session=${a.token}`;
        for (const [path, body] of [
          ["/api/auth/login", { accessCode: p.accessCode, pin: p.pin }],
          [
            "/api/auth/family-login",
            { editionId: edition, accessKey: settings.familyKey },
          ],
          [
            "/api/admin/participants",
            { ...input, accessCode: generateAccessCode() },
          ],
          [
            `/api/admin/accounts/${p.accountId}/reset-credentials`,
            { pin: "000044" },
          ],
        ] as const) {
          const response = await app.inject({
            method: "POST",
            url: path,
            headers: { origin: settings.origin, cookie },
            payload: body,
          });
          expect(response.statusCode).toBe(429);
          expect(response.headers["retry-after"]).toBeDefined();
        }
      } finally {
        holding = false;
        for (const release of releases) release();
        await settled;
        await app.close();
      }
      await expect(
        limited.login(input.accessCode, input.pin, "after-capacity-ip"),
      ).resolves.toHaveProperty("token");
    });
    test("strict HTTP, cookie privacy, all admin guards and captured logs", async () => {
      const a = await admin();
      const lines: string[] = [];
      const stream = new Writable({
        write(chunk, _encoding, done) {
          lines.push(String(chunk));
          done();
        },
      });
      const app = buildApp(
        parseConfig({
          NODE_ENV: "production",
          DATABASE_URL: url,
          PHOTO_STORAGE_DIR: "/tmp/derby-test-photos",
        }),
        async () => {},
        async () => {},
        undefined,
        service,
        stream,
      );
      try {
        const login = await app.inject({
          method: "POST",
          url: "/api/auth/login",
          headers: { origin: settings.origin },
          payload: { accessCode: a.accessCode, pin: a.pin },
        });
        expect(login.statusCode).toBe(200);
        const cookie = String(login.headers["set-cookie"]).split(";")[0];
        expect(login.headers["set-cookie"]).toMatch(
          /__Host-derby_session=.*; Path=\/; Secure; HttpOnly; SameSite=Strict/,
        );
        expect(login.headers["set-cookie"]).not.toContain("Domain");
        expect(login.headers["cache-control"]).toBe("no-store");
        expect(login.headers["strict-transport-security"]).toBeDefined();
        for (const origin of [
          undefined,
          "null",
          "https://evil.test",
          "https://derby.test.evil",
        ]) {
          expect(
            (
              await app.inject({
                method: "POST",
                url: "/api/auth/login",
                headers: origin ? { origin } : {},
                payload: { accessCode: a.accessCode, pin: a.pin },
              })
            ).statusCode,
          ).toBe(403);
        }
        const send = (payload: unknown, headers: Record<string, string> = {}) =>
          app.inject({
            method: "POST",
            url: "/api/auth/login",
            headers: { origin: settings.origin, ...headers },
            payload: JSON.stringify(payload),
          });
        expect(
          (
            await send(
              { accessCode: a.accessCode, pin: a.pin },
              { "content-type": "text/plain" },
            )
          ).statusCode,
        ).toBe(400);
        expect(
          (
            await send(
              { accessCode: a.accessCode, pin: a.pin, role: "admin" },
              { "content-type": "application/json" },
            )
          ).statusCode,
        ).toBe(400);
        expect(
          (
            await send(
              { padding: "x".repeat(9000) },
              { "content-type": "application/json" },
            )
          ).statusCode,
        ).toBe(413);
        expect(
          (
            await app.inject({
              method: "POST",
              url: "/api/auth/login",
              headers: {
                origin: settings.origin,
                "content-type": "application/json",
              },
              payload: "{",
            })
          ).statusCode,
        ).toBe(400);
        expect(
          (
            await app.inject({
              method: "POST",
              url: "/api/auth/logout",
              headers: { origin: settings.origin, cookie: cookie ?? "" },
              payload: { secret: "not-allowed" },
            })
          ).statusCode,
        ).toBe(400);
        const p = await player(a.token),
          pc = `__Host-derby_session=${p.token}`;
        const edition = (
          await pool.query(
            "INSERT INTO editions(year,title,rules_version) VALUES(2099,'Ficción','1') RETURNING id",
          )
        ).rows[0].id;
        const family = await service.familyLogin(
          edition,
          settings.familyKey,
          "http-family",
        );
        for (const [method, path, body] of [
          ["GET", "/api/admin/participants", undefined],
          [
            "POST",
            "/api/admin/participants",
            {
              defaultDisplayName: "Ficción",
              defaultNickname: null,

              accessCode: generateAccessCode(),
              pin: "000042",
            },
          ],
          [
            "PATCH",
            `/api/admin/participants/${p.id}`,
            { defaultNickname: "Denied" },
          ],
          ["PATCH", `/api/admin/accounts/${p.accountId}`, { enabled: false }],
          [
            "POST",
            `/api/admin/accounts/${p.accountId}/reset-credentials`,
            { pin: "000044" },
          ],
          [
            "POST",
            `/api/admin/accounts/${p.accountId}/revoke-sessions`,
            undefined,
          ],
          [
            "POST",
            "/api/admin/participants/lookup",
            { accessCode: p.accessCode },
          ],
        ] as const) {
          for (const viewerCookie of [
            pc,
            `__Host-derby_session=${family.token}`,
          ]) {
            const response = await app.inject({
              method,
              url: path,
              headers: { origin: settings.origin, cookie: viewerCookie },
              ...(body ? { payload: body } : {}),
            });
            expect(response.statusCode).toBe(403);
          }
        }
        await expect(
          service.accountCommand(
            a.token,
            a.dto.kind === "account" ? a.dto.accountId : 0,
            "reset",
            { pin: "000042" },
          ),
        ).rejects.toMatchObject({ status: 400 });
        const dir = await app.inject({
          url: "/api/admin/participants",
          headers: { cookie: cookie ?? "" },
        });
        expect(dir.statusCode).toBe(200);
        expect(dir.body).not.toMatch(
          /pin_hash|pinHash|credentialVersion|accessCode|tokenHash/,
        );
        const stored = (
          await pool.query(
            "SELECT token_hash FROM sessions WHERE token_hash=$1",
            [tokenDigest(p.token)],
          )
        ).rows[0].token_hash;
        expect(Buffer.isBuffer(stored)).toBe(true);
        expect(stored.toString("hex")).not.toBe(p.token);
        app.log.info("sanitized-log-capture");
        await new Promise((resolve) => setImmediate(resolve));
        await app.close();
        const logs = lines.join("");
        expect(logs).toContain("sanitized-log-capture");
        for (const secret of [
          a.accessCode,
          a.pin,
          p.accessCode,
          p.pin,
          p.token,
          settings.hmacKey,
          settings.pepper,
          settings.familyKey,
        ])
          expect(logs).not.toContain(secret);
      } finally {
        await app.close();
      }
    });
  });
}
