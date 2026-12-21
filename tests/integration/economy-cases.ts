import { randomUUID } from "node:crypto";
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
  generateSessionToken,
  tokenDigest,
} from "../../apps/server/src/auth/credentials.js";
import { AuthService } from "../../apps/server/src/auth/service.js";
import { parseConfig } from "../../apps/server/src/config.js";
import {
  type EditionCommand,
  EditionService,
} from "../../apps/server/src/editions/service.js";
import { DEFAULT_CHARACTER } from "../../packages/contracts/src/auth.js";
import type { EditionSnapshot } from "../../packages/contracts/src/tournament.js";
export function registerEconomyCases(url: string | undefined) {
  if (!url || !new URL(url).pathname.endsWith("_test"))
    throw new Error("Dedicated *_test required");
  describe("M04 independent PostgreSQL connections", () => {
    let pool: pg.Pool,
      service: EditionService,
      admin: string,
      id: number,
      match: number,
      owners: { id: number; token: string }[],
      a: number,
      b: number;
    beforeAll(() => {
      pool = new pg.Pool({ connectionString: url, max: 30 });
      service = new EditionService(pool);
    });
    afterAll(() => pool.end());
    async function account(
      role: "admin" | "player",
      pid: number | null = null,
    ) {
      const row = (
        await pool.query(
          "INSERT INTO accounts(participant_id,access_code_digest,pin_hash,role) VALUES($1,$2,'fictional',$3) RETURNING id",
          [pid, Buffer.from(randomUUID()), role],
        )
      ).rows[0];
      const token = generateSessionToken();
      await pool.query(
        "INSERT INTO sessions(token_hash,account_id,kind,credential_version,expires_at) VALUES($1,$2,'account',1,now()+interval '1 day')",
        [tokenDigest(token), row.id],
      );
      return token;
    }
    async function run(
      type: EditionCommand["type"],
      body: Record<string, unknown> = {},
      token = admin,
      key = randomUUID(),
    ) {
      const version = (
        await pool.query("SELECT state_version FROM editions WHERE id=$1", [id])
      ).rows[0].state_version;
      return service.command(token, id, key, {
        type,
        matchId: match,
        body: {
          ...(type === "match.betting_closed"
            ? {}
            : { expectedStateVersion: version }),
          ...body,
        },
      } as EditionCommand);
    }
    beforeEach(async (context) => {
      await pool.query(
        "TRUNCATE accounts,participants,editions RESTART IDENTITY CASCADE",
      );
      admin = await account("admin");
      id = (
        await service.create(admin, randomUUID(), {
          year: 2097,
          title: "Ficción M04",
        })
      ).receipt.result.editionId;
      owners = [];
      for (let i = 0; i < 27; i++) {
        const pid = (
          await pool.query(
            "INSERT INTO participants(default_display_name,default_character) VALUES($1,$2) RETURNING id",
            [`Ficción M04 ${i}`, DEFAULT_CHARACTER],
          )
        ).rows[0].id as number;
        owners.push({ id: pid, token: await account("player", pid) });
        await run("roster.added", {
          participantId: pid,
          canRace: i < (context.task.name.includes("boundary") ? 4 : 2),
          canBet: true,
          initialRating:
            i < (context.task.name.includes("boundary") ? 4 : 2)
              ? "1500.000000000000"
              : null,
          ratingSource:
            i < (context.task.name.includes("boundary") ? 4 : 2)
              ? "new_default"
              : null,
          ratingSourceEditionId: null,
        });
      }
      await run("bracket.generated");
      await run("bracket.confirmed");
      await run("edition.started");
      const m = (
        await pool.query("SELECT * FROM matches WHERE edition_id=$1", [id])
      ).rows[0];
      match = m.id;
      a = m.participant_a_id;
      b = m.participant_b_id;
      await run("match.presented");
      if (!context.task.name.startsWith("unopened"))
        await run("match.betting_opened");
    });
    test("unopened: invalid persisted ratings reject opening atomically", async () => {
      await pool.query(
        "UPDATE edition_participants SET current_rating='1199' WHERE edition_id=$1 AND participant_id=$2",
        [id, a],
      );
      const before = (
        await pool.query("SELECT state_version FROM editions WHERE id=$1", [id])
      ).rows[0];
      await expect(run("match.betting_opened")).rejects.toMatchObject({
        code: "ELO_RATING_OUT_OF_RANGE",
      });
      expect(
        (
          await pool.query("SELECT state_version FROM editions WHERE id=$1", [
            id,
          ])
        ).rows[0],
      ).toEqual(before);
      expect(
        (
          await pool.query(
            "SELECT betting_opened_at FROM matches WHERE id=$1",
            [match],
          )
        ).rows[0].betting_opened_at,
      ).toBeNull();
    });
    test("unopened: legacy running edition is readable but cannot open under new rules", async () => {
      await pool.query(
        "UPDATE editions SET rules_version='1.0',elo_scale=400 WHERE id=$1",
        [id],
      );
      await expect(service.snapshot(admin, id, true)).resolves.toBeDefined();
      await expect(run("match.betting_opened")).rejects.toMatchObject({
        code: "ELO_MODEL_INCOMPATIBLE",
      });
    });
    function ownerAt(index: number) {
      const owner = owners[index];
      if (!owner) throw new Error("Missing fixture owner");
      return owner;
    }
    function bet(
      token: string,
      amount = "100",
      powerFactor = 1,
      key = randomUUID(),
    ) {
      return service.command(token, id, key, {
        type: "bet.confirmed",
        matchId: match,
        body: {
          selectedParticipantId: a,
          amount,
          powerFactor: powerFactor as 1 | 2 | 3,
        },
      });
    }
    async function invariant(count: number) {
      const rows = (
        await pool.query(
          "SELECT w.participant_id,w.available_balance,w.committed_balance,sum(t.available_delta)::text d,sum(t.committed_delta)::text c FROM wallets w JOIN wallet_transactions t USING(edition_id,participant_id) WHERE w.edition_id=$1 GROUP BY w.edition_id,w.participant_id",
          [id],
        )
      ).rows;
      for (const r of rows) {
        expect(r.available_balance).toBe(r.d);
        expect(r.committed_balance).toBe(r.c);
        expect(BigInt(r.d) + BigInt(r.c)).toBe(1000n);
        expect(BigInt(r.d)).toBeGreaterThanOrEqual(0n);
      }
      expect(
        (
          await pool.query(
            "SELECT count(*)::int n FROM bets WHERE edition_id=$1",
            [id],
          )
        ).rows[0].n,
      ).toBe(count);
      expect(
        (
          await pool.query(
            "SELECT count(*)::int n FROM wallet_transactions WHERE kind='bet_reserved' AND edition_id=$1",
            [id],
          )
        ).rows[0].n,
      ).toBe(count);
      expect(
        (
          await pool.query(
            "SELECT 1 FROM idempotency_records WHERE completed_at IS NULL",
          )
        ).rowCount,
      ).toBe(0);
    }
    test("opening boundary locks a previous reversible fixture even with zero bets; presentation does not", async () => {
      // Fixture only: M05 will create this settled state through its own command.
      await pool.query("UPDATE matches SET status='settled' WHERE id=$1", [
        match,
      ]);
      const next = (
        await pool.query(
          "SELECT id FROM matches WHERE edition_id=$1 AND status='scheduled' ORDER BY round_number,execution_order LIMIT 1",
          [id],
        )
      ).rows[0].id;
      const previous = match;
      match = next;
      await run("match.presented");
      expect(
        (await pool.query("SELECT status FROM matches WHERE id=$1", [previous]))
          .rows[0].status,
      ).toBe("settled");
      await run("match.betting_opened");
      expect(
        (await pool.query("SELECT status FROM matches WHERE id=$1", [previous]))
          .rows[0].status,
      ).toBe("locked");
      await invariant(0);
    });
    test("HTTP strict contracts, family privacy and no mutation authority", async () => {
      const settings = {
        origin: "https://m04.test",
        hmacKey: "m04-test-hmac-".padEnd(32, "h"),
        pepper: "m04-test-pepper-".padEnd(32, "p"),
        familyKey: "fictional-m04-family",
      };
      const auth = new AuthService(pool, settings);
      const app = buildApp(
        parseConfig({ NODE_ENV: "test", DATABASE_URL: url }),
        async () => {},
        async () => {},
        undefined,
        auth,
      );
      const headers = {
        cookie: `__Host-derby_session=${admin}`,
        origin: settings.origin,
        "idempotency-key": randomUUID(),
      };
      try {
        for (const amount of ["0", "-1", "1.5", "01", "1e2", " 1"]) {
          const response = await app.inject({
            method: "POST",
            url: `/api/admin/editions/${id}/matches/${match}/delegated-bets`,
            headers,
            payload: {
              ownerId: ownerAt(2).id,
              delegatedConsent: true,
              selectedParticipantId: a,
              amount,
              powerFactor: 1,
            },
          });
          expect(response.statusCode).toBe(400);
        }
        for (const extra of [
          { delegatedConsent: false },
          { delegatedConsent: true, multiplierCents: "200" },
        ]) {
          const response = await app.inject({
            method: "POST",
            url: `/api/admin/editions/${id}/matches/${match}/delegated-bets`,
            headers,
            payload: {
              ownerId: ownerAt(2).id,
              selectedParticipantId: a,
              amount: "100",
              powerFactor: 1,
              ...extra,
            },
          });
          expect(response.statusCode).toBe(400);
        }
        const family = generateSessionToken();
        await pool.query(
          "INSERT INTO sessions(token_hash,edition_id,kind,expires_at) VALUES($1,$2,'family_viewer',now()+interval '1 day')",
          [tokenDigest(family), id],
        );
        for (const path of [
          `/api/editions/${id}/me`,
          `/api/admin/editions/${id}/participants/${ownerAt(2).id}`,
        ])
          expect(
            (
              await app.inject({
                url: path,
                headers: { cookie: `__Host-derby_session=${family}` },
              })
            ).statusCode,
          ).toBe(403);
        expect(
          (
            await app.inject({
              method: "POST",
              url: `/api/editions/${id}/matches/${match}/bets`,
              headers: { ...headers, cookie: `__Host-derby_session=${family}` },
              payload: {
                selectedParticipantId: a,
                amount: "100",
                powerFactor: 1,
              },
            })
          ).statusCode,
        ).toBe(403);
        expect(
          (
            await app.inject({
              url: `/api/editions/${id}/me?ownerId=${ownerAt(2).id}`,
              headers: { cookie: `__Host-derby_session=${ownerAt(4).token}` },
            })
          ).statusCode,
        ).toBe(400);
        const self = await app.inject({
          url: `/api/editions/${id}/me`,
          headers: { cookie: `__Host-derby_session=${ownerAt(2).token}` },
        });
        expect(self.statusCode).toBe(200);
        expect(self.headers["cache-control"]).toBe("no-store");
        await invariant(0);
      } finally {
        await app.close();
      }
    });
    test("25 distinct owners reserve without stale global versions", async () => {
      const values = await Promise.allSettled(
        owners.slice(2).map((o) => bet(o.token)),
      );
      expect(values.every((r) => r.status === "fulfilled")).toBe(true);
      await invariant(25);
    });
    test("25 requests for one owner and mobile/admin collision reserve once", async () => {
      const owner = ownerAt(2);
      const values = await Promise.allSettled([
        ...Array.from({ length: 25 }, () => bet(owner.token)),
        service.command(admin, id, randomUUID(), {
          type: "bet.delegated",
          matchId: match,
          body: {
            ownerId: owner.id,
            delegatedConsent: true,
            selectedParticipantId: a,
            amount: "100",
            powerFactor: 2,
          },
        }),
      ]);
      expect(values.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      await invariant(1);
    });
    test("UUID replay, lost response receipt, frozen odds and exact all-in", async () => {
      const owner = ownerAt(2),
        key = randomUUID(),
        prior = (await service.snapshot(admin, id)) as EditionSnapshot;
      const first = await bet(owner.token, "1000", 3, key);
      await run("match.betting_closed", { expectedState: "betting_open" });
      expect((await bet(owner.token, "1000", 3, key)).receipt).toEqual(
        first.receipt,
      );
      expect((await service.operation(owner.token, key)).receipt).toEqual(
        first.receipt,
      );
      await expect(bet(owner.token, "1", 3, key)).rejects.toMatchObject({
        code: "IDEMPOTENCY_CONFLICT",
      });
      const after = (await service.snapshot(admin, id)) as EditionSnapshot;
      expect(after.currentMatch?.odds).toEqual(prior.currentMatch?.odds);
      const me = await service.participant(owner.token, id);
      expect(me.wallet).toEqual({
        available: "0",
        committed: "1000",
        wealth: "1000",
      });
      expect(me.powers.find((p) => p.factor === 3)?.status).toBe("reserved");
      await invariant(1);
    });
    test("close first rejects all bets; bet first survives closure", async () => {
      await bet(ownerAt(2).token);
      await run("match.betting_closed", { expectedState: "betting_open" });
      const late = await Promise.allSettled(
        owners.slice(3).map((o) => bet(o.token)),
      );
      expect(late.every((r) => r.status === "rejected")).toBe(true);
      await invariant(1);
    });
    test("closing and burst serialize to a complete committed prefix", async () => {
      const values = await Promise.allSettled([
        run("match.betting_closed", { expectedState: "betting_open" }),
        ...owners.slice(2).map((o) => bet(o.token)),
      ]);
      expect(values[0]?.status).toBe("fulfilled");
      const count = values
        .slice(1)
        .filter((r) => r.status === "fulfilled").length;
      await invariant(count);
      await expect(bet(ownerAt(2).token)).rejects.toMatchObject({
        code: "BETTING_CLOSED",
      });
    });
    test("selection, insufficient funds, eligibility, consent, privacy and no public bet leakage", async () => {
      const runner = owners.find((o) => o.id === b);
      if (!runner) throw new Error("Missing runner");
      await expect(bet(runner.token)).rejects.toMatchObject({
        code: "INVALID_SELECTION",
      });
      await expect(bet(ownerAt(2).token, "1001")).rejects.toMatchObject({
        code: "INSUFFICIENT_BALANCE",
      });
      await pool.query(
        "UPDATE edition_participants SET can_bet=false WHERE edition_id=$1 AND participant_id=$2",
        [id, ownerAt(3).id],
      );
      await expect(bet(ownerAt(3).token)).rejects.toMatchObject({
        code: "BETTOR_INELIGIBLE",
      });
      await expect(
        service.command(admin, id, randomUUID(), {
          type: "bet.delegated",
          matchId: match,
          body: {
            ownerId: ownerAt(2).id,
            delegatedConsent: false,
            selectedParticipantId: a,
            amount: "100",
            powerFactor: 2,
          },
        } as unknown as EditionCommand),
      ).rejects.toBeDefined();
      await bet(ownerAt(2).token, "100", 2);
      const self = await service.participant(ownerAt(4).token, id);
      expect(self.betHistory).toEqual([]);
      expect(self.walletTransactions).toHaveLength(1);
      await expect(
        service.participant(ownerAt(4).token, id, ownerAt(2).id),
      ).rejects.toMatchObject({ status: 403 });
      const publicState = await service.snapshot(ownerAt(4).token, id);
      expect(publicState).not.toHaveProperty("activeBets");
      expect(JSON.stringify(publicState)).not.toContain("available_balance");
      expect(JSON.stringify(publicState)).not.toContain('"ownerId"');
      const detail = await service.participant(admin, id, ownerAt(2).id);
      expect(detail.betHistory).toHaveLength(1);
      expect(JSON.stringify(detail)).not.toMatch(
        /pin_hash|token_hash|access_code_digest/,
      );
      await invariant(1);
    });
  });
}
