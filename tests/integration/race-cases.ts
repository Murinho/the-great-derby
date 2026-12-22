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
import {
  generateSessionToken,
  tokenDigest,
} from "../../apps/server/src/auth/credentials.js";
import {
  type EditionCommand,
  EditionService,
} from "../../apps/server/src/editions/service.js";
import { DEFAULT_CHARACTER } from "../../packages/contracts/src/auth.js";
export function registerRaceCases(url: string | undefined) {
  if (!url || !new URL(url).pathname.endsWith("_test"))
    throw new Error("Dedicated *_test required");
  describe("M05 independent PostgreSQL connections", () => {
    let now: Date;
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
      service = new EditionService(pool, () => now);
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
      now = new Date();
      admin = await account("admin");
      id = (
        await service.create(admin, randomUUID(), {
          year: 2097,
          title: "Ficción M04",
        })
      ).receipt.result.editionId;
      owners = [];
      for (let i = 0; i < 5; i++) {
        const pid = (
          await pool.query(
            "INSERT INTO participants(default_display_name,default_character) VALUES($1,$2) RETURNING id",
            [`Ficción M04 ${i}`, DEFAULT_CHARACTER],
          )
        ).rows[0].id as number;
        owners.push({ id: pid, token: await account("player", pid) });
        await run("roster.added", {
          participantId: pid,
          canRace: i < (context.task.name.startsWith("boundary:") ? 4 : 2),
          canBet: i !== 4,
          initialRating:
            i < (context.task.name.startsWith("boundary:") ? 4 : 2)
              ? "1500.000000000000"
              : null,
          ratingSource:
            i < (context.task.name.startsWith("boundary:") ? 4 : 2)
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
    for (const target of ["current", "frozen"] as const) {
      test.each(["0.000000000000", "1199.999999999999", "1800.000000000001"])(
        `invalid ${target} Elo %s rejects settlement without partial writes`,
        async (rating) => {
          await provisional();
          if (target === "current")
            await pool.query(
              "UPDATE edition_participants SET current_rating=$3 WHERE edition_id=$1 AND participant_id=$2",
              [id, a, rating],
            );
          else
            await pool.query(
              "UPDATE matches SET rating_a_before=$2 WHERE id=$1",
              [match, rating],
            );
          const before = await dump();
          await expect(settle()).rejects.toMatchObject({
            code: "ELO_RATING_OUT_OF_RANGE",
          });
          expect(await dump()).toEqual(before);
        },
      );
    }
    for (const side of ["a", "b"] as const) {
      test.each([
        [
          "1800.000000000000",
          "1500.000000000000",
          "1800.000000000000",
          "1500.000000000000",
        ],
        [
          "1500.000000000000",
          "1200.000000000000",
          "1500.000000000000",
          "1200.000000000000",
        ],
        [
          "1200.000000000000",
          "1200.000000000000",
          "1200.000000000000",
          "1200.000000000000",
        ],
        [
          "1799.999999999999",
          "1500.000000000000",
          "1800.000000000000",
          "1499.999999999999",
        ],
        [
          "1500.000000000000",
          "1200.000000000001",
          "1500.000000000001",
          "1200.000000000000",
        ],
      ])(
        `unopened Elo boundary: side ${side} wins at %s against %s`,
        async (winnerBefore, loserBefore, winnerAfter, loserAfter) => {
          const winner = side === "a" ? a : b;
          const loser = side === "a" ? b : a;
          // Disposable fixture only: set ratings before freezing the duel.
          await pool.query(
            "UPDATE edition_participants SET initial_rating=CASE participant_id WHEN $2 THEN $4::numeric ELSE $5::numeric END,current_rating=CASE participant_id WHEN $2 THEN $4::numeric ELSE $5::numeric END,rating_source='custom' WHERE edition_id=$1 AND participant_id IN($2,$3)",
            [id, winner, loser, winnerBefore, loserBefore],
          );
          await run("match.betting_opened");
          await provisional(winner);
          const key = randomUUID();
          const body = await settleInput();
          const committed = await settle(key, body);
          expect((await settle(key, body)).receipt).toEqual(committed.receipt);

          const ratings = (
            await pool.query(
              "SELECT participant_id,current_rating FROM edition_participants WHERE edition_id=$1",
              [id],
            )
          ).rows;
          expect(
            ratings.find((p) => p.participant_id === winner).current_rating,
          ).toBe(winnerAfter);
          expect(
            ratings.find((p) => p.participant_id === loser).current_rating,
          ).toBe(loserAfter);
          const snapshot = await new EditionService(pool, () => now).snapshot(
            admin,
            id,
          );
          const state =
            "publicState" in snapshot ? snapshot.publicState : snapshot;
          expect(state.participants.find((p) => p.id === winner)?.rating).toBe(
            winnerAfter,
          );
          expect(state.participants.find((p) => p.id === loser)?.rating).toBe(
            loserAfter,
          );
          const result = state.tournament.rounds
            .flatMap((r) => r.matches)
            .find((m) => m.id === match)?.result;
          expect(result).toMatchObject({
            ratingABefore: side === "a" ? winnerBefore : loserBefore,
            ratingBBefore: side === "a" ? loserBefore : winnerBefore,
            ratingAAfter: side === "a" ? winnerAfter : loserAfter,
            ratingBAfter: side === "a" ? loserAfter : winnerAfter,
          });
          expect(
            (
              await pool.query(
                "SELECT count(*)::int n FROM settlement_revisions WHERE edition_id=$1",
                [id],
              )
            ).rows[0].n,
          ).toBe(1);
        },
      );
    }
    async function predict(
      index = 2,
      amount = "100",
      powerFactor: 1 | 2 | 3 = 1,
      selected = a,
    ) {
      const owner = owners[index];
      if (!owner) throw new Error("fixture");
      return service.command(owner.token, id, randomUUID(), {
        type: "bet.confirmed",
        matchId: match,
        body: { amount, powerFactor, selectedParticipantId: selected },
      });
    }
    async function start() {
      await run("match.betting_closed", { expectedState: "betting_open" });
      const at = (
        await run("race.started", { expectedState: "betting_closed" })
      ).receipt.result.attempt;
      if (!at) throw new Error("attempt fixture");
      return at;
    }
    async function provisional(winner = a) {
      const attempt = await start();
      now = new Date(Date.parse(attempt.startsAt) + 119000);
      await run("result.provisional", {
        kind: "physical",
        winnerId: winner,
        expectedAttemptId: attempt.id,
        observedFinishMs: 119000,
        timingMethod: "cronómetro",
      });
      return attempt;
    }
    async function settleInput() {
      const m = (await pool.query("SELECT * FROM matches WHERE id=$1", [match]))
        .rows[0];
      return {
        expectedStateVersion: (
          await pool.query("SELECT state_version FROM editions WHERE id=$1", [
            id,
          ])
        ).rows[0].state_version,
        expectedRevision: 0,
        expectedWinnerId: m.provisional_winner_id,
        expectedAttemptId: m.provisional_attempt_id,
      };
    }
    async function settle(
      key = randomUUID(),
      body?: Awaited<ReturnType<typeof settleInput>>,
    ) {
      return service.command(admin, id, key, {
        type: "settlement.confirmed",
        matchId: match,
        body: body ?? (await settleInput()),
      });
    }
    async function reconcile() {
      const rows = (
        await pool.query(
          "SELECT w.*, (SELECT sum(available_delta)::text FROM wallet_transactions t WHERE t.edition_id=w.edition_id AND t.participant_id=w.participant_id) d,(SELECT sum(committed_delta)::text FROM wallet_transactions t WHERE t.edition_id=w.edition_id AND t.participant_id=w.participant_id) c,(SELECT COALESCE(sum(amount),0)::text FROM bets b WHERE b.edition_id=w.edition_id AND b.owner_id=w.participant_id AND b.status='confirmed') reserved FROM wallets w WHERE w.edition_id=$1",
          [id],
        )
      ).rows;
      for (const w of rows) {
        expect(w.available_balance).toBe(w.d);
        expect(w.committed_balance).toBe(w.c);
        expect(w.c).toBe(w.reserved);
        expect(BigInt(w.d)).toBeGreaterThanOrEqual(0n);
        expect(BigInt(w.c)).toBeGreaterThanOrEqual(0n);
      }
    }
    async function dump() {
      const tables = [
        "editions",
        "matches",
        "race_attempts",
        "wallets",
        "wallet_transactions",
        "bets",
        "edition_participants",
        "settlement_revisions",
        "audit_logs",
        "broadcast_state",
        "idempotency_records",
      ];
      const out: Record<string, unknown> = {};
      for (const table of tables)
        out[table] = (
          await pool.query(
            `SELECT to_jsonb(t) row FROM ${table} t ORDER BY to_jsonb(t)::text`,
          )
        ).rows;
      return out;
    }
    test.each([-1, 0, 1])(
      "cancel at startsAt boundary %i ms preserves history and money",
      async (delta) => {
        await predict();
        const before = (
          await service.participant(owners[2]?.token ?? "missing-fixture", id)
        ).wallet;
        const at = await start();
        expect(
          Date.parse(at.startsAt) - Date.parse(at.countdownStartedAt),
        ).toBe(3000);
        expect(Date.parse(at.deadlineAt) - Date.parse(at.startsAt)).toBe(
          120000,
        );
        now = new Date(Date.parse(at.startsAt) + delta);
        await run("race.cancelled", { expectedAttemptId: at.id });
        const m = (
          await pool.query("SELECT * FROM matches WHERE id=$1", [match])
        ).rows[0];
        expect(m.status).toBe(delta < 0 ? "betting_closed" : "repeat");
        expect(
          (await service.participant(owners[2]?.token ?? "missing-fixture", id))
            .wallet,
        ).toEqual(before);
        const next = (await run("race.started", { expectedState: m.status }))
          .receipt.result.attempt;
        if (!next) throw new Error("attempt fixture");
        expect(next.attemptNumber).toBe(2);
        await reconcile();
      },
    );
    test("10 starts serialize; reload and new service retain timestamps; expired phase never awards", async () => {
      await run("match.betting_closed", { expectedState: "betting_open" });
      const version = (
        await pool.query("SELECT state_version FROM editions WHERE id=$1", [id])
      ).rows[0].state_version;
      const results = await Promise.allSettled(
        Array.from({ length: 10 }, () =>
          service.command(admin, id, randomUUID(), {
            type: "race.started",
            matchId: match,
            body: {
              expectedStateVersion: version,
              expectedState: "betting_closed",
            },
          }),
        ),
      );
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const at = (await pool.query("SELECT * FROM race_attempts")).rows[0];
      now = new Date(at.deadline_at.getTime() + 5000);
      const restarted = new EditionService(pool, () => now);
      const snapshot = await restarted.snapshot(admin, id, true);
      expect("activeAttempt" in snapshot && snapshot.activeAttempt?.phase).toBe(
        "expired",
      );
      expect(
        (await pool.query("SELECT count(*)::int n FROM settlement_revisions"))
          .rows[0].n,
      ).toBe(0);
    });
    test.each([
      "timeout",
      "both_failed",
      "tie",
      "false_start",
      "external_interference",
      "arbitration_uncertain",
      "other",
    ])(
      "repeat %s leaves financial/rating context unchanged",
      async (reason) => {
        await predict(2, "100", 3);
        const at = await start();
        const before = await dump();
        now = new Date(
          Date.parse(reason === "timeout" ? at.deadlineAt : at.startsAt) + 1000,
        );
        await run("race.repeated", {
          expectedAttemptId: at.id,
          reason,
          explanation: "Decisión arbitral de ensayo",
        });
        const after = await dump();
        for (const table of [
          "wallets",
          "wallet_transactions",
          "bets",
          "edition_participants",
          "settlement_revisions",
        ])
          expect(after[table]).toEqual(before[table]);
        expect(
          (
            await pool.query(
              "SELECT multiplier_a_cents FROM matches WHERE id=$1",
              [match],
            )
          ).rows[0].multiplier_a_cents,
        ).toBe("200");
        await reconcile();
      },
    );
    test("physical provisional correction, late entry at 119 seconds and exact win/loss Elo settlement", async () => {
      await predict(2, "100", 1, a);
      await predict(3, "100", 2, b);
      const at = await provisional(b);
      now = new Date(Date.parse(at.deadlineAt) + 20000);
      await run("result.provisional", {
        kind: "physical",
        winnerId: a,
        expectedAttemptId: at.id,
        observedFinishMs: 119000,
        timingMethod: "cronómetro físico",
      });
      expect(
        (await pool.query("SELECT count(*)::int n FROM settlement_revisions"))
          .rows[0].n,
      ).toBe(0);
      await settle();
      await reconcile();
      const p = await service.participant(
        owners[2]?.token ?? "missing-fixture",
        id,
      );
      expect(p.wallet).toEqual({
        available: "1100",
        committed: "0",
        wealth: "1100",
      });
      expect(p.betHistory[0]?.payout).toBe("200");
      expect(
        p.walletTransactions.map((t) => [t.kind, t.availableAfter]),
      ).toEqual([
        ["bet_won", "1100"],
        ["bet_reserved", "900"],
        ["initial_credit", "1000"],
      ]);
      const lost = await service.participant(
        owners[3]?.token ?? "missing-fixture",
        id,
      );
      expect(
        lost.walletTransactions.map((t) => [t.kind, t.availableAfter]),
      ).toEqual([
        ["bet_lost", "900"],
        ["bet_reserved", "900"],
        ["initial_credit", "1000"],
      ]);
      expect(
        (await service.participant(owners[3]?.token ?? "missing-fixture", id))
          .wallet?.available,
      ).toBe("900");
      const ratings = (
        await pool.query(
          "SELECT participant_id,current_rating FROM edition_participants WHERE participant_id IN($1,$2)",
          [a, b],
        )
      ).rows;
      expect(ratings.find((p) => p.participant_id === a).current_rating).toBe(
        "1516.000000000000",
      );
      expect(ratings.find((p) => p.participant_id === b).current_rating).toBe(
        "1484.000000000000",
      );
      const snapshot = await service.snapshot(admin, id, true);
      expect(
        "recentSettlements" in snapshot && snapshot.recentSettlements,
      ).toHaveLength(1);
      expect(snapshot).not.toHaveProperty("publicState.wallet");
      const loser = owners.find((o) => o.id === b);
      if (!loser) throw new Error("loser fixture");
      expect(
        (await service.participant(loser.token, id)).identity.sportingStatus,
      ).toBe("eliminated");
    });
    test("historical available uses the complete scoped ledger ID order, independently of timestamps", async () => {
      await predict(2, "100", 3);
      await provisional();
      await settle();
      // Deliberately misleading timestamps in the disposable fixture: sequence
      // order under the Edition lock remains authoritative, not wall-clock time.
      await pool.query(
        "UPDATE wallet_transactions SET created_at=now()-id*interval '1 second'",
      );
      const own = await service.participant(
        owners[2]?.token ?? "missing-fixture",
        id,
      );
      expect(
        own.walletTransactions.map((t) => [t.kind, t.availableAfter]),
      ).toEqual([
        ["bet_won", "1300"],
        ["bet_reserved", "900"],
        ["initial_credit", "1000"],
      ]);
      const untouched = await service.participant(
        owners[3]?.token ?? "missing-fixture",
        id,
      );
      expect(
        untouched.walletTransactions.map((t) => [t.kind, t.availableAfter]),
      ).toEqual([["initial_credit", "1000"]]);
    });
    test("10 concurrent settlements different keys, replay and changed intent", async () => {
      await predict(2, "100", 3);
      await provisional();
      const body = await settleInput(),
        keys = Array.from({ length: 10 }, () => randomUUID());
      const calls = keys.map((key) => settle(key, body));
      let events = 0;
      service.listeners.add(() => events++);
      const results = await Promise.allSettled(calls);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const key = keys[results.findIndex((r) => r.status === "fulfilled")];
      if (!key) throw new Error("winner key");
      expect(events).toBe(1);
      const snap = await dump();
      await settle(key, body);
      expect(await dump()).toEqual(snap);
      await expect(
        settle(key, { ...body, expectedWinnerId: b }),
      ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
      expect(
        (
          await pool.query(
            "SELECT count(*)::int n FROM settlement_revisions WHERE is_effective",
          )
        ).rows[0].n,
      ).toBe(1);
      expect(
        (await service.participant(owners[2]?.token ?? "missing-fixture", id))
          .wallet?.available,
      ).toBe("1300");
      await reconcile();
    });
    test.each([
      "expectedWinnerId",
      "expectedAttemptId",
      "expectedRevision",
      "expectedStateVersion",
    ] as const)("stale %s rejected without effects", async (field) => {
      await provisional();
      const body = await settleInput();
      const before = await dump();
      await expect(
        settle(randomUUID(), {
          ...body,
          [field]: field === "expectedStateVersion" ? "0" : 999999,
        }),
      ).rejects.toMatchObject({ code: "STALE_COMMAND" });
      expect(await dump()).toEqual(before);
    });
    test.each([
      "wallets",
      "wallet_transactions",
      "bets",
      "edition_participants",
      "matches",
      "settlement_revisions",
      "audit_logs",
      "broadcast_state",
      "idempotency_records",
    ])(
      "failure at %s rolls every effect and notification back",
      async (table) => {
        await predict();
        await provisional();
        const before = await dump();
        await pool.query(
          "CREATE FUNCTION m05_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected'; END $$",
        );
        await pool.query(
          `CREATE TRIGGER m05_failure BEFORE ${table === "wallet_transactions" || table === "audit_logs" ? "INSERT" : "UPDATE"} ON ${table} FOR EACH ROW EXECUTE FUNCTION m05_fail()`,
        );
        let events = 0;
        service.listeners.add(() => events++);
        try {
          await expect(settle()).rejects.toThrow();
          expect(await dump()).toEqual(before);
          expect(events).toBe(0);
        } finally {
          await pool.query(`DROP TRIGGER m05_failure ON ${table}`);
          await pool.query("DROP FUNCTION m05_fail()");
        }
      },
    );
    test("forfeit refunds power and uses latest edited reason", async () => {
      await predict(2, "100", 3);
      await run("match.betting_closed", { expectedState: "betting_open" });
      await run("result.provisional", {
        kind: "forfeit",
        winnerId: a,
        expectedAttemptId: null,
        reason: "Motivo anterior",
      });
      await run("result.provisional", {
        kind: "forfeit",
        winnerId: b,
        expectedAttemptId: null,
        reason: "Motivo vigente",
      });
      await settle();
      await reconcile();
      expect(
        (
          await pool.query(
            "SELECT reason,elo_a_after FROM settlement_revisions",
          )
        ).rows[0],
      ).toEqual({ reason: "Motivo vigente", elo_a_after: null });
      const p = await service.participant(
        owners[2]?.token ?? "missing-fixture",
        id,
      );
      expect(p.wallet?.available).toBe("1000");
      expect(p.powers.find((p) => p.factor === 3)?.status).toBe("available");
      expect(p.betHistory[0]?.payout).toBe("100");
      expect(
        p.walletTransactions.map((t) => [t.kind, t.availableAfter]),
      ).toEqual([
        ["bet_refunded", "1000"],
        ["bet_reserved", "900"],
        ["initial_credit", "1000"],
      ]);
    });
    test("unopened forfeit has no odds/attempt/opening or Elo", async () => {
      await run("result.provisional", {
        kind: "forfeit",
        winnerId: a,
        expectedAttemptId: null,
        reason: "Retiro antes de apertura",
      });
      await settle();
      const m = (await pool.query("SELECT * FROM matches WHERE id=$1", [match]))
        .rows[0];
      expect(m.betting_opened_at).toBeNull();
      expect(m.multiplier_a_cents).toBeNull();
      expect(m.probability_a).toBeNull();
      expect(
        (await pool.query("SELECT count(*)::int n FROM race_attempts")).rows[0]
          .n,
      ).toBe(0);
      expect(
        (await pool.query("SELECT elo_a_after FROM settlement_revisions"))
          .rows[0].elo_a_after,
      ).toBeNull();
    });
    test("boundary: presenting next preserves reversibility; unopened forfeit locks prior and advances correct slot", async () => {
      await provisional();
      const first = match;
      await settle();
      const firstRow = (
        await pool.query("SELECT * FROM matches WHERE id=$1", [first])
      ).rows[0];
      if (firstRow.next_match_id) {
        expect(
          (
            await pool.query("SELECT * FROM matches WHERE id=$1", [
              firstRow.next_match_id,
            ])
          ).rows[0][
            firstRow.next_match_slot === 1
              ? "participant_a_id"
              : "participant_b_id"
          ],
        ).toBe(a);
      }
      match = (
        await pool.query(
          "SELECT id FROM matches WHERE status='scheduled' ORDER BY round_number,execution_order LIMIT 1",
        )
      ).rows[0].id;
      await run("match.presented");
      expect(
        (await pool.query("SELECT status FROM matches WHERE id=$1", [first]))
          .rows[0].status,
      ).toBe("settled");
      const next = (
        await pool.query("SELECT * FROM matches WHERE id=$1", [match])
      ).rows[0];
      await run("result.provisional", {
        kind: "forfeit",
        winnerId: next.participant_a_id,
        expectedAttemptId: null,
        reason: "Retiro siguiente",
      });
      await settle();
      expect(
        (await pool.query("SELECT status FROM matches WHERE id=$1", [first]))
          .rows[0].status,
      ).toBe("locked");
      expect(
        (
          await pool.query(
            "SELECT count(*)::int n FROM matches WHERE status='settled'",
          )
        ).rows[0].n,
      ).toBe(1);
    });
    test.each([
      ["100", "180", 1, "180"],
      ["100", "180", 2, "260"],
      ["100", "180", 3, "340"],
      ["3", "150", 1, "4"],
      ["3", "150", 2, "6"],
      ["3", "150", 3, "7"],
      ["1000", "200", 3, "4000"],
      [
        "100000000000000000000000000000000000000000000000000000001",
        "180",
        3,
        "340000000000000000000000000000000000000000000000000000003",
      ],
    ] as const)(
      "real PG exact A=%s m=%s B=%s",
      async (amount, odds, power, total) => {
        const owner = owners[2];
        if (!owner) throw new Error("fixture");
        if (BigInt(amount) > 1000n) {
          await pool.query(
            "UPDATE wallets SET available_balance=$3 WHERE edition_id=$1 AND participant_id=$2",
            [id, owner.id, amount],
          );
          await pool.query(
            "UPDATE wallet_transactions SET available_delta=$3 WHERE edition_id=$1 AND participant_id=$2 AND kind='initial_credit'",
            [id, owner.id, amount],
          );
        }
        // Deliberate frozen-odds numerical fixture; no production command edits odds.
        await pool.query(
          "UPDATE matches SET multiplier_a_cents=$2 WHERE id=$1",
          [match, odds],
        );
        await predict(2, amount, power);
        await provisional();
        await settle();
        await reconcile();
        const person = await service.participant(owner.token, id);
        expect(person.betHistory[0]?.payout).toBe(total);
        expect(person.walletTransactions.map((t) => t.availableAfter)).toEqual([
          (BigInt(amount) > 1000n
            ? BigInt(total)
            : 1000n - BigInt(amount) + BigInt(total)
          ).toString(),
          (BigInt(amount) > 1000n ? 0n : 1000n - BigInt(amount)).toString(),
          BigInt(amount) > 1000n ? amount : "1000",
        ]);
        expect(person.wallet?.available).toBe(
          (BigInt(amount) > 1000n
            ? BigInt(total)
            : 1000n - BigInt(amount) + BigInt(total)
          ).toString(),
        );
      },
    );
    test("ranking competition ties, exact huge sorting, reservation invariance and sanitized public projection", async () => {
      const wealthy = "100000000000000000000000000000000000000001";
      await pool.query(
        "UPDATE wallets SET available_balance=$2 WHERE edition_id=$1 AND participant_id=$3",
        [id, wealthy, owners[2]?.id],
      );
      await pool.query(
        "UPDATE wallets SET available_balance=900 WHERE edition_id=$1 AND participant_id=$2",
        [id, owners[1]?.id],
      );
      const before = await service.snapshot(admin, id);
      await predict(2, "100", 2);
      const after = await service.snapshot(admin, id);
      if (!("ranking" in before) || !("ranking" in after))
        throw new Error("public fixture");
      expect(after.ranking).toEqual(before.ranking);
      expect(after.ranking.map((r) => r.rank)).toEqual([1, 2, 2, 4]);
      expect(after.ranking[0]?.wealth).toBe(wealthy);
      expect(JSON.stringify(after)).not.toMatch(
        /availableBalance|available_balance|selectedParticipantId|walletTransactions/,
      );
    });
    test("guards reject unauthorized, wrong winner/match/attempt, premature finish and paused command", async () => {
      const attempt = await start(),
        version = (
          await pool.query("SELECT state_version FROM editions WHERE id=$1", [
            id,
          ])
        ).rows[0].state_version;
      const command = {
        type: "result.provisional",
        matchId: match,
        body: {
          kind: "physical",
          expectedStateVersion: version,
          winnerId: a,
          expectedAttemptId: attempt.id,
          observedFinishMs: null,
          timingMethod: null,
        },
      } as EditionCommand;
      await expect(
        service.command(owners[2]?.token ?? "", id, randomUUID(), command),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        service.command(admin, id, randomUUID(), command),
      ).rejects.toMatchObject({ code: "INVALID_MATCH_STATE" });
      now = new Date(Date.parse(attempt.startsAt) + 2000);
      for (const bad of [
        { ...command, matchId: 999999 },
        { ...command, body: { ...command.body, winnerId: 999999 } },
        { ...command, body: { ...command.body, expectedAttemptId: 999999 } },
        {
          ...command,
          body: {
            ...command.body,
            observedFinishMs: 119000,
            timingMethod: "cronómetro",
          },
        },
      ])
        await expect(
          service.command(admin, id, randomUUID(), bad as EditionCommand),
        ).rejects.toThrow();
      await pool.query("UPDATE editions SET paused_at=now() WHERE id=$1", [id]);
      await expect(
        service.command(admin, id, randomUUID(), command),
      ).rejects.toMatchObject({ code: "EDITION_PAUSED" });
    });

    test("nonbettor private snapshot has no financial data", async () => {
      const p = await service.participant(owners[4]?.token ?? "", id);
      expect(p.wallet).toBeNull();
      expect(p.powers).toEqual([]);
      expect(p.betHistory).toEqual([]);
      expect(p.walletTransactions).toEqual([]);
    });
    test("historical refunded bet remains bound to its original revision", async () => {
      await predict(2, "100", 3);
      await run("match.betting_closed", { expectedState: "betting_open" });
      await run("result.provisional", {
        kind: "forfeit",
        winnerId: a,
        expectedAttemptId: null,
        reason: "Fixture devolución anterior",
      });
      await settle();
      const oldBet = (await pool.query("SELECT * FROM bets")).rows[0],
        oldLedger = (
          await pool.query("SELECT * FROM wallet_transactions ORDER BY id")
        ).rows;
      // Recovery history fixture only: M06 void/rollback endpoints are not implemented.
      await pool.query(
        "UPDATE settlement_revisions SET kind='void',winner_id=NULL,is_effective=false WHERE id=$1",
        [oldBet.settlement_revision_id],
      );
      await pool.query(
        "UPDATE matches SET status='repeat',provisional_winner_id=NULL,provisional_result_kind=NULL,provisional_attempt_id=NULL WHERE id=$1",
        [match],
      );
      const at = (await run("race.started", { expectedState: "repeat" }))
        .receipt.result.attempt;
      if (!at) throw new Error("attempt");
      now = new Date(Date.parse(at.startsAt) + 1000);
      await run("result.provisional", {
        kind: "physical",
        winnerId: a,
        expectedAttemptId: at.id,
        observedFinishMs: null,
        timingMethod: null,
      });
      const input = await settleInput();
      await settle(randomUUID(), { ...input, expectedRevision: 1 });
      expect((await pool.query("SELECT * FROM bets")).rows[0]).toEqual(oldBet);
      expect(
        (await pool.query("SELECT * FROM wallet_transactions ORDER BY id"))
          .rows,
      ).toEqual(oldLedger);
      await reconcile();
    });

    test("same-key concurrent replay returns ten identical receipts with one commit", async () => {
      await predict();
      await provisional();
      const input = await settleInput(),
        key = randomUUID();
      let events = 0;
      service.listeners.add(() => events++);
      const receipts = await Promise.all(
        Array.from({ length: 10 }, () => settle(key, input)),
      );
      expect(
        receipts.every(
          (r) =>
            JSON.stringify(r.receipt) === JSON.stringify(receipts[0]?.receipt),
        ),
      ).toBe(true);
      expect(events).toBe(1);
      await reconcile();
    });
    test("two administrators cannot create two effective settlements", async () => {
      await provisional();
      const second = await account("admin"),
        input = await settleInput();
      const results = await Promise.allSettled(
        Array.from({ length: 10 }, (_, i) =>
          service.command(i % 2 ? second : admin, id, randomUUID(), {
            type: "settlement.confirmed",
            matchId: match,
            body: input,
          }),
        ),
      );
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(
        (
          await pool.query(
            "SELECT count(*)::int n FROM settlement_revisions WHERE is_effective",
          )
        ).rows[0].n,
      ).toBe(1);
    });
    test("boundary: next opening locks actual prior settlement with zero bets", async () => {
      await provisional();
      const first = match;
      await settle();
      match = (
        await pool.query(
          "SELECT id FROM matches WHERE status='scheduled' ORDER BY round_number,execution_order LIMIT 1",
        )
      ).rows[0].id;
      await run("match.presented");
      expect(
        (await pool.query("SELECT status FROM matches WHERE id=$1", [first]))
          .rows[0].status,
      ).toBe("settled");
      await run("match.betting_opened");
      expect(
        (await pool.query("SELECT status FROM matches WHERE id=$1", [first]))
          .rows[0].status,
      ).toBe("locked");
      expect(
        (
          await pool.query(
            "SELECT count(*)::int n FROM bets WHERE match_id=$1",
            [match],
          )
        ).rows[0].n,
      ).toBe(0);
    });
    test("result preserves frozen identity after permitted cosmetic changes", async () => {
      await provisional();
      await settle();
      const previous = (
        await pool.query("SELECT profile_a_snapshot FROM matches WHERE id=$1", [
          match,
        ])
      ).rows[0].profile_a_snapshot;
      await pool.query(
        "UPDATE edition_participants SET display_name='Cambio cosmético posterior' WHERE edition_id=$1 AND participant_id=$2",
        [id, a],
      );
      const snapshot = await service.snapshot(admin, id);
      if (!("tournament" in snapshot)) throw new Error("public fixture");
      const result = snapshot.tournament.rounds
        .flatMap((r) => r.matches)
        .find((m) => m.id === match)?.result;
      expect(result?.profileA).toEqual(previous);
    });
  });
}
