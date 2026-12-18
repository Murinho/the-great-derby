import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { setTimeout } from "node:timers/promises";
import { promisify } from "node:util";
import pg from "pg";

const exec = promisify(execFile);
const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith("_test"))
  throw new Error("TEST_DATABASE_URL must target a disposable *_test database");
const env = {
  ...process.env,
  NODE_ENV: "test",
  APP_ORIGIN: "https://derby.test",
  AUTH_HMAC_KEY: "e2e-fictional-hmac-key-000000000000",
  AUTH_PEPPER: "e2e-fictional-pepper-00000000000000",
  FAMILY_ACCESS_KEY: "e2e-family-fictional-key",
};
const pool = new pg.Pool({ connectionString: url, max: 1 });
const role = "m03_smoke_runtime",
  container = "derby-m03-smoke";
let roleCreated = false,
  containerCreated = false;
try {
  if (
    (await pool.query("SELECT 1 FROM pg_roles WHERE rolname=$1", [role]))
      .rowCount
  )
    throw new Error("Smoke role already exists; inspect previous cleanup");
  await exec("pnpm", ["exec", "tsx", "scripts/e2e-fixtures.ts"], { env });
  await pool.query("CREATE ROLE m03_smoke_runtime LOGIN PASSWORD 'local_only'");
  roleCreated = true;
  await pool.query(
    (await readFile("scripts/runtime-grants.sql", "utf8")).replaceAll(
      "derby_runtime",
      role,
    ),
  );
  const runtime = new URL(url);
  runtime.hostname = "host.docker.internal";
  runtime.username = role;
  runtime.password = "local_only";
  const started = await exec(
    "docker",
    [
      "run",
      "-d",
      "--name",
      container,
      ...(process.platform === "linux"
        ? ["--add-host=host.docker.internal:host-gateway"]
        : []),
      "-p",
      "127.0.0.1::3000",
      "-e",
      "DATABASE_URL",
      "-e",
      "APP_ORIGIN",
      "-e",
      "AUTH_HMAC_KEY",
      "-e",
      "AUTH_PEPPER",
      "-e",
      "FAMILY_ACCESS_KEY",
      "derby:m06",
    ],
    { env: { ...env, DATABASE_URL: runtime.toString() } },
  );
  containerCreated = started.stdout.trim().length > 0;
  const port = (
    await exec("docker", ["port", container, "3000/tcp"])
  ).stdout.trim();
  const base = `http://${port}`;
  let live = false;
  for (let i = 0; i < 100; i++) {
    try {
      if (
        (
          await fetch(`${base}/health/live`, {
            signal: AbortSignal.timeout(1000),
          })
        ).ok
      ) {
        live = true;
        break;
      }
    } catch {}
    await setTimeout(100);
  }
  if (!live) throw new Error("Container did not become live");
  await exec("pnpm", ["exec", "tsx", "scripts/smoke-auth.ts"], {
    env: { ...env, SMOKE_BASE_URL: base },
  });
  await exec("pnpm", ["exec", "tsx", "scripts/smoke-tournament.ts"], {
    env: { ...env, SMOKE_BASE_URL: base },
  });
  const identity = (
    await exec("docker", ["exec", container, "id", "-u"])
  ).stdout.trim();
  if (identity !== "1000")
    throw new Error("Container is not using expected non-root UID");
  const privileges = (
    await pool.query(
      "SELECT has_table_privilege($1,'wallet_transactions','UPDATE') u,has_table_privilege($1,'wallet_transactions','DELETE') d,has_table_privilege($1,'wallet_transactions','TRUNCATE') t,has_schema_privilege($1,'public','CREATE') c",
      [role],
    )
  ).rows[0];
  if (privileges.u || privileges.d || privileges.t || privileges.c)
    throw new Error("Runtime privileges exceeded");
  await exec("docker", ["stop", container]);
  if (
    (
      await exec("docker", [
        "inspect",
        "--format",
        "{{.State.ExitCode}}",
        container,
      ])
    ).stdout.trim() !== "0"
  )
    throw new Error("Unclean shutdown");
  console.log(
    "Docker authentication and tournament smoke passed with restricted runtime role, non-root process and clean shutdown",
  );
} catch {
  console.error(
    "Docker smoke failed; inspect local configuration and rerun. No production resources were touched.",
  );
  process.exitCode = 1;
} finally {
  if (containerCreated)
    await exec("docker", ["rm", "-f", container]).catch(() => {
      process.exitCode = 1;
    });
  if (roleCreated) {
    try {
      await pool.query(
        "DROP OWNED BY m03_smoke_runtime; DROP ROLE m03_smoke_runtime",
      );
    } catch {
      console.error("Smoke role cleanup failed in the disposable test cluster");
      process.exitCode = 1;
    }
  }
  await pool.end();
}
