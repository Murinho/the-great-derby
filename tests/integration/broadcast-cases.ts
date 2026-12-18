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
  BroadcastInput,
  BroadcastSnapshot,
} from "../../packages/contracts/src/tournament.js";

export function registerBroadcastCases(url: string | undefined) {
  if (!url || !new URL(url).pathname.endsWith("_test"))
    throw new Error("Dedicated *_test required");
  describe("M07 broadcast on real PostgreSQL", () => {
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
    async function broadcast(
      input:
        | Omit<
            import("../../packages/contracts/src/tournament.js").BroadcastInput,
            "expectedSceneVersion"
          >
        | Record<string, unknown>,
      key = randomUUID(),
    ) {
      const state = await service.broadcast(admin, id);
      return service.command(admin, id, key, {
        type: "broadcast.changed",
        body: BroadcastInput.parse({
          expectedSceneVersion: state.sceneVersion,
          ...input,
        }),
      });
    }
    async function show(scene: string) {
      const s = await service.broadcast(admin, id),
        choice = s.eligibility.find((e) => e.scene === scene);
      if (!choice) throw new Error("fixture scene");
      return broadcast({ command: "set_scene", scene, ...choice.refs });
    }
    async function competition() {
      const data = await all();
      delete data.broadcast_state;
      delete data.audit_logs;
      delete data.idempotency_records;
      const editions = data.editions as { row: Record<string, unknown> }[];
      data.editions = editions.map(({ row }) => {
        const { state_version: _v, updated_at: _t, ...e } = row;
        return e;
      });
      return data;
    }
    test.each([
      "welcome",
      "versus",
      "betting_open",
      "betting_closed",
      "countdown",
      "racing",
      "repeat",
      "victory",
      "grand_final",
      "awards",
      "closing",
    ])(
      "P0 eligibility and invalid references at %s; explicit P1 deferral",
      async (phase) => {
        if (phase !== "welcome") await run("match.presented");
        if (!["welcome", "versus"].includes(phase))
          await run("match.betting_opened");
        if (!["welcome", "versus", "betting_open"].includes(phase))
          await run("match.betting_closed");
        if (["countdown", "racing", "repeat"].includes(phase)) {
          const at = (
            await run("race.started", ms[0], {
              expectedState: "betting_closed",
            })
          ).receipt.result.attempt;
          if (!at) throw new Error("fixture");
          if (phase !== "countdown")
            now = new Date(Date.parse(at.startsAt) + 500);
          if (phase === "repeat")
            await run("race.repeated", ms[0], {
              expectedAttemptId: at.id,
              reason: "both_failed",
            });
        }
        if (["victory", "grand_final", "awards", "closing"].includes(phase)) {
          // Window already closed; complete the attempt using the same immutable context.
          const at = (
            await run("race.started", ms[0], {
              expectedState: "betting_closed",
            })
          ).receipt.result.attempt;
          if (!at) throw new Error("fixture");
          now = new Date(Date.parse(at.startsAt) + 500);
          await run("result.provisional", ms[0], {
            kind: "physical",
            winnerId: 3,
            expectedAttemptId: at.id,
            observedFinishMs: null,
            timingMethod: null,
          });
          await settle();
          if (phase !== "victory")
            for (const [i, winner] of [
              [1, 5],
              [2, 1],
              [3, 2],
            ]) {
              await physical(winner as number, ms[i as number]);
              await settle(ms[i as number]);
            }
          if (["awards", "closing"].includes(phase)) {
            await physical(2, ms[4]);
            await settle(ms[4]);
          }
          if (phase === "closing") await run("edition.closed");
        }
        const snapshot = BroadcastSnapshot.parse(
          await service.broadcast(admin, id),
        );
        expect(
          snapshot.eligibility.find((e) => e.scene === phase)?.allowed,
        ).toBe(true);
        for (const choice of snapshot.eligibility) {
          if (choice.allowed) {
            await show(choice.scene);
            expect((await service.broadcast(admin, id)).scene).toBe(
              choice.scene,
            );
            await expect(
              broadcast({
                command: "set_scene",
                scene: choice.scene,
                ...choice.refs,
                participantId: 99999,
              }),
            ).rejects.toMatchObject({ code: "INVALID_MATCH_STATE" });
          } else
            await expect(
              broadcast({
                command: "set_scene",
                scene: choice.scene,
                ...choice.refs,
              }),
            ).rejects.toMatchObject({ code: "INVALID_MATCH_STATE" });
        }
      },
    );
    test("manual mode recovers across service restart and authoritative transitions invalidate it", async () => {
      await show("bracket");
      let s = await service.broadcast(admin, id);
      expect(s.mode).toBe("manual");
      const restarted = new EditionService(pool, () => now);
      expect(await restarted.broadcast(admin, id)).toEqual(s);
      await run("match.presented");
      s = await restarted.broadcast(admin, id);
      expect(s).toMatchObject({ mode: "automatic", scene: "versus" });
      await show("welcome");
      await run("match.betting_opened");
      expect(await service.broadcast(admin, id)).toMatchObject({
        mode: "automatic",
        scene: "betting_open",
      });
      await broadcast({ command: "neutral", mode: "automatic" });
      expect((await service.broadcast(admin, id)).scene).toBe("betting_open");
    });
    test("replay, skip and all scene commands preserve competition, balances and rollback eligibility", async () => {
      await physical(3);
      const rev = (await settle()).receipt.result.revision;
      if (!rev) throw new Error("fixture");
      const before = await competition();
      const eligibility = (await snapshot()).rollbackEligibility;
      await broadcast({
        command: "replay",
        matchId: ms[0],
        attemptId: rev.attemptId,
        revisionId: rev.revisionId,
      });
      await broadcast({ command: "neutral" });
      await show("leaderboard");
      await show("awards").catch(() => {});
      expect(await competition()).toEqual(before);
      expect((await snapshot()).rollbackEligibility).toEqual(eligibility);
      await rollback();
      expect((await service.broadcast(admin, id)).scene).toBe("correction");
      await expect(
        broadcast({
          command: "replay",
          matchId: ms[0],
          attemptId: rev.attemptId,
          revisionId: rev.revisionId,
        }),
      ).rejects.toMatchObject({ code: "INVALID_MATCH_STATE" });
      await settle();
      expect((await service.broadcast(admin, id)).scene).toBe("victory");
    });
    test("scene guards reject foreign edition/match/attempt/revision and stale or reversed results", async () => {
      await physical(3);
      const rev = (await settle()).receipt.result.revision;
      if (!rev) throw new Error("fixture");
      const other = (
        await service.create(admin, randomUUID(), {
          year: 2027,
          title: "Otra ficción",
        })
      ).receipt.result.editionId;
      const payload = {
        command: "set_scene" as const,
        scene: "victory" as const,
        matchId: ms[0] as number,
        attemptId: rev.attemptId,
        revisionId: rev.revisionId,
        participantId: null,
      };
      for (const patch of [
        { matchId: ms[1] },
        { attemptId: 99999 },
        { revisionId: 99999 },
        { participantId: 1 },
      ])
        await expect(broadcast({ ...payload, ...patch })).rejects.toMatchObject(
          { code: "INVALID_MATCH_STATE" },
        );
      const scene = (await service.broadcast(admin, other)).sceneVersion;
      await expect(
        service.command(admin, other, randomUUID(), {
          type: "broadcast.changed",
          body: BroadcastInput.parse({
            ...payload,
            expectedSceneVersion: scene,
          }),
        }),
      ).rejects.toMatchObject({ code: "INVALID_MATCH_STATE" });
      await run("match.presented", ms[1]);
      await expect(broadcast(payload)).rejects.toMatchObject({
        code: "INVALID_MATCH_STATE",
      });
    });
    test("UUID retry returns original receipt and publishes once; conflicts and concurrent scene versions abort", async () => {
      const s = await service.broadcast(admin, id),
        key = randomUUID();
      const cmd = {
        type: "broadcast.changed" as const,
        body: BroadcastInput.parse({
          command: "neutral",
          expectedSceneVersion: s.sceneVersion,
        }),
      };
      const events: unknown[] = [];
      const listener = (e: unknown) => events.push(e);
      service.listeners.add(listener);
      try {
        const replies = await Promise.all(
          Array.from({ length: 10 }, () =>
            service.command(admin, id, key, cmd),
          ),
        );
        expect(
          replies.every(
            (r) =>
              JSON.stringify(r.receipt) === JSON.stringify(replies[0]?.receipt),
          ),
        ).toBe(true);
        expect(events).toHaveLength(1);
        const before = await all();
        await expect(
          service.command(admin, id, key, {
            ...cmd,
            body: { ...cmd.body, command: "neutral", mode: "automatic" },
          }),
        ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
        expect(await all()).toEqual(before);
        const v = (await service.broadcast(admin, id)).sceneVersion;
        const concurrent = await Promise.allSettled(
          Array.from({ length: 10 }, () =>
            service.command(admin, id, randomUUID(), {
              type: "broadcast.changed",
              body: { command: "neutral", expectedSceneVersion: v },
            }),
          ),
        );
        expect(concurrent.filter((r) => r.status === "fulfilled")).toHaveLength(
          1,
        );
        expect(
          concurrent
            .filter((r) => r.status === "rejected")
            .every((r) => r.reason.code === "STALE_COMMAND"),
        ).toBe(true);
      } finally {
        service.listeners.delete(listener);
      }
    });
    test("receipt failure atomically aborts scene, versions, audit and operation with no notification", async () => {
      const before = await all(),
        events: unknown[] = [];
      const listen = (e: unknown) => events.push(e);
      service.listeners.add(listen);
      await pool.query(
        "CREATE FUNCTION m07_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected'; END $$",
      );
      await pool.query(
        "CREATE TRIGGER m07_fail BEFORE UPDATE ON idempotency_records FOR EACH ROW EXECUTE FUNCTION m07_fail()",
      );
      try {
        await expect(show("bracket")).rejects.toThrow();
        expect(await all()).toEqual(before);
        expect(events).toEqual([]);
      } finally {
        await pool.query("DROP TRIGGER m07_fail ON idempotency_records");
        await pool.query("DROP FUNCTION m07_fail()");
        service.listeners.delete(listen);
      }
    });
    test.each([
      ["broadcast", "replay"],
      ["rollback", "replay"],
      ["broadcast", "set_scene"],
      ["rollback", "set_scene"],
    ] as const)(
      "rollback concurrency: %s first, %s command",
      async (firstKind, visualCommand) => {
        await physical(3);
        const r = (await settle()).receipt.result.revision;
        if (!r) throw new Error("fixture");
        const state = await snapshot();
        const replay: EditionCommand = {
          type: "broadcast.changed",
          body: BroadcastInput.parse({
            command: visualCommand,
            ...(visualCommand === "set_scene"
              ? { scene: "victory", participantId: null }
              : {}),
            matchId: ms[0],
            attemptId: r.attemptId,
            revisionId: r.revisionId,
            expectedSceneVersion: state.publicState.sceneVersion,
          }),
        };
        const reverse: EditionCommand = {
          type: "settlement.reversed",
          matchId: ms[0] as number,
          body: {
            targetRevisionId: r.revisionId as number,
            expectedStateVersion: state.publicState.stateVersion,
            reason: "Corrección de ensayo",
            confirm: true,
          },
        };
        const blocker = await pool.connect();
        await blocker.query("BEGIN");
        await blocker.query("SELECT id FROM accounts WHERE id=$1 FOR UPDATE", [
          actor,
        ]);
        const attempt = (cmd: EditionCommand) =>
          service.command(admin, id, randomUUID(), cmd).then(
            (value) => ({ value }),
            (error) => ({ error }),
          );
        let second: ReturnType<typeof attempt> | undefined;
        const first = attempt(firstKind === "broadcast" ? replay : reverse);
        async function waiting(pattern: string) {
          const end = performance.now() + 3000;
          while (performance.now() < end) {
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
          throw new Error("Expected lock wait");
        }
        try {
          await waiting("SELECT * FROM accounts WHERE id=%");
          second = attempt(firstKind === "broadcast" ? reverse : replay);
          await waiting("SELECT * FROM editions WHERE id=%");
          await blocker.query("COMMIT");
          expect(await first).toHaveProperty("value");
          expect(await second).toHaveProperty("error.code", "STALE_COMMAND");
          if (firstKind === "broadcast") await rollback();
          expect((await service.broadcast(admin, id)).scene).toBe("correction");
          expect((await service.reconciliation(admin, id)).ok).toBe(true);
        } finally {
          await blocker.query("ROLLBACK");
          blocker.release();
          await first;
          await second;
        }
      },
    );
    test("closed historical presentation leaves frozen data byte-for-byte unchanged", async () => {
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
      await run("edition.closed");
      const before = await competition();
      for (const scene of [
        "welcome",
        "bracket",
        "victory",
        "leaderboard",
        "race_champion",
        "coin_champion",
        "awards",
        "closing",
      ])
        await show(scene);
      await broadcast({ command: "neutral", mode: "automatic" });
      expect((await service.broadcast(admin, id)).scene).toBe("closing");
      expect(await competition()).toEqual(before);
    });
    test("family and player permissions, exact broadcast DTO allowlist, countdown/race reload and pause deadline", async () => {
      const family = generateSessionToken();
      await pool.query(
        "INSERT INTO sessions(token_hash,edition_id,kind,expires_at) VALUES($1,$2,'family_viewer',now()+interval '1 day')",
        [tokenDigest(family), id],
      );
      const view = await service.broadcast(family, id);
      expect(BroadcastSnapshot.safeParse(view).success).toBe(true);
      expect(JSON.stringify(view)).not.toMatch(
        /availableBalance|committedBalance|walletTransactions|activeBets|pin_hash|token_hash|payload_fingerprint|operationId/,
      );
      for (const token of [family, players[0]?.token as string]) {
        await expect(
          service.command(token, id, randomUUID(), {
            type: "broadcast.changed",
            body: {
              command: "neutral",
              expectedSceneVersion: view.sceneVersion,
            },
          }),
        ).rejects.toMatchObject({ status: 403 });
      }
      await expect(service.participant(family, id)).rejects.toMatchObject({
        status: 403,
      });
      await expect(service.snapshot(family, id, true)).rejects.toMatchObject({
        status: 403,
      });
      await expect(service.broadcast(family, id + 1)).rejects.toMatchObject({
        status: 404,
      });
      await open();
      await run("match.betting_closed");
      const at = (
        await run("race.started", ms[0], { expectedState: "betting_closed" })
      ).receipt.result.attempt;
      if (!at) throw new Error("fixture");
      expect((await service.broadcast(family, id)).scene).toBe("countdown");
      now = new Date(Date.parse(at.startsAt) + 60000);
      expect(
        (await new EditionService(pool, () => now).broadcast(family, id)).scene,
      ).toBe("racing");
      await run("edition.paused", 0, { reason: "Ensayo" });
      now = new Date(Date.parse(at.deadlineAt) + 1000);
      await run("edition.resumed");
      expect((await snapshot()).activeAttempt).toMatchObject({
        id: at.id,
        deadlineAt: at.deadlineAt,
        phase: "expired",
      });
      expect((await service.broadcast(family, id)).scene).toBe("racing");
      expect((await snapshot()).publicState.currentMatch?.result).toBeNull();
    });

    test.each(["expired", "revoked", "disabled", "credential_changed"])(
      "persisted stream authorization rejects %s accounts",
      async (kind) => {
        const p = players[0];
        if (!p) throw new Error("fixture");
        await service.streamState(p.token, id);
        if (kind === "expired")
          await pool.query(
            "UPDATE sessions SET created_at=now()-interval '2 days',expires_at=now()-interval '1 day' WHERE token_hash=$1",
            [tokenDigest(p.token)],
          );
        else if (kind === "revoked")
          await pool.query(
            "UPDATE sessions SET revoked_at=now() WHERE token_hash=$1",
            [tokenDigest(p.token)],
          );
        else if (kind === "disabled")
          await pool.query(
            "UPDATE accounts SET disabled_at=now() WHERE participant_id=$1",
            [p.id],
          );
        else
          await pool.query(
            "UPDATE accounts SET credential_version=credential_version+1 WHERE participant_id=$1",
            [p.id],
          );
        await expect(service.streamState(p.token, id)).rejects.toMatchObject({
          status: 401,
          code: kind === "expired" ? "SESSION_EXPIRED" : "SESSION_REVOKED",
        });
      },
    );
    test("local 25/50 SSE client rehearsal, lost notification, terminal rotation and restart recovery", async () => {
      const { buildApp } = await import("../../apps/server/src/app.js");
      const { parseConfig } = await import("../../apps/server/src/config.js");
      const { AuthService } = await import(
        "../../apps/server/src/auth/service.js"
      );
      const { mkdir, writeFile } = await import("node:fs/promises");
      const ssePool = new pg.Pool({ connectionString: url, max: 5 });
      const settings = {
        origin: "http://localhost",
        hmacKey: "h".repeat(32),
        pepper: "p".repeat(32),
        familyKey: "f".repeat(24),
      };
      const auth = new AuthService(ssePool, settings);
      await auth.initialize();
      const family = generateSessionToken();
      await pool.query(
        "INSERT INTO sessions(token_hash,edition_id,kind,expires_at) VALUES($1,$2,'family_viewer',now()+interval '1 day')",
        [tokenDigest(family), id],
      );
      function application() {
        return buildApp(
          parseConfig({ NODE_ENV: "test", DATABASE_URL: url }),
          async () => {},
          async () => {},
          undefined,
          auth,
        );
      }
      let app = application();
      const clients: {
        abort: AbortController;
        frames: { event: string; data: Record<string, unknown> }[];
        done: Promise<void>;
      }[] = [];
      async function until(check: () => boolean, ms = 4000) {
        const end = performance.now() + ms;
        while (performance.now() < end) {
          if (check()) return;
          await new Promise((r) => setTimeout(r, 10));
        }
        throw new Error("SSE rehearsal condition not reached");
      }
      async function connect(base: string) {
        const abort = new AbortController(),
          frames: { event: string; data: Record<string, unknown> }[] = [];
        const response = await fetch(`${base}/api/editions/${id}/events`, {
          headers: { cookie: `__Host-derby_session=${family}` },
          signal: abort.signal,
        });
        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toBe("text/event-stream");
        expect(response.headers.get("x-accel-buffering")).toBe("no");
        const reader = response.body?.getReader();
        if (!reader) throw new Error("Missing stream");
        const done = (async () => {
          let buffer = "";
          try {
            while (true) {
              const chunk = await reader.read();
              if (chunk.done) break;
              buffer += new TextDecoder().decode(chunk.value);
              let separator = buffer.indexOf("\n\n");
              while (separator >= 0) {
                const frame = buffer.slice(0, separator);
                buffer = buffer.slice(separator + 2);
                if (frame.startsWith("retry:"))
                  expect(frame).toBe("retry: 2000");
                else {
                  const [event, data] = frame.split("\n");
                  frames.push({
                    event: event?.slice(7) ?? "",
                    data: JSON.parse(data?.slice(6) ?? "null"),
                  });
                }
                separator = buffer.indexOf("\n\n");
              }
            }
          } catch {
            if (!abort.signal.aborted)
              throw new Error("Unexpected SSE read failure");
          } finally {
            reader.releaseLock();
          }
        })();
        const client = { abort, frames, done };
        clients.push(client);
        return client;
      }
      const results: {
        clients: number;
        samples: number;
        p95Ms: number;
        maxMs: number;
      }[] = [];
      try {
        let base = await app.listen({ host: "127.0.0.1", port: 0 });
        for (const count of [25, 50]) {
          await Promise.all(
            Array.from({ length: count - clients.length }, () => connect(base)),
          );
          await until(() =>
            clients.every((c) => c.frames.some((f) => f.event === "heartbeat")),
          );
          const times: number[] = [];
          for (let cycle = 0; cycle < 3; cycle++) {
            const state = await service.broadcast(admin, id);
            const started = performance.now();
            const response = await fetch(
              `${base}/api/admin/editions/${id}/broadcast`,
              {
                method: "POST",
                headers: {
                  cookie: `__Host-derby_session=${admin}`,
                  origin: settings.origin,
                  "content-type": "application/json",
                  "idempotency-key": randomUUID(),
                },
                body: JSON.stringify({
                  command: "neutral",
                  expectedSceneVersion: state.sceneVersion,
                }),
              },
            );
            expect(response.status).toBe(200);
            const receipt = await response.json();
            await until(() =>
              clients.every((c) =>
                c.frames.some(
                  (f) =>
                    f.event === "state.changed" &&
                    f.data.stateVersion === receipt.stateVersion,
                ),
              ),
            );
            // Conservative cohort latency: command dispatch until the last reader in this cohort received it.
            times.push(performance.now() - started);
          }
          times.sort((a, b) => a - b);
          results.push({
            clients: count,
            samples: times.length,
            p95Ms: Math.round(times[Math.ceil(times.length * 0.95) - 1] ?? 0),
            maxMs: Math.round(times.at(-1) ?? 0),
          });
          expect(ssePool.totalCount).toBeLessThanOrEqual(5);
          expect(ssePool.waitingCount).toBe(0);
        }
        const overflow = await fetch(`${base}/api/editions/${id}/events`, {
          headers: { cookie: `__Host-derby_session=${family}` },
        });
        expect(overflow.status).toBe(503);
        // Different service instance commits without this process' fanout: heartbeat must read PostgreSQL.
        const lost = await broadcast({ command: "neutral" });
        const lostStart = performance.now();
        await until(
          () =>
            clients.every((c) =>
              c.frames.some(
                (f) =>
                  f.event === "heartbeat" &&
                  f.data.stateVersion === lost.receipt.stateVersion,
              ),
            ),
          18000,
        );
        const lostRecoveryMs = Math.round(performance.now() - lostStart);
        for (const c of clients)
          for (const f of c.frames) {
            expect(Object.keys(f.data).sort()).toEqual(
              (f.event === "heartbeat"
                ? ["editionId", "stateVersion", "sceneVersion", "serverTime"]
                : ["editionId", "stateVersion", "sceneVersion"]
              ).sort(),
            );
          }
        await pool.query(
          "UPDATE sessions SET revoked_at=now() WHERE token_hash=$1",
          [tokenDigest(family)],
        );
        await until(
          () =>
            clients.every((c) =>
              c.frames.some((f) => f.event === "session.revoked"),
            ),
          18000,
        );
        await Promise.all(clients.map((c) => c.done));
        for (const c of clients)
          expect(c.frames.at(-1)).toEqual({
            event: "session.revoked",
            data: { reason: "revoked" },
          });
        await app.close();
        await until(() => ssePool.idleCount === ssePool.totalCount);
        // New family session after rotation. Restart after a commit with no notification.
        await pool.query(
          "UPDATE sessions SET revoked_at=NULL WHERE token_hash=$1",
          [tokenDigest(family)],
        );
        const committed = await broadcast({
          command: "neutral",
          mode: "automatic",
        });
        app = application();
        base = await app.listen({ host: "127.0.0.1", port: 0 });
        const resumed = await connect(base);
        await until(() =>
          resumed.frames.some(
            (f) =>
              f.event === "heartbeat" &&
              f.data.stateVersion === committed.receipt.stateVersion,
          ),
        );
        const recovered = await fetch(`${base}/api/editions/${id}/broadcast`, {
          headers: { cookie: `__Host-derby_session=${family}` },
        });
        expect((await recovered.json()).stateVersion).toBe(
          committed.receipt.stateVersion,
        );
        resumed.abort.abort();
        await resumed.done;
        await mkdir("docs/evidence/m07", { recursive: true });
        await writeFile(
          "docs/evidence/m07/sse-rehearsal.json",
          `${JSON.stringify(
            {
              measuredAt: new Date().toISOString(),
              environment:
                "Local loopback HTTP, macOS, PostgreSQL Docker, one Fastify process, max PG pool 5; synthetic family readers",
              measurement:
                "3 cohort samples per connection count, dispatch-to-last-receipt including HTTP command/commit; not a statistically representative production p95",
              cohorts: results,
              lostNotificationHeartbeatRecoveryMs: lostRecoveryMs,
              maxConnections: 50,
              overflowStatus: 503,
              terminalRevocation: true,
              restartRecovered: true,
            },
            null,
            2,
          )}\n`,
        );
      } finally {
        for (const c of clients) c.abort.abort();
        await app.close();
        await ssePool.end();
      }
    }, 45000);
  });
}
