import { expect, test, type Page } from "@playwright/test";
const origin = "http://localhost:3100";
async function login(page: Page) {
  await page.goto("/admin");
  await page.getByLabel("Código de acceso", { exact: true }).fill("ABCDEFGHJK");
  await page
    .getByLabel("Credencial", { exact: true })
    .fill("fictional-admin-secret-123");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Torneo", exact: true }),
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
}) => {
  await login(page);
  const one = await account(page, "Corredor M03 A", "DEFGHJKLMN"),
    two = await account(page, "Corredor M03 B", "EFGHJKLMNP"),
    three = await account(page, "Corredor M03 C", "FGHJKLMNPQ"),
    four = await account(page, "Espectador M03", "GHJKLMNPQR");
  await page.getByText("Crear edición", { exact: true }).first().click();
  await page.getByLabel("Año de la edición").fill("2033");
  await page.getByLabel("Título de la edición").fill("Copa de prueba M03");
  await page
    .getByRole("button", { name: "Crear edición", exact: true })
    .click();
  await expect(page.getByText(/Operación confirmada/)).toBeVisible();
  await expect(
    page
      .getByLabel("Edición del torneo")
      .getByRole("option", { name: /Copa de prueba M03/ }),
  ).toHaveCount(1);
  await page
    .getByLabel("Edición del torneo")
    .selectOption({ label: "2033 · Copa de prueba M03" });
  for (const p of [one, two, three, four]) {
    await page.getByRole("button", { name: "Actualizar ediciones" }).click();
    await page
      .getByLabel("Identidad del directorio")
      .selectOption(String(p.id));
    if (p.id === four.id) {
      await page.getByLabel("Puede correr").uncheck();
      await page.getByLabel("Puede pronosticar").uncheck();
    }
    await page
      .getByRole("button", { name: "Añadir al roster", exact: true })
      .click();
    await expect(
      page.getByRole("button", {
        name: `Editar inscripción #${p.id}`,
        exact: true,
      }),
    ).toBeVisible();
  }
  await page
    .getByRole("button", { name: "Generar bracket", exact: true })
    .click();
  await expect(
    page.getByText("Pases directos de primera ronda:", { exact: false }),
  ).toBeVisible();
  await expect(page.locator(".match")).toHaveCount(2);
  await page
    .getByRole("button", { name: "Confirmar bracket", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Bracket confirmado" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Iniciar edición", exact: true })
    .click();
  await expect(page.getByLabel("Confirmación de inicio")).toBeVisible();
  await page
    .getByRole("button", { name: "Confirmar inicio oficial", exact: true })
    .click();
  await expect(
    page.getByText("Estado: En curso", { exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByText("Estado: En curso", { exact: true }),
  ).toBeVisible();
  await expect(
    page.locator("ol li").filter({ hasText: /1000 DC/ }),
  ).toHaveCount(3);
  const context = await browser.newContext({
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
    await expect(
      participant.getByText("Estado: En curso", { exact: true }),
    ).toBeVisible();
    await expect(participant.locator(".match")).toHaveCount(2);
    await participant
      .getByText("Mi perfil de esta edición", { exact: true })
      .click();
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
    await expect(participant.locator(".match")).toHaveCount(0);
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
  await page.reload();
  await page.getByLabel("Edición del torneo").selectOption(String(id));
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
  await expect(page.getByLabel("Edición del torneo")).toHaveValue(String(id));
  await expect(
    page.getByText(/Intención pendiente de verificar/),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Consultar comprobante", exact: true })
    .click();
  await expect(page.getByText(/Operación confirmada/)).toBeVisible();
  await expect(
    page.getByRole("heading", {
      name: "Estado autoritativo posterior",
      exact: true,
    }),
  ).toBeVisible();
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
  await expect(
    page.getByRole("heading", {
      name: "Versión más reciente tras carrera de red",
      exact: true,
    }),
  ).toBeVisible();
  expect(staleServed).toBe(true);
});
