import pg from "pg";
import { buildApp } from "./app.js";
import { parseAuthSettings } from "./auth/security.js";
import { AuthService } from "./auth/service.js";
import { parseConfig } from "./config.js";
import { checkDatabaseSchema, SchemaNotReady } from "./db/readiness.js";

async function main() {
  let pool: pg.Pool | undefined;
  let app: ReturnType<typeof buildApp> | undefined;
  try {
    const config = parseConfig(process.env),
      settings = parseAuthSettings(process.env);
    const databasePool = new pg.Pool({
      connectionString: config.DATABASE_URL,
      max: 5,
      connectionTimeoutMillis: 1000,
      query_timeout: 1000,
      statement_timeout: 1000,
    });
    pool = databasePool;
    pool.on("error", () => app?.log.error("Database pool connection failed"));
    try {
      await checkDatabaseSchema(databasePool);
    } catch (error) {
      if (error instanceof SchemaNotReady) throw error;
      // A transient database outage must not take down independent liveness.
      // Readiness continues probing the required schema and returns 503 until ready.
    }
    const auth = new AuthService(pool, settings);
    await auth.initialize();
    const server = buildApp(
      config,
      () => checkDatabaseSchema(databasePool),
      async () => {
        await databasePool.end();
      },
      undefined,
      auth,
    );
    app = server;
    for (const signal of ["SIGINT", "SIGTERM"])
      process.once(signal, () => {
        server.close().catch(() => {
          process.exitCode = 1;
        });
      });
    await server.listen({ host: config.HOST, port: config.PORT });
  } catch (error) {
    console.error(
      error instanceof SchemaNotReady
        ? "No se pudo iniciar el servidor. Aplica las migraciones pendientes con pnpm db:migrate y vuelve a iniciar."
        : "No se pudo iniciar el servidor. Revisa la configuración en el entorno confiable.",
    );
    try {
      if (app) await app.close();
      else await pool?.end();
    } catch {
      /* Startup and shutdown failures remain sanitized. */
    }
    process.exitCode = 1;
  }
}
await main();
