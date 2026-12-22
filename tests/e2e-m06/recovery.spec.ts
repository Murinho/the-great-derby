import { expect, test } from "@playwright/test";
import pg from "pg";
import { DEFAULT_CHARACTER } from "../../packages/contracts/src/auth.js";

const origin = process.env.E2E_ORIGIN ?? "http://localhost:3100";
test("M06 admin recovery, lost rollback response, corrected final, integrity and permanent championships", async ({
  page,
  browser,
}, info) => {
  test.setTimeout(120000);
  page.setDefaultTimeout(15000);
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
  const id = (
    await post("/api/admin/editions", {
      year: 2066,
      title: "Navidad · Ensayo M06",
    })
  ).result.editionId;
  const A = `/api/admin/editions/${id}`;
  async function snapshot() {
    const r = await page.request.get(`${A}/snapshot`);
    expect(r.status(), await r.text()).toBe(200);
    return r.json();
  }
  async function version() {
    return (await snapshot()).publicState.stateVersion;
  }
  const people = [];
  for (const [i, name] of [
    "Corredor de ensayo A con nombre largo",
    "Corredor de ensayo B",
    "Pronosticador de ensayo con nombre largo",
    "Abstención de ensayo",
  ].entries()) {
    const p = await post("/api/admin/participants", {
      defaultDisplayName: name,
      defaultNickname: "Ensayo",
      defaultCharacter: {
        ...DEFAULT_CHARACTER,
        uniform: i === 0 ? "green" : "burgundy",
      },
      accessCode: ["MNBVCXZASD", "MNBVCXZASF", "MNBVCXZASG", "MNBVCXZASH"][i],
      pin: "000042",
    });
    people.push(p);
    await post(`${A}/participants`, {
      participantId: p.id,
      expectedStateVersion: await version(),
      canRace: i < 2,
      canBet: true,
      initialRating: i < 2 ? "1500.000000000000" : null,
      ratingSource: i < 2 ? "new_default" : null,
      ratingSourceEditionId: null,
    });
  }
  for (const path of ["bracket/generate", "bracket/confirm", "start"])
    await post(`${A}/${path}`, { expectedStateVersion: await version() });
  let state = (await snapshot()).publicState;
  const m = state.nextMatch,
    M = `${A}/matches/${m.id}`,
    winner = m.a.participantId,
    opponent = m.b.participantId;
  await post(`${M}/present`, { expectedStateVersion: await version() });
  await post(`${M}/open-betting`, { expectedStateVersion: await version() });
  await post(`${M}/delegated-bets`, {
    ownerId: people[2].id,
    selectedParticipantId: winner,
    amount: "100",
    powerFactor: 2,
    delegatedConsent: true,
  });
  const dir = `docs/evidence/m06/${process.env.E2E_BROWSER === "webkit" ? "webkit" : "chromium"}`;
  async function shot(name: string) {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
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
    await page.setViewportSize({ width: 1440, height: 1000 });
  }
  await page.goto(`/admin?edition=${id}&view=recovery`);
  await page
    .getByRole("button", { name: "Pausar edición", exact: true })
    .click();
  await page
    .getByLabel("Motivo", { exact: true })
    .fill("Interrupción durante ensayo");
  await page
    .getByRole("button", { name: "Confirmar pausa", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Edición pausada", exact: true }),
  ).toBeVisible();
  await page
    .getByText("Anulación oficial sin ganador", { exact: true })
    .click();
  await page
    .getByRole("button", { name: "Anular carrera", exact: true })
    .click();
  await page
    .getByLabel("Motivo", { exact: true })
    .fill("Carrera interrumpida en ensayo");
  await page
    .getByLabel("Entiendo que no habrá nuevos pronósticos en este duelo")
    .check();
  await shot("admin-void-confirmation");
  await page
    .getByRole("button", { name: "Confirmar anulación", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Reprogramar", exact: true }),
  ).toBeEnabled();
  await expect(
    page.getByRole("button", { name: "Reanudar edición", exact: true }),
  ).toBeDisabled();
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Reprogramar", exact: true }),
  ).toBeEnabled();
  await shot("admin-paused");
  const mobileContext = await browser.newContext({
      ignoreHTTPSErrors: true,
      viewport: { width: 390, height: 844 },
    }),
    mobile = await mobileContext.newPage();
  try {
    await mobile.goto(`${origin}/?edition=${id}`);
    await mobile
      .getByLabel("Código de acceso", { exact: true })
      .fill("MNBVCXZASG");
    await mobile.getByLabel("PIN", { exact: true }).fill("000042");
    await mobile.getByRole("button", { name: "Entrar", exact: true }).click();
    await expect(
      mobile.getByRole("heading", { name: "✓ Pronóstico reembolsado" }),
    ).toBeVisible();
    await mobile.screenshot({
      path: `${dir}/participant-refunded-390.png`,
      fullPage: true,
    });
    await mobile.getByRole("button", { name: "Mi saldo", exact: true }).click();
    await expect(mobile.locator(".prediction-card .outcome-badge")).toHaveText(
      "Anulado · Reembolsado",
    );
    await expect(mobile.locator(".prediction-result dd")).toHaveText("0 DC");
    await expect(mobile.locator(".prediction-power")).toContainText("Liberado");
    await expect(
      mobile.locator(".ledger-entry").first().locator(".outcome-badge"),
    ).toHaveCount(0);
    await expect(mobile.locator(".ledger-entry").first()).toContainText(
      "Cambio+100 DC",
    );
    await expect(mobile.locator(".ledger-entry").first()).toContainText(
      "Disponible1,000 DC",
    );
    await expect(mobile.locator(".ledger-entry").nth(1)).toContainText(
      "Disponible900 DC",
    );
    await mobile
      .locator(".balance-history")
      .screenshot({ path: info.outputPath("balance-annulled-390.png") });
    await mobile.getByRole("button", { name: "Torneo", exact: true }).click();
    await page
      .getByRole("button", { name: "Reprogramar", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Reanudar edición", exact: true }),
    ).toBeEnabled();
    await page
      .getByRole("button", { name: "Reanudar edición", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Pausar edición", exact: true }),
    ).toBeEnabled();
    await page.goto(`/admin?edition=${id}&view=race`);
    await page
      .getByRole("button", { name: "Iniciar cuenta regresiva", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Registrar resultado", exact: true }),
    ).toBeEnabled();
    await page
      .getByRole("button", { name: "Registrar resultado", exact: true })
      .click();
    await page
      .getByRole("dialog")
      .getByText(people.find((p) => p.id === winner).defaultDisplayName, {
        exact: true,
      })
      .click();
    await page
      .getByRole("button", { name: "Revisar resultado", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Confirmar resultado", exact: true })
      .click();
    await expect(
      page.getByText("Último ganador", { exact: true }),
    ).toBeVisible();
    await expect(mobile.locator(".latest-winner-name")).toHaveText(
      people.find((p) => p.id === winner).defaultDisplayName,
    );
    await expect(mobile.locator(".latest-winner-elo-rating")).toHaveText(
      "1516 ELO",
    );
    await page.goto(`/admin?edition=${id}&view=recovery`);
    await page
      .getByRole("button", { name: "Revertir último resultado", exact: true })
      .click();
    await page
      .getByLabel("Motivo", { exact: true })
      .fill("Ganador de ensayo incorrecto");
    await page
      .getByLabel("He revisado las consecuencias de la reversión")
      .check();
    await shot("admin-rollback-confirmation");
    await page.route(`**/matches/${m.id}/rollback`, async (route) => {
      await route.fetch();
      await route.abort("failed");
    });
    await page
      .getByRole("button", { name: "Confirmar reversión", exact: true })
      .click();
    const rollbackDialog = page.getByRole("dialog", {
      name: `Revertir resultado de C${m.id}`,
      exact: true,
    });
    await expect(
      rollbackDialog.getByText(
        "Resultado desconocido. Consulta el comprobante antes de repetir.",
      ),
    ).toBeVisible();
    // Receipt recovery must be reachable inside the modal without a reload.
    await rollbackDialog
      .getByRole("button", { name: "Consultar comprobante", exact: true })
      .click();
    await page.unroute(`**/matches/${m.id}/rollback`);
    await expect(mobile.locator(".latest-winner")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Pausar edición", exact: true }),
    ).toBeEnabled();
    await page.goto(`/admin?edition=${id}&view=race`);
    await page
      .getByRole("button", { name: "Editar resultado", exact: true })
      .click();
    await page
      .getByRole("dialog")
      .getByText(people.find((p) => p.id === opponent).defaultDisplayName, {
        exact: true,
      })
      .click();
    await page
      .getByRole("button", { name: "Revisar resultado", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Confirmar resultado", exact: true })
      .click();
    await expect(
      page.getByText("Último ganador", { exact: true }),
    ).toBeVisible();
    await expect(mobile.locator(".latest-winner-name")).toHaveText(
      people.find((p) => p.id === opponent).defaultDisplayName,
    );
    await expect(mobile.locator(".latest-winner-elo-rating")).toHaveText(
      "1516 ELO",
    );
    // A failed fresh diagnostic stays visibly failed; close rechecks under lock.
    const pool = new pg.Pool({
      connectionString:
        process.env.TEST_DATABASE_URL ??
        "postgres://derby:local_only@localhost:5433/derby_test",
    });
    try {
      await pool.query(
        "UPDATE wallets SET available_balance=available_balance+1 WHERE edition_id=$1 AND participant_id=$2",
        [id, people[0].id],
      );
      await page.goto(`/admin?edition=${id}&view=recovery`);
      await page
        .getByRole("button", { name: "Ver conciliación", exact: true })
        .click();
      await expect(page.getByText("⚠ Conciliación fallida")).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Cerrar edición", exact: true }),
      ).toBeDisabled();
      await shot("admin-integrity-failed");
      await pool.query(
        "UPDATE wallets SET available_balance=available_balance-1 WHERE edition_id=$1 AND participant_id=$2",
        [id, people[0].id],
      );
    } finally {
      await pool.end();
    }
    await page.reload();
    await page
      .getByRole("button", { name: "Ver conciliación", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Cerrar edición", exact: true }),
    ).toBeEnabled();
    const download = page.waitForEvent("download");
    await page
      .getByRole("button", { name: "Exportar datos", exact: true })
      .click();
    expect((await download).suggestedFilename()).toBe("derby-2066.json");
    await shot("admin-closure-ready");
    await page
      .getByRole("button", { name: "Cerrar edición", exact: true })
      .click();
    await page.getByLabel("Confirmo el cierre definitivo").check();
    await page
      .getByRole("button", { name: "Confirmar cierre definitivo", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Edición cerrada", exact: true }),
    ).toBeVisible();
    await shot("admin-closed");
    await mobile
      .getByRole("button", { name: "Clasificación", exact: true })
      .click();
    await expect(
      mobile.getByText("Final · Edición cerrada", { exact: true }),
    ).toBeVisible();
    await mobile.screenshot({
      path: `${dir}/participant-leaderboard-390.png`,
      fullPage: true,
    });
    await expect(
      mobile.getByRole("button", { name: "Campeones", exact: true }),
    ).toHaveCount(0);
    await expect(
      mobile.getByText("Resultado definitivo", { exact: true }),
    ).toBeVisible();
    await mobile.screenshot({
      path: `${dir}/participant-champions-390.png`,
      fullPage: true,
    });
    await mobile
      .getByRole("button", { name: "Clasificación", exact: true })
      .click();
    await mobile.evaluate(() => {
      document.documentElement.style.zoom = "2";
    });
    expect(
      await mobile.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await mobile.screenshot({
      path: `${dir}/leaderboard-zoom.png`,
      fullPage: true,
    });
    await mobile.evaluate(() => {
      document.documentElement.style.zoom = "1";
    });
    // Read-only typography fixture, separate from transactional BigInt evidence.
    const enormous = "9".repeat(268);
    await mobile.route(`**/api/editions/${id}/snapshot`, async (route) => {
      const response = await route.fetch();
      const data = await response.json();
      for (const r of [...data.ranking, ...data.leaderboard])
        r.wealth = enormous;
      await route.fulfill({ response, json: data });
    });
    await mobile.reload();
    await mobile
      .getByRole("button", { name: "Clasificación", exact: true })
      .click();
    await expect(mobile.locator(".exact-coins").first()).toHaveText(
      BigInt(enormous).toLocaleString("es-MX"),
    );
    expect(
      await mobile.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await mobile.screenshot({
      path: `${dir}/leaderboard-huge.png`,
      fullPage: true,
    });
    await mobile.unroute(`**/api/editions/${id}/snapshot`);
    state = (await snapshot()).publicState;
    expect(state.championships.raceChampionId).toBe(opponent);
    expect(state.championships.coinChampionIds).toEqual([]);
    expect(state.ranking).toHaveLength(4);
    expect(state.edition.status).toBe("completed");
  } finally {
    await mobileContext.close();
  }
});

test("M06 nonpower tournament: official void, closed reschedule, unopened forfeit and two independent titles", async ({
  page,
}) => {
  test.setTimeout(90000);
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
  const id = (
      await post("/api/admin/editions", {
        year: 2067,
        title: "Ensayo M06 · Cinco corredores",
      })
    ).result.editionId,
    A = `/api/admin/editions/${id}`;
  async function state() {
    const r = await page.request.get(`${A}/snapshot`);
    expect(r.status()).toBe(200);
    return (await r.json()).publicState;
  }
  async function v() {
    return (await state()).stateVersion;
  }
  const ids = [];
  for (let i = 0; i < 6; i++) {
    const p = await post("/api/admin/participants", {
      defaultDisplayName: `Ensayo cinco ${i + 1}`,
      defaultNickname: null,
      defaultCharacter: DEFAULT_CHARACTER,
      accessCode: [
        "QWERTYABCD",
        "QWERTYABCE",
        "QWERTYABCF",
        "QWERTYABCG",
        "QWERTYABCH",
        "QWERTYABCJ",
      ][i],
      pin: "000042",
    });
    ids.push(p.id);
    await post(`${A}/participants`, {
      expectedStateVersion: await v(),
      participantId: p.id,
      canRace: i < 5,
      canBet: true,
      initialRating: i < 5 ? "1500.000000000000" : null,
      ratingSource: i < 5 ? "new_default" : null,
      ratingSourceEditionId: null,
    });
  }
  for (const path of ["bracket/generate", "bracket/confirm", "start"])
    await post(`${A}/${path}`, { expectedStateVersion: await v() });
  expect((await state()).tournament.byes).toHaveLength(3);
  const dir = `docs/evidence/m06/${process.env.E2E_BROWSER === "webkit" ? "webkit" : "chromium"}`;
  for (let index = 0; index < 4; index++) {
    const m = (await state()).nextMatch,
      M = `${A}/matches/${m.id}`,
      winner = m.a.participantId;
    await post(`${M}/present`, { expectedStateVersion: await v() });
    if (index === 1) {
      await page.goto(`/admin?edition=${id}&view=race`);
      await page
        .getByRole("button", { name: "Registrar retiro", exact: true })
        .click();
      await page
        .getByRole("dialog")
        .getByText(`Ensayo cinco ${ids.indexOf(winner) + 1}`, { exact: true })
        .click();
      await page
        .getByLabel("Motivo del retiro", { exact: true })
        .fill("Retiro válido en ensayo");
      await page
        .getByRole("button", { name: "Revisar resultado", exact: true })
        .click();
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
      const match = (await state()).tournament.rounds
        .flatMap(
          (r: {
            matches: { id: number; odds: unknown; result: { kind: string } }[];
          }) => r.matches,
        )
        .find((n: { id: number }) => n.id === m.id);
      expect(match.odds).toBeNull();
      expect(match.result.kind).toBe("forfeit");
      await page.screenshot({
        path: `${dir}/admin-unopened-forfeit.png`,
        fullPage: true,
      });
      continue;
    }
    await post(`${M}/open-betting`, { expectedStateVersion: await v() });
    if (index === 0 || index === 2)
      await post(`${M}/delegated-bets`, {
        ownerId: ids[5],
        selectedParticipantId: winner,
        amount: "100",
        powerFactor: 2,
        delegatedConsent: true,
      });
    if (index === 0) {
      await post(`${M}/void`, {
        expectedStateVersion: await v(),
        expectedAttemptId: null,
        reason: "Interrupción de ensayo",
        confirm: true,
      });
      await post(`${M}/reschedule`, { expectedStateVersion: await v() });
      await post(`${A}/resume`, { expectedStateVersion: await v() });
    } else await post(`${M}/close-betting`, { expectedState: "betting_open" });
    const at = (
      await post(`${M}/start-attempt`, {
        expectedStateVersion: await v(),
        expectedState: index === 0 ? "repeat" : "betting_closed",
      })
    ).result.attempt;
    await new Promise((resolve) =>
      setTimeout(
        resolve,
        Math.max(0, Date.parse(at.startsAt) - Date.now() + 50),
      ),
    );
    await post(`${M}/provisional-result`, {
      expectedStateVersion: await v(),
      kind: "physical",
      winnerId: winner,
      expectedAttemptId: at.id,
      observedFinishMs: null,
      timingMethod: null,
    });
    await post(`${M}/settle`, {
      expectedStateVersion: await v(),
      expectedWinnerId: winner,
      expectedAttemptId: at.id,
      expectedRevision: index === 0 ? 1 : 0,
    });
  }
  expect(
    (await (await page.request.get(`${A}/reconciliation`)).json()).ok,
  ).toBe(true);
  await post(`${A}/close`, { expectedStateVersion: await v() });
  const final = await state();
  expect(final.championships.coinChampionIds).toEqual([ids[5]]);
  expect(final.championships.raceChampionId).not.toBe(ids[5]);
  expect(final.championships.final).toBe(true);
  expect(
    final.runnerStatistics.some(
      (r: { fastestFinishMs: null }) => r.fastestFinishMs !== null,
    ),
  ).toBe(false);
  await page.goto(`/admin?edition=${id}&view=recovery`);
  await expect(
    page.getByText("Resultado definitivo", { exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: `${dir}/admin-two-champions.png`,
    fullPage: true,
  });
  await page.goto(`/admin?edition=${id}&view=leaderboard`);
  await page.screenshot({
    path: `${dir}/leaderboard-desktop.png`,
    fullPage: true,
  });
  await page.setViewportSize({ width: 360, height: 800 });
  await page.screenshot({
    path: `${dir}/leaderboard-mobile.png`,
    fullPage: true,
  });
});
