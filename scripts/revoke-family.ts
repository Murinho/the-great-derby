import pg from "pg";
import { revokeFamilySessions } from "../apps/server/src/auth/maintenance.js";

let pool: pg.Pool | undefined;
try {
  if (
    !process.stdin.isTTY ||
    !process.stdout.isTTY ||
    process.argv[2] !== "--server-stopped" ||
    !process.env.DATABASE_URL
  )
    throw new Error(
      "Private terminal, explicit database and stopped server required",
    );
  pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  await revokeFamilySessions(pool);
  console.log(
    "Revocación familiar confirmada. Arranca con la nueva clave configurada.",
  );
} catch {
  console.error(
    "Revocación no confirmada. Mantén todos los servidores detenidos y verifica la configuración en una terminal privada.",
  );
  process.exitCode = 1;
} finally {
  await pool?.end();
}
