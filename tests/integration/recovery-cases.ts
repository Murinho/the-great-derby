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
import {
  FinalSnapshot,
  LogicalExport,
} from "../../packages/contracts/src/tournament.js";
import { predictionPreview } from "../../packages/domain/src/economy.js";

export function registerRecoveryCases(url: string | undefined) {
  if (!url || !new URL(url).pathname.endsWith("_test"))
    throw new Error("Dedicated *_test required");
  describe("M06 recovery on real PostgreSQL", () => {
    let pool: pg.Pool,
      service: EditionService,
      admin: string,
      actor: number,
      id: number,
      now: Date,
      players: { id: number; token: string }[],
      ms: number[];
    beforeAll(() => {
      pool = new pg.Pool({ connectionString: url, max: 15 });
      service = new EditionService(pool, () => now);
    });
    afterAll(() => pool.end());
    async function account(pid: number | null = null) {
      const a = (
        await pool.query(
          "INSERT INTO accounts(participant_id,access_code_digest,pin_hash,role) VALUES($1,$2,'fictional',$3) RETURNING id",
          [pid, Buffer.from(randomUUID()), pid ? "player" : "admin"],
        )
      ).rows[0];
      const token = generateSessionToken();
      await pool.query(
        "INSERT INTO sessions(token_hash,account_id,kind,credential_version,expires_at) VALUES($1,$2,'account',1,now()+interval '1 day')",
        [tokenDigest(token), a.id],
      );
      return { token, id: a.id };
    }
    async function version() {
      return (
        await pool.query("SELECT state_version FROM editions WHERE id=$1", [id])
      ).rows[0].state_version as string;
    }
    async function run(
      type: EditionCommand["type"],
      matchId = ms[0] ?? 0,
      body: Record<string, unknown> = {},
      key = randomUUID(),
      token = admin,
    ) {
      return service.command(token, id, key, {
        type,
        matchId,
        body: {
          ...([
            "bet.delegated",
            "bet.confirmed",
            "match.betting_closed",
          ].includes(type)
            ? {}
            : { expectedStateVersion: await version() }),
          ...(type === "match.betting_closed"
            ? { expectedState: "betting_open" }
            : {}),
          ...body,
        },
      } as EditionCommand);
    }
    async function snapshot() {
      return (await service.snapshot(
        admin,
        id,
        true,
      )) as import("../../packages/contracts/src/tournament.js").AdminSnapshot;
    }
    async function all() {
      const data: Record<string, unknown> = {};
      for (const table of [
        "editions",
        "edition_participants",
        "matches",
        "race_attempts",
        "wallets",
        "bets",
        "wallet_transactions",
        "settlement_revisions",
        "idempotency_records",
        "audit_logs",
        "broadcast_state",
      ])
        data[table] = (
          await pool.query(
            `SELECT row_to_json(t) row FROM ${table} t ORDER BY row_to_json(t)::text`,
          )
        ).rows;
      return data;
    }
    beforeEach(async () => {
      await pool.query(
        "TRUNCATE accounts,participants,editions RESTART IDENTITY CASCADE",
      );
      now = new Date();
      const a = await account();
      admin = a.token;
      actor = a.id;
      id = (
        await service.create(admin, randomUUID(), {
          year: 2026,
          title: "Ficción canónica M06",
        })
      ).receipt.result.editionId;
      players = [];
      ms = [];
      for (const name of [
        "Ana",
        "Bruno",
        "Carlos",
        "Diego",
        "Elena",
        "Fernando",
      ]) {
        const pid = (
          await pool.query(
            "INSERT INTO participants(default_display_name,default_character) VALUES($1,$2) RETURNING id",
            [name, DEFAULT_CHARACTER],
          )
        ).rows[0].id;
        players.push({ id: pid, token: (await account(pid)).token });
        await run("roster.added", 0, {
          participantId: pid,
          canRace: true,
          canBet: true,
          initialRating: "1500.000000000000",
          ratingSource: "new_default",
          ratingSourceEditionId: null,
        });
      }
      // Precisely the approved 05.6 topology; structural byes into slot A.
      for (const [round, pos, order, a, b] of [
        [1, 2, 1, 3, 4],
        [1, 4, 2, 5, 6],
        [2, 1, 1, 1, null],
        [2, 2, 2, 2, null],
        [3, 1, 1, null, null],
      ])
        ms.push(
          (
            await pool.query(
              "INSERT INTO matches(edition_id,round_number,bracket_position,execution_order,participant_a_id,participant_b_id) VALUES($1,$2,$3,$4,$5,$6) RETURNING id",
              [id, round, pos, order, a, b],
            )
          ).rows[0].id,
        );
      for (const [i, next, slot] of [
        [0, 2, 2],
        [1, 3, 2],
        [2, 4, 1],
        [3, 4, 2],
      ])
        await pool.query(
          "UPDATE matches SET next_match_id=$2,next_match_slot=$3 WHERE id=$1",
          [ms[i ?? 0], ms[next ?? 0], slot],
        );
      await run("bracket.confirmed");
      await run("edition.started");
    });
    async function open(match = ms[0] as number) {
      await run("match.presented", match);
      await run("match.betting_opened", match);
    }
    async function bet(
      owner: number,
      selected: number,
      amount = "100",
      powerFactor: 1 | 2 | 3 = 1,
      match = ms[0] as number,
    ) {
      const p = players.find((p) => p.id === owner);
      if (!p) throw new Error("fixture");
      return service.command(p.token, id, randomUUID(), {
        type: "bet.confirmed",
        matchId: match,
        body: { selectedParticipantId: selected, amount, powerFactor },
      });
    }
    async function physical(winner: number, match = ms[0] as number) {
      const m = (
        await pool.query("SELECT status FROM matches WHERE id=$1", [match])
      ).rows[0];
      if (m.status === "scheduled") await open(match);
      if (m.status !== "repeat")
        await run("match.betting_closed", match, {
          expectedState: "betting_open",
        });
      const at = (
        await run("race.started", match, {
          expectedState: m.status === "repeat" ? "repeat" : "betting_closed",
        })
      ).receipt.result.attempt;
      if (!at) throw new Error("fixture");
      now = new Date(Date.parse(at.startsAt) + 1000);
      await run("result.provisional", match, {
        kind: "physical",
        winnerId: winner,
        expectedAttemptId: at.id,
        observedFinishMs: 1000,
        timingMethod: "cronómetro de ensayo",
      });
      return at;
    }
    async function settle(match = ms[0] as number) {
      const m = (await pool.query("SELECT * FROM matches WHERE id=$1", [match]))
          .rows[0],
        n = (
          await pool.query(
            "SELECT COALESCE(max(revision_number),0)::int n FROM settlement_revisions WHERE match_id=$1",
            [match],
          )
        ).rows[0].n;
      return run("settlement.confirmed", match, {
        expectedWinnerId: m.provisional_winner_id,
        expectedAttemptId: m.provisional_attempt_id,
        expectedRevision: n,
      });
    }
    async function rollback(match = ms[0] as number) {
      const r = (
        await pool.query(
          "SELECT id FROM settlement_revisions WHERE match_id=$1 AND is_effective",
          [match],
        )
      ).rows[0];
      return run("settlement.reversed", match, {
        targetRevisionId: r?.id ?? 1,
        reason: "Corregir ganador de ensayo",
        confirm: true,
      });
    }
    async function officialVoid(match = ms[0] as number) {
      const a = (
        await pool.query(
          "SELECT id FROM race_attempts WHERE match_id=$1 ORDER BY attempt_number DESC LIMIT 1",
          [match],
        )
      ).rows[0];
      return run("match.voided", match, {
        expectedAttemptId: a?.id ?? null,
        reason: "Interrupción de ensayo",
        confirm: true,
      });
    }
    async function forfeit(winner: number, match = ms[0] as number) {
      const a = (
        await pool.query(
          "SELECT id FROM race_attempts WHERE match_id=$1 ORDER BY attempt_number DESC LIMIT 1",
          [match],
        )
      ).rows[0];
      await run("result.provisional", match, {
        kind: "forfeit",
        winnerId: winner,
        expectedAttemptId: a?.id ?? null,
        reason: "Retiro válido de ensayo",
      });
      return settle(match);
    }
    test("new Elo policy freezes unequal quotes, pays preview exactly and restores recorded ratings", async () => {
      const match = ms[0];
      if (!match) throw new Error("fixture");
      const m = (
        await pool.query(
          "SELECT participant_a_id a,participant_b_id b FROM matches WHERE id=$1",
          [match],
        )
      ).rows[0];
      await pool.query(
        "UPDATE edition_participants SET initial_rating=CASE participant_id WHEN $2 THEN 1700 ELSE 1300 END,current_rating=CASE participant_id WHEN $2 THEN 1700 ELSE 1300 END,rating_source='custom' WHERE edition_id=$1 AND participant_id IN($2,$3)",
        [id, m.a, m.b],
      );
      await open(match);
      const frozen = (
        await pool.query(
          "SELECT rating_a_before,rating_b_before,probability_a,multiplier_a_cents,multiplier_b_cents FROM matches WHERE id=$1",
          [match],
        )
      ).rows[0];
      expect(frozen.multiplier_a_cents).toBe("140");
      expect(frozen.multiplier_b_cents).toBe("351");
      await bet(m.b, m.b, "100", 3, match);
      const preview = predictionPreview(
        100n,
        BigInt(frozen.multiplier_b_cents),
        3,
      );
      await physical(m.b, match);
      await settle(match);
      const ratings = async () =>
        (
          await pool.query(
            "SELECT current_rating FROM edition_participants WHERE edition_id=$1 AND participant_id IN($2,$3) ORDER BY participant_id",
            [id, m.a, m.b],
          )
        ).rows.map((r) => r.current_rating);
      expect(await ratings()).toEqual([
        "1677.111911966426",
        "1322.888088033574",
      ]);
      expect(
        (
          await pool.query(
            "SELECT available_delta FROM wallet_transactions WHERE edition_id=$1 AND kind='bet_won'",
            [id],
          )
        ).rows[0].available_delta,
      ).toBe(preview.totalReturn.toString());
      await rollback(match);
      expect(await ratings()).toEqual([
        "1700.000000000000",
        "1300.000000000000",
      ]);
      expect(
        (
          await pool.query(
            "SELECT rating_a_before,rating_b_before,probability_a,multiplier_a_cents,multiplier_b_cents FROM matches WHERE id=$1",
            [match],
          )
        ).rows[0],
      ).toEqual(frozen);
    });
    test("canonical six runners: wrong rev1 → exact reversal rev2 → correct rev3 → five matches → immutable archive", async () => {
      await open();
      await run("bet.delegated", ms[0], {
        ownerId: 1,
        selectedParticipantId: 3,
        amount: "100",
        powerFactor: 2,
        delegatedConsent: true,
      });
      await bet(3, 3);
      await bet(4, 4, "100", 3);
      await bet(5, 4, "50");
      const before = (await snapshot()).publicState.ranking;
      expect(before.map((r) => r.rank)).toEqual([1, 1, 1, 1, 1, 1]);
      await run("match.betting_closed");
      const failed = (
        await run("race.started", ms[0], { expectedState: "betting_closed" })
      ).receipt.result.attempt;
      if (!failed) throw new Error("fixture");
      now = new Date(Date.parse(failed.startsAt) + 1000);
      await run("race.repeated", ms[0], {
        expectedAttemptId: failed.id,
        reason: "both_failed",
      });
      await physical(4);
      const rev1 = (await settle()).receipt.result.revision;
      expect(rev1?.revisionNumber).toBe(1);
      expect(
        (
          await pool.query(
            "SELECT available_balance,committed_balance FROM wallets ORDER BY participant_id",
          )
        ).rows.map((w) => [w.available_balance, w.committed_balance]),
      ).toEqual([
        ["900", "0"],
        ["1000", "0"],
        ["900", "0"],
        ["1300", "0"],
        ["1050", "0"],
        ["1000", "0"],
      ]);
      expect(
        (
          await pool.query(
            "SELECT participant_id,current_rating FROM edition_participants WHERE participant_id IN (3,4) ORDER BY participant_id",
          )
        ).rows,
      ).toEqual([
        { participant_id: 3, current_rating: "1484.000000000000" },
        { participant_id: 4, current_rating: "1516.000000000000" },
      ]);
      expect(
        (
          await pool.query("SELECT participant_b_id FROM matches WHERE id=$1", [
            ms[2],
          ])
        ).rows[0].participant_b_id,
      ).toBe(4);
      await run("match.presented", ms[1]);
      const unchanged = await all();
      for (const [matchId, targetRevisionId] of [
        [ms[0], (rev1?.revisionId ?? 0) + 1000],
        [ms[1], rev1?.revisionId],
      ] as const)
        await expect(
          run("settlement.reversed", matchId, {
            targetRevisionId,
            reason: "Referencia incorrecta de ensayo",
            confirm: true,
          }),
        ).rejects.toMatchObject({ code: "ROLLBACK_LOCKED" });
      expect(await all()).toEqual(unchanged);
      await rollback();
      expect((await snapshot()).publicState.currentMatch?.status).toBe(
        "provisional",
      );
      expect(
        (await snapshot()).publicState.leaderboard.find(
          (r) => r.participantId === 1,
        )?.delta,
      ).toBe(4);
      expect(
        (await pool.query("SELECT status FROM matches WHERE id=$1", [ms[1]]))
          .rows[0].status,
      ).toBe("scheduled");
      expect(
        (
          await pool.query(
            "SELECT available_balance,committed_balance FROM wallets ORDER BY participant_id",
          )
        ).rows.map((w) => [w.available_balance, w.committed_balance]),
      ).toEqual([
        ["900", "100"],
        ["1000", "0"],
        ["900", "100"],
        ["900", "100"],
        ["950", "50"],
        ["1000", "0"],
      ]);
      expect(
        (
          await pool.query(
            "SELECT current_rating FROM edition_participants ORDER BY participant_id",
          )
        ).rows.every((p) => p.current_rating === "1500.000000000000"),
      ).toBe(true);
      expect(
        (
          await pool.query("SELECT participant_b_id FROM matches WHERE id=$1", [
            ms[2],
          ])
        ).rows[0].participant_b_id,
      ).toBeNull();
      const state = (await snapshot()).publicState;
      await run("result.provisional", ms[0], {
        kind: "physical",
        winnerId: 3,
        expectedAttemptId: state.currentMatch?.attempt?.id,
        observedFinishMs: 1000,
        timingMethod: "cronómetro de ensayo",
      });
      expect((await settle()).receipt.result.revision?.revisionNumber).toBe(3);
      expect(
        (
          await pool.query(
            "SELECT kind,is_effective FROM settlement_revisions ORDER BY id",
          )
        ).rows,
      ).toEqual([
        { kind: "physical", is_effective: false },
        { kind: "reversal", is_effective: false },
        { kind: "physical", is_effective: true },
      ]);
      expect(
        (
          await pool.query(
            "SELECT participant_id,current_rating FROM edition_participants WHERE participant_id IN (3,4) ORDER BY participant_id",
          )
        ).rows,
      ).toEqual([
        { participant_id: 3, current_rating: "1516.000000000000" },
        { participant_id: 4, current_rating: "1484.000000000000" },
      ]);
      expect(
        (
          await pool.query("SELECT participant_b_id FROM matches WHERE id=$1", [
            ms[2],
          ])
        ).rows[0].participant_b_id,
      ).toBe(3);
      for (const [owner, factor] of [
        [1, 2],
        [4, 3],
      ])
        expect(
          (await service.participant(admin, id, owner)).powers.find(
            (p) => p.factor === factor,
          )?.status,
        ).toBe("consumed");
      for (const [i, winner] of [
        [1, 5],
        [2, 1],
        [3, 2],
        [4, 2],
      ]) {
        await physical(winner as number, ms[i as number]);
        await settle(ms[i as number]);
      }
      const final = (await snapshot()).publicState;
      expect(
        final.ranking.map((r) => [r.displayName, r.wealth, r.rank]),
      ).toEqual([
        ["Ana", "1200", 1],
        ["Carlos", "1100", 2],
        ["Bruno", "1000", 3],
        ["Fernando", "1000", 3],
        ["Elena", "950", 5],
        ["Diego", "900", 6],
      ]);
      expect(final.championships).toMatchObject({
        final: false,
        raceChampionId: 2,
        raceRunnerUpId: 1,
        coinChampionIds: [1],
      });
      expect(
        final.leaderboard.find((r) => r.participantId === 1)?.statistics,
      ).toMatchObject({
        won: 1,
        lost: 0,
        netProfit: "200",
        settledStake: "100",
      });
      expect((await service.reconciliation(admin, id)).issues).toEqual([]);
      const close = await run("edition.closed");
      const archived = FinalSnapshot.parse(
        (
          await pool.query("SELECT final_snapshot FROM editions WHERE id=$1", [
            id,
          ])
        ).rows[0].final_snapshot,
      );
      expect(
        archived.leaderboard.reduce((sum, r) => sum + BigInt(r.wealth), 0n),
      ).toBe(6150n);
      expect(archived.championships.final).toBe(true);
      await expect(rollback(ms[4])).rejects.toMatchObject({
        code: "INVALID_EDITION_STATE",
      });
      const exported = LogicalExport.parse(await service.export(admin, id));
      expect(exported.reconciliation.ok).toBe(true);
      expect(JSON.stringify(exported)).not.toMatch(
        /pin_hash|token_hash|access_code|credential|payload_fingerprint|response_body/,
      );
      expect(exported.stateVersion).toBe(close.receipt.stateVersion);
      expect(exported.wallets.every((w) => w.committed === "0")).toBe(true);
      await pool.query(
        "UPDATE participants SET default_display_name='Perfil posterior'",
      );
      expect(
        ((await service.snapshot(admin, id)) as typeof final).participants,
      ).toEqual(archived.participantProfiles);
      const second = (
        await service.create(admin, randomUUID(), {
          year: 2027,
          title: "Ficción independiente",
        })
      ).receipt.result.editionId;
      expect(
        (
          await pool.query("SELECT 1 FROM wallets WHERE edition_id=$1", [
            second,
          ])
        ).rowCount,
      ).toBe(0);
      expect(
        FinalSnapshot.parse(
          (
            await pool.query(
              "SELECT final_snapshot FROM editions WHERE id=$1",
              [id],
            )
          ).rows[0].final_snapshot,
        ),
      ).toEqual(archived);
    });
    test.each([
      "scheduled",
      "betting_open",
      "attempt_active",
      "provisional",
    ] as const)(
      "official void in %s, exact once refund, power release, same-match reschedule",
      async (phase) => {
        if (phase !== "scheduled") {
          await open();
          await bet(1, 3, "100", 2);
        }
        if (phase === "attempt_active" || phase === "provisional") {
          await physical(3);
          if (phase === "attempt_active")
            await pool.query(
              "UPDATE matches SET status='attempt_active',provisional_winner_id=NULL,provisional_result_kind=NULL,provisional_attempt_id=NULL,provisional_finish_ms=NULL,provisional_timing_method=NULL WHERE id=$1",
              [ms[0]],
            );
        }
        const r = await officialVoid(),
          snapshotBefore = await all();
        expect(r.receipt.result.recoveryRevision?.kind).toBe("void");
        await expect(officialVoid()).rejects.toMatchObject({
          code: "INVALID_MATCH_STATE",
        });
        expect(await all()).toEqual(snapshotBefore);
        const state = (await snapshot()).publicState;
        expect(state.edition.pausedAt).not.toBeNull();
        expect(state.currentMatch?.status).toBe("voided_pending_resolution");
        expect(state.currentMatch?.odds === null).toBe(phase === "scheduled");
        expect(state.currentMatch?.result).toBeNull();
        await expect(run("edition.resumed")).rejects.toMatchObject({
          code: "INVALID_EDITION_STATE",
        });
        await run("match.rescheduled");
        await expect(
          run("race.started", ms[0], { expectedState: "repeat" }),
        ).rejects.toMatchObject({ code: "EDITION_PAUSED" });
        await run("edition.resumed");
        await expect(bet(1, 3)).rejects.toMatchObject({
          code: "BETTING_CLOSED",
        });
        await physical(3);
        await settle();
        await open(ms[1]);
        await bet(1, 5, "100", 2, ms[1]);
        expect((await service.reconciliation(admin, id)).ok).toBe(true);
      },
    );
    test("pause overlay preserves all attempt timestamps and deadline; ordinary mutations blocked", async () => {
      await open();
      await physical(3);
      const before = (await snapshot()).publicState.currentMatch?.attempt;
      await run("edition.paused", 0, { reason: "Pausa de ensayo" });
      for (const type of [
        "race.repeated",
        "settlement.confirmed",
        "match.betting_closed",
      ] as const)
        await expect(run(type)).rejects.toMatchObject({
          code: "EDITION_PAUSED",
        });
      now = new Date(now.getTime() + 180000);
      await run("edition.resumed");
      expect((await snapshot()).publicState.currentMatch?.attempt).toEqual({
        ...before,
        phase: "expired",
      });
    });
    test("void → paused forfeit → rollback touches no earlier void refund; no fictional window or Elo", async () => {
      await open();
      await bet(1, 3, "100", 2);
      await officialVoid();
      const ledger = (
        await pool.query(
          "SELECT * FROM wallet_transactions WHERE kind='bet_refunded'",
        )
      ).rows;
      await forfeit(3);
      await rollback();
      expect(
        (
          await pool.query(
            "SELECT * FROM wallet_transactions WHERE kind='bet_refunded'",
          )
        ).rows,
      ).toEqual(ledger);
      expect(
        (await pool.query("SELECT status,settlement_revision_id FROM bets"))
          .rows[0],
      ).toMatchObject({ status: "voided" });
      expect(
        (
          await pool.query(
            "SELECT 1 FROM wallet_transactions WHERE kind='settlement_reversed'",
          )
        ).rowCount,
      ).toBe(0);
      expect((await service.reconciliation(admin, id)).ok).toBe(true);
      await forfeit(4);
      await run("edition.resumed");
      await forfeit(5, ms[1]);
      expect(
        (await snapshot()).publicState.tournament.rounds[0]?.matches[1]?.odds,
      ).toBeNull();
    });
    test("forfeit refund reverses exactly to confirmed and reserved power, unlike prior void", async () => {
      await open();
      await bet(1, 3, "100", 3);
      await run("match.betting_closed");
      await forfeit(3);
      await rollback();
      const own = await service.participant(admin, id, 1);
      expect(own.wallet).toEqual({
        available: "900",
        committed: "100",
        wealth: "1000",
      });
      expect(own.powers.find((p) => p.factor === 3)?.status).toBe("reserved");
      expect(own.betHistory[0]?.status).toBe("confirmed");
      expect(
        own.walletTransactions.map((t) => [t.kind, t.availableAfter]),
      ).toEqual([
        ["settlement_reversed", "900"],
        ["bet_refunded", "1000"],
        ["bet_reserved", "900"],
        ["initial_credit", "1000"],
      ]);
      expect((await service.reconciliation(admin, id)).ok).toBe(true);
      await forfeit(4);
      expect((await service.reconciliation(admin, id)).ok).toBe(true);
    });
    test("reconciliation is read-only and failed close aborts without repair or version/receipt", async () => {
      await pool.query(
        "UPDATE wallets SET available_balance=999 WHERE participant_id=1",
      );
      const before = await all();
      expect(
        (await service.reconciliation(admin, id)).issues.map((i) => i.category),
      ).toContain("wallet_ledger");
      expect(await all()).toEqual(before);
      await expect(run("edition.closed")).rejects.toMatchObject({
        code: "INVALID_EDITION_STATE",
      });
      expect(await all()).toEqual(before);
    });
    test("durable same-key replay after state changes and different payload/actor conflicts", async () => {
      const key = randomUUID(),
        body = {
          expectedStateVersion: await version(),
          reason: "Pausa de ensayo",
        },
        command = { type: "edition.paused" as const, body };
      const a = await service.command(admin, id, key, command);
      await run("edition.resumed");
      const before = await all();
      expect((await service.command(admin, id, key, command)).receipt).toEqual(
        a.receipt,
      );
      expect(await all()).toEqual(before);
      await expect(
        service.command(admin, id, key, {
          ...command,
          body: { ...body, reason: "otra" },
        }),
      ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
    });
    test.each(["open", "void", "forfeit"] as const)(
      "boundary %s locks previous, preparation alone does not",
      async (boundary) => {
        await open();
        await physical(3);
        await settle();
        await run("match.presented", ms[1]);
        expect((await snapshot()).rollbackEligibility.allowed).toBe(true);
        if (boundary === "open") await run("match.betting_opened", ms[1]);
        else if (boundary === "void") await officialVoid(ms[1]);
        else await forfeit(5, ms[1]);
        const before = await all();
        await expect(rollback()).rejects.toMatchObject({
          code: "ROLLBACK_LOCKED",
        });
        expect(await all()).toEqual(before);
      },
    );
    // Deterministic independent PG coordination: block account revalidation after
    // the first command acquires Edition; the second then queues behind Edition.
    test.each(
      ["open", "void", "forfeit"].flatMap((boundary) =>
        [true, false].map((rollbackFirst) => ({ boundary, rollbackFirst })),
      ),
    )(
      "serialized rollback vs $boundary, rollbackFirst=$rollbackFirst",
      async ({ boundary, rollbackFirst }) => {
        await open();
        await physical(3);
        const r = (await settle()).receipt.result.revision;
        await run("match.presented", ms[1]);
        if (boundary === "forfeit")
          await run("result.provisional", ms[1], {
            kind: "forfeit",
            winnerId: 5,
            expectedAttemptId: null,
            reason: "Retiro de ensayo",
          });
        const v = await version();
        const rollbackCommand = {
          type: "settlement.reversed",
          matchId: ms[0],
          body: {
            expectedStateVersion: v,
            targetRevisionId: r?.revisionId,
            reason: "Corrección de ensayo",
            confirm: true,
          },
        } as EditionCommand;
        const boundaryCommand = {
          type:
            boundary === "open"
              ? "match.betting_opened"
              : boundary === "void"
                ? "match.voided"
                : "settlement.confirmed",
          matchId: ms[1],
          body: {
            expectedStateVersion: v,
            ...(boundary === "void"
              ? {
                  expectedAttemptId: null,
                  reason: "Anulación de ensayo",
                  confirm: true,
                }
              : boundary === "forfeit"
                ? {
                    expectedWinnerId: 5,
                    expectedAttemptId: null,
                    expectedRevision: 0,
                  }
                : {}),
          },
        } as EditionCommand;
        const blocker = await pool.connect();
        await blocker.query("BEGIN");
        await blocker.query("SELECT id FROM accounts WHERE id=$1 FOR UPDATE", [
          actor,
        ]);
        const first = service
          .command(
            admin,
            id,
            randomUUID(),
            rollbackFirst ? rollbackCommand : boundaryCommand,
          )
          .then(
            (value) => ({ value }),
            (error) => ({ error }),
          );
        async function waitFor(pattern: string) {
          for (let i = 0; i < 200; i++) {
            await blocker.query("SELECT pg_stat_clear_snapshot()");
            const waiting = await blocker.query(
              "SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE $1",
              [pattern],
            );
            if (waiting.rowCount) return;
            await new Promise((r) => setTimeout(r, 5));
          }
          throw new Error("Lock coordination failed");
        }
        try {
          await waitFor("SELECT * FROM accounts WHERE id=%");
          const second = service
            .command(
              admin,
              id,
              randomUUID(),
              rollbackFirst ? boundaryCommand : rollbackCommand,
            )
            .then(
              (value) => ({ value }),
              (error) => ({ error }),
            );
          await waitFor("SELECT * FROM editions WHERE id=%");
          await blocker.query("COMMIT");
          expect(await first).toHaveProperty("value");
          expect(await second).toHaveProperty("error.code", "STALE_COMMAND");
          expect((await service.reconciliation(admin, id)).ok).toBe(true);
        } finally {
          await blocker.query("ROLLBACK");
          blocker.release();
          await first;
        }
      },
    );
    test.each([
      "wallet_transactions",
      "wallets",
      "settlement_revisions",
      "matches",
      "edition_participants",
      "idempotency_records",
    ])(
      "injected rollback failure at %s aborts every effect and emits nothing",
      async (table) => {
        await open();
        await bet(1, 3, "100", 2);
        await bet(3, 3, "100", 3);
        await physical(3);
        await settle();
        const before = await all(),
          events: unknown[] = [];
        const listen = (e: unknown) => events.push(e);
        service.listeners.add(listen);
        await pool.query(
          "CREATE FUNCTION m06_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected'; END $$",
        );
        await pool.query(
          `CREATE TRIGGER m06_fail BEFORE ${table === "wallet_transactions" ? "INSERT" : table === "settlement_revisions" ? "INSERT" : "UPDATE"} ON ${table} FOR EACH ROW ${table === "wallets" ? "WHEN (OLD.participant_id=3)" : ""} EXECUTE FUNCTION m06_fail()`,
        );
        try {
          await expect(rollback()).rejects.toThrow();
          expect(await all()).toEqual(before);
          expect(events).toEqual([]);
        } finally {
          await pool.query(`DROP TRIGGER m06_fail ON ${table}`);
          await pool.query("DROP FUNCTION m06_fail()");
          service.listeners.delete(listen);
        }
      },
    );

    test.each(["shared_double", "ineligible_above", "zero"] as const)(
      "final financial championship: %s",
      async (mode) => {
        await open();
        const selected = mode === "shared_double" ? 3 : 4,
          amount = mode === "zero" ? "1000" : "100";
        await bet(1, selected, amount);
        await bet(selected, selected, amount);
        await physical(3);
        await settle();
        for (const [i, winner] of [
          [1, 5],
          [2, 3],
          [3, 2],
          [4, 3],
        ]) {
          await physical(winner as number, ms[i as number]);
          await settle(ms[i as number]);
        }
        await run("edition.closed");
        const state = (await snapshot()).publicState;
        expect(state.championships.coinChampionIds).toEqual([1, selected]);
        expect(state.championships.doubleCrownIds).toEqual(
          mode === "shared_double" ? [3] : [],
        );
        if (mode !== "shared_double") {
          expect(state.ranking[0]?.championshipEligible).toBe(false);
          expect(state.ranking.find((r) => r.participantId === 1)?.wealth).toBe(
            mode === "zero" ? "0" : "900",
          );
        }
        expect((await service.reconciliation(admin, id)).ok).toBe(true);
      },
    );
    test.each([true, false])(
      "rollback vs final closure, rollbackFirst=%s",
      async (rollbackFirst) => {
        for (const [i, winner] of [
          [0, 3],
          [1, 5],
          [2, 1],
          [3, 2],
          [4, 2],
        ]) {
          await physical(winner as number, ms[i as number]);
          await settle(ms[i as number]);
        }
        const v = await version(),
          r = (await snapshot()).rollbackEligibility.targetRevisionId;
        const rollbackCommand = {
          type: "settlement.reversed",
          matchId: ms[4],
          body: {
            expectedStateVersion: v,
            targetRevisionId: r,
            reason: "Corrección final de ensayo",
            confirm: true,
          },
        } as EditionCommand;
        const closeCommand = {
          type: "edition.closed",
          body: { expectedStateVersion: v },
        } as EditionCommand;
        const blocker = await pool.connect();
        await blocker.query("BEGIN");
        await blocker.query("SELECT id FROM accounts WHERE id=$1 FOR UPDATE", [
          actor,
        ]);
        const first = service
          .command(
            admin,
            id,
            randomUUID(),
            rollbackFirst ? rollbackCommand : closeCommand,
          )
          .then(
            (value) => ({ value }),
            (error) => ({ error }),
          );
        const wait = async (pattern: string) => {
          for (let i = 0; i < 200; i++) {
            await blocker.query("SELECT pg_stat_clear_snapshot()");
            if (
              (
                await blocker.query(
                  "SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE $1",
                  [pattern],
                )
              ).rowCount
            )
              return;
            await new Promise((r) => setTimeout(r, 5));
          }
          throw new Error("Lock coordination failed");
        };
        try {
          await wait("SELECT * FROM accounts WHERE id=%");
          const second = service
            .command(
              admin,
              id,
              randomUUID(),
              rollbackFirst ? closeCommand : rollbackCommand,
            )
            .then(
              (value) => ({ value }),
              (error) => ({ error }),
            );
          await wait("SELECT * FROM editions WHERE id=%");
          await blocker.query("COMMIT");
          expect(await first).toHaveProperty("value");
          expect(await second).toHaveProperty("error.code", "STALE_COMMAND");
          expect((await service.reconciliation(admin, id)).ok).toBe(true);
        } finally {
          await blocker.query("ROLLBACK");
          blocker.release();
          await first;
        }
      },
    );
    test("replay rollback after resettlement and final close; immutable receipt and no new SSE", async () => {
      await open();
      await bet(1, 3, "100", 2);
      await physical(4);
      const r = (await settle()).receipt.result.revision;
      const cmd = {
          type: "settlement.reversed",
          matchId: ms[0],
          body: {
            expectedStateVersion: await version(),
            targetRevisionId: r?.revisionId,
            reason: "Corrección de ensayo",
            confirm: true,
          },
        } as EditionCommand,
        key = randomUUID();
      const reversal = await service.command(admin, id, key, cmd);
      await settle();
      for (const [i, winner] of [
        [1, 5],
        [2, 1],
        [3, 2],
        [4, 2],
      ]) {
        await physical(winner as number, ms[i as number]);
        await settle(ms[i as number]);
      }
      await run("edition.closed");
      const before = await all(),
        events: unknown[] = [];
      const listen = (e: unknown) => events.push(e);
      service.listeners.add(listen);
      try {
        expect((await service.command(admin, id, key, cmd)).receipt).toEqual(
          reversal.receipt,
        );
        expect(await all()).toEqual(before);
        expect(events).toEqual([]);
      } finally {
        service.listeners.delete(listen);
      }
    });
    test.each(["void", "close"] as const)(
      "failure before receipt completion aborts %s effects",
      async (kind) => {
        await open();
        await bet(1, 3, "100", 2);
        await bet(3, 3, "100", 3);
        if (kind === "close") {
          await physical(3);
          await settle();
          for (const [i, winner] of [
            [1, 5],
            [2, 1],
            [3, 2],
            [4, 2],
          ]) {
            await physical(winner as number, ms[i as number]);
            await settle(ms[i as number]);
          }
        }
        const before = await all(),
          events: unknown[] = [];
        const listen = (e: unknown) => events.push(e);
        service.listeners.add(listen);
        await pool.query(
          "CREATE FUNCTION m06_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected'; END $$",
        );
        await pool.query(
          "CREATE TRIGGER m06_fail BEFORE UPDATE ON idempotency_records FOR EACH ROW EXECUTE FUNCTION m06_fail()",
        );
        try {
          await expect(
            kind === "void" ? officialVoid() : run("edition.closed"),
          ).rejects.toThrow();
          expect(await all()).toEqual(before);
          expect(events).toEqual([]);
        } finally {
          await pool.query("DROP TRIGGER m06_fail ON idempotency_records");
          await pool.query("DROP FUNCTION m06_fail()");
          service.listeners.delete(listen);
        }
      },
    );
    test("all eight HTTP methods reject player/family; strict inputs, private no-store, scoped projections", async () => {
      const { buildApp } = await import("../../apps/server/src/app.js"),
        { parseConfig } = await import("../../apps/server/src/config.js"),
        { AuthService } = await import("../../apps/server/src/auth/service.js");
      const auth = new AuthService(pool, {
        origin: "https://derby.test",
        hmacKey: "h".repeat(32),
        pepper: "p".repeat(32),
        familyKey: "f".repeat(24),
      });
      await auth.initialize();
      const family = generateSessionToken();
      await pool.query(
        "INSERT INTO sessions(token_hash,edition_id,kind,expires_at) VALUES($1,$2,'family_viewer',now()+interval '1 day')",
        [tokenDigest(family), id],
      );
      const app = buildApp(
        parseConfig({ NODE_ENV: "test", DATABASE_URL: url }),
        async () => {},
        async () => {},
        undefined,
        auth,
      );
      await app.ready();
      const A = `/api/admin/editions/${id}`,
        v = await version(),
        routes = [
          ["pause", { expectedStateVersion: v, reason: "Ensayo" }],
          ["resume", { expectedStateVersion: v }],
          ["close", { expectedStateVersion: v }],
          [
            `matches/${ms[0]}/void`,
            {
              expectedStateVersion: v,
              expectedAttemptId: null,
              reason: "Ensayo",
              confirm: true,
            },
          ],
          [`matches/${ms[0]}/reschedule`, { expectedStateVersion: v }],
          [
            `matches/${ms[0]}/rollback`,
            {
              expectedStateVersion: v,
              targetRevisionId: 1,
              reason: "Ensayo",
              confirm: true,
            },
          ],
        ] as const;
      try {
        const before = await all();
        for (const token of [players[0]?.token ?? "", family]) {
          for (const [path, payload] of routes) {
            const r = await app.inject({
              method: "POST",
              url: `${A}/${path}`,
              headers: {
                cookie: `__Host-derby_session=${token}`,
                origin: "https://derby.test",
                "idempotency-key": randomUUID(),
              },
              payload,
            });
            expect(r.statusCode).toBe(403);
          }
          for (const path of ["reconciliation", "export"])
            expect(
              (
                await app.inject({
                  method: "GET",
                  url: `${A}/${path}`,
                  headers: { cookie: `__Host-derby_session=${token}` },
                })
              ).statusCode,
            ).toBe(403);
        }
        expect(await all()).toEqual(before);
        for (const path of ["reconciliation", "export"]) {
          const r = await app.inject({
            method: "GET",
            url: `${A}/${path}`,
            headers: { cookie: `__Host-derby_session=${admin}` },
          });
          expect(r.statusCode, r.body).toBe(200);
          expect(r.headers["cache-control"]).toBe("no-store");
          expect(r.body).not.toMatch(
            /pin_hash|access_code_digest|token_hash|payload_fingerprint|response_body/,
          );
        }
        const invalid = await app.inject({
          method: "POST",
          url: `${A}/pause`,
          headers: {
            cookie: `__Host-derby_session=${admin}`,
            origin: "https://derby.test",
            "idempotency-key": randomUUID(),
          },
          payload: { expectedStateVersion: v, reason: "Ensayo", confirm: true },
        });
        expect(invalid.statusCode).toBe(400);
        await open();
        await bet(1, 3, "100", 2);
        const publicState = JSON.stringify(await service.snapshot(family, id));
        expect(publicState).not.toMatch(
          /availableBalance|committedBalance|walletTransactions|powerFactor|selectedParticipantId|activeBets|available_delta|committed_delta/,
        );
      } finally {
        await app.close();
      }
    });
    test("same-key concurrent void replays once; a second admin cannot reuse its receipt", async () => {
      await open();
      await bet(1, 3, "100", 2);
      const key = randomUUID(),
        command = {
          type: "match.voided" as const,
          matchId: ms[0] as number,
          body: {
            expectedStateVersion: await version(),
            expectedAttemptId: null,
            reason: "Ensayo",
            confirm: true as const,
          },
        },
        events: unknown[] = [];
      const listen = (e: unknown) => events.push(e);
      service.listeners.add(listen);
      try {
        const replies = await Promise.all(
          Array.from({ length: 10 }, () =>
            service.command(admin, id, key, command),
          ),
        );
        expect(replies.filter((r) => !r.replay)).toHaveLength(1);
        expect(
          new Set(replies.map((r) => JSON.stringify(r.receipt))).size,
        ).toBe(1);
        expect(events).toHaveLength(1);
        const second = await account();
        await expect(
          service.command(second.token, id, key, command),
        ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
        expect((await service.reconciliation(admin, id)).ok).toBe(true);
      } finally {
        service.listeners.delete(listen);
      }
    });
    test("ten concurrent void keys refund once; ten rollback keys compensate once", async () => {
      await open();
      await bet(1, 3, "100", 2);
      const secondAdmin = await account();
      const v = await version();
      const results = await Promise.allSettled(
        Array.from({ length: 10 }, (_, index) =>
          service.command(
            index % 2 ? secondAdmin.token : admin,
            id,
            randomUUID(),
            {
              type: "match.voided",
              matchId: ms[0] as number,
              body: {
                expectedStateVersion: v,
                expectedAttemptId: null,
                reason: "Ensayo",
                confirm: true,
              },
            },
          ),
        ),
      );
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(
        (
          await pool.query(
            "SELECT 1 FROM wallet_transactions WHERE kind='bet_refunded'",
          )
        ).rowCount,
      ).toBe(1);
      await forfeit(3);
      const state = await snapshot(),
        revision = state.rollbackEligibility.targetRevisionId;
      const reverse = await Promise.allSettled(
        Array.from({ length: 10 }, () =>
          service.command(admin, id, randomUUID(), {
            type: "settlement.reversed",
            matchId: ms[0] as number,
            body: {
              expectedStateVersion: state.publicState.stateVersion,
              targetRevisionId: revision ?? 0,
              reason: "Ensayo",
              confirm: true,
            },
          }),
        ),
      );
      expect(reverse.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(
        (
          await pool.query(
            "SELECT 1 FROM settlement_revisions WHERE kind='reversal'",
          )
        ).rowCount,
      ).toBe(1);
      expect((await service.reconciliation(admin, id)).ok).toBe(true);
    });
  });
}
