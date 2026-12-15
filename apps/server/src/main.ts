import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { buildApp } from "./app.js";
import { parseConfig } from "./config.js";

const config = parseConfig(process.env);
const pool = new pg.Pool({
  connectionString: config.DATABASE_URL,
  max: 5,
  connectionTimeoutMillis: 1000,
  query_timeout: 1000,
  statement_timeout: 1000,
});
pool.on("error", () => {
  app.log.error("Database pool connection failed");
});
const db = drizzle(pool);
const app = buildApp(
  config,
  async () => {
    await db.execute(sql`select 1`);
  },
  async () => {
    await pool.end();
  },
);
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => {
    app.close().catch(() => {
      process.exitCode = 1;
    });
  });
try {
  await app.listen({ host: config.HOST, port: config.PORT });
} catch {
  app.log.error("Server startup failed");
  await app.close();
  process.exitCode = 1;
}
