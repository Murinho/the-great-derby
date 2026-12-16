import { createInterface } from "node:readline/promises";
import pg from "pg";
import { bootstrapAdmin } from "../apps/server/src/auth/maintenance.js";
import { parseAuthSettings } from "../apps/server/src/auth/security.js";

async function main() {
  let pool: pg.Pool | undefined;
  let rl: ReturnType<typeof createInterface> | undefined;
  try {
    if (
      !process.stdin.isTTY ||
      !process.stdout.isTTY ||
      !process.env.DATABASE_URL
    )
      throw new Error("Private terminal and explicit database required");
    const settings = parseAuthSettings(process.env);
    rl = createInterface({ input: process.stdin, output: process.stdout });
    const name = (
      await rl.question(
        "Nombre del participante (vacío para administrador sin participante): ",
      )
    ).trim();
    if (
      (await rl.question(
        "Crear el primer administrador en esta base? Escribe CREAR: ",
      )) !== "CREAR"
    )
      return;
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    const { accessCode, pin } = await bootstrapAdmin(
      pool,
      settings,
      name || null,
    );
    console.log(
      `Creación confirmada. Entrega privada única:\nCódigo: ${accessCode}\nCredencial: ${pin}`,
    );
  } catch {
    console.error(
      "No se pudo confirmar la creación. Revisa el estado en el entorno confiable antes de repetir.",
    );
    process.exitCode = 1;
  } finally {
    rl?.close();
    await pool?.end();
  }
}
await main();
