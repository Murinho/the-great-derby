import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import pg from "pg";
import { promoteAdmin } from "../apps/server/src/auth/maintenance.js";
import { parseAuthSettings } from "../apps/server/src/auth/security.js";
import { AuthService } from "../apps/server/src/auth/service.js";
import { AccessCode, AdminCredential } from "../packages/contracts/src/auth.js";

async function main() {
  let pool: pg.Pool | undefined;
  let rl: ReturnType<typeof createInterface> | undefined;
  let auth: AuthService | undefined;
  let token: string | undefined;
  let promotionAttempted = false;
  let promotionConfirmed = false;
  let hidden = false;
  const abort = new AbortController();
  try {
    if (
      !process.stdin.isTTY ||
      !process.stdout.isTTY ||
      !process.env.DATABASE_URL ||
      (process.argv.length > 2 &&
        !(process.argv.length === 3 && process.argv[2] === "--check"))
    )
      throw new Error("Private terminal and explicit database required");
    const settings = parseAuthSettings(process.env);
    // Never echo entered credentials, including when pasted. No readline history.
    const output = new Writable({
      write(chunk, _encoding, callback) {
        if (!hidden) process.stdout.write(chunk);
        callback();
      },
    });
    rl = createInterface({
      input: process.stdin,
      output,
      terminal: true,
      historySize: 0,
    });
    rl.on("SIGINT", () => abort.abort());
    const terminal = rl;
    async function secret(prompt: string) {
      process.stdout.write(prompt);
      hidden = true;
      try {
        return await terminal.question("", { signal: abort.signal });
      } finally {
        hidden = false;
        process.stdout.write("\n");
      }
    }
    console.log(
      `Destino: ${settings.origin}\nVerifica que DATABASE_URL y los secretos auth pertenecen a esta misma aplicación.`,
    );
    const actorCode = AccessCode.parse(
      (await secret("Tu código de administrador (oculto): ")).trim(),
    );
    const actorPin = AdminCredential.parse(
      await secret("Tu credencial de administrador (oculta): "),
    );
    pool = new pg.Pool({
      connectionString: process.env.DATABASE_URL,
      max: 2,
      connectionTimeoutMillis: 5000,
      statement_timeout: 10000,
      query_timeout: 15000,
    });
    auth = new AuthService(pool, settings);
    await auth.initialize();
    const login = await auth.login(actorCode, actorPin, "maintenance-terminal");
    token = login.token;
    await auth.requireAdmin(token);
    const targetCode = AccessCode.parse(
      (
        await secret(
          "Código del participante que recibirá acceso admin (oculto): ",
        )
      ).trim(),
    );
    const target = (await auth.list(token, targetCode))[0];
    const account = target?.account;
    if (!target || !account)
      throw new Error("An enabled player account is required");
    console.log(
      `Participante: ${target.defaultDisplayName}\nID participante: ${target.id}\nID cuenta: ${account.id}\nRol actual: ${account.role}\nEstado: ${account.disabledAt ? "Deshabilitada" : "Habilitada"}`,
    );
    if (process.argv[2] === "--check") {
      console.log(
        "Consulta completada. No se cambió el rol ni la credencial del participante.",
      );
      return;
    }
    if (account.role !== "player" || account.disabledAt)
      throw new Error("An enabled player account is required");
    console.log(
      "Recibirá permisos admin en TODAS las ediciones. Su PIN se reemplazará y se cerrarán sus sesiones. Conserva su participación y datos del juego.",
    );
    const confirmation = `PROMOVER ${account.id}`;
    if (
      (await rl.question(`Para confirmar escribe ${confirmation}: `, {
        signal: abort.signal,
      })) !== confirmation
    ) {
      console.log("Cancelado. No se cambió el rol del participante.");
      return;
    }
    promotionAttempted = true;
    const credentials = await promoteAdmin(
      pool,
      settings,
      token,
      account.id,
      targetCode,
    );
    promotionConfirmed = true;
    console.log(
      `Promoción confirmada. Entrega privada única:\nCódigo (sin cambios): ${credentials.accessCode}\nNueva credencial: ${credentials.pin}\nInicia sesión en /admin. Para jugar abre / en el mismo navegador. El PIN anterior ya no sirve.`,
    );
  } catch {
    console.error(
      promotionAttempted && !promotionConfirmed
        ? "Resultado de promoción no confirmado. No repitas a ciegas. Consulta el rol con auth:promote-admin --check; si ya es admin, restablece su credencial desde el directorio. Si sigue como player, verifica que la operación terminó antes de repetir."
        : "No se pudo completar la operación. Verifica la configuración, tus credenciales y que el objetivo sea una cuenta player habilitada. No se muestran detalles internos.",
    );
    process.exitCode = 1;
  } finally {
    if (auth && token) {
      try {
        await auth.logout(token);
      } catch {
        console.error(
          "No se pudo confirmar el cierre de la sesión de mantenimiento; caduca en 24 horas. Puedes revocar las sesiones de tu cuenta desde el directorio.",
        );
      }
    }
    rl?.close();
    await pool?.end();
  }
}

await main();
