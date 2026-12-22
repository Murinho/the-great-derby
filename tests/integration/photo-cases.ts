import { Readable } from "node:stream";
import { strict as assert } from "node:assert";
import { mkdtemp, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import sharp from "sharp";
import { beforeAll, afterAll, describe, test, expect } from "vitest";
import { buildApp } from "../../apps/server/src/app.js";
import { bootstrapAdmin } from "../../apps/server/src/auth/maintenance.js";
import { AuthService } from "../../apps/server/src/auth/service.js";
import { generateAccessCode } from "../../apps/server/src/auth/credentials.js";
import { EditionService } from "../../apps/server/src/editions/service.js";
import { ParticipantPhotos } from "../../apps/server/src/participants/photos.js";
import { FilesystemPhotoStorage } from "../../apps/server/src/participants/photo-storage.js";
export function registerPhotoCases(url: string | undefined) {
  describe("participant photos", () => {
    let pool: pg.Pool,
      auth: AuthService,
      app: ReturnType<typeof buildApp>,
      dir: string;
    let admin: string,
      owner: string,
      other: string,
      family: string,
      pid: number,
      eid: number;
    const origin = "https://derby.test";
    const settings = {
      origin,
      hmacKey: "h".repeat(32),
      pepper: "p".repeat(32),
      familyKey: "f".repeat(20),
    };
    const cookie = (token: string) => `__Host-derby_session=${token}`;
    async function jpeg() {
      return sharp({
        create: { width: 40, height: 30, channels: 3, background: "red" },
      })
        .jpeg()
        .toBuffer();
    }
    function multipart(bytes: Buffer, crop = { x: 0, y: 0, size: 30 }) {
      return Buffer.concat([
        Buffer.from(
          `--derby\r\nContent-Disposition: form-data; name="crop"\r\n\r\n${JSON.stringify(crop)}\r\n--derby\r\nContent-Disposition: form-data; name="photo"; filename="../../anything.png"\r\nContent-Type: image/png\r\n\r\n`,
        ),
        bytes,
        Buffer.from("\r\n--derby--\r\n"),
      ]);
    }
    async function upload(token = admin, bytes?: Buffer) {
      return app.inject({
        method: "POST",
        url: `/api/participants/${pid}/photo`,
        headers: {
          cookie: cookie(token),
          origin,
          "content-type": "multipart/form-data; boundary=derby",
        },
        payload: multipart(bytes ?? (await jpeg())),
      });
    }
    beforeAll(async () => {
      if (!url || !new URL(url).pathname.endsWith("_test"))
        throw new Error("Isolated test database required");
      pool = new pg.Pool({ connectionString: url, max: 8 });
      dir = await mkdtemp(join(tmpdir(), "derby-photos-"));
      await pool.query(
        "TRUNCATE accounts,participants,editions RESTART IDENTITY CASCADE",
      );
      auth = new AuthService(pool, settings);
      await auth.initialize();
      const credentials = await bootstrapAdmin(pool, settings, null);
      admin = (
        await auth.login(credentials.accessCode, credentials.pin, "admin")
      ).token;
      const code = generateAccessCode();
      const created = await auth.create(admin, {
        accessCode: code,
        pin: "000042",
        defaultDisplayName: "María del Río",
        defaultNickname: null,
      });
      assert(created);
      pid = created.id;
      owner = (await auth.login(code, "000042", "owner")).token;
      const code2 = generateAccessCode();
      await auth.create(admin, {
        accessCode: code2,
        pin: "000042",
        defaultDisplayName: "Otra persona",
        defaultNickname: null,
      });
      other = (await auth.login(code2, "000042", "other")).token;
      eid = (
        await pool.query(
          "INSERT INTO editions(year,title,rules_version) VALUES(2099,'Fotos ficticias','elo-1200-1800-v1') RETURNING id",
        )
      ).rows[0].id;
      await pool.query(
        "INSERT INTO edition_participants(edition_id,participant_id,display_name) VALUES($1,$2,'María del Río')",
        [eid, pid],
      );
      await pool.query("INSERT INTO broadcast_state(edition_id) VALUES($1)", [
        eid,
      ]);
      family = (await auth.familyLogin(eid, settings.familyKey, "family"))
        .token;
      app = buildApp(
        {
          NODE_ENV: "test",
          HOST: "localhost",
          PORT: 3000,
          DATABASE_URL: url,
          PHOTO_STORAGE_DIR: dir,
        },
        async () => {},
        undefined,
        undefined,
        auth,
      );
      await app.ready();
    });
    afterAll(async () => {
      app?.server.closeAllConnections();
      await app?.close();
      await pool?.end();
      if (dir) await rm(dir, { recursive: true, force: true });
    });
    test("admin uploads before login is required; owner, authorized family reads and SSE versions", async () => {
      const events: unknown[] = [];
      const listener = (e: unknown) => events.push(e);
      auth.photoListeners.add(listener);
      const result = await upload();
      expect(result.statusCode, result.body).toBe(200);
      const photo = result.json().photo;
      expect(photo.url).toMatch(/^\/api\/participants\/\d+\/photo\//);
      expect(events).toHaveLength(1);
      auth.photoListeners.delete(listener);
      for (const token of [admin, owner, family]) {
        const r = await app.inject({
          url: photo.url,
          headers: { cookie: cookie(token) },
        });
        expect(r.statusCode).toBe(200);
        expect(r.headers["content-type"]).toBe("image/jpeg");
        expect(r.headers["cache-control"]).toContain("no-store");
      }
      expect((await app.inject({ url: photo.url })).statusCode).toBe(401);
      expect(
        (
          await app.inject({
            url: photo.url,
            headers: { cookie: cookie(other) },
          })
        ).statusCode,
      ).toBe(404);
      expect(
        (
          (await new EditionService(pool).snapshot(family, eid)) as {
            participants: { photo: unknown }[];
          }
        ).participants[0]?.photo,
      ).toEqual(photo);
    });
    test("real HTTP upload accepts a multipart image spanning multiple network chunks", async () => {
      const pixels = Buffer.alloc(512 * 512 * 3);
      let seed = 17;
      for (let i = 0; i < pixels.length; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        pixels[i] = seed >>> 24;
      }
      const image = await sharp(pixels, {
        raw: { width: 512, height: 512, channels: 3 },
      })
        .jpeg({ quality: 90 })
        .toBuffer();
      expect(image.length).toBeGreaterThan(65536);
      const address = await app.listen({ host: "127.0.0.1", port: 0 });
      const response = await fetch(`${address}/api/participants/${pid}/photo`, {
        method: "POST",
        headers: {
          cookie: cookie(admin),
          origin,
          "content-type": "multipart/form-data; boundary=derby",
        },
        body: multipart(image),
        signal: AbortSignal.timeout(3000),
      });
      const result = await response.json();
      expect(response.status, JSON.stringify(result)).toBe(200);
      expect(result.photo.url).toMatch(/^\/api\/participants\//);
    });
    test("chunked multipart overhead is bounded without Content-Length", async () => {
      const address = app.server.address();
      assert(address && typeof address === "object");
      async function* body() {
        // Multipart parsers allow a preamble: it must count toward the total cap.
        for (let i = 0; i < 87; i++) yield Buffer.alloc(65536, 32);
        yield multipart(await jpeg());
      }
      const response = await fetch(
        `http://127.0.0.1:${address.port}/api/participants/${pid}/photo`,
        {
          method: "POST",
          headers: {
            cookie: cookie(admin),
            origin,
            "content-type": "multipart/form-data; boundary=derby",
          },
          body: Readable.toWeb(
            Readable.from(body()),
          ) as ReadableStream<Uint8Array>,
          duplex: "half",
          signal: AbortSignal.timeout(3000),
        } as RequestInit & { duplex: "half" },
      );
      expect(response.status).toBe(413);
      expect((await response.json()).code).toBe("PAYLOAD_TOO_LARGE");
      // A rejected upload must not poison the next request or processing capacity.
      expect((await upload()).statusCode).toBe(200);
    });
    test("ownership, family read-only, CSRF and revoked sessions", async () => {
      expect((await upload(other)).statusCode).toBe(403);
      expect((await upload(family)).statusCode).toBe(403);
      expect(
        (
          await app.inject({
            method: "DELETE",
            url: `/api/participants/${pid}/photo`,
            headers: { cookie: cookie(admin) },
          })
        ).statusCode,
      ).toBe(403);
      const c = await pool.query(
        "SELECT id FROM sessions WHERE token_hash=$1",
        [
          (
            await import("../../apps/server/src/auth/credentials.js")
          ).tokenDigest(other),
        ],
      );
      await pool.query("UPDATE sessions SET revoked_at=now() WHERE id=$1", [
        c.rows[0].id,
      ]);
      expect((await upload(other)).statusCode).toBe(401);
      await pool.query("UPDATE sessions SET revoked_at=null WHERE id=$1", [
        c.rows[0].id,
      ]);
    });
    test("failed replacement preserves reference, streaming limit and structured errors", async () => {
      const before = (await auth.list(admin)).find((p) => p.id === pid)?.photo;
      expect((await upload(owner, Buffer.from("bad"))).statusCode).toBe(400);
      expect((await upload(owner, Buffer.alloc(5_242_881))).statusCode).toBe(
        413,
      );
      expect((await auth.list(admin)).find((p) => p.id === pid)?.photo).toEqual(
        before,
      );
    });
    test("concurrent uploads/deletion never leave a missing canonical file; repeated deletion", async () => {
      const results = await Promise.all([
        upload(owner),
        upload(admin),
        app.inject({
          method: "DELETE",
          url: `/api/participants/${pid}/photo`,
          headers: { cookie: cookie(owner), origin },
        }),
      ]);
      expect(results.every((r) => [200, 429].includes(r.statusCode))).toBe(
        true,
      );
      expect(results[2]?.statusCode).toBe(200);
      const photo = (await auth.list(admin)).find((p) => p.id === pid)?.photo;
      if (photo)
        expect(
          (
            await app.inject({
              url: photo.url,
              headers: { cookie: cookie(owner) },
            })
          ).statusCode,
        ).toBe(200);
      for (let i = 0; i < 2; i++)
        expect(
          (
            await app.inject({
              method: "DELETE",
              url: `/api/participants/${pid}/photo`,
              headers: { cookie: cookie(owner), origin },
            })
          ).json(),
        ).toEqual({ photo: null });
    });
    test("storage failures and database failure retain old photo; bounded cleanup retries safely", async () => {
      await upload();
      const before = (await auth.list(admin)).find((p) => p.id === pid)?.photo;
      assert(before);
      const fs = new FilesystemPhotoStorage(dir);
      let warnings = 0;
      const failed = new ParticipantPhotos(
        auth,
        {
          ...fs,
          put: async () => {
            throw new Error();
          },
          get: (k) => fs.get(k),
          remove: (k) => fs.remove(k),
        },
        () => warnings++,
      );
      await expect(
        failed.change(admin, pid, await jpeg()),
      ).rejects.toMatchObject({ code: "PHOTO_STORAGE_FAILED" });
      // Authorization is revalidated after storage; failure leaves a registered orphan.
      const photos = new ParticipantPhotos(auth, fs, () => warnings++);
      await expect(
        photos.change(other, pid, await jpeg()),
      ).rejects.toMatchObject({ status: 403 });
      expect((await auth.list(admin)).find((p) => p.id === pid)?.photo).toEqual(
        before,
      );
      await pool.query(
        "CREATE FUNCTION photo_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture'; END $$",
      );
      await pool.query(
        "CREATE TRIGGER photo_failure BEFORE UPDATE OF photo_key ON participants FOR EACH ROW EXECUTE FUNCTION photo_failure()",
      );
      try {
        await expect(photos.change(admin, pid, await jpeg())).rejects.toThrow();
      } finally {
        await pool.query(
          "DROP TRIGGER photo_failure ON participants; DROP FUNCTION photo_failure()",
        );
      }
      expect((await auth.list(admin)).find((p) => p.id === pid)?.photo).toEqual(
        before,
      );
      await pool.query(
        "UPDATE participant_photo_files SET created_at=now()-interval '2 hours'",
      );
      const badCleanup = new ParticipantPhotos(
        auth,
        {
          put: (k, b) => fs.put(k, b),
          get: (k) => fs.get(k),
          remove: async () => {
            throw new Error();
          },
        },
        () => warnings++,
      );
      await badCleanup.cleanup();
      await photos.cleanup();
      expect(await readdir(dir)).toHaveLength(1);
      expect(warnings).toBeGreaterThan(0);
      expect(
        (
          await app.inject({
            url: before.url,
            headers: { cookie: cookie(owner) },
          })
        ).statusCode,
      ).toBe(200);
      // Simulate restart with a fresh storage instance and then missing media.
      const key = before.url.split("/").at(-1) ?? "";
      expect(
        (await new FilesystemPhotoStorage(dir).get(key)).length,
      ).toBeGreaterThan(0);
      await fs.remove(key);
      expect(
        (
          await app.inject({
            url: before.url,
            headers: { cookie: cookie(owner) },
          })
        ).statusCode,
      ).toBe(404);
    });
  });
}
