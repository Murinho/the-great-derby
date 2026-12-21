import { adminView } from "./admin-helpers.js";
import { expect, test, type Page } from "@playwright/test";
const origin = process.env.E2E_ORIGIN ?? "http://localhost:3100";
async function login(page: Page) {
  await page.goto("/admin");
  await page.getByLabel("Código de acceso", { exact: true }).fill("ABCDEFGHJK");
  await page
    .getByLabel("Credencial", { exact: true })
    .fill("fictional-admin-secret-123");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Ediciones", exact: true }),
  ).toBeVisible();
}
async function account(page: Page, name: string, code: string) {
  const r = await page.request.post("/api/admin/participants", {
    headers: { Origin: origin },
    data: {
      defaultDisplayName: name,
      defaultNickname: null,
      defaultCharacter: {
        catalogVersion: "1",
        skin: "warm",
        hair: "short",
        hairColor: "brown",
        uniform: "burgundy",
        hat: "helmet",
        accessories: [],
        horse: "chestnut",
      },
      accessCode: code,
      pin: "000042",
    },
  });
  expect(r.status()).toBe(201);
  return r.json();
}
test("M03 setup → roster → preview/confirm → explicit start, refresh and participant cosmetics", async ({
  page,
  browser,
}, info) => {
  await login(page);
  const one = await account(page, "Corredor M03 A", "DEFGHJKLMN"),
    two = await account(page, "Corredor M03 B", "EFGHJKLMNP"),
    three = await account(page, "Corredor M03 C", "FGHJKLMNPQ"),
    five = await account(page, "Corredor M03 D", "PQRSTUVXYZ"),
    six = await account(page, "Corredor M03 E", "QRSTUVXYZA"),
    seven = await account(page, "Corredor M03 F", "RSTUVXYZAB"),
    four = await account(page, "Espectador M03", "GHJKLMNPQR");
  await page
    .getByRole("button", { name: "Nueva edición", exact: true })
    .click();
  await page.getByLabel("Año de la edición").fill("2033");
  await page.getByLabel("Título de la edición").fill("Copa de prueba M03");
  await page
    .getByRole("button", { name: "Crear edición", exact: true })
    .click();
  await expect(page.getByText(/Operación confirmada/)).toBeVisible();
  await expect(page.locator(".admin-topbar")).toContainText(
    "Copa de prueba M03",
  );
  await adminView(page, "Inscripciones");
  for (const p of [one, two, three, five, six, seven, four]) {
    await page
      .getByRole("button", { name: "Añadir al roster", exact: true })
      .click();
    await page
      .getByLabel("Identidad del directorio")
      .selectOption(String(p.id));
    if (p.id === four.id) {
      await page.getByLabel("Puede correr").uncheck();
      await page.getByLabel("Puede pronosticar").uncheck();
    }
    await page
      .getByRole("button", { name: "Confirmar inscripción", exact: true })
      .click();
    await expect(
      page.getByRole("button", {
        name: `Editar inscripción #${p.id}`,
        exact: true,
      }),
    ).toBeVisible();
  }
  await adminView(page, "Sorteo e inicio");
  await expect(
    page.getByText("El cuadro está por escribirse", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Iniciar edición", exact: true }),
  ).toBeDisabled();
  await page
    .getByRole("button", { name: "Generar sorteo", exact: true })
    .click();
  await expect(
    page.getByText("Pases directos de primera ronda:", { exact: false }),
  ).toBeVisible();
  await expect(page.locator(".match")).toHaveCount(5);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({
    path: info.outputPath("bracket-desktop.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page
    .getByRole("combobox", { name: "Ver ronda", exact: true })
    .selectOption("1");
  await expect(page.locator(".bracket-round:visible")).toHaveCount(1);
  await expect(page.locator(".bracket-round:visible h4")).toHaveText("Ronda 2");
  await page.screenshot({
    path: info.outputPath("bracket-mobile.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 1280, height: 800 });

  await page
    .getByRole("button", { name: "Confirmar bracket", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Bracket confirmado" }),
  ).toBeVisible();
  const editionId = Number(new URL(page.url()).searchParams.get("edition"));
  const snapshot = async () =>
    (
      await page.request.get(`/api/admin/editions/${editionId}/snapshot`)
    ).json();
  const beforeOrder = (
    await snapshot()
  ).publicState.tournament.rounds[0].matches.map((m: { id: number }) => m.id);
  await page
    .getByRole("button", { name: `Subir C${beforeOrder[1]}`, exact: true })
    .click();
  await expect
    .poll(async () =>
      (await snapshot()).publicState.tournament.rounds[0].matches.map(
        (m: { id: number }) => m.id,
      ),
    )
    .toEqual([...beforeOrder].reverse());
  await adminView(page, "Inscripciones");
  await page
    .getByRole("button", { name: `Editar inscripción #${one.id}`, exact: true })
    .click();
  await expect(
    page.getByText(/Cambiar modalidades o Elo, o añadir un corredor/),
  ).toBeVisible();
  await page.getByLabel("Elo inicial (sólo corredores)").fill("1510");
  await page
    .getByRole("button", { name: "Guardar inscripción", exact: true })
    .click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await adminView(page, "Sorteo e inicio");
  await expect(
    page.getByText("El cuadro está por escribirse", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Generar sorteo", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Confirmar bracket", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Bracket confirmado", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Iniciar edición", exact: true })
    .click();
  await expect(page.getByLabel("Confirmación de inicio")).toBeVisible();
  let releaseStart = () => {},
    starts = 0;
  const gate = new Promise<void>((resolve) => {
    releaseStart = resolve;
  });
  await page.route(
    `**/api/admin/editions/${editionId}/start`,
    async (route) => {
      starts++;
      await gate;
      const response = await route.fetch();
      expect(response.status()).toBe(200);
      await route.abort("failed");
    },
  );
  await page
    .getByRole("button", { name: "Confirmar inicio oficial", exact: true })
    .click();
  await expect(
    page.getByText("Pendiente de confirmación…", { exact: true }),
  ).toBeVisible();
  await expect(page.locator(".admin-topbar .status-chip")).toHaveText(
    "Preparado",
  );
  await expect(
    page.getByRole("button", { name: "Iniciar edición", exact: true }),
  ).toBeDisabled();
  releaseStart();
  await expect(page.getByText(/Resultado desconocido/)).toBeVisible();
  await page.unroute(`**/api/admin/editions/${editionId}/start`);
  await page.reload();
  await expect(
    page.getByText(/Intención pendiente de verificar/),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Consultar comprobante", exact: true })
    .click();
  await expect(page.getByText(/Operación confirmada/)).toBeVisible();
  expect(starts).toBe(1);
  await expect(page.locator(".admin-topbar .status-chip")).toHaveText(
    "En curso",
  );
  await page.reload();
  await expect(page.locator(".admin-topbar .status-chip")).toHaveText(
    "En curso",
  );
  await adminView(page, "Inscripciones");
  await expect(
    page.getByRole("button", { name: "Añadir al roster", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: /Editar inscripción/ }),
  ).toHaveCount(0);
  await expect(page.getByText(/Inscripciones congeladas:/)).toBeVisible();
  await adminView(page, "Datos");
  await expect(page.getByLabel("Título del torneo")).toBeDisabled();
  await adminView(page, "Resumen");
  await expect(
    page.locator("ol li").filter({ hasText: /1000 DC/ }),
  ).toHaveCount(6);
  const blockedCreation = await page.request.post("/api/admin/editions", {
    headers: { Origin: origin, "Idempotency-Key": crypto.randomUUID() },
    data: { year: 2052, title: "Segunda edición de ensayo" },
  });
  expect(blockedCreation.status()).toBe(201);
  const blockedId = (await blockedCreation.json()).result.editionId;
  const blockedSnapshot = async () =>
    (
      await page.request.get(`/api/admin/editions/${blockedId}/snapshot`)
    ).json();
  for (const p of [one, two]) {
    const response = await page.request.post(
      `/api/admin/editions/${blockedId}/participants`,
      {
        headers: { Origin: origin, "Idempotency-Key": crypto.randomUUID() },
        data: {
          expectedStateVersion: (await blockedSnapshot()).publicState
            .stateVersion,
          participantId: p.id,
          canRace: true,
          canBet: true,
          initialRating: "1500.000000000000",
          ratingSource: "new_default",
          ratingSourceEditionId: null,
        },
      },
    );
    expect(response.status()).toBe(201);
  }
  for (const action of ["generate", "confirm"]) {
    const response = await page.request.post(
      `/api/admin/editions/${blockedId}/bracket/${action}`,
      {
        headers: { Origin: origin, "Idempotency-Key": crypto.randomUUID() },
        data: {
          expectedStateVersion: (await blockedSnapshot()).publicState
            .stateVersion,
        },
      },
    );
    expect(response.status()).toBe(200);
  }
  await page.goto(`/admin?edition=${blockedId}&view=draw`);
  await expect(
    page.getByRole("heading", { name: "Bracket confirmado", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Iniciar edición", exact: true }),
  ).toBeDisabled();
  await expect(page.getByText(/Ya hay otra edición en curso/)).toBeVisible();
  const context = await browser.newContext({
      ignoreHTTPSErrors: true,
      viewport: { width: 390, height: 844 },
    }),
    participant = await context.newPage();
  try {
    await participant.goto("/");
    await participant
      .getByLabel("Código de acceso", { exact: true })
      .fill("DEFGHJKLMN");
    await participant.getByLabel("PIN", { exact: true }).fill("000042");
    await participant
      .getByRole("button", { name: "Entrar", exact: true })
      .click();
    await participant
      .getByRole("combobox", { name: "Edición", exact: true })
      .selectOption(String(editionId));
    await expect(
      participant.getByText("Estado: En curso", { exact: true }),
    ).toBeVisible();
    await expect(participant.locator("button[data-race-id]")).toHaveCount(5);
    await expect(
      participant.getByRole("textbox", { name: "Mi nombre", exact: true }),
    ).toHaveCount(0);
    await participant
      .getByRole("button", { name: "Perfil", exact: true })
      .click();
    await expect(
      participant.getByRole("textbox", { name: "Mi nombre", exact: true }),
    ).toBeVisible();
    await participant
      .getByLabel("Mi apodo", { exact: true })
      .fill("Jinete de prueba");
    await participant
      .getByRole("button", { name: "Guardar mi perfil", exact: true })
      .click();
    await expect(participant.getByText(/Operación confirmada/)).toBeVisible();
    await participant.reload();
    await expect(
      participant.getByText("Jinete de prueba", { exact: false }),
    ).toBeVisible();
    expect(
      await participant.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    await participant.getByRole("button", { name: "Cerrar sesión" }).click();
    await expect(
      participant.getByRole("button", { name: "Entrar", exact: true }),
    ).toBeVisible();
    expect(
      await participant.evaluate(() =>
        Object.keys(sessionStorage).filter((k) =>
          k.startsWith("derby.intent:"),
        ),
      ),
    ).toEqual([]);
    await expect(participant.locator("button[data-race-id]")).toHaveCount(0);
  } finally {
    await context.close();
  }
});
test("lost response persists one nonsecret intent across reload, recovers original receipt and keeps current snapshot", async ({
  page,
}) => {
  await login(page);
  const created = await page.request.post("/api/admin/editions", {
    headers: { Origin: origin, "Idempotency-Key": crypto.randomUUID() },
    data: { year: 2034, title: "Recuperación M03" },
  });
  expect(created.status()).toBe(201);
  const id = (await created.json()).result.editionId;
  await page.goto(`/admin?edition=${id}&view=data`);
  let captured: { key: string; body: unknown } | undefined;
  await page.route(`**/api/admin/editions/${id}`, async (route) => {
    captured = {
      key: route.request().headers()["idempotency-key"] as string,
      body: route.request().postDataJSON(),
    };
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    await route.abort("failed");
  });
  await page
    .getByLabel("Título del torneo")
    .fill("Título con respuesta perdida");
  await page
    .getByRole("button", { name: "Guardar título", exact: true })
    .click();
  await expect(page.getByText(/Resultado desconocido/)).toBeVisible();
  expect(captured?.key).toBeTruthy();
  const saved = await page.evaluate(() =>
    Object.entries(sessionStorage).filter(([k]) =>
      k.startsWith("derby.intent:"),
    ),
  );
  expect(saved).toHaveLength(1);
  expect(saved[0]?.[1]).toContain(captured?.key);
  expect(saved[0]?.[1]).not.toMatch(/pin|accessCode|credential|token/i);
  await page.unroute(`**/api/admin/editions/${id}`);
  await page.route(`**/api/admin/editions/${id}`, (route) =>
    route.fulfill({
      status: 403,
      contentType: "application/json",
      body: JSON.stringify({
        code: "PERMISSION_DENIED",
        message: "Fixture",
        requestId: "fixture",
      }),
    }),
  );
  await page
    .getByRole("button", { name: "Reintentar misma intención", exact: true })
    .click();
  await expect(page.getByText(/Esto no demuestra el resultado/)).toBeVisible();
  expect(
    await page.evaluate(() => Object.values(sessionStorage).join("")),
  ).toContain(captured?.key);
  await page.unroute(`**/api/admin/editions/${id}`);
  const snapshot = await page.request.get(`/api/admin/editions/${id}/snapshot`),
    version = (await snapshot.json()).publicState.stateVersion;
  await page.request.patch(`/api/admin/editions/${id}`, {
    headers: { Origin: origin, "Idempotency-Key": crypto.randomUUID() },
    data: {
      expectedStateVersion: version,
      title: "Estado autoritativo posterior",
    },
  });
  await page.reload();
  await expect(page).toHaveURL(new RegExp(`edition=${id}`));
  await expect(
    page.getByText(/Intención pendiente de verificar/),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Consultar comprobante", exact: true })
    .click();
  await expect(page.getByText(/Operación confirmada/)).toBeVisible();
  await expect(page.locator(".admin-topbar")).toContainText(
    "Estado autoritativo posterior",
  );
  expect(
    await page.evaluate(() =>
      Object.keys(sessionStorage).filter((k) => k.startsWith("derby.intent:")),
    ),
  ).toEqual([]);
  const recovered = await page.request.get(`/api/operations/${captured?.key}`);
  expect(recovered.status()).toBe(200);
  expect((await recovered.json()).receipt.stateVersion).toBe(version);
  const latest = await (
    await page.request.get(`/api/admin/editions/${id}/snapshot`)
  ).json();
  let staleServed = false;
  await page.route(
    `**/api/admin/editions/${id}/snapshot`,
    async (route) => {
      staleServed = true;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(latest),
      });
    },
    { times: 1 },
  );
  const changed = await page.request.patch(`/api/admin/editions/${id}`, {
    headers: { Origin: origin, "Idempotency-Key": crypto.randomUUID() },
    data: {
      expectedStateVersion: latest.publicState.stateVersion,
      title: "Versión más reciente tras carrera de red",
    },
  });
  expect(changed.status()).toBe(200);
  await expect(page.locator(".admin-topbar")).toContainText(
    "Versión más reciente tras carrera de red",
  );
  expect(staleServed).toBe(true);
});
