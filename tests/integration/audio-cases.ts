import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { buildApp } from "../../apps/server/src/app.js";
import {
  generateSessionToken,
  tokenDigest,
} from "../../apps/server/src/auth/credentials.js";
import { AuthService } from "../../apps/server/src/auth/service.js";
import { MAX_BROADCAST_AUDIO_BYTES } from "../../packages/contracts/src/tournament.js";

export function registerAudioCases(url: string | undefined) {
  describe("edition soundtrack HTTP and PostgreSQL", () => {
    let pool: pg.Pool,
      app: ReturnType<typeof buildApp>,
      admin: string,
      family: string,
      other: string,
      id: number;
    const origin = "https://derby.test";
    const bytes = Buffer.concat([
      Buffer.from([0xff, 0xfb, 0x90, 0]),
      Buffer.alloc(100),
    ]);
    const cookie = (token: string) => `__Host-derby_session=${token}`;
    beforeAll(async () => {
      if (!url || !new URL(url).pathname.endsWith("_test"))
        throw new Error("Dedicated *_test required");
      // Exercise the same short deadlines used by the production runtime.
      pool = new pg.Pool({
        connectionString: url,
        max: 5,
        query_timeout: 1000,
        statement_timeout: 1000,
      });
      await pool.query(
        "TRUNCATE accounts,participants,editions RESTART IDENTITY CASCADE",
      );
      id = (
        await pool.query(
          "INSERT INTO editions(year,title,rules_version) VALUES(2098,'Audio ficticio','elo-1200-1800-v1') RETURNING id",
        )
      ).rows[0].id;
      const account = (
        await pool.query(
          "INSERT INTO accounts(access_code_digest,pin_hash,role) VALUES($1,'fictional','admin') RETURNING id",
          [Buffer.from(randomUUID())],
        )
      ).rows[0].id;
      admin = generateSessionToken();
      family = generateSessionToken();
      other = generateSessionToken();
      await pool.query(
        "INSERT INTO sessions(token_hash,account_id,kind,credential_version,expires_at) VALUES($1,$2,'account',1,now()+interval '1 day')",
        [tokenDigest(admin), account],
      );
      for (const [token, editionId] of [
        [family, id],
        [
          other,
          (
            await pool.query(
              "INSERT INTO editions(year,title,rules_version) VALUES(2097,'Otro audio','elo-1200-1800-v1') RETURNING id",
            )
          ).rows[0].id,
        ],
      ] as const)
        await pool.query(
          "INSERT INTO sessions(token_hash,edition_id,kind,expires_at) VALUES($1,$2,'family_viewer',now()+interval '1 day')",
          [tokenDigest(token), editionId],
        );
      const auth = new AuthService(pool, {
        origin,
        hmacKey: "h".repeat(32),
        pepper: "p".repeat(32),
        familyKey: "f".repeat(20),
      });
      app = buildApp(
        { NODE_ENV: "test", DATABASE_URL: url, HOST: "127.0.0.1", PORT: 0 },
        async () => {},
        async () => {},
        undefined,
        auth,
      );
      await app.ready();
    });
    afterAll(async () => {
      app?.server.closeAllConnections();
      await app?.close();
      await pool?.end();
    });
    function upload(
      trackId = randomUUID(),
      payload = bytes,
      token = admin,
      requestOrigin = origin,
      extra = "",
    ) {
      return app.inject({
        method: "PUT",
        url: `/api/admin/editions/${id}/audio/${trackId}`,
        headers: {
          cookie: cookie(token),
          origin: requestOrigin,
          "content-type": "multipart/form-data; boundary=audio",
        },
        payload: Buffer.concat([
          Buffer.from(
            '--audio\r\nContent-Disposition: form-data; name="audio"; filename="song.mp3"\r\nContent-Type: audio/mpeg\r\n\r\n',
          ),
          payload,
          Buffer.from(`\r\n${extra}--audio--\r\n`),
        ]),
      });
    }
    test("atomic retry, metadata list, protected ranges and full bytes", async () => {
      const trackId = randomUUID();
      const [a, b] = await Promise.all([upload(trackId), upload(trackId)]);
      expect(a.statusCode, a.body).toBe(200);
      expect(b.json()).toEqual(a.json());
      expect(
        (
          await upload(
            trackId,
            Buffer.concat([bytes, Buffer.from("different")]),
          )
        ).statusCode,
      ).toBe(409);
      const path = `/api/editions/${id}/audio`;
      const list = await app.inject({
        url: path,
        headers: { cookie: cookie(family) },
      });
      expect(list.json()).toEqual([a.json()]);
      expect(list.body).not.toContain("fingerprint");
      for (const token of [admin, family]) {
        const full = await app.inject({
          url: `${path}/${trackId}`,
          headers: { cookie: cookie(token) },
        });
        expect(full.statusCode).toBe(200);
        expect(full.rawPayload).toEqual(bytes);
        const part = await app.inject({
          url: `${path}/${trackId}`,
          headers: { cookie: cookie(token), range: "bytes=0-1" },
        });
        expect(part.statusCode).toBe(206);
        expect(part.rawPayload).toEqual(bytes.subarray(0, 2));
        expect(part.headers["content-range"]).toBe(`bytes 0-1/${bytes.length}`);
        expect(
          (
            await app.inject({
              url: `${path}/${trackId}`,
              headers: { cookie: cookie(token), range: "bytes=1000-" },
            })
          ).statusCode,
        ).toBe(416);
        const head = await app.inject({
          method: "HEAD",
          url: `${path}/${trackId}`,
          headers: { cookie: cookie(token) },
        });
        expect(head.statusCode).toBe(200);
        expect(head.body).toBe("");
        expect(Number(head.headers["content-length"])).toBe(bytes.length);
      }
      expect((await app.inject(`${path}/${trackId}`)).statusCode).toBe(401);
      expect(
        (
          await app.inject({
            url: `${path}/${trackId}`,
            headers: { cookie: cookie(other) },
          })
        ).statusCode,
      ).toBe(404);
      expect((await upload(randomUUID(), bytes, family)).statusCode).toBe(403);
      expect(
        (await upload(randomUUID(), bytes, admin, "https://foreign.test"))
          .statusCode,
      ).toBe(403);
    });
    test("reject invalid, oversized and extra parts without persisting", async () => {
      const count = async () =>
        (await pool.query("SELECT count(*)::int n FROM broadcast_tracks"))
          .rows[0].n;
      const before = await count();
      expect(
        (await upload(randomUUID(), Buffer.from("not audio"))).statusCode,
      ).toBe(400);
      expect(
        (
          await upload(
            randomUUID(),
            Buffer.alloc(MAX_BROADCAST_AUDIO_BYTES + 1),
          )
        ).statusCode,
      ).toBe(413);
      const extra =
        '--audio\r\nContent-Disposition: form-data; name="extra"\r\n\r\noops\r\n';
      expect(
        (await upload(randomUUID(), bytes, admin, origin, extra)).statusCode,
      ).toBeGreaterThanOrEqual(400);
      expect(await count()).toBe(before);
    });
    test("audio persistence can exceed the small-query deadline and restores pool settings", async () => {
      const trackId = randomUUID();
      await pool.query(
        "CREATE FUNCTION audio_delay() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(1.2); RETURN NEW; END $$",
      );
      await pool.query(
        "CREATE TRIGGER audio_delay BEFORE INSERT ON broadcast_tracks FOR EACH ROW EXECUTE FUNCTION audio_delay()",
      );
      try {
        const result = await upload(trackId);
        expect(result.statusCode, result.body).toBe(200);
        expect((await upload(trackId)).json()).toEqual(result.json());
        expect((await pool.query("SHOW statement_timeout")).rows[0]).toEqual({
          statement_timeout: "1s",
        });
        await expect(pool.query("SELECT pg_sleep(1.2)")).rejects.toThrow();
        await pool.query(
          "CREATE OR REPLACE FUNCTION audio_delay() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture'; END $$",
        );
        const failedId = randomUUID();
        expect((await upload(failedId)).statusCode).toBe(500);
        expect((await pool.query("SHOW statement_timeout")).rows[0]).toEqual({
          statement_timeout: "1s",
        });
        expect(
          (
            await pool.query("SELECT id FROM broadcast_tracks WHERE id=$1", [
              failedId,
            ])
          ).rowCount,
        ).toBe(0);
      } finally {
        await pool.query(
          "DROP TRIGGER audio_delay ON broadcast_tracks; DROP FUNCTION audio_delay()",
        );
        await pool.query("DELETE FROM broadcast_tracks WHERE id=$1", [trackId]);
      }
    });
    test("real HTTP uploads a maximum-size song and returns exact protected bytes", async () => {
      const trackId = randomUUID();
      const content = randomBytes(MAX_BROADCAST_AUDIO_BYTES);
      bytes.copy(content, 0);
      const address = await app.listen({ host: "127.0.0.1", port: 0 });
      const body = new FormData();
      body.append(
        "audio",
        new Blob([content], { type: "audio/mpeg" }),
        "large.mp3",
      );
      try {
        const response = await fetch(
          `${address}/api/admin/editions/${id}/audio/${trackId}`,
          {
            method: "PUT",
            headers: { cookie: cookie(admin), origin },
            body,
            signal: AbortSignal.timeout(10000),
          },
        );
        const result = await response.json();
        expect(response.status, JSON.stringify(result)).toBe(200);
        expect(result.bytes).toBe(content.length);
        const audio = await fetch(
          `${address}/api/editions/${id}/audio/${trackId}`,
          {
            headers: { cookie: cookie(family) },
            signal: AbortSignal.timeout(10000),
          },
        );
        expect(audio.status).toBe(200);
        expect(Buffer.from(await audio.arrayBuffer()).equals(content)).toBe(
          true,
        );
      } finally {
        await pool.query("DELETE FROM broadcast_tracks WHERE id=$1", [trackId]);
      }
    });
    test("concurrent uploads serialize the edition library limit", async () => {
      for (let n = 1; n < 19; n++)
        expect((await upload()).statusCode).toBe(200);
      const results = await Promise.all([upload(), upload()]);
      expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
      expect(
        (await pool.query("SELECT count(*)::int n FROM broadcast_tracks"))
          .rows[0].n,
      ).toBe(20);
    });
    test("admin deletion frees audio and capacity, cannot resurrect via upload retry", async () => {
      const trackId = (
        await pool.query(
          "SELECT id FROM broadcast_tracks WHERE edition_id=$1 LIMIT 1",
          [id],
        )
      ).rows[0].id;
      const path = `/api/admin/editions/${id}/audio/${trackId}`;
      const remove = (token = admin, requestOrigin = origin, target = path) =>
        app.inject({
          method: "DELETE",
          url: target,
          headers: { cookie: cookie(token), origin: requestOrigin },
        });
      expect(
        (await app.inject({ method: "DELETE", url: path, headers: { origin } }))
          .statusCode,
      ).toBe(401);
      expect((await remove(family)).statusCode).toBe(403);
      expect((await remove(admin, "https://foreign.test")).statusCode).toBe(
        403,
      );
      expect(
        (
          await remove(
            admin,
            origin,
            `/api/admin/editions/${id + 1}/audio/${trackId}`,
          )
        ).statusCode,
      ).toBe(204);
      expect(
        (
          await pool.query(
            "SELECT deleted_at FROM broadcast_tracks WHERE edition_id=$1 AND id=$2",
            [id, trackId],
          )
        ).rows[0].deleted_at,
      ).toBeNull();
      const results = await Promise.all([remove(), upload(trackId)]);
      expect(results[0]?.statusCode).toBe(204);
      expect([200, 409]).toContain(results[1]?.statusCode);
      expect((await remove()).statusCode).toBe(204);
      expect((await upload(trackId)).statusCode).toBe(409);
      const row = (
        await pool.query(
          "SELECT deleted_at,octet_length(content) AS bytes FROM broadcast_tracks WHERE edition_id=$1 AND id=$2",
          [id, trackId],
        )
      ).rows[0];
      expect(row.deleted_at).toBeInstanceOf(Date);
      expect(row.bytes).toBe(0);
      const list = await app.inject({
        url: `/api/editions/${id}/audio`,
        headers: { cookie: cookie(family) },
      });
      expect(list.json()).toHaveLength(19);
      expect(
        list.json().some((track: { id: string }) => track.id === trackId),
      ).toBe(false);
      expect(
        (
          await app.inject({
            url: `/api/editions/${id}/audio/${trackId}`,
            headers: { cookie: cookie(family) },
          })
        ).statusCode,
      ).toBe(404);
      expect((await upload()).statusCode).toBe(200);
    });

    const playback = (token = admin, target = id) =>
      app.inject({
        url: `/api/editions/${target}/audio/playback`,
        headers: { cookie: cookie(token) },
      });
    const control = (
      payload: Record<string, unknown>,
      token = admin,
      requestOrigin = origin,
    ) =>
      app.inject({
        method: "PUT",
        url: `/api/admin/editions/${id}/audio/playback`,
        headers: { cookie: cookie(token), origin: requestOrigin },
        payload,
      });
    const activeTrack = async () =>
      (
        await pool.query(
          "SELECT id FROM broadcast_tracks WHERE edition_id=$1 AND deleted_at IS NULL ORDER BY id LIMIT 1",
          [id],
        )
      ).rows[0].id as string;

    test("remote selection, play, pause, resume and volume persist without changing competition", async () => {
      const competition = (
        await pool.query("SELECT state_version FROM editions WHERE id=$1", [id])
      ).rows[0];
      let state = (await playback()).json();
      expect(state).toMatchObject({
        version: "0",
        trackId: null,
        playing: false,
        volume: 35,
        transportVersion: expect.any(String),
      });
      expect(
        (await control({ command: "play", expectedVersion: state.version }))
          .statusCode,
      ).toBe(409);
      const trackId = await activeTrack();
      const selected = await control({
        command: "select",
        trackId,
        expectedVersion: state.version,
      });
      expect(selected.statusCode, selected.body).toBe(200);
      state = selected.json();
      const playing = await control({
        command: "play",
        expectedVersion: state.version,
      });
      expect(playing.statusCode, playing.body).toBe(200);
      state = playing.json();
      expect(state).toMatchObject({
        trackId,
        playing: true,
        transportVersion: expect.any(String),
      });
      const transportVersion = state.transportVersion;
      const volume = await control({
        command: "volume",
        volume: 0,
        expectedVersion: state.version,
      });
      expect(volume.statusCode, volume.body).toBe(200);
      state = volume.json();
      expect(state).toMatchObject({
        playing: true,
        volume: 0,
        transportVersion,
      });
      const paused = await control({
        command: "pause",
        expectedVersion: state.version,
      });
      expect(paused.statusCode, paused.body).toBe(200);
      state = paused.json();
      expect(state.playing).toBe(false);
      expect(BigInt(state.transportVersion)).toBeGreaterThan(
        BigInt(transportVersion),
      );
      state = (
        await control({
          command: "volume",
          volume: 100,
          expectedVersion: state.version,
        })
      ).json();
      state = (
        await control({ command: "play", expectedVersion: state.version })
      ).json();
      expect(state).toMatchObject({
        playing: true,
        volume: 100,
      });
      expect((await playback(family)).json()).toMatchObject({
        ...state,
        serverTime: expect.any(String),
      });
      expect(
        (
          await pool.query("SELECT state_version FROM editions WHERE id=$1", [
            id,
          ])
        ).rows[0],
      ).toEqual(competition);
      // Repeat play is a new transport order; natural completion needs no TV write.
      state = (
        await control({ command: "play", expectedVersion: state.version })
      ).json();
      expect(BigInt(state.transportVersion)).toBeGreaterThan(
        BigInt(transportVersion),
      );
    });
    test("concurrent consoles and delayed retries cannot overwrite newer audio commands; versions remain exact", async () => {
      await pool.query(
        "UPDATE broadcast_audio_playback SET version=9007199254740993 WHERE edition_id=$1",
        [id],
      );
      const previous = (await playback()).json();
      expect(previous.version).toBe("9007199254740993");
      const commands = [0, 100].map((volume) => ({
        command: "volume",
        volume,
        expectedVersion: previous.version,
      }));
      const results = await Promise.all(
        commands.map((input) => control(input)),
      );
      expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
      const current = (await playback()).json();
      expect(current.version).toBe("9007199254740994");
      for (const input of commands)
        expect((await control(input)).statusCode).toBe(409);
      expect((await playback()).json()).toMatchObject({
        ...current,
        serverTime: expect.any(String),
      });
    });
    test("audio control enforces authorization, edition scope, origin and validated values", async () => {
      const previous = (await playback()).json();
      const input = { command: "pause", expectedVersion: previous.version };
      expect(
        (await app.inject(`/api/editions/${id}/audio/playback`)).statusCode,
      ).toBe(401);
      expect((await playback(other)).statusCode).toBe(404);
      expect((await control(input, family)).statusCode).toBe(403);
      expect(
        (await control(input, admin, "https://foreign.test")).statusCode,
      ).toBe(403);
      expect(
        (
          await control({
            command: "select",
            trackId: randomUUID(),
            expectedVersion: previous.version,
          })
        ).statusCode,
      ).toBe(404);
      const foreignId = randomUUID();
      await pool.query(
        "INSERT INTO broadcast_tracks(edition_id,id,uploaded_by,title,mime_type,content,fingerprint) SELECT e.id,$1,a.id,'Foreign fixture','audio/mpeg',$2,$3 FROM editions e CROSS JOIN accounts a WHERE e.id<>$4 AND a.role='admin' LIMIT 1",
        [foreignId, bytes, Buffer.alloc(32), id],
      );
      expect(
        (
          await control({
            command: "select",
            trackId: foreignId,
            expectedVersion: previous.version,
          })
        ).statusCode,
      ).toBe(404);
      for (const volume of [-1, 101, 0.5, "50"]) {
        expect(
          (
            await control({
              command: "volume",
              volume,
              expectedVersion: previous.version,
            })
          ).statusCode,
        ).toBe(400);
      }
      expect(
        (await control({ command: "pause", expectedVersion: 1 })).statusCode,
      ).toBe(400);
      expect((await playback()).json()).toMatchObject({
        ...previous,
        serverTime: expect.any(String),
      });
    });
    test("deleting the selected song clears playback atomically and invalidates in-flight controls", async () => {
      const previous = (await playback()).json();
      const result = await app.inject({
        method: "DELETE",
        url: `/api/admin/editions/${id}/audio/${previous.trackId}`,
        headers: { cookie: cookie(admin), origin },
      });
      expect(result.statusCode).toBe(204);
      const current = (await playback(family)).json();
      expect(current).toMatchObject({
        trackId: null,
        playing: false,
        transportVersion: expect.any(String),
        volume: previous.volume,
      });
      expect(BigInt(current.version)).toBe(BigInt(previous.version) + 1n);
      expect(
        (await control({ command: "play", expectedVersion: previous.version }))
          .statusCode,
      ).toBe(409);
      expect(
        (
          await control({
            command: "select",
            trackId: previous.trackId,
            expectedVersion: current.version,
          })
        ).statusCode,
      ).toBe(404);
    });
  });
}
