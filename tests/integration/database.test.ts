import { registerAudioCases } from "./audio-cases.js";
import { registerPhotoCases } from "./photo-cases.js";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";
import { registerBroadcastCases } from "./broadcast-cases.js";
import {
  checkDatabaseSchema,
  SchemaNotReady,
} from "../../apps/server/src/db/readiness.js";
import { registerAuthCases } from "./auth-cases.js";
import { registerEconomyCases } from "./economy-cases.js";
import { registerRaceCases } from "./race-cases.js";
import { registerRecoveryCases } from "./recovery-cases.js";
import { registerTournamentCases } from "./tournament-cases.js";

const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith("_test"))
  throw new Error("TEST_DATABASE_URL must target an isolated *_test database");
const pool = new pg.Pool({ connectionString: url, max: 1 });
beforeAll(async () => {
  // Dedicated disposable test database only; never run on a shared application DB.
  await pool.query(
    "DROP SCHEMA public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; CREATE SCHEMA public",
  );
  await migrate(drizzle(pool), { migrationsFolder: "apps/server/drizzle" });
});
afterAll(async () => {
  await pool.end();
});
test("migration creates exactly the approved tables, types and scoped foreign keys", async () => {
  const rows = await pool.query(
    "select tablename from pg_tables where schemaname='public' order by tablename",
  );
  expect(rows.rows.map((r) => r.tablename)).toEqual([
    "accounts",
    "audit_logs",
    "bets",
    "broadcast_audio_playback",
    "broadcast_state",
    "broadcast_tracks",
    "edition_participants",
    "editions",
    "idempotency_records",
    "matches",
    "participant_photo_files",
    "participants",
    "race_attempts",
    "sessions",
    "settlement_revisions",
    "wallet_transactions",
    "wallets",
  ]);
  const constraints = await pool.query(
    "select conname from pg_constraint where contype='f' and connamespace='public'::regnamespace",
  );
  expect(constraints.rowCount).toBe(45);
  const columns = await pool.query(
    "select column_name,data_type,numeric_precision,numeric_scale from information_schema.columns where table_name='matches'",
  );
  expect(
    columns.rows.find((r) => r.column_name === "rating_a_before"),
  ).toMatchObject({ numeric_precision: 20, numeric_scale: 12 });
  expect(
    columns.rows.find((r) => r.column_name === "probability_a"),
  ).toMatchObject({ numeric_precision: 31, numeric_scale: 30 });
  const enums = await pool.query(
    "select count(distinct enumtypid)::int n from pg_enum where enumtypid in (select oid from pg_type where typnamespace='public'::regnamespace)",
  );
  expect(enums.rows[0].n).toBe(12);
});
test("runtime schema readiness rejects a pre-M07 schema without reading or changing event rows", async () => {
  await checkDatabaseSchema(pool);
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query(
      "ALTER TABLE broadcast_state RENAME COLUMN presentation_mode TO pending_presentation_mode",
    );
    await expect(checkDatabaseSchema(c)).rejects.toBeInstanceOf(SchemaNotReady);
  } finally {
    await c.query("ROLLBACK");
    c.release();
  }
  await checkDatabaseSchema(pool);
});
test("real constraints reject invalid numeric, scope, duplicates, null bypass and ledger modification", async () => {
  const c = await pool.connect();
  await c.query("BEGIN");
  try {
    const id = async (q: string, v: unknown[] = []) =>
      (await c.query(`${q} RETURNING id`, v)).rows[0].id as number;
    const bad = async (q: string, v: unknown[] = []) => {
      await c.query("SAVEPOINT invalid");
      let failed = false;
      try {
        await c.query(q, v);
      } catch {
        failed = true;
      }
      await c.query("ROLLBACK TO SAVEPOINT invalid");
      expect(failed, q).toBe(true);
    };
    const p = await id(
      "INSERT INTO participants(default_display_name,default_character) VALUES ('Fixture A','{}')",
    );
    const p2 = await id(
      "INSERT INTO participants(default_display_name,default_character) VALUES ('Fixture B','{}')",
    );
    const a = await id(
      "INSERT INTO accounts(participant_id,access_code_digest,pin_hash) VALUES ($1,decode('01','hex'),'fixture-not-a-real-hash')",
      [p],
    );
    const e = await id(
      "INSERT INTO editions(year,title,rules_version) VALUES (2026,'Fixture','1.0')",
    );
    const e2 = await id(
      "INSERT INTO editions(year,title,rules_version) VALUES (2027,'Fixture','1.0')",
    );
    for (const who of [p, p2])
      await c.query(
        "INSERT INTO edition_participants(edition_id,participant_id,display_name,character,can_bet) VALUES ($1,$2,'Fixture','{}',true)",
        [e, who],
      );
    await c.query(
      "INSERT INTO wallets(edition_id,participant_id,initialized_at) VALUES ($1,$2,now())",
      [e, p],
    );
    for (const value of ["-1", "1.2", "NaN", "Infinity", "-Infinity"])
      await bad("UPDATE wallets SET available_balance=$1 WHERE edition_id=$2", [
        value,
        e,
      ]);
    await c.query(
      "UPDATE wallets SET available_balance=$1 WHERE edition_id=$2",
      ["59604644775390625000", e],
    );
    expect(
      (
        await c.query(
          "SELECT available_balance FROM wallets WHERE edition_id=$1",
          [e],
        )
      ).rows[0].available_balance,
    ).toBe("59604644775390625000");
    await bad(
      "INSERT INTO edition_participants(edition_id,participant_id,display_name,character) VALUES ($1,$2,'Fixture','{}')",
      [e, p],
    );
    const m = await id(
      "INSERT INTO matches(edition_id,round_number,bracket_position,execution_order,participant_a_id,participant_b_id) VALUES ($1,1,1,1,$2,$3)",
      [e, p, p2],
    );
    const m2 = await id(
      "INSERT INTO matches(edition_id,round_number,bracket_position,execution_order) VALUES ($1,1,1,1)",
      [e2],
    );
    await bad(
      "UPDATE matches SET next_match_id=$1,next_match_slot=1 WHERE id=$2",
      [m2, m],
    );
    await bad("UPDATE matches SET next_match_id=$1 WHERE id=$2", [m, m]);
    await bad("UPDATE matches SET provisional_winner_id=$1 WHERE id=$2", [
      999,
      m,
    ]);
    await bad(
      "INSERT INTO broadcast_state(edition_id,attempt_id) VALUES ($1,1)",
      [e],
    );
    await c.query("UPDATE editions SET status='in_progress' WHERE id=$1", [e]);
    await bad("UPDATE editions SET status='in_progress' WHERE id=$1", [e2]);
    const attempt = await id(
      "INSERT INTO race_attempts(edition_id,match_id,attempt_number,countdown_started_at,starts_at,deadline_at,created_by_account_id) VALUES ($1,$2,1,now(),now()+interval '3 sec',now()+interval '123 sec',$3)",
      [e, m, a],
    );
    await bad(
      "INSERT INTO race_attempts(edition_id,match_id,attempt_number,countdown_started_at,starts_at,deadline_at,created_by_account_id) VALUES ($1,$2,2,now(),now()+interval '3 sec',now()+interval '123 sec',$3)",
      [e, m, a],
    );
    const op = randomUUID();
    await c.query(
      "INSERT INTO idempotency_records(operation_id,actor_account_id,edition_id,operation_type,payload_fingerprint) VALUES ($1,$2,$3,'fixture',decode('01','hex'))",
      [op, a, e],
    );
    const rev = await id(
      "INSERT INTO settlement_revisions(edition_id,match_id,revision_number,kind,is_effective,winner_id,attempt_id,elo_a_after,elo_b_after,leaderboard_before,leaderboard_after,operation_id) VALUES ($1,$2,1,'physical',true,$3,$4,1516,1484,'{}','{}',$5)",
      [e, m, p, attempt, op],
    );
    await bad(
      "INSERT INTO settlement_revisions(edition_id,match_id,revision_number,kind,is_effective,leaderboard_before,leaderboard_after,operation_id) VALUES ($1,$2,2,'physical',true,'{}','{}',$3)",
      [e, m, randomUUID()],
    );
    const op2 = randomUUID();
    await c.query(
      "INSERT INTO idempotency_records(operation_id,actor_account_id,edition_id,operation_type,payload_fingerprint) VALUES ($1,$2,$3,'fixture',decode('02','hex'))",
      [op2, a, e],
    );
    await bad(
      "INSERT INTO settlement_revisions(edition_id,match_id,revision_number,kind,is_effective,winner_id,attempt_id,elo_a_after,elo_b_after,leaderboard_before,leaderboard_after,operation_id) VALUES ($1,$2,2,'physical',true,$3,$4,1516,1484,'{}','{}',$5)",
      [e, m, p, attempt, op2],
    );
    const m3 = await id(
      "INSERT INTO matches(edition_id,round_number,bracket_position,execution_order,participant_a_id,participant_b_id) VALUES ($1,1,2,2,$2,$3)",
      [e, p, p2],
    );
    await c.query("UPDATE matches SET status='presented' WHERE id=$1", [m]);
    await bad("UPDATE matches SET status='presented' WHERE id=$1", [m3]);
    const bet = await id(
      "INSERT INTO bets(edition_id,match_id,owner_id,selected_participant_id,actor_account_id,origin,amount,power_factor) VALUES ($1,$2,$3,$3,$4,'self',1,2)",
      [e, m, p, a],
    );
    await bad(
      "INSERT INTO bets(edition_id,match_id,owner_id,selected_participant_id,actor_account_id,origin,amount,power_factor) VALUES ($1,$2,$3,$3,$4,'self',1,2)",
      [e, m3, p, a],
    );
    const paid = await id(
      "INSERT INTO wallet_transactions(edition_id,participant_id,kind,available_delta,committed_delta,match_id,bet_id,settlement_revision_id,operation_id) VALUES ($1,$2,'bet_won',2,-1,$3,$4,$5,$6)",
      [e, p, m, bet, rev, op],
    );
    await bad(
      "INSERT INTO wallet_transactions(edition_id,participant_id,kind,available_delta,committed_delta,match_id,bet_id,settlement_revision_id,operation_id) VALUES ($1,$2,'bet_won',2,-1,$3,$4,$5,$6)",
      [e, p, m, bet, rev, op],
    );
    const reversal = await id(
      "INSERT INTO settlement_revisions(edition_id,match_id,revision_number,kind,is_effective,reverses_revision_id,reason,leaderboard_before,leaderboard_after,operation_id) VALUES ($1,$2,2,'reversal',false,$3,'fixture','{}','{}',$4)",
      [e, m, rev, op2],
    );
    await c.query(
      "INSERT INTO wallet_transactions(edition_id,participant_id,kind,available_delta,committed_delta,match_id,bet_id,settlement_revision_id,compensates_transaction_id,operation_id) VALUES ($1,$2,'settlement_reversed',-2,1,$3,$4,$5,$6,$7)",
      [e, p, m, bet, reversal, paid, op2],
    );
    await bad(
      "INSERT INTO wallet_transactions(edition_id,participant_id,kind,available_delta,committed_delta,match_id,bet_id,settlement_revision_id,compensates_transaction_id,operation_id) VALUES ($1,$2,'settlement_reversed',-2,1,$3,$4,$5,$6,$7)",
      [e, p, m, bet, rev, paid, op2],
    );
    await c.query(
      "UPDATE bets SET status='voided',settlement_revision_id=$1 WHERE id=$2",
      [rev, bet],
    );
    await bad(
      "INSERT INTO bets(edition_id,match_id,owner_id,selected_participant_id,actor_account_id,origin,amount) VALUES ($1,$2,$3,$3,$4,'self',1)",
      [e, m, p, a],
    );
    await bad(
      "INSERT INTO bets(edition_id,match_id,owner_id,selected_participant_id,actor_account_id,origin,amount) VALUES ($1,$2,$3,$3,$4,'delegated',1)",
      [e, m, p2, a],
    );
    await bad(
      "INSERT INTO sessions(token_hash,kind,expires_at) VALUES (decode('01','hex'),'account',now()+interval '1 hour')",
    );
    await c.query(
      "INSERT INTO wallet_transactions(edition_id,participant_id,kind,available_delta,committed_delta,operation_id) VALUES ($1,$2,'initial_credit',1000,0,$3)",
      [e, p, op],
    );
    await bad(
      "INSERT INTO wallet_transactions(edition_id,participant_id,kind,available_delta,committed_delta,operation_id) VALUES ($1,$2,'initial_credit',1000,0,$3)",
      [e, p, op],
    );
    await c.query("CREATE ROLE derby_runtime NOLOGIN");
    await c.query(await readFile("scripts/runtime-grants.sql", "utf8"));
    await c.query("SET LOCAL ROLE derby_runtime");
    await bad("UPDATE wallet_transactions SET available_delta=0");
    await bad("DELETE FROM wallet_transactions");
    await bad("TRUNCATE wallet_transactions");
    await c.query("RESET ROLE");
  } finally {
    await c.query("ROLLBACK");
    c.release();
  }
});

test("M02 real auth, atomic creation, lifecycle, family scope and privacy", async () => {
  const { AuthService } = await import("../../apps/server/src/auth/service.js");
  const { buildApp } = await import("../../apps/server/src/app.js");
  const { parseConfig } = await import("../../apps/server/src/config.js");
  const LEGACY_DRAWING = {};
  const authPool = new pg.Pool({ connectionString: url, max: 5 });
  const service = new AuthService(authPool, {
    origin: "https://derby.test",
    hmacKey: "h".repeat(32),
    pepper: "p".repeat(32),
    familyKey: "f".repeat(24),
  });
  await service.initialize();
  const app = buildApp(
    parseConfig({ NODE_ENV: "test", DATABASE_URL: url }),
    async () => {},
    async () => {},
    undefined,
    service,
  );
  const call = (
    method: "POST" | "PATCH" | "GET",
    path: string,
    payload?: Record<string, unknown>,
    cookie?: string,
    origin = "https://derby.test",
  ) =>
    app.inject({
      method,
      url: path,
      headers: { origin, ...(cookie ? { cookie } : {}) },
      ...(payload !== undefined ? { payload } : {}),
    });
  try {
    const hash = await service.hasher.hash("fictional-admin-secret-123");
    await authPool.query(
      "INSERT INTO accounts(access_code_digest,pin_hash,role) VALUES($1,$2,'admin')",
      [service.digest("ABCDEFGHJK"), hash],
    );
    const login = await call("POST", "/api/auth/login", {
      accessCode: "ABCDEFGHJK",
      pin: "fictional-admin-secret-123",
    });
    expect(login.statusCode).toBe(200);
    const cookie = String(login.headers["set-cookie"]).split(";")[0];
    expect(login.headers["set-cookie"]).toContain(
      "Secure; HttpOnly; SameSite=Strict",
    );
    expect(login.json().participantId).toBeNull();
    const input = {
      defaultDisplayName: "Ficción",
      defaultNickname: null,

      accessCode: "BCDEFGHJKL",
      pin: "000042",
    };
    const created = await call(
      "POST",
      "/api/admin/participants",
      input,
      cookie,
    );
    expect(created.statusCode).toBe(201);
    const participant = created.json(),
      aid = participant.account.id;
    expect(created.body).not.toMatch(
      /000042|BCDEFGHJKL|pinHash|credentialVersion/,
    );
    const count = await authPool.query(
      "SELECT count(*)::int n FROM participants",
    );
    expect(
      (await call("POST", "/api/admin/participants", input, cookie)).statusCode,
    ).toBe(500);
    expect(
      (await authPool.query("SELECT count(*)::int n FROM participants")).rows,
    ).toEqual(count.rows);
    const p1 = await call("POST", "/api/auth/login", {
      accessCode: input.accessCode,
      pin: input.pin,
    });
    const p2 = await call("POST", "/api/auth/login", {
      accessCode: input.accessCode,
      pin: input.pin,
    });
    const pc1 = String(p1.headers["set-cookie"]).split(";")[0],
      pc2 = String(p2.headers["set-cookie"]).split(";")[0];
    expect(
      (await call("GET", "/api/admin/participants", undefined, pc1)).statusCode,
    ).toBe(403);
    // A protocol mismatch is a distinct origin, even with a valid cookie.
    const rejectedLogout = await call(
      "POST",
      "/api/auth/logout",
      undefined,
      pc1,
      "http://derby.test",
    );
    expect(rejectedLogout.statusCode).toBe(403);
    expect(rejectedLogout.json().code).toBe("CSRF_REJECTED");
    expect(
      (await call("GET", "/api/auth/session", undefined, pc1)).statusCode,
    ).toBe(200);
    expect(
      (await call("POST", "/api/auth/logout", undefined, pc1)).statusCode,
    ).toBe(204);
    expect(
      (await call("GET", "/api/auth/session", undefined, pc1)).statusCode,
    ).toBe(401);
    expect(
      (await call("GET", "/api/auth/session", undefined, pc2)).statusCode,
    ).toBe(200);
    expect(
      (
        await call(
          "POST",
          `/api/admin/accounts/${aid}/reset-credentials`,
          { pin: "000043" },
          cookie,
        )
      ).statusCode,
    ).toBe(200);
    expect(
      (await call("GET", "/api/auth/session", undefined, pc2)).statusCode,
    ).toBe(401);
    expect(
      (
        await call("POST", "/api/auth/login", {
          accessCode: input.accessCode,
          pin: input.pin,
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (
        await call(
          "PATCH",
          `/api/admin/accounts/${aid}`,
          { enabled: false },
          cookie,
        )
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await call("POST", "/api/auth/login", {
          accessCode: input.accessCode,
          pin: "000043",
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (
        await call(
          "PATCH",
          `/api/admin/accounts/${aid}`,
          { enabled: true },
          cookie,
        )
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await call(
          "POST",
          "/api/admin/participants/lookup",
          { accessCode: input.accessCode },
          cookie,
        )
      ).json().id,
    ).toBe(participant.id);
    expect(
      (
        await call(
          "POST",
          "/api/auth/login",
          { accessCode: input.accessCode, pin: "000043" },
          undefined,
          "https://evil.test",
        )
      ).statusCode,
    ).toBe(403);
    const edition = (
      await authPool.query(
        "INSERT INTO editions(year,title,rules_version) VALUES(2098,'Ficción auth','1') RETURNING id",
      )
    ).rows[0].id;
    const family = await call("POST", "/api/auth/family-login", {
      editionId: edition,
      accessKey: "f".repeat(24),
    });
    expect(family.statusCode).toBe(200);
    const fc = String(family.headers["set-cookie"]).split(";")[0];
    expect(
      (await call("GET", "/api/admin/participants", undefined, fc)).statusCode,
    ).toBe(403);
    expect(family.json()).toMatchObject({
      kind: "family_viewer",
      editionId: edition,
    });
    expect(family.body).not.toContain("accountId");
    await authPool.query(
      "UPDATE sessions SET revoked_at=now() WHERE kind='family_viewer'",
    );
    expect(
      (await call("GET", "/api/auth/session", undefined, fc)).statusCode,
    ).toBe(401);
    const fresh = await call("POST", "/api/auth/login", {
      accessCode: input.accessCode,
      pin: "000043",
    });
    const freshCookie = String(fresh.headers["set-cookie"]).split(";")[0];
    const restarted = new AuthService(authPool, service.settings);
    await restarted.initialize();
    expect(
      (await restarted.session(String(freshCookie).split("=")[1] ?? "")).kind,
    ).toBe("account");
    await authPool.query(
      "UPDATE sessions SET created_at=now()-interval '2 days',expires_at=now()-interval '1 day' WHERE account_id=$1",
      [aid],
    );
    expect(
      (await call("GET", "/api/auth/session", undefined, freshCookie)).json()
        .code,
    ).toBe("SESSION_EXPIRED");
    expect(
      (
        await call(
          "POST",
          "/api/admin/participants",
          { ...input, accessCode: "CDEFGHJKLM" },
          cookie,
        )
      ).statusCode,
    ).toBe(201);
    await authPool.query(
      "INSERT INTO edition_participants(edition_id,participant_id,display_name,character) VALUES($1,$2,'Histórico',$3)",
      [edition, participant.id, LEGACY_DRAWING],
    );
    expect(
      (
        await call(
          "PATCH",
          `/api/admin/participants/${participant.id}`,
          { defaultDisplayName: "Ficción editada" },
          cookie,
        )
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await authPool.query(
          "SELECT display_name FROM edition_participants WHERE edition_id=$1 AND participant_id=$2",
          [edition, participant.id],
        )
      ).rows[0].display_name,
    ).toBe("Histórico");
    expect(
      (
        await call(
          "POST",
          `/api/admin/accounts/${aid}/revoke-sessions`,
          undefined,
          cookie,
        )
      ).statusCode,
    ).toBe(200);
    for (let i = 0; i < 5; i++)
      await expect(
        service.familyLogin(edition, "wrong-family-secret", "family-ip"),
      ).rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });
    await expect(
      service.familyLogin(edition, "wrong-family-secret", "family-ip"),
    ).rejects.toMatchObject({ code: "RATE_LIMITED" });
    const blocker = await authPool.connect();
    let racing: ReturnType<typeof service.login> | undefined;
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT id FROM accounts WHERE id=$1 FOR UPDATE", [
        aid,
      ]);
      racing = service.login(input.accessCode, "000043", "race-ip");
      let waiting = false;
      for (let i = 0; i < 100; i++) {
        await blocker.query("SELECT pg_stat_clear_snapshot()");
        const blocked = await blocker.query(
          "SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND wait_event_type='Lock' AND query LIKE 'SELECT * FROM accounts WHERE id=%' LIMIT 1",
        );
        if (blocked.rowCount) {
          waiting = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(waiting).toBe(true);
      await blocker.query(
        "UPDATE accounts SET credential_version=credential_version+1 WHERE id=$1",
        [aid],
      );
      await blocker.query(
        "UPDATE sessions SET revoked_at=now() WHERE account_id=$1",
        [aid],
      );
      await blocker.query("COMMIT");
      await expect(racing).rejects.toMatchObject({
        code: "INVALID_CREDENTIALS",
      });
    } finally {
      await blocker.query("ROLLBACK");
      blocker.release();
      await racing?.catch(() => {});
    }
    await authPool.query(
      "UPDATE accounts SET failed_login_attempts=0,locked_until=NULL WHERE id=$1",
      [aid],
    );
    for (let i = 0; i < 5; i++)
      expect(
        (
          await call("POST", "/api/auth/login", {
            accessCode: input.accessCode,
            pin: "999999",
          })
        ).statusCode,
      ).toBe(401);
    const blocked = await call("POST", "/api/auth/login", {
      accessCode: input.accessCode,
      pin: "999999",
    });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.headers["retry-after"]).toBeDefined();
    const audit = await authPool.query(
      "SELECT action,metadata FROM audit_logs",
    );
    expect(JSON.stringify(audit.rows)).not.toMatch(
      /00004|BCDEFGHJKL|fictional-admin-secret/,
    );
    await app.ready();
    expect(Object.keys(app.swagger().paths ?? {})).toHaveLength(54);
    expect(
      Object.values(app.swagger().paths ?? {}).reduce(
        (total, path) =>
          total +
          Object.keys(path ?? {}).filter((method) =>
            ["get", "post", "put", "patch", "delete"].includes(method),
          ).length,
        0,
      ),
    ).toBe(59);
  } finally {
    await app.close();
    await authPool.end();
  }
});

registerAuthCases(url);

registerTournamentCases(url);

registerEconomyCases(url);

registerRaceCases(url);

registerRecoveryCases(url);

registerBroadcastCases(url);

registerPhotoCases(url);

registerAudioCases(url);
