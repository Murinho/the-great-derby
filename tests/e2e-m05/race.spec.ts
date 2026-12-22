import { expect, test } from "@playwright/test";
import pg from "pg";
import { DEFAULT_CHARACTER } from "../../packages/contracts/src/auth.js";

const origin = process.env.E2E_ORIGIN ?? "http://localhost:3100";
test("M05 physical result, correction, lost response, retry, forfeit and private outcomes", async ({
  page,
  browser,
}, info) => {
  test.setTimeout(90000);
  page.setDefaultTimeout(10000);
  await page.goto("/admin");
  await page.getByLabel("Código de acceso", { exact: true }).fill("ABCDEFGHJK");
  await page
    .getByLabel("Credencial", { exact: true })
    .fill("fictional-admin-secret-123");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator("[data-page-title]")).toHaveText("Ediciones");
  async function post(path: string, data: unknown) {
    const r = await page.request.post(path, {
      headers: { Origin: origin, "Idempotency-Key": crypto.randomUUID() },
      data,
    });
    expect(r.status(), await r.text()).toBeLessThan(300);
    return r.json();
  }
  const edition = (
    await post("/api/admin/editions", {
      year: 2055,
      title: "Navidad · Ensayo M05",
    })
  ).result.editionId;
  async function version() {
    return (
      await (
        await page.request.get(`/api/admin/editions/${edition}/snapshot`)
      ).json()
    ).publicState.stateVersion;
  }
  const people = [];
  const names = [
    "Jinete de prueba A con nombre largo",
    "Jinete de prueba B",
    "Participante móvil",
    "Participante por delegación",
    "Pronosticador móvil",
    "Pronosticador delegado",
  ];
  for (const [i, code] of [
    "ABCDEFABCD",
    "ABCDEFABCE",
    "ABCDEFABCF",
    "ABCDEFABCG",
    "ABCDEFABCH",
    "ABCDEFABCJ",
  ].entries()) {
    const p = await post("/api/admin/participants", {
      defaultDisplayName: names[i],
      defaultNickname: "Ensayo",
      defaultCharacter: DEFAULT_CHARACTER,
      accessCode: code,
      pin: "000042",
    });
    people.push(p);
    await post(`/api/admin/editions/${edition}/participants`, {
      expectedStateVersion: await version(),
      participantId: p.id,
      canRace: i < 4,
      canBet: true,
      initialRating: i < 4 ? "1500.000000000000" : null,
      ratingSource: i < 4 ? "new_default" : null,
      ratingSourceEditionId: null,
    });
  }
  for (const path of ["bracket/generate", "bracket/confirm", "start"])
    await post(`/api/admin/editions/${edition}/${path}`, {
      expectedStateVersion: await version(),
    });
  const dir = `docs/evidence/m05/${process.env.E2E_BROWSER === "webkit" ? "webkit" : "chromium"}`;
  async function shot(name: string) {
    await page.screenshot({
      path: `${dir}/${name}.png`,
      fullPage: name !== "admin-mobile-entry",
    });
    if (
      ["admin-ready", "admin-racing", "admin-review", "admin-settled"].includes(
        name,
      )
    ) {
      for (const width of [360, 390, 430]) {
        await page.setViewportSize({ width, height: 844 });
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
        await page.screenshot({
          path: `${dir}/${name}-${width}.png`,
          fullPage: true,
        });
      }
      await page.setViewportSize({ width: 1440, height: 900 });
    }
  }
  async function snapshot() {
    return (
      await (
        await page.request.get(`/api/admin/editions/${edition}/snapshot`)
      ).json()
    ).publicState;
  }
  let state = await snapshot(),
    match = state.nextMatch;
  const M = () => `/api/admin/editions/${edition}/matches/${match.id}`;
  await page.goto(`/admin?view=race&edition=${edition}`);
  await page.getByRole("button", { name: "Presentar", exact: true }).click();
  await page
    .getByRole("button", { name: "Abrir apuestas", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Cerrar apuestas", exact: true }),
  ).toBeEnabled();
  const context = await browser.newContext({
      ignoreHTTPSErrors: true,
      viewport: { width: 390, height: 844 },
    }),
    mobile = await context.newPage();
  const losingContext = await browser.newContext({
      ignoreHTTPSErrors: true,
      viewport: { width: 360, height: 844 },
    }),
    losing = await losingContext.newPage();
  async function login(target: typeof mobile, code: string) {
    await target.goto(`${origin}/?edition=${edition}`);
    await target.getByLabel("Código de acceso", { exact: true }).fill(code);
    await target.getByLabel("PIN", { exact: true }).fill("000042");
    await target.getByRole("button", { name: "Entrar", exact: true }).click();
  }
  try {
    await login(mobile, "ABCDEFABCH");
    await mobile
      .getByRole("button", { name: "Pronosticar", exact: true })
      .click();
    await mobile.locator(".rider-card").first().click();
    await mobile.getByLabel("Cantidad (DC)", { exact: true }).fill("100");
    await mobile
      .getByRole("button", { name: "Revisar pronóstico", exact: true })
      .click();
    await mobile
      .getByRole("button", { name: "Confirmar pronóstico", exact: true })
      .click();
    await expect(
      mobile.getByText("Pronóstico confirmado", { exact: true }),
    ).toBeVisible();
    await post(`${M()}/delegated-bets`, {
      ownerId: people[5].id,
      selectedParticipantId: match.b.participantId,
      amount: "100",
      powerFactor: 2,
      delegatedConsent: true,
    });
    await login(losing, "ABCDEFABCJ");
    await losing.getByRole("button", { name: "Mi saldo", exact: true }).click();
    await expect(losing.locator(".prediction-card")).toContainText("Pendiente");
    await expect(losing.locator(".prediction-card .outcome-badge")).toHaveText(
      "Pendiente",
    );
    await expect(losing.locator(".prediction-power")).toContainText(
      "Reservado",
    );
    await expect(losing.locator(".ledger-entry").first()).toContainText(
      "Reservado100 DC",
    );
    await expect(losing.locator(".ledger-entry").first()).toContainText(
      "Disponible900 DC",
    );
    await losing.locator(".balance-history").screenshot({
      path: info.outputPath("balance-pending-360.png"),
      style: ".prediction-nav { visibility: hidden; }",
    });
    await page
      .getByRole("button", { name: "Cerrar apuestas", exact: true })
      .click();
    await expect(
      page.getByRole("button", {
        name: "Iniciar cuenta regresiva",
        exact: true,
      }),
    ).toBeEnabled();
    await page.setViewportSize({ width: 1440, height: 900 });
    await shot("admin-ready");
    await page
      .getByRole("button", { name: "Iniciar cuenta regresiva", exact: true })
      .click();
    await expect(page.locator(".race-clock")).toContainText("Cuenta regresiva");
    await shot("admin-countdown");
    await expect(
      page.getByRole("button", { name: "Repetir intento", exact: true }),
    ).toBeVisible();
    await shot("admin-racing");
    await mobile.getByRole("button", { name: "Torneo", exact: true }).click();
    await expect(mobile.locator(`[data-race-id="${match.id}"]`)).toContainText(
      "En carrera",
    );
    await expect(mobile.locator(".race-clock")).toHaveCount(0);
    await mobile.screenshot({
      path: `${dir}/participant-running.png`,
      fullPage: true,
    });
    await page
      .getByRole("button", { name: "Repetir intento", exact: true })
      .click();
    await page
      .getByRole("combobox", { name: "Motivo", exact: true })
      .selectOption("tie");
    await page
      .getByRole("button", { name: "Confirmar repetición", exact: true })
      .click();
    await expect(
      page.getByRole("button", {
        name: "Iniciar cuenta regresiva",
        exact: true,
      }),
    ).toBeEnabled();
    await shot("admin-retry");
    await page
      .getByRole("button", { name: "Iniciar cuenta regresiva", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Repetir intento", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Registrar resultado", exact: true })
      .click();
    await expect(page.locator(".winner-options input:checked")).toHaveCount(0);
    await page.locator(".winner-options input").first().check();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator(".winner-options input").first().focus();
    await expect(page.locator(".winner-options input").first()).toBeFocused();
    await shot("admin-mobile-entry");
    await page
      .getByRole("button", { name: "Revisar resultado", exact: true })
      .click();
    await expect(page.locator(".race-result")).toContainText("No registrado");
    await expect(
      page.getByRole("button", { name: "Confirmar resultado", exact: true }),
    ).toBeEnabled();
    await page
      .getByRole("button", { name: "Editar resultado", exact: true })
      .click();
    await page.locator(".winner-options input").last().check();
    await page
      .getByRole("button", { name: "Revisar resultado", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Confirmar resultado", exact: true }),
    ).toBeEnabled();
    await page
      .getByRole("button", { name: "Editar resultado", exact: true })
      .click();
    await page.locator(".winner-options input").first().check();
    await page
      .getByRole("button", { name: "Revisar resultado", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Confirmar resultado", exact: true }),
    ).toBeEnabled();
    await page.setViewportSize({ width: 1440, height: 900 });
    await shot("admin-review");
    await mobile
      .getByRole("button", { name: "Pronosticar", exact: true })
      .click();
    await expect(mobile.locator(".latest-winner")).toHaveCount(0);
    await expect(
      mobile.getByText("Aún no se han liquidado los pronósticos.", {
        exact: true,
      }),
    ).toBeVisible();
    await mobile.screenshot({
      path: `${dir}/participant-provisional.png`,
      fullPage: true,
    });
    await page.route("**/matches/*/settle", async (route) => {
      await route.fetch();
      await route.abort("failed");
    });
    await page
      .getByRole("button", { name: "Confirmar resultado", exact: true })
      .click();
    await expect(page.getByText(/Resultado desconocido/)).toBeVisible();
    await page.reload();
    await page
      .getByRole("button", { name: "Consultar comprobante", exact: true })
      .click();
    await expect(page.getByText(/Operación confirmada/)).toBeVisible();
    await page.unroute("**/matches/*/settle");
    await expect(page.locator(".race-result")).toContainText("Último ganador");
    await expect(page.locator(".latest-winner-elo-rating")).toHaveText(
      "1516 ELO",
    );
    await shot("admin-settled");
    await mobile.getByRole("button", { name: "Mi saldo", exact: true }).click();
    await expect(mobile.locator(".wallet-card")).toContainText("1,100");
    await expect(mobile.locator(".prediction-card .outcome-badge")).toHaveText(
      "Ganado",
    );
    await expect(mobile.locator(".prediction-result dd")).toHaveText("+100 DC");
    await expect(mobile.locator(".prediction-details")).toContainText(
      "Retorno total200 DC",
    );
    await expect(mobile.locator(".ledger-entry").first()).toContainText(
      "Cambio+100 DC",
    );
    await expect(mobile.locator(".ledger-entry").first()).toContainText(
      "Disponible1,100 DC",
    );
    await expect(mobile.locator(".ledger-entry").nth(1)).toContainText(
      "Disponible900 DC",
    );
    await mobile.screenshot({
      path: `${dir}/participant-won.png`,
      fullPage: true,
    });
    await losing.getByRole("button", { name: "Mi saldo", exact: true }).click();
    await expect(losing.locator(".prediction-card .outcome-badge")).toHaveText(
      "Perdido",
    );
    await expect(losing.locator(".prediction-result dd")).toHaveText("−100 DC");
    await expect(losing.locator(".prediction-power")).toContainText(
      "Poder ×2Consumido",
    );
    await expect(losing.locator(".ledger-entry").first()).toContainText(
      "Cambio−100 DC",
    );
    await expect(losing.locator(".ledger-entry").first()).toContainText(
      "Disponible900 DC",
    );
    await losing.screenshot({
      path: `${dir}/participant-lost.png`,
      fullPage: true,
    });
    await losing.locator(".balance-history").screenshot({
      path: info.outputPath("balance-lost-power-360.png"),
      style: ".prediction-nav { visibility: hidden; }",
    });
    for (const width of [320, 360, 390, 430, 1440]) {
      await mobile.setViewportSize({ width, height: 844 });
      expect(
        await mobile.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await mobile.screenshot({
        path: `${dir}/balance-${width}.png`,
        fullPage: true,
      });
      await mobile.locator(".balance-history").screenshot({
        path: info.outputPath(`balance-won-${width}.png`),
        style: ".prediction-nav { visibility: hidden; }",
      });
    }
    await mobile.evaluate(() => {
      document.documentElement.style.zoom = "2";
    });
    expect(
      await mobile.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await mobile.screenshot({
      path: `${dir}/balance-zoom.png`,
      fullPage: true,
    });
    await mobile.evaluate(() => {
      document.documentElement.style.zoom = "1";
    });
    await mobile.setViewportSize({ width: 390, height: 844 });
    state = await snapshot();
    match = state.nextMatch;
    await page
      .getByRole("button", { name: "Presentar siguiente carrera", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Abrir apuestas", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Cerrar apuestas", exact: true }),
    ).toBeEnabled();
    await post(`${M()}/delegated-bets`, {
      ownerId: people[4].id,
      selectedParticipantId: match.a.participantId,
      amount: "100",
      powerFactor: 3,
      delegatedConsent: true,
    });
    await page
      .getByRole("button", { name: "Cerrar apuestas", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Registrar retiro", exact: true }),
    ).toBeEnabled();
    await page
      .getByRole("button", { name: "Registrar retiro", exact: true })
      .click();
    await page.locator(".winner-options input").first().check();
    await page
      .getByLabel("Motivo del retiro", { exact: true })
      .fill("Retiro de ensayo");
    await page
      .getByRole("button", { name: "Revisar resultado", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Confirmar resultado", exact: true }),
    ).toBeEnabled();
    await page
      .getByRole("button", { name: "Confirmar resultado", exact: true })
      .click();
    await expect(
      page.getByRole("button", {
        name: "Presentar siguiente carrera",
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.locator(".latest-winner")).toHaveCount(0);
    await expect(
      mobile.locator(".prediction-card").first().locator(".outcome-badge"),
    ).toHaveText("Reembolsado");
    await expect(
      mobile
        .locator(".prediction-card")
        .first()
        .locator(".prediction-result dd"),
    ).toHaveText("0 DC");
    await expect(mobile.locator(".prediction-power").first()).toContainText(
      "Poder ×3Liberado",
    );
    await expect(mobile.locator(".ledger-entry").first()).toContainText(
      "Cambio+100 DC",
    );
    await expect(mobile.locator(".ledger-entry").first()).toContainText(
      "Disponible1,100 DC",
    );
    await expect(
      mobile.locator(".ledger-entry").first().locator(".outcome-badge"),
    ).toHaveCount(0);
    await mobile.screenshot({
      path: `${dir}/participant-refunded.png`,
      fullPage: true,
    });
    await mobile.locator(".balance-history").screenshot({
      path: info.outputPath("balance-refunded-390.png"),
      style: ".prediction-nav { visibility: hidden; }",
    });
    // A runner who abstained sees the official result with no fabricated financial receipt.
    const noBet = await browser.newContext({
      ignoreHTTPSErrors: true,
      viewport: { width: 430, height: 844 },
    });
    const spectator = await noBet.newPage();
    await login(spectator, "ABCDEFABCD");
    await spectator
      .getByRole("button", { name: "Mi saldo", exact: true })
      .click();
    await expect(
      spectator.getByText("Aún no hay pronósticos.", { exact: true }),
    ).toBeVisible();
    await spectator.screenshot({
      path: `${dir}/participant-no-bet.png`,
      fullPage: true,
    });
    await noBet.close();
    // Final, zero bets: persisted expired timestamps are a disposable database fixture.
    state = await snapshot();
    match = state.nextMatch;
    await page
      .getByRole("button", { name: "Presentar siguiente carrera", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Abrir apuestas", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Cerrar apuestas", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Iniciar cuenta regresiva", exact: true })
      .click();
    await expect(page.locator(".race-clock")).toBeVisible();
    const testUrl =
      process.env.TEST_DATABASE_URL ??
      "postgres://derby:local_only@localhost:5433/derby_test";
    if (!new URL(testUrl).pathname.endsWith("_test"))
      throw new Error("Dedicated test DB required");
    const pool = new pg.Pool({ connectionString: testUrl });
    try {
      await pool.query(
        "UPDATE race_attempts SET countdown_started_at=now()-interval '124 seconds',starts_at=now()-interval '121 seconds',deadline_at=now()-interval '1 second' WHERE edition_id=$1 AND match_id=$2 AND status='active'",
        [edition, match.id],
      );
    } finally {
      await pool.end();
    }
    await page.reload();
    await expect(page.locator(".race-clock")).toContainText("Tiempo agotado");
    await shot("admin-timeout");
    const expired = await snapshot();
    expect(expired.currentMatch.result).toBeNull();
    const deadline = expired.currentMatch.attempt.deadlineAt;
    await page.reload();
    expect((await snapshot()).currentMatch.attempt.deadlineAt).toBe(deadline);
    await page
      .getByRole("button", { name: "Registrar resultado", exact: true })
      .click();
    await post(`${M()}/provisional-result`, {
      expectedStateVersion: await version(),
      kind: "physical",
      winnerId: match.b.participantId,
      expectedAttemptId: expired.currentMatch.attempt.id,
      observedFinishMs: null,
      timingMethod: null,
    });
    await expect(
      page
        .getByRole("dialog")
        .getByText("El estado cambió. Cierra este panel y revisa de nuevo.", {
          exact: true,
        }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Revisar resultado", exact: true }),
    ).toBeDisabled();
    await page
      .getByRole("button", { name: "Cerrar panel", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Editar resultado", exact: true })
      .click();
    await page.locator(".winner-options input").first().check();
    await page
      .getByRole("checkbox", { name: "Añadir tiempo observado", exact: true })
      .check();
    await page
      .getByLabel("Tiempo observado (ms)", { exact: true })
      .fill("119000");
    await page
      .getByLabel("Método de medición", { exact: true })
      .fill("Cronómetro físico");
    await page
      .getByRole("button", { name: "Revisar resultado", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Confirmar resultado", exact: true }),
    ).toBeEnabled();
    await page
      .getByRole("button", { name: "Confirmar resultado", exact: true })
      .click();
    await expect(
      page.getByText(
        "Final disputada. A la espera del cierre de edición por el organizador.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      page.getByRole("button", {
        name: "Presentar siguiente carrera",
        exact: true,
      }),
    ).toHaveCount(0);
    await shot("admin-final-waiting");
    // A read-only projection fixture exercises extreme typography; PG tests settle huge values separately.
    const huge = "9".repeat(268);
    const longName =
      "Nombre de ensayo extraordinariamente largo para una pantalla móvil";
    await mobile.route(`**/api/editions/${edition}/snapshot`, async (route) => {
      const response = await route.fetch(),
        data = await response.json();
      data.participants = data.participants.map(
        (participant: Record<string, unknown>) => ({
          ...participant,
          displayName: longName,
        }),
      );
      await route.fulfill({ response, json: data });
    });
    await mobile.route(`**/api/editions/${edition}/me`, async (route) => {
      const response = await route.fetch(),
        data = await response.json();
      data.wallet = { available: huge, committed: "0", wealth: huge };
      // Isolated visual stress data; never persisted or used as financial evidence.
      data.betHistory = data.betHistory.map((bet: Record<string, unknown>) => ({
        ...bet,
        amount: huge,
        payout:
          bet.status === "confirmed"
            ? null
            : bet.status === "lost"
              ? "0"
              : bet.status === "won"
                ? (BigInt(huge) * 2n).toString()
                : huge,
      }));
      data.walletTransactions = data.walletTransactions.map(
        (movement: Record<string, unknown>) => ({
          ...movement,
          availableAfter: huge,
          availableDelta:
            movement.kind === "bet_won"
              ? (BigInt(huge) * 2n).toString()
              : BigInt(String(movement.availableDelta)) < 0n
                ? `-${huge}`
                : BigInt(String(movement.availableDelta)) > 0n
                  ? huge
                  : "0",
          committedDelta:
            BigInt(String(movement.committedDelta)) < 0n
              ? `-${huge}`
              : BigInt(String(movement.committedDelta)) > 0n
                ? huge
                : "0",
        }),
      );
      await route.fulfill({ response, json: data });
    });
    await mobile.reload();
    await mobile.getByRole("button", { name: "Mi saldo", exact: true }).click();
    await expect(mobile.locator(".wallet-card")).toContainText(
      BigInt(huge).toLocaleString("es-MX"),
    );
    await mobile.setViewportSize({ width: 320, height: 844 });
    await expect(
      mobile.locator(".prediction-choice strong").first(),
    ).toHaveText(longName);
    expect(
      await mobile.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await mobile.screenshot({
      path: `${dir}/participant-huge.png`,
      fullPage: true,
    });
    await mobile.locator(".balance-history").screenshot({
      path: info.outputPath("balance-huge-320.png"),
      style: ".prediction-nav { visibility: hidden; }",
    });
  } finally {
    await context.close();
    await losingContext.close();
  }
});
