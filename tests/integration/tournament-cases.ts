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
import { readTransaction } from "../../apps/server/src/editions/persistence.js";
import {
  type EditionCommand,
  EditionService,
} from "../../apps/server/src/editions/service.js";
const LEGACY_DRAWING = {};
import {
  AdminSnapshot,
  BroadcastInput,
  EditionSnapshot,
} from "../../packages/contracts/src/tournament.js";
export function registerTournamentCases(url: string | undefined) {
  if (!url || !new URL(url).pathname.endsWith("_test"))
    throw new Error("Dedicated *_test database required");
  describe("M03 PostgreSQL tournament", () => {
    let pool: pg.Pool,
      service: EditionService,
      auth: AuthService,
      admin: string,
      second: string,
      player: string,
      accountId: number,
      pid: number;
    const settings = {
      origin: "https://derby.test",
      hmacKey: "m03-hmac-fictional-".padEnd(32, "h"),
      pepper: "m03-pepper-fictional-".padEnd(32, "p"),
      familyKey: "m03-family-fictional-key",
    };
    beforeAll(async () => {
      pool = new pg.Pool({
        connectionString: url,
        max: 8,
        application_name: "m03-tests",
      });
      auth = new AuthService(pool, settings);
      await auth.initialize();
      service = new EditionService(pool);
    });
    afterAll(async () => pool.end());
    async function identity(
      role: "admin" | "player",
      participantId: number | null = null,
    ) {
      const a = (
        await pool.query(
          "INSERT INTO accounts(participant_id,access_code_digest,pin_hash,role) VALUES($1,$2,'fictional-not-for-login',$3) RETURNING id",
          [participantId, Buffer.from(randomUUID()), role],
        )
      ).rows[0].id as number;
      const token = generateSessionToken();
      await pool.query(
        "INSERT INTO sessions(token_hash,account_id,kind,credential_version,expires_at) VALUES($1,$2,'account',1,now()+interval '1 day')",
        [tokenDigest(token), a],
      );
      return { token, id: a };
    }
    beforeEach(async () => {
      await pool.query(
        "TRUNCATE accounts,participants,editions RESTART IDENTITY CASCADE",
      );
      admin = (await identity("admin")).token;
      second = (await identity("admin")).token;
      pid = (
        await pool.query(
          "INSERT INTO participants(default_display_name,default_character) VALUES('Ficción A',$1) RETURNING id",
          [LEGACY_DRAWING],
        )
      ).rows[0].id;
      const p = await identity("player", pid);
      player = p.token;
      accountId = p.id;
    });
    async function create(year = 2026, token = admin, key = randomUUID()) {
      return service.create(token, key, { year, title: `Torneo ${year}` });
    }
    async function version(id: number) {
      return (
        await pool.query("SELECT state_version FROM editions WHERE id=$1", [id])
      ).rows[0].state_version as string;
    }
    async function run(
      id: number,
      command: EditionCommand["type"],
      extra: Record<string, unknown> = {},
      token = admin,
      key = randomUUID(),
    ) {
      const b = { expectedStateVersion: await version(id), ...extra };
      return service.command(token, id, key, {
        type: command,
        body: b,
      } as EditionCommand);
    }
    async function setup(year = 2026) {
      const id = (await create(year)).receipt.result.editionId;
      for (let i = 0; i < 4; i++) {
        const who =
          i === 0
            ? pid
            : (
                await pool.query(
                  "INSERT INTO participants(default_display_name,default_character) VALUES($1,$2) RETURNING id",
                  [`Ficción ${i}`, LEGACY_DRAWING],
                )
              ).rows[0].id;
        await run(id, "roster.added", {
          participantId: who,
          canRace: i < 3,
          canBet: i !== 1,
          initialRating: i < 3 ? "1500.000000000000" : null,
          ratingSource: i < 3 ? "new_default" : null,
          ratingSourceEditionId: null,
        });
      }
      return id;
    }
    async function prepared(year = 2026) {
      const id = await setup(year);
      await run(id, "bracket.generated");
      await run(id, "bracket.confirmed");
      return id;
    }
    async function state(id: number, token = admin) {
      return EditionSnapshot.parse(await service.snapshot(token, id));
    }
    async function reject(work: Promise<unknown>, code: string) {
      await expect(work).rejects.toMatchObject({ code });
    }
    async function blocked(blocker: pg.PoolClient) {
      for (let i = 0; i < 200; i++) {
        await blocker.query("SELECT pg_stat_clear_snapshot()");
        if (
          (
            await blocker.query(
              "SELECT 1 FROM pg_stat_activity WHERE application_name='m03-tests' AND pg_backend_pid()=ANY(pg_blocking_pids(pid))",
            )
          ).rowCount
        )
          return;
        await new Promise((r) => setTimeout(r, 5));
      }
      throw new Error("Expected PG contention");
    }
    test("roster/draw/confirmation/start freezes eligibility, exact wallet/ledger and welcome", async () => {
      const id = await setup();
      expect((await state(id)).ranking).toEqual([]);
      expect(
        (
          await pool.query(
            "SELECT 1 FROM wallets UNION ALL SELECT 1 FROM wallet_transactions",
          )
        ).rowCount,
      ).toBe(0);
      await reject(run(id, "edition.started"), "INVALID_BRACKET");
      await run(id, "bracket.generated");
      let s = await state(id);
      expect(s.tournament.rounds.flatMap((r) => r.matches)).toHaveLength(2);
      expect(s.tournament.byes).toHaveLength(1);
      await reject(run(id, "edition.started"), "BRACKET_NOT_CONFIRMED");
      await run(id, "bracket.confirmed");
      const key = randomUUID(),
        command = {
          type: "edition.started" as const,
          body: { expectedStateVersion: await version(id) },
        };
      const initial = await service.command(admin, id, key, command),
        again = await service.command(admin, id, key, command);
      expect(again.receipt).toEqual(initial.receipt);
      expect(again.replay).toBe(true);
      s = await state(id);
      expect(s.edition.status).toBe("in_progress");
      expect(s.ranking).toHaveLength(3);
      expect(
        s.ranking.every(
          (r) => r.wealth === "1000" && r.rank === 1 && !r.championshipEligible,
        ),
      ).toBe(true);
      expect(
        (
          await pool.query(
            "SELECT count(*)::int n,sum(available_balance)::text d,sum(committed_balance)::text c FROM wallets WHERE edition_id=$1",
            [id],
          )
        ).rows[0],
      ).toEqual({ n: 3, d: "3000", c: "0" });
      expect(
        (
          await pool.query(
            "SELECT count(*)::int n,sum(available_delta)::text d,sum(committed_delta)::text c FROM wallet_transactions WHERE edition_id=$1 AND kind='initial_credit'",
            [id],
          )
        ).rows[0],
      ).toEqual({ n: 3, d: "3000", c: "0" });
      expect(
        (
          await pool.query(
            "SELECT scene,scene_version FROM broadcast_state WHERE edition_id=$1",
            [id],
          )
        ).rows[0],
      ).toEqual({ scene: "welcome", scene_version: "1" });
      expect(
        (
          await pool.query(
            "SELECT 1 FROM matches WHERE betting_opened_at IS NOT NULL OR multiplier_a_cents IS NOT NULL",
          )
        ).rowCount,
      ).toBe(0);
      for (const type of [
        "edition.started",
        "bracket.generated",
        "roster.added",
        "edition.updated",
      ] as const)
        await reject(
          run(id, type, type === "edition.updated" ? { title: "Changed" } : {}),
          "INVALID_EDITION_STATE",
        );
      const before = await pool.query(
        "SELECT initial_leaderboard FROM editions WHERE id=$1",
        [id],
      );
      await service.command(player, id, randomUUID(), {
        type: "profile.updated",
        body: { displayName: "Cosmético" },
      });
      expect(
        (await state(id)).participants.find((p) => p.id === pid)?.displayName,
      ).toBe("Cosmético");
      expect(
        (
          await pool.query(
            "SELECT initial_leaderboard FROM editions WHERE id=$1",
            [id],
          )
        ).rows,
      ).toEqual(before.rows);
      expect(
        (
          await pool.query(
            "SELECT initial_rating,current_rating FROM edition_participants WHERE edition_id=$1 AND participant_id=$2",
            [id, pid],
          )
        ).rows[0],
      ).toEqual({
        initial_rating: "1500.000000000000",
        current_rating: "1500.000000000000",
      });
    });
    test("incompatible patches invalidate a confirmed bracket; cosmetics preserve topology; quoted delete and stale commands", async () => {
      const id = await prepared();
      await service.command(admin, id, randomUUID(), {
        type: "roster.updated",
        participantId: pid,
        body: {
          expectedStateVersion: await version(id),
          displayName: "Mismo corredor",
        },
      });
      expect((await state(id)).tournament.confirmedAt).not.toBeNull();
      const stale = await version(id);
      await service.command(admin, id, randomUUID(), {
        type: "roster.updated",
        participantId: pid,
        body: { expectedStateVersion: stale, canBet: false },
      });
      expect((await state(id)).edition.status).toBe("draft");
      expect((await state(id)).tournament.rounds).toEqual([]);
      await reject(
        service.command(admin, id, randomUUID(), {
          type: "bracket.generated",
          body: { expectedStateVersion: stale },
        }),
        "STALE_COMMAND",
      );
      await service.command(admin, id, randomUUID(), {
        type: "roster.removed",
        participantId: pid,
        body: { expectedStateVersion: await version(id) },
      });
      expect((await state(id)).participants.some((p) => p.id === pid)).toBe(
        false,
      );
    });
    test("pre-start admin profile saves defaults and only the selected edition, with replay and immutable snapshots", async () => {
      const selected = await prepared(),
        other = await setup(2027),
        previous = await setup(2025);
      const historical = await state(previous);
      const frozen = {
        schemaVersion: 1,
        stateVersion: historical.stateVersion,
        sceneVersion: historical.sceneVersion,
        championships: { ...historical.championships, final: true },
        leaderboard: historical.leaderboard,
        finalRatings: historical.runnerStatistics,
        participantProfiles: historical.participants,
        achievements: [],
      };
      await run(previous, "bracket.generated");
      await pool.query(
        "UPDATE editions SET status='completed',closed_at=now(),final_snapshot=$2 WHERE id=$1",
        [previous, frozen],
      );
      await pool.query(
        "UPDATE matches SET profile_a_snapshot=$2,profile_b_snapshot=$2 WHERE edition_id=$1",
        [
          previous,
          { displayName: "Histórico congelado", character: LEGACY_DRAWING },
        ],
      );
      const frozenMatches = (
        await pool.query(
          "SELECT id,profile_a_snapshot,profile_b_snapshot FROM matches WHERE edition_id=$1 ORDER BY id",
          [previous],
        )
      ).rows;
      const before = await state(selected),
        key = randomUUID(),
        body = {
          expectedStateVersion: before.stateVersion,
          displayName: "Perfil compartido",
          nickname: "Nuevo apodo",
        };
      const command = {
        type: "roster.updated" as const,
        participantId: pid,
        body,
      };
      const events: unknown[] = [];
      const listener = (event: unknown) => events.push(event);
      service.listeners.add(listener);
      try {
        const result = await service.command(admin, selected, key, command);
        const defaults = (await auth.list(admin)).find((p) => p.id === pid);
        expect(defaults).toMatchObject({
          defaultDisplayName: body.displayName,
          defaultNickname: body.nickname,
        });
        const current = await state(selected);
        expect(current.participants.find((p) => p.id === pid)).toMatchObject({
          displayName: body.displayName,
          nickname: body.nickname,
        });
        expect(current.tournament).toEqual(before.tournament);
        expect(BigInt(current.stateVersion)).toBe(
          BigInt(before.stateVersion) + 1n,
        );
        for (const id of [other, previous])
          expect(
            (await state(id)).participants.find((p) => p.id === pid)
              ?.displayName,
          ).toBe("Ficción A");
        expect(
          (
            await pool.query(
              "SELECT final_snapshot FROM editions WHERE id=$1",
              [previous],
            )
          ).rows[0].final_snapshot,
        ).toEqual(frozen);
        expect(
          (
            await pool.query(
              "SELECT 1 FROM wallets UNION ALL SELECT 1 FROM wallet_transactions",
            )
          ).rowCount,
        ).toBe(0);
        expect(
          (
            await pool.query(
              "SELECT id,profile_a_snapshot,profile_b_snapshot FROM matches WHERE edition_id=$1 ORDER BY id",
              [previous],
            )
          ).rows,
        ).toEqual(frozenMatches);
        expect(events).toHaveLength(1);
        // A receipt remains historical: replay must not rewrite a newer global default.
        await auth.profile(admin, pid, {
          defaultDisplayName: "Default posterior",
        });
        expect(
          (await service.command(admin, selected, key, command)).receipt,
        ).toEqual(result.receipt);
        expect(
          (await auth.list(admin)).find((p) => p.id === pid)
            ?.defaultDisplayName,
        ).toBe("Default posterior");
        expect(events).toHaveLength(1);
        expect((await service.operation(admin, key)).receipt).toEqual(
          result.receipt,
        );
      } finally {
        service.listeners.delete(listener);
      }
    });
    test("joint profile save rolls back defaults, entry, receipt, audit/version and SSE on validation or COMMIT failure", async () => {
      const id = await prepared(),
        before = await state(id),
        defaults = (await auth.list(admin)).find((p) => p.id === pid),
        events: unknown[] = [];
      const listener = (event: unknown) => events.push(event);
      service.listeners.add(listener);
      const invalid = randomUUID();
      try {
        await reject(
          service.command(admin, id, invalid, {
            type: "roster.updated",
            participantId: pid,
            body: {
              expectedStateVersion: before.stateVersion,
              displayName: "Must roll back",
              initialRating: "99.000000000000",
            },
          }),
          "VALIDATION_ERROR",
        );
        expect((await auth.list(admin)).find((p) => p.id === pid)).toEqual(
          defaults,
        );
        expect((await state(id)).participants).toEqual(before.participants);
        expect(await version(id)).toBe(before.stateVersion);
        await reject(service.operation(admin, invalid), "OPERATION_NOT_FOUND");
        const stale = randomUUID();
        await reject(
          service.command(admin, id, stale, {
            type: "roster.updated",
            participantId: pid,
            body: { expectedStateVersion: "0", displayName: "Stale" },
          }),
          "STALE_COMMAND",
        );
        const key = randomUUID();
        await pool.query(
          "CREATE FUNCTION m03_reject_profile() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.operation_type='roster.updated' THEN RAISE EXCEPTION 'fixture'; END IF; RETURN NEW; END $$; CREATE CONSTRAINT TRIGGER m03_reject_profile AFTER UPDATE ON idempotency_records DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION m03_reject_profile()",
        );
        try {
          await expect(
            service.command(admin, id, key, {
              type: "roster.updated",
              participantId: pid,
              body: {
                expectedStateVersion: before.stateVersion,
                displayName: "Commit failure",
                nickname: null,
              },
            }),
          ).rejects.toThrow();
        } finally {
          await pool.query(
            "DROP TRIGGER m03_reject_profile ON idempotency_records; DROP FUNCTION m03_reject_profile()",
          );
        }
        expect((await auth.list(admin)).find((p) => p.id === pid)).toEqual(
          defaults,
        );
        expect((await state(id)).participants).toEqual(before.participants);
        expect(await version(id)).toBe(before.stateVersion);
        expect(events).toEqual([]);
        expect(
          (
            await pool.query(
              "SELECT 1 FROM idempotency_records WHERE operation_id=ANY($1::uuid[]) UNION ALL SELECT 1 FROM audit_logs WHERE operation_id=ANY($1::uuid[])",
              [[invalid, stale, key]],
            )
          ).rowCount,
        ).toBe(0);
      } finally {
        service.listeners.delete(listener);
      }
    });
    test("enrollment-only updates never overwrite defaults; profile after start preserves edition and frozen leaderboard", async () => {
      const id = await prepared();
      await auth.profile(admin, pid, {
        defaultDisplayName: "Default independiente",
      });
      await service.command(admin, id, randomUUID(), {
        type: "roster.updated",
        participantId: pid,
        body: { expectedStateVersion: await version(id), canBet: false },
      });
      expect(
        (await auth.list(admin)).find((p) => p.id === pid)?.defaultDisplayName,
      ).toBe("Default independiente");
      await run(id, "bracket.generated");
      await run(id, "bracket.confirmed");
      await run(id, "edition.started");
      const before = await state(id),
        frozen = (
          await pool.query(
            "SELECT initial_leaderboard FROM editions WHERE id=$1",
            [id],
          )
        ).rows[0].initial_leaderboard;
      await reject(
        service.command(admin, id, randomUUID(), {
          type: "roster.updated",
          participantId: pid,
          body: {
            expectedStateVersion: await version(id),
            displayName: "Forbidden after start",
          },
        }),
        "INVALID_EDITION_STATE",
      );
      await auth.profile(admin, pid, {
        defaultDisplayName: "Futuras ediciones",
      });
      expect((await state(id)).participants).toEqual(before.participants);
      expect(
        (
          await pool.query(
            "SELECT initial_leaderboard FROM editions WHERE id=$1",
            [id],
          )
        ).rows[0].initial_leaderboard,
      ).toEqual(frozen);
    });
    test("joint profile save vs start and two editions serializes without partial copies or cross-edition writes", async () => {
      const id = await prepared(),
        v = await version(id),
        outcomes = await Promise.allSettled([
          service.command(admin, id, randomUUID(), {
            type: "roster.updated",
            participantId: pid,
            body: { expectedStateVersion: v, displayName: "Before start" },
          }),
          service.command(second, id, randomUUID(), {
            type: "edition.started",
            body: { expectedStateVersion: v },
          }),
        ]);
      expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(1);
      expect(outcomes.find((o) => o.status === "rejected")).toMatchObject({
        reason: { code: "STALE_COMMAND" },
      });
      const updated = outcomes[0]?.status === "fulfilled",
        name = updated ? "Before start" : "Ficción A";
      expect(
        (await auth.list(admin)).find((p) => p.id === pid)?.defaultDisplayName,
      ).toBe(name);
      expect(
        (await state(id)).participants.find((p) => p.id === pid)?.displayName,
      ).toBe(name);
      if (updated) await run(id, "edition.started");
      const other = await setup(2027),
        third = await setup(2028);
      await Promise.all([
        service.command(admin, other, randomUUID(), {
          type: "roster.updated",
          participantId: pid,
          body: {
            expectedStateVersion: await version(other),
            displayName: "Edición 2027",
          },
        }),
        service.command(second, third, randomUUID(), {
          type: "roster.updated",
          participantId: pid,
          body: {
            expectedStateVersion: await version(third),
            displayName: "Edición 2028",
          },
        }),
      ]);
      expect(
        (await state(other)).participants.find((p) => p.id === pid)
          ?.displayName,
      ).toBe("Edición 2027");
      expect(
        (await state(third)).participants.find((p) => p.id === pid)
          ?.displayName,
      ).toBe("Edición 2028");
      expect(
        (await state(id)).participants.find((p) => p.id === pid)?.displayName,
      ).toBe(name);
      expect(["Edición 2027", "Edición 2028"]).toContain(
        (await auth.list(admin)).find((p) => p.id === pid)?.defaultDisplayName,
      );
    });
    test("reset winning before a blocked admin profile command prevents both writes", async () => {
      const id = await setup(),
        blocker = await pool.connect();
      const actor = (
        await pool.query(
          "SELECT account_id FROM sessions WHERE token_hash=$1",
          [tokenDigest(admin)],
        )
      ).rows[0].account_id;
      await blocker.query("BEGIN");
      await blocker.query("SELECT 1 FROM editions WHERE id=$1 FOR UPDATE", [
        id,
      ]);
      const key = randomUUID(),
        pending = service
          .command(admin, id, key, {
            type: "roster.updated",
            participantId: pid,
            body: {
              expectedStateVersion: await version(id),
              displayName: "Revoked profile",
            },
          })
          .catch((e) => e);
      try {
        await blocked(blocker);
        await auth.accountCommand(second, actor, "reset", {
          pin: "fictional-rotated-admin-secret",
        });
      } finally {
        await blocker.query("COMMIT");
        blocker.release();
      }
      expect(await pending).toMatchObject({ code: "SESSION_REVOKED" });
      expect(
        (await auth.list(second)).find((p) => p.id === pid)?.defaultDisplayName,
      ).toBe("Ficción A");
      expect(
        (await state(id, second)).participants.find((p) => p.id === pid)
          ?.displayName,
      ).toBe("Ficción A");
      await reject(service.operation(second, key), "OPERATION_NOT_FOUND");
    });
    test("uniform persisted dependencies and round reorder preserve slots and fail invalid membership", async () => {
      const id = await setup();
      // Upgrade spectator to a fourth racer to get two reorderable first-round matches.
      const last = (await state(id)).participants.at(-1)?.id as number;
      await service.command(admin, id, randomUUID(), {
        type: "roster.updated",
        participantId: last,
        body: {
          expectedStateVersion: await version(id),
          canRace: true,
          initialRating: "1500.000000000000",
          ratingSource: "new_default",
        },
      });
      await run(id, "bracket.generated");
      const s = await state(id),
        ids = s.tournament.rounds[0]?.matches.map((m) => m.id) as number[];
      await run(id, "bracket.ordered", {
        roundNumber: 1,
        orderedMatchIds: [...ids].reverse(),
      });
      const updated = await state(id);
      expect(updated.tournament.rounds[0]?.matches.map((m) => m.id)).toEqual(
        [...ids].reverse(),
      );
      for (const m of s.tournament.rounds.flatMap((r) => r.matches))
        expect(
          updated.tournament.rounds
            .flatMap((r) => r.matches)
            .find((n) => m.id === n.id),
        ).toMatchObject({ a: m.a, b: m.b });
      await reject(
        run(id, "bracket.ordered", {
          roundNumber: 1,
          orderedMatchIds: [ids[0], ids[0]],
        }),
        "INVALID_BRACKET",
      );
      await pool.query("UPDATE matches SET status='presented' WHERE id=$1", [
        ids[0],
      ]);
      await reject(
        run(id, "bracket.ordered", { roundNumber: 1, orderedMatchIds: ids }),
        "INVALID_MATCH_STATE",
      );
    });
    test.each(["initial_rating", "current_rating"] as const)(
      "new Elo policy rejects invalid persisted %s at start atomically",
      async (column) => {
        const id = await prepared();
        await pool.query(
          `UPDATE edition_participants SET ${column}='1199',rating_source='custom' WHERE edition_id=$1 AND participant_id=$2`,
          [id, pid],
        );
        const before = await version(id);
        await reject(run(id, "edition.started"), "ELO_RATING_OUT_OF_RANGE");
        expect(await version(id)).toBe(before);
        expect(
          (await pool.query("SELECT 1 FROM wallets WHERE edition_id=$1", [id]))
            .rowCount,
        ).toBe(0);
        expect((await state(id)).edition.status).toBe("prepared");
      },
    );
    test("new Elo policy rejects legacy draft start without changing its configuration", async () => {
      const id = await prepared();
      await pool.query(
        "UPDATE editions SET rules_version='1.0',elo_scale=400 WHERE id=$1",
        [id],
      );
      await reject(run(id, "edition.started"), "ELO_MODEL_INCOMPATIBLE");
      expect((await state(id)).rules.eloScale).toBe(400);
      expect((await state(id)).edition.status).toBe("prepared");
    });
    test("rating range/provenance and frozen history; no invented historic participants", async () => {
      const id = (await create()).receipt.result.editionId;
      for (const invalid of [
        { initialRating: "1700.000000000000", ratingSource: "new_default" },
        {
          initialRating: "1700.000000000000",
          ratingSource: "carried_forward",
          ratingSourceEditionId: 999,
        },
        { initialRating: "99.000000000000", ratingSource: "custom" },
        { initialRating: "1500.0000000000001", ratingSource: "custom" },
      ])
        await reject(
          run(id, "roster.added", {
            participantId: pid,
            canRace: true,
            canBet: true,
            ratingSourceEditionId: null,
            ...invalid,
          }),
          "VALIDATION_ERROR",
        );
      expect((await state(id)).participants).toEqual([]);
      const previous = (await create(2025)).receipt.result.editionId;
      await pool.query(
        "INSERT INTO edition_participants(edition_id,participant_id,display_name,character,can_race,initial_rating,current_rating) VALUES($1,$2,'Historia ficticia',$3,true,1500,1600)",
        [previous, pid, LEGACY_DRAWING],
      );
      await pool.query(
        "UPDATE editions SET status='completed',closed_at=now(),final_snapshot='{}' WHERE id=$1",
        [previous],
      );
      await run(id, "roster.added", {
        participantId: pid,
        canRace: true,
        canBet: false,
        initialRating: "1600.000000000000",
        ratingSource: "carried_forward",
        ratingSourceEditionId: previous,
      });
      await service.command(player, id, randomUUID(), {
        type: "profile.updated",
        body: { displayName: "Edición nueva" },
      });
      expect(
        (
          await pool.query(
            "SELECT display_name FROM edition_participants WHERE edition_id=$1",
            [previous],
          )
        ).rows[0].display_name,
      ).toBe("Historia ficticia");
    });
    test("idempotency replays original after state changes; fingerprints include actor/scope/resource/preconditions", async () => {
      const id = await setup(),
        key = randomUUID(),
        body = { expectedStateVersion: await version(id), title: "Original" };
      const first = await service.command(admin, id, key, {
        type: "edition.updated",
        body,
      });
      await run(id, "bracket.generated");
      expect(
        await service.command(admin, id, key, {
          type: "edition.updated",
          body,
        }),
      ).toMatchObject({ replay: true, receipt: first.receipt });
      expect((await service.operation(admin, key)).receipt).toEqual(
        first.receipt,
      );
      expect((await state(id)).stateVersion).not.toBe(
        first.receipt.stateVersion,
      );
      await reject(
        service.command(admin, id, key, {
          type: "edition.updated",
          body: { ...body, title: "Diferente" },
        }),
        "IDEMPOTENCY_CONFLICT",
      );
      await reject(
        service.command(second, id, key, { type: "edition.updated", body }),
        "IDEMPOTENCY_CONFLICT",
      );
      const other = (await create(2027)).receipt.result.editionId;
      await reject(
        service.command(admin, other, key, { type: "edition.updated", body }),
        "IDEMPOTENCY_CONFLICT",
      );
      for (const token of [second, player])
        await reject(service.operation(token, key), "OPERATION_NOT_FOUND");
      await reject(
        service.operation(admin, randomUUID()),
        "OPERATION_NOT_FOUND",
      );
      const rosterKey = randomUUID();
      await service.command(admin, id, rosterKey, {
        type: "roster.updated",
        participantId: pid,
        body: { expectedStateVersion: await version(id), displayName: "Uno" },
      });
      const otherPid = (await state(id)).participants.find((p) => p.id !== pid)
        ?.id as number;
      await reject(
        service.command(admin, id, rosterKey, {
          type: "roster.updated",
          participantId: otherPid,
          body: { expectedStateVersion: await version(id), displayName: "Uno" },
        }),
        "IDEMPOTENCY_CONFLICT",
      );
    });
    test("unique-year creation and global UUID races never commit partial reservations", async () => {
      const same = randomUUID();
      const [a, b] = await Promise.all([
        create(2026, admin, same),
        create(2026, admin, same),
      ]);
      expect(a.receipt).toEqual(b.receipt);
      await reject(create(2026, second), "EDITION_ALREADY_EXISTS");
      const key = randomUUID(),
        outcomes = await Promise.allSettled([
          create(2027, admin, key),
          create(2028, second, key),
        ]);
      expect(outcomes.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(outcomes.find((r) => r.status === "rejected")).toMatchObject({
        reason: { code: "IDEMPOTENCY_CONFLICT" },
      });
      expect(
        (
          await pool.query(
            "SELECT 1 FROM idempotency_records WHERE completed_at IS NULL OR response_body IS NULL",
          )
        ).rowCount,
      ).toBe(0);
      // The same UUID racing across existing editions is resolved under the unique PK.
      const x = (await create(2029)).receipt.result.editionId,
        y = (await create(2030)).receipt.result.editionId,
        k = randomUUID();
      const cross = await Promise.allSettled([
        service.command(admin, x, k, {
          type: "edition.updated",
          body: { expectedStateVersion: await version(x), title: "X" },
        }),
        service.command(second, y, k, {
          type: "edition.updated",
          body: { expectedStateVersion: await version(y), title: "Y" },
        }),
      ]);
      expect(cross.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(cross.find((r) => r.status === "rejected")).toMatchObject({
        reason: { code: "IDEMPOTENCY_CONFLICT" },
      });
    });
    test("concurrent same start and two different active editions; paused counts", async () => {
      const id = await prepared(),
        key = randomUUID(),
        command = {
          type: "edition.started" as const,
          body: { expectedStateVersion: await version(id) },
        };
      const same = await Promise.all([
        service.command(admin, id, key, command),
        service.command(admin, id, key, command),
      ]);
      expect(same[0]?.receipt).toEqual(same[1]?.receipt);
      const other = await prepared(2027);
      await pool.query("UPDATE editions SET paused_at=now() WHERE id=$1", [id]);
      await reject(run(other, "edition.started"), "INVALID_EDITION_STATE");
      expect(
        (await pool.query("SELECT 1 FROM wallets WHERE edition_id=$1", [other]))
          .rowCount,
      ).toBe(0);
      // Both candidates now prepared; two actors and independent PG connections.
      await pool.query(
        "TRUNCATE wallet_transactions,wallets,broadcast_state CASCADE",
      );
      await pool.query(
        "UPDATE editions SET status='prepared',started_at=NULL,paused_at=NULL,initial_leaderboard=NULL WHERE id=$1",
        [id],
      );
      const results = await Promise.allSettled([
        run(id, "edition.started", {}, admin),
        run(other, "edition.started", {}, second),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(
        (
          await pool.query(
            "SELECT count(*)::int n FROM editions WHERE status='in_progress'",
          )
        ).rows[0].n,
      ).toBe(1);
      expect(
        (await pool.query("SELECT count(*)::int n FROM wallet_transactions"))
          .rows[0].n,
      ).toBe(3);
    });
    test.each([2, 13, 25])(
      "start after pre-start TV commands credits %i participants exactly once",
      async (count) => {
        const id = (await create()).receipt.result.editionId;
        for (let i = 0; i < count; i++) {
          const who = (
            await pool.query(
              "INSERT INTO participants(default_display_name,default_character) VALUES($1,$2) RETURNING id",
              [`Ficción ${i}`, LEGACY_DRAWING],
            )
          ).rows[0].id as number;
          await run(id, "roster.added", {
            participantId: who,
            canRace: true,
            canBet: true,
            initialRating: "1500.000000000000",
            ratingSource: "new_default",
            ratingSourceEditionId: null,
          });
        }
        await run(id, "bracket.generated");
        await run(id, "bracket.confirmed");
        for (const scene of ["welcome", "intermission", "bracket"] as const) {
          const previous = await service.broadcast(admin, id);
          await service.command(admin, id, randomUUID(), {
            type: "broadcast.changed",
            body: BroadcastInput.parse({
              command: "set_scene",
              scene,
              expectedSceneVersion: previous.sceneVersion,
              matchId: null,
              attemptId: null,
              revisionId: null,
              participantId: null,
            }),
          });
        }
        const previous = await service.broadcast(admin, id);
        expect(previous.sceneVersion).toBe("3");
        const key = randomUUID();
        const command = {
          type: "edition.started" as const,
          body: { expectedStateVersion: await version(id) },
        };
        const events: unknown[] = [];
        const listener = (event: unknown) => events.push(event);
        service.listeners.add(listener);
        try {
          const outcomes = await Promise.allSettled([
            service.command(admin, id, key, command),
            service.command(admin, id, key, command),
          ]);
          const replies = outcomes.map((outcome) => {
            if (outcome.status === "rejected") throw outcome.reason;
            return outcome.value;
          });
          expect(replies[0]?.receipt).toEqual(replies[1]?.receipt);
          expect(replies.filter((r) => r.replay)).toHaveLength(1);
          expect(events).toHaveLength(1);
        } finally {
          service.listeners.delete(listener);
        }
        expect((await state(id)).edition.status).toBe("in_progress");
        expect((await state(id)).ranking).toHaveLength(count);
        expect((await service.reconciliation(admin, id)).issues).toEqual([]);
        expect(
          (
            await pool.query(
              "SELECT count(*)::int n,sum(available_balance)::text available,sum(committed_balance)::text committed FROM wallets WHERE edition_id=$1",
              [id],
            )
          ).rows[0],
        ).toEqual({
          n: count,
          available: String(count * 1000),
          committed: "0",
        });
        expect(
          (
            await pool.query(
              "SELECT count(*)::int n,sum(available_delta)::text available FROM wallet_transactions WHERE edition_id=$1 AND kind='initial_credit'",
              [id],
            )
          ).rows[0],
        ).toEqual({ n: count, available: String(count * 1000) });
        const broadcast = await service.broadcast(admin, id);
        expect(broadcast).toMatchObject({
          scene: "welcome",
          sceneVersion: "4",
          mode: "automatic",
        });
        await reject(run(id, "edition.started"), "INVALID_EDITION_STATE");
      },
    );
    test.each([false, true])(
      "start still rejects pre-existing economic state (ledger: %s)",
      async (withLedger) => {
        const id = await prepared();
        await pool.query(
          "INSERT INTO wallets(edition_id,participant_id,available_balance,committed_balance,initialized_at) VALUES($1,$2,'1000','0',clock_timestamp())",
          [id, pid],
        );
        if (withLedger) {
          const operation = (
            await pool.query(
              "SELECT operation_id FROM idempotency_records WHERE edition_id=$1 LIMIT 1",
              [id],
            )
          ).rows[0].operation_id;
          await pool.query(
            "INSERT INTO wallet_transactions(edition_id,participant_id,kind,available_delta,committed_delta,operation_id) VALUES($1,$2,'initial_credit','1000','0',$3)",
            [id, pid, operation],
          );
        }
        const before = await version(id);
        await reject(run(id, "edition.started"), "RECONCILIATION_FAILED");
        expect(await version(id)).toBe(before);
        expect((await state(id)).edition.status).toBe("prepared");
        expect(
          (await pool.query("SELECT 1 FROM wallets WHERE edition_id=$1", [id]))
            .rowCount,
        ).toBe(1);
        expect(
          (
            await pool.query(
              "SELECT 1 FROM wallet_transactions WHERE edition_id=$1",
              [id],
            )
          ).rowCount,
        ).toBe(withLedger ? 1 : 0);
      },
    );
    test.each([false, true])(
      "deferred COMMIT failure rolls back every start effect (pre-start TV: %s)",
      async (preStartTV) => {
        const id = await prepared();
        if (preStartTV)
          await service.command(admin, id, randomUUID(), {
            type: "broadcast.changed",
            body: BroadcastInput.parse({
              command: "neutral",
              expectedSceneVersion: "0",
            }),
          });
        const broadcastBefore = (
          await pool.query(
            "SELECT * FROM broadcast_state WHERE edition_id=$1",
            [id],
          )
        ).rows;
        const before = await version(id),
          key = randomUUID(),
          events: unknown[] = [];
        const listener = (e: unknown) => events.push(e);
        service.listeners.add(listener);
        await pool.query(
          "CREATE FUNCTION m03_reject_start() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.operation_type='edition.started' THEN RAISE EXCEPTION 'fixture'; END IF; RETURN NEW; END $$; CREATE CONSTRAINT TRIGGER m03_reject_start AFTER UPDATE ON idempotency_records DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION m03_reject_start()",
        );
        try {
          await expect(
            run(id, "edition.started", {}, admin, key),
          ).rejects.toThrow();
        } finally {
          await pool.query(
            "DROP TRIGGER m03_reject_start ON idempotency_records; DROP FUNCTION m03_reject_start()",
          );
          service.listeners.delete(listener);
        }
        expect(await version(id)).toBe(before);
        expect(events).toEqual([]);
        for (const table of ["wallets", "wallet_transactions"])
          expect(
            (
              await pool.query(`SELECT 1 FROM ${table} WHERE edition_id=$1`, [
                id,
              ])
            ).rowCount,
          ).toBe(0);
        expect(
          (
            await pool.query(
              "SELECT * FROM broadcast_state WHERE edition_id=$1",
              [id],
            )
          ).rows,
        ).toEqual(broadcastBefore);
        expect(
          (
            await pool.query(
              "SELECT 1 FROM idempotency_records WHERE operation_id=$1 UNION ALL SELECT 1 FROM audit_logs WHERE operation_id=$1",
              [key],
            )
          ).rowCount,
        ).toBe(0);
        await reject(service.operation(admin, key), "OPERATION_NOT_FOUND");
        await run(id, "edition.started", {}, admin, key);
      },
    );
    test("Edition lock precedes revalidation: reset wins vs blocked command, no stale-session commit", async () => {
      const id = await setup(),
        blocker = await pool.connect();
      await blocker.query("BEGIN");
      await blocker.query("SELECT 1 FROM editions WHERE id=$1 FOR UPDATE", [
        id,
      ]);
      const key = randomUUID(),
        pending = service.command(player, id, key, {
          type: "profile.updated",
          body: { displayName: "Must not commit" },
        });
      const observed = pending.catch((e) => e);
      try {
        await blocked(blocker);
        await auth.accountCommand(admin, accountId, "reset", { pin: "000043" });
      } finally {
        await blocker.query("COMMIT");
        blocker.release();
      }
      expect(await observed).toMatchObject({ code: "SESSION_REVOKED" });
      expect(
        (await state(id)).participants.find((p) => p.id === pid)?.displayName,
      ).toBe("Ficción A");
      await reject(service.operation(admin, key), "OPERATION_NOT_FOUND");
    });
    test("snapshots share REPEATABLE READ version/data, allowlists and family scope; versions exceed JS precision", async () => {
      const id = await setup(),
        other = (await create(2027)).receipt.result.editionId;
      await pool.query(
        "UPDATE editions SET state_version=9007199254740993 WHERE id=$1",
        [id],
      );
      const family = generateSessionToken();
      await pool.query(
        "INSERT INTO sessions(token_hash,edition_id,kind,expires_at) VALUES($1,$2,'family_viewer',now()+interval '1 day')",
        [tokenDigest(family), id],
      );
      expect((await state(id, player)).stateVersion).toBe("9007199254740993");
      expect(await service.list(family)).toHaveLength(1);
      await reject(service.snapshot(family, other), "RESOURCE_NOT_FOUND");
      await reject(service.snapshot(family, id, true), "PERMISSION_DENIED");
      await reject(service.snapshot(player, other), "PERMISSION_DENIED");
      const c = await pool.connect();
      try {
        await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
        const before = (
          await c.query(
            "SELECT state_version,title FROM editions WHERE id=$1",
            [id],
          )
        ).rows[0];
        await run(id, "edition.updated", { title: "After" });
        expect(
          (
            await c.query(
              "SELECT state_version,title FROM editions WHERE id=$1",
              [id],
            )
          ).rows[0],
        ).toEqual(before);
      } finally {
        await c.query("ROLLBACK");
        c.release();
      }
      const snapshot = await state(id, family),
        text = JSON.stringify(snapshot);
      for (const privateKey of [
        "availableBalance",
        "committedBalance",
        "available_balance",
        "pin_hash",
        "accountId",
        "actorAccountId",
        "ratingSource",
        "payload_fingerprint",
        "activeBets",
      ])
        expect(text).not.toContain(privateKey);
      expect(snapshot.stateVersion).toBe("9007199254740994");
      expect(snapshot.edition.title).toBe("After");
      expect(
        AdminSnapshot.parse(await service.snapshot(admin, id, true)).publicState
          .stateVersion,
      ).toBe(snapshot.stateVersion);
      expect(snapshot.tournament.rounds).toEqual([]);
      // Observe the isolation in the exact snapshot helper as well.
      expect(
        await readTransaction(
          pool,
          async (c) =>
            (await c.query("SHOW transaction_isolation")).rows[0]
              .transaction_isolation,
        ),
      ).toBe("repeatable read");
    });
    test("postcommit fan-out only once, receipt recovery after lost HTTP response, strict routes/OpenAPI and If-Match", async () => {
      const id = await setup(),
        events: unknown[] = [];
      const listener = (e: unknown) => events.push(e);
      service.listeners.add(listener);
      const key = randomUUID(),
        cmd = {
          type: "edition.updated" as const,
          body: { expectedStateVersion: await version(id), title: "Published" },
        };
      await service.command(admin, id, key, cmd);
      expect(events).toHaveLength(1);
      await service.command(admin, id, key, cmd);
      expect(events).toHaveLength(1);
      service.listeners.delete(listener);
      expect((await service.operation(admin, key)).receipt.result.command).toBe(
        "edition.updated",
      );
      const app = buildApp(
        parseConfig({ NODE_ENV: "test", DATABASE_URL: url }),
        async () => {},
        async () => {},
        undefined,
        auth,
      );
      await app.ready();
      const headers = {
        cookie: `__Host-derby_session=${admin}`,
        origin: settings.origin,
        "idempotency-key": randomUUID(),
      };
      try {
        const missing = await app.inject({
          method: "POST",
          url: `/api/admin/editions/${id}/bracket/generate`,
          headers: { cookie: headers.cookie, origin: settings.origin },
          payload: { expectedStateVersion: await version(id) },
        });
        expect(missing.statusCode).toBe(400);
        const invalid = await app.inject({
          method: "PATCH",
          url: `/api/admin/editions/${id}`,
          headers,
          payload: {
            expectedStateVersion: await version(id),
            title: "OK",
            initialCoins: 999,
          },
        });
        expect(invalid.statusCode).toBe(400);
        const target = `/api/admin/editions/${id}/participants/${pid}`;
        for (const match of ["0", 'W/"0"', '"00"'])
          expect(
            (
              await app.inject({
                method: "DELETE",
                url: target,
                headers: { ...headers, "if-match": match },
              })
            ).statusCode,
          ).toBe(400);
        expect(
          (
            await app.inject({
              method: "DELETE",
              url: target,
              headers: { ...headers, "if-match": '"0"' },
            })
          ).json().code,
        ).toBe("STALE_COMMAND");
        const k = randomUUID(),
          payload = {
            expectedStateVersion: await version(id),
            title: "Response lost",
          };
        const response = await app.inject({
          method: "PATCH",
          url: `/api/admin/editions/${id}`,
          headers: { ...headers, "idempotency-key": k },
          payload,
        });
        expect(response.statusCode).toBe(200);
        const recovered = await app.inject({
          method: "GET",
          url: `/api/operations/${k}`,
          headers: { cookie: headers.cookie },
        });
        expect(recovered.json().receipt).toEqual(response.json());
        await run(id, "bracket.generated");
        const replay = await app.inject({
          method: "PATCH",
          url: `/api/admin/editions/${id}`,
          headers: { ...headers, "idempotency-key": k },
          payload,
        });
        expect(replay.json()).toEqual(response.json());
        expect(
          (
            await app.inject({
              method: "GET",
              url: `/api/admin/editions/${id}/snapshot`,
              headers: { cookie: `__Host-derby_session=${player}` },
            })
          ).statusCode,
        ).toBe(403);
        const spec = app.swagger();
        const eventResponse =
          spec.paths?.["/api/editions/{editionId}/events"]?.get?.responses?.[
            "200"
          ];
        expect(JSON.stringify(eventResponse)).toContain("text/event-stream");
        expect(spec).toHaveProperty("components.schemas.HeartbeatEvent");
        expect(spec).toHaveProperty("components.schemas.StateChangedEvent");
        expect(spec).toHaveProperty("components.schemas.SessionRevokedEvent");
        const paths = spec.paths ?? {};
        expect(
          Object.values(paths).reduce(
            (sum, methods) => sum + Object.keys(methods ?? {}).length,
            0,
          ),
        ).toBe(57);
      } finally {
        await app.close();
      }
    });
    test("all M03 administration routes reject player/family actors without effects", async () => {
      const id = await setup(),
        v = await version(id),
        family = generateSessionToken();
      await pool.query(
        "INSERT INTO sessions(token_hash,edition_id,kind,expires_at) VALUES($1,$2,'family_viewer',now()+interval '1 day')",
        [tokenDigest(family), id],
      );
      const A = `/api/admin/editions/${id}`,
        before = (
          await pool.query("SELECT count(*)::int n FROM idempotency_records")
        ).rows[0].n;
      const app = buildApp(
        parseConfig({ NODE_ENV: "test", DATABASE_URL: url }),
        async () => {},
        async () => {},
        undefined,
        auth,
      );
      const writes = [
        {
          method: "POST" as const,
          url: "/api/admin/editions",
          payload: { year: 2040, title: "Forbidden" },
        },
        {
          method: "PATCH" as const,
          url: A,
          payload: { expectedStateVersion: v, title: "Forbidden" },
        },
        {
          method: "POST" as const,
          url: `${A}/participants`,
          payload: {
            expectedStateVersion: v,
            participantId: pid,
            canRace: true,
            canBet: true,
            initialRating: "1500.000000000000",
            ratingSource: "new_default",
            ratingSourceEditionId: null,
          },
        },
        {
          method: "PATCH" as const,
          url: `${A}/participants/${pid}`,
          payload: { expectedStateVersion: v, canBet: false },
        },
        { method: "DELETE" as const, url: `${A}/participants/${pid}` },
        ...["bracket/generate", "bracket/confirm", "start"].map((path) => ({
          method: "POST" as const,
          url: `${A}/${path}`,
          payload: { expectedStateVersion: v },
        })),
        {
          method: "PATCH" as const,
          url: `${A}/bracket/order`,
          payload: {
            expectedStateVersion: v,
            roundNumber: 1,
            orderedMatchIds: [1],
          },
        },
      ];
      try {
        for (const token of [player, family])
          for (const write of writes) {
            const response = await app.inject({
              ...write,
              headers: {
                origin: settings.origin,
                cookie: `__Host-derby_session=${token}`,
                "idempotency-key": randomUUID(),
                "if-match": `"${v}"`,
              },
            });
            expect(response.statusCode, write.url).toBe(403);
          }
        expect(
          (
            await app.inject({
              method: "PATCH",
              url: `/api/editions/${id}/me/profile`,
              headers: {
                origin: settings.origin,
                cookie: `__Host-derby_session=${family}`,
                "idempotency-key": randomUUID(),
              },
              payload: { displayName: "Forbidden" },
            })
          ).statusCode,
        ).toBe(403);
        expect(await version(id)).toBe(v);
        expect(
          (await pool.query("SELECT count(*)::int n FROM idempotency_records"))
            .rows[0].n,
        ).toBe(before);
      } finally {
        await app.close();
      }
    });
    test("real SSE postcommit, heartbeat revocation and stream cleanup without reserved connection", async () => {
      const id = await setup(),
        app = buildApp(
          parseConfig({ NODE_ENV: "test", DATABASE_URL: url }),
          async () => {},
          async () => {},
          undefined,
          auth,
        );
      const base = await app.listen({ host: "127.0.0.1", port: 0 });
      const response = await fetch(`${base}/api/editions/${id}/events`, {
        headers: { cookie: `__Host-derby_session=${player}` },
      });
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("text/event-stream");
      const reader = response.body?.getReader();
      if (!reader) throw new Error("No SSE body");
      let buffer = "";
      async function until(pattern: string) {
        const deadline = Date.now() + 18000;
        while (!buffer.includes(pattern) && Date.now() < deadline) {
          const value = await reader?.read();
          if (value?.done) break;
          buffer += new TextDecoder().decode(value?.value);
        }
        expect(buffer).toContain(pattern);
      }
      try {
        await until("event: heartbeat");
        await expect
          .poll(() => pool.totalCount - pool.idleCount, { timeout: 2000 })
          .toBe(0);
        const headers = {
          cookie: `__Host-derby_session=${admin}`,
          origin: settings.origin,
          "idempotency-key": randomUUID(),
        };
        const edit = await app.inject({
          method: "PATCH",
          url: `/api/admin/editions/${id}`,
          headers,
          payload: {
            expectedStateVersion: await version(id),
            title: "SSE committed",
          },
        });
        expect(edit.statusCode).toBe(200);
        await until("event: state.changed");
        expect(buffer).toContain(
          `"stateVersion":"${edit.json().stateVersion}"`,
        );
        const committed = await state(id);
        expect(committed.edition.title).toBe("SSE committed");
        await pool.query(
          "UPDATE sessions SET revoked_at=now() WHERE token_hash=$1",
          [tokenDigest(player)],
        );
        await until("event: session.revoked");
        expect(buffer).toContain('"reason":"revoked"');
        expect((await reader.read()).done).toBe(true);
      } finally {
        await reader.cancel();
        await app.close();
      }
      const anonymous = buildApp(
        parseConfig({ NODE_ENV: "test", DATABASE_URL: url }),
        async () => {},
        async () => {},
        undefined,
        auth,
      );
      try {
        expect(
          (await anonymous.inject(`/api/editions/${id}/events`)).statusCode,
        ).toBe(401);
      } finally {
        await anonymous.close();
      }
    }, 25000);
  });
}
