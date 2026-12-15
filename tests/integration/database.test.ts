import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";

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
    "broadcast_state",
    "edition_participants",
    "editions",
    "idempotency_records",
    "matches",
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
  expect(constraints.rowCount).toBe(41);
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
