import pg from "pg";
import { afterEach, expect, test } from "vitest";
import { buildApp } from "../../apps/server/src/app.js";
import { parseConfig } from "../../apps/server/src/config.js";

const apps: ReturnType<typeof buildApp>[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});
const config = parseConfig({
  NODE_ENV: "test",
  DATABASE_URL: "postgres://private-secret/db",
});
test("live is independent, readiness fails safely and times out", async () => {
  for (const check of [
    async () => {
      throw new Error("private-secret SQL");
    },
    () => new Promise<void>(() => {}),
  ]) {
    const app = buildApp(config, check);
    apps.push(app);
    expect((await app.inject("/health/live")).statusCode).toBe(200);
    const ready = await app.inject("/health/ready");
    expect(ready.statusCode).toBe(503);
    expect(ready.body).not.toContain("private-secret");
  }
});
test("real PostgreSQL readiness, SPA deep links, assets and 404 boundaries", async () => {
  const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const app = buildApp(
    config,
    async () => {
      await pool.query("select 1");
    },
    async () => pool.end(),
  );
  apps.push(app);
  expect((await app.inject("/health/ready")).statusCode).toBe(200);
  for (const path of ["/", "/admin", "/tv", "/admin?refresh=1"]) {
    const r = await app.inject(path);
    expect(r.statusCode).toBe(200);
    expect(r.headers["content-type"]).toContain("text/html");
  }
  const html = (await app.inject("/")).body;
  const asset = html.match(/src="([^"]+\.js)"/);
  expect(asset).not.toBeNull();
  expect((await app.inject(asset?.[1] ?? "")).statusCode).toBe(200);
  for (const path of [
    "/api/missing",
    "/api",
    "/health/missing",
    "/assets/missing.js",
    "/missing.png",
  ]) {
    const r = await app.inject(path);
    expect(r.statusCode).toBe(404);
    expect(r.headers["content-type"]).toContain("application/json");
  }
  await app.ready();
  expect(Object.keys(app.swagger().paths ?? {}).sort()).toEqual([
    "/health/live",
    "/health/ready",
  ]);
  expect((await app.inject("/docs")).statusCode).toBe(404);
});

test("real refused PostgreSQL connection returns 503 while liveness remains 200", async () => {
  const pool = new pg.Pool({
    connectionString: "postgres://fixture:fixture@127.0.0.1:1/fixture",
    connectionTimeoutMillis: 200,
  });
  const app = buildApp(
    config,
    async () => {
      await pool.query("select 1");
    },
    async () => pool.end(),
  );
  apps.push(app);
  expect((await app.inject("/health/ready")).statusCode).toBe(503);
  expect((await app.inject("/health/live")).statusCode).toBe(200);
});

test("startup configuration failure exits safely without secrets or stack traces", async () => {
  const { execFile } = await import("node:child_process"),
    { promisify } = await import("node:util");
  const result = await promisify(execFile)(
    process.execPath,
    ["apps/server/dist/main.js"],
    {
      env: {
        ...process.env,
        DATABASE_URL: "private-startup-fixture",
        APP_ORIGIN: "invalid-private-origin",
      },
      timeout: 5000,
    },
  ).catch((error) => error);
  expect(result.code).toBe(1);
  expect(result.stderr).toContain("No se pudo iniciar el servidor");
  expect(result.stderr).not.toContain(" at ");
  expect(result.stderr).not.toContain("private-startup-fixture");
});

test("runtime keeps independent liveness during a database outage while schema readiness fails safely", async () => {
  const { spawn } = await import("node:child_process");
  const { once } = await import("node:events");
  const { createServer } = await import("node:net");
  const reservation = createServer();
  reservation.listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const address = reservation.address();
  if (!address || typeof address === "string")
    throw new Error("Missing fixture port");
  await new Promise<void>((resolve, reject) =>
    reservation.close((error) => (error ? reject(error) : resolve())),
  );
  const child = spawn(process.execPath, ["apps/server/dist/main.js"], {
    env: {
      ...process.env,
      NODE_ENV: "test",
      HOST: "127.0.0.1",
      PORT: String(address.port),
      DATABASE_URL: "postgres://fixture:fixture@127.0.0.1:1/fixture_test",
      APP_ORIGIN: "http://localhost",
      AUTH_HMAC_KEY: "h".repeat(32),
      AUTH_PEPPER: "p".repeat(32),
      FAMILY_ACCESS_KEY: "f".repeat(24),
    },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let exited = false,
    stderr = "";
  child.once("exit", () => {
    exited = true;
  });
  child.stderr.on("data", (data) => {
    stderr += String(data);
  });
  const ended = once(child, "exit");
  const base = `http://127.0.0.1:${address.port}`;
  try {
    await expect
      .poll(async () => {
        if (exited) return 0;
        try {
          return (
            await fetch(`${base}/health/live`, {
              signal: AbortSignal.timeout(1000),
            })
          ).status;
        } catch {
          return 0;
        }
      })
      .toBe(200);
    const ready = await fetch(`${base}/health/ready`, {
      signal: AbortSignal.timeout(2000),
    });
    expect(ready.status).toBe(503);
    expect((await ready.json()).code).toBe("SERVICE_UNAVAILABLE");
    expect(stderr.includes("fixture")).toBe(false);
    child.kill("SIGTERM");
    const [code] = await ended;
    expect(code).toBe(0);
  } finally {
    if (!exited) {
      child.kill("SIGTERM");
      const timeout = setTimeout(() => child.kill("SIGKILL"), 2000);
      timeout.unref();
      await ended;
      clearTimeout(timeout);
    }
  }
});
