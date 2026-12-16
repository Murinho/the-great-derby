import { expect, test, type Page } from "@playwright/test";
import { DEFAULT_CHARACTER } from "../../packages/contracts/src/auth.js";
const origin = "http://localhost:3100";
async function login(page: Page) {
  await page.goto("/admin");
  await page.getByLabel("Código de acceso", { exact: true }).fill("ABCDEFGHJK");
  await page
    .getByLabel("Credencial", { exact: true })
    .fill("fictional-admin-secret-123");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Participantes y cuentas", exact: true }),
  ).toBeVisible();
}
async function createAccount(page: Page, name: string, code: string) {
  const response = await page.request.post("/api/admin/participants", {
    headers: { Origin: origin },
    data: {
      defaultDisplayName: name,
      defaultNickname: null,
      defaultCharacter: DEFAULT_CHARACTER,
      accessCode: code,
      pin: "000042",
    },
  });
  expect(response.status()).toBe(201);
  return response.json();
}
async function createEdition(page: Page, year: number, participantId: number) {
  const response = await page.request.post("/api/admin/editions", {
    headers: { Origin: origin, "Idempotency-Key": crypto.randomUUID() },
    data: { year, title: `Perfil de ensayo ${year}` },
  });
  expect(response.status()).toBe(201);
  const id = (await response.json()).result.editionId;
  const registered = await page.request.post(
    `/api/admin/editions/${id}/participants`,
    {
      headers: { Origin: origin, "Idempotency-Key": crypto.randomUUID() },
      data: {
        expectedStateVersion: (await snapshot(page, id)).publicState
          .stateVersion,
        participantId,
        canRace: true,
        canBet: true,
        initialRating: "1500.000000000000",
        ratingSource: "new_default",
        ratingSourceEditionId: null,
      },
    },
  );
  expect(registered.status()).toBe(201);
  return id as number;
}
async function snapshot(page: Page, id: number) {
  const response = await page.request.get(`/api/admin/editions/${id}/snapshot`);
  expect(response.status()).toBe(200);
  return response.json();
}
async function directory(page: Page, id: number) {
  const response = await page.request.get("/api/admin/participants");
  expect(response.status()).toBe(200);
  return (await response.json()).find((p: { id: number }) => p.id === id);
}

test("one profile editor saves defaults and selected edition before the draw; enrollment is eligibility/rating only", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  const participant = await createAccount(
    page,
    "Perfil unificado ficticio",
    "KLMNPQRSTU",
  );
  const id = await createEdition(page, 2040, participant.id),
    other = await createEdition(page, 2041, participant.id);
  await page.goto(`/admin?edition=${id}`);
  await expect(
    page.getByRole("button", {
      name: `Editar inscripción #${participant.id}`,
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByLabel("Buscar por nombre o apodo", { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByLabel("Código exacto privado", { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Buscar código", exact: true }),
  ).toHaveCount(0);
  await expect(page.locator(".match")).toHaveCount(0);
  await page
    .getByRole("button", { name: /Perfil unificado ficticio · Sin apodo/ })
    .click();
  await expect(
    page.getByText(/Guardar actualiza el perfil permanente y la edición/),
  ).toBeVisible();
  await page
    .getByLabel("Nombre", { exact: true })
    .fill("Perfil actualizado ficticio");
  await page.getByLabel("Apodo", { exact: true }).fill("Apodo compartido");
  await page
    .getByRole("combobox", { name: "Uniforme", exact: true })
    .selectOption("green");
  const path = `/api/admin/editions/${id}/participants/${participant.id}`;
  let writes = 0;
  const capture = (request: { method: () => string; url: () => string }) => {
    if (
      request.method() === "PATCH" &&
      (request.url().endsWith(path) ||
        request.url().endsWith(`/api/admin/participants/${participant.id}`))
    )
      writes++;
  };
  page.on("request", capture);
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(`**${path}`, async (route) => {
    await gate;
    await route.continue();
  });
  const responsePromise = page.waitForResponse(
    (r) => r.url().endsWith(path) && r.request().method() === "PATCH",
  );
  try {
    await page
      .getByRole("button", { name: "Guardar perfil", exact: true })
      .click();
    await expect(page.getByLabel("Edición del torneo")).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "Guardar perfil", exact: true }),
    ).toBeDisabled();
  } finally {
    release();
    expect((await responsePromise).status()).toBe(200);
  }
  await page.unroute(`**${path}`);
  await expect(
    page.getByRole("button", {
      name: /Perfil actualizado ficticio · Apodo compartido/,
    }),
  ).toBeVisible();
  expect(writes).toBe(1);
  page.off("request", capture);
  expect(await directory(page, participant.id)).toMatchObject({
    defaultDisplayName: "Perfil actualizado ficticio",
    defaultNickname: "Apodo compartido",
    defaultCharacter: { uniform: "green" },
  });
  expect(
    (await snapshot(page, id)).roster.find(
      (p: { id: number }) => p.id === participant.id,
    ),
  ).toMatchObject({
    displayName: "Perfil actualizado ficticio",
    nickname: "Apodo compartido",
    character: { uniform: "green" },
  });
  expect(
    (await snapshot(page, other)).roster.find(
      (p: { id: number }) => p.id === participant.id,
    ).displayName,
  ).toBe("Perfil unificado ficticio");
  await page.reload();
  await page
    .getByRole("button", {
      name: /Perfil actualizado ficticio · Apodo compartido/,
    })
    .click();
  await expect(page.getByLabel("Nombre", { exact: true })).toHaveValue(
    "Perfil actualizado ficticio",
  );
  await expect(page.getByLabel("Apodo", { exact: true })).toHaveValue(
    "Apodo compartido",
  );
  await expect(
    page.getByRole("combobox", { name: "Uniforme", exact: true }),
  ).toHaveValue("green");
  await page
    .getByRole("button", {
      name: `Editar inscripción #${participant.id}`,
      exact: true,
    })
    .click();
  await expect(
    page.getByLabel("Nombre en edición", { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByLabel("Apodo en edición", { exact: true }),
  ).toHaveCount(0);
  await expect(page.getByLabel("Nombre", { exact: true })).toHaveCount(1);
  await page.getByLabel("Puede pronosticar", { exact: true }).uncheck();
  await page
    .getByRole("button", { name: "Guardar inscripción", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (await snapshot(page, id)).roster.find(
          (p: { id: number }) => p.id === participant.id,
        ).canBet,
    )
    .toBe(false);
  expect((await directory(page, participant.id)).defaultDisplayName).toBe(
    "Perfil actualizado ficticio",
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test("ambiguous joint profile save survives reload and recovers its receipt without restoring stale profile data", async ({
  page,
}) => {
  await login(page);
  const participant = await createAccount(
      page,
      "Perfil ambiguo ficticio",
      "LMNPQRSTUV",
    ),
    id = await createEdition(page, 2042, participant.id);
  await page.goto(`/admin?edition=${id}`);
  await page
    .getByRole("button", { name: /Perfil ambiguo ficticio · Sin apodo/ })
    .click();
  const path = `/api/admin/editions/${id}/participants/${participant.id}`;
  let key = "",
    writes = 0;
  await page.route(`**${path}`, async (route) => {
    writes++;
    key = route.request().headers()["idempotency-key"] as string;
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    await route.abort("failed");
  });
  await page
    .getByLabel("Nombre", { exact: true })
    .fill("Guardado con respuesta perdida");
  await page
    .getByRole("button", { name: "Guardar perfil", exact: true })
    .click();
  await expect(page.getByText(/Resultado desconocido/)).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: `Editar inscripción #${participant.id}`,
      exact: true,
    }),
  ).toBeDisabled();
  const pending = await page.evaluate(() =>
    Object.entries(sessionStorage).filter(([k]) =>
      k.startsWith("derby.intent:"),
    ),
  );
  expect(pending).toHaveLength(1);
  expect(pending[0]?.[1]).toContain(key);
  expect(pending[0]?.[1]).not.toMatch(/pin|accessCode|credential|token/i);
  await page.unroute(`**${path}`);
  const current = await snapshot(page, id);
  const newer = await page.request.patch(path, {
    headers: { Origin: origin, "Idempotency-Key": crypto.randomUUID() },
    data: {
      expectedStateVersion: current.publicState.stateVersion,
      displayName: "Perfil autoritativo posterior",
    },
  });
  expect(newer.status()).toBe(200);
  await page.reload();
  await expect(
    page.getByText(/Intención pendiente de verificar/),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Consultar comprobante", exact: true })
    .click();
  await expect(
    page.getByRole("button", {
      name: /Perfil autoritativo posterior · Sin apodo/,
    }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: /Perfil autoritativo posterior · Sin apodo/ })
    .click();
  await expect(page.getByLabel("Nombre", { exact: true })).toHaveValue(
    "Perfil autoritativo posterior",
  );
  expect((await directory(page, participant.id)).defaultDisplayName).toBe(
    "Perfil autoritativo posterior",
  );
  expect(writes).toBe(1);
  expect(
    await page.evaluate(() =>
      Object.keys(sessionStorage).filter((k) => k.startsWith("derby.intent:")),
    ),
  ).toEqual([]);
  const recovered = await page.request.get(`/api/operations/${key}`);
  expect(recovered.status()).toBe(200);
  expect((await recovered.json()).receipt.stateVersion).toBe(
    current.publicState.stateVersion,
  );
});

test("enrollment hides provenance controls and derives metadata without changing an untouched rating", async ({
  page,
}) => {
  await login(page);
  const seed = await createAccount(
      page,
      "Corredor base de ensayo",
      "MNPQRSTUVW",
    ),
    runner = await createAccount(page, "Corredor de Elo manual", "NPQRSTUVWX");
  const id = await createEdition(page, 2043, seed.id);
  await page.goto(`/admin?edition=${id}`);
  await expect(page.getByLabel("Origen del rating")).toHaveCount(0);
  await expect(
    page.getByLabel("ID de edición histórica validada (sólo histórico)"),
  ).toHaveCount(0);
  await expect(
    page.locator('[name="ratingSource"], [name="sourceEdition"]'),
  ).toHaveCount(0);
  await page
    .getByLabel("Identidad del directorio")
    .selectOption(String(runner.id));
  await expect(page.getByLabel("Elo inicial (sólo corredores)")).toHaveValue(
    "1500",
  );
  await page.getByLabel("Elo inicial (sólo corredores)").fill("99");
  await page
    .getByRole("button", { name: "Añadir al roster", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText("Revisa el Elo inicial");
  expect(
    (await snapshot(page, id)).roster.some(
      (p: { id: number }) => p.id === runner.id,
    ),
  ).toBe(false);
  await page.getByLabel("Elo inicial (sólo corredores)").fill("1750.25");
  await page
    .getByRole("button", { name: "Añadir al roster", exact: true })
    .click();
  await expect(
    page.getByRole("button", {
      name: `Editar inscripción #${runner.id}`,
      exact: true,
    }),
  ).toBeVisible();
  const entry = async () =>
    (await snapshot(page, id)).roster.find(
      (p: { id: number }) => p.id === runner.id,
    );
  expect(await entry()).toMatchObject({
    initialRating: "1750.250000000000",
    ratingSource: "custom",
    ratingSourceEditionId: null,
  });
  await page
    .getByRole("button", {
      name: `Editar inscripción #${runner.id}`,
      exact: true,
    })
    .click();
  await page.getByLabel("Puede pronosticar", { exact: true }).uncheck();
  await page
    .getByRole("button", { name: "Guardar inscripción", exact: true })
    .click();
  await expect.poll(async () => (await entry()).canBet).toBe(false);
  expect(await entry()).toMatchObject({
    initialRating: "1750.250000000000",
    ratingSource: "custom",
    ratingSourceEditionId: null,
  });
  await page.getByLabel("Elo inicial (sólo corredores)").fill("1500");
  await page
    .getByRole("button", { name: "Guardar inscripción", exact: true })
    .click();
  await expect
    .poll(async () => (await entry()).initialRating)
    .toBe("1500.000000000000");
  expect((await entry()).ratingSource).toBe("custom");
  await page.getByLabel("Puede correr", { exact: true }).uncheck();
  await page.getByLabel("Elo inicial (sólo corredores)").fill("");
  await page
    .getByRole("button", { name: "Guardar inscripción", exact: true })
    .click();
  await expect.poll(async () => (await entry()).canRace).toBe(false);
  expect(await entry()).toMatchObject({
    initialRating: null,
    ratingSource: null,
    ratingSourceEditionId: null,
  });
  await page.reload();
  await expect(page.getByLabel("Origen del rating")).toHaveCount(0);
  await expect(
    page.getByLabel("ID de edición histórica validada (sólo histórico)"),
  ).toHaveCount(0);
});
