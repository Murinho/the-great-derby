import {
  ELO_K,
  ELO_RULES_VERSION,
  ELO_SCALE,
} from "../packages/contracts/src/elo-policy.js";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import {
  accessCodeDigest,
  CredentialHasher,
} from "../apps/server/src/auth/credentials.js";
import { parseAuthSettings } from "../apps/server/src/auth/security.js";

const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith("_test"))
  throw new Error("Dedicated *_test database required");
const settings = parseAuthSettings(process.env),
  pool = new pg.Pool({ connectionString: url, max: 1 });
try {
  await pool.query(
    "DROP SCHEMA public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; CREATE SCHEMA public",
  );
  await migrate(drizzle(pool), { migrationsFolder: "apps/server/drizzle" });
  const hash = await new CredentialHasher(settings.pepper).hash(
    "fictional-admin-secret-123",
  );
  await pool.query(
    "INSERT INTO accounts(access_code_digest,pin_hash,role) VALUES($1,$2,'admin')",
    [accessCodeDigest("ABCDEFGHJK", settings.hmacKey), hash],
  );
  await pool.query(
    "INSERT INTO editions(year,title,rules_version,elo_k,elo_scale) VALUES(2099,'Fixture E2E',$1,$2,$3)",
    [ELO_RULES_VERSION, ELO_K, ELO_SCALE],
  );
} finally {
  await pool.end();
}
