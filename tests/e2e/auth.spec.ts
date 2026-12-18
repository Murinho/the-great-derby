import { beginPerson, closePanel, personAccessStep } from "./admin-helpers.js";
import { expect, test } from "@playwright/test";

test("admin creates a player and player reloads, is denied admin and logs out", async ({
  page,
  browser,
}) => {
  await page.goto("/admin?view=people");
  await page.getByLabel("Código de acceso", { exact: true }).fill("ABCDEFGHJK");
  await page
    .getByLabel("Credencial", { exact: true })
    .fill("fictional-admin-secret-123");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Participantes y cuentas" }),
  ).toBeVisible();
  await beginPerson(page, "Participante ficticio");
  await personAccessStep(page);
  await page
    .getByRole("button", { name: "Generar credenciales", exact: true })
    .click();
  await page.getByRole("button", { name: "Crear cuenta", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Entrega privada única" }),
  ).toBeVisible();
  const aside = page.locator("aside"),
    text = await aside.innerText(),
    code = text.match(/Código de acceso: ([A-Z2-9]{10})/)?.[1],
    pin = text.match(/PIN: (\d{6})/)?.[1];
  expect(code).toBeTruthy();
  expect(pin).toBeTruthy();
  const context = await browser.newContext({
      ignoreHTTPSErrors: true,
      viewport: { width: 390, height: 844 },
    }),
    player = await context.newPage();
  await player.goto("/");
  await player
    .getByLabel("Código de acceso", { exact: true })
    .fill(code as string);
  await player.getByLabel("PIN", { exact: true }).fill(pin as string);
  await player.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(
    player.getByText("Sesión activa.", { exact: false }),
  ).toBeVisible();
  await player.reload();
  await expect(
    player.getByRole("button", { name: "Cerrar sesión" }),
  ).toBeVisible();
  await player.goto("/admin");
  await expect(
    player.getByText("No tienes permiso para administrar cuentas."),
  ).toBeVisible();
  await player.getByRole("button", { name: "Cerrar sesión" }).click();
  await expect(
    player.getByRole("button", { name: "Entrar", exact: true }),
  ).toBeVisible();
  await closePanel(page);
  await page
    .getByRole("button", { name: /Participante ficticio · Sin apodo/ })
    .click();
  await page.getByLabel("Apodo", { exact: true }).fill("Nuevo apodo");
  await page
    .getByRole("button", { name: "Guardar perfil", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("Operación confirmada");
  await page.getByRole("button", { name: "Acceso", exact: true }).click();
  await page
    .getByRole("button", { name: "Generar nuevo PIN", exact: true })
    .click();
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("button", { name: "Confirmar restablecimiento", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Entrega privada única" }),
  ).toBeVisible();
  const resetText = await page.locator("aside").innerText();
  expect(resetText).toContain("Se conserva el código anterior");
  const newPin = resetText.match(/PIN: (\d{6})/)?.[1];
  await player.goto("/");
  await player
    .getByLabel("Código de acceso", { exact: true })
    .fill(code as string);
  await player.getByLabel("PIN", { exact: true }).fill(newPin as string);
  await player.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(
    player.getByRole("button", { name: "Cerrar sesión" }),
  ).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("button", { name: "Revocar sesiones", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("Operación confirmada");
  await player.reload();
  await expect(
    player.getByRole("button", { name: "Entrar", exact: true }),
  ).toBeVisible();
  await context.close();
});
test("family TV has an edition scoped persistent session", async ({ page }) => {
  await page.goto("/tv");
  await page.getByLabel("Edición", { exact: true }).fill("1");
  await page
    .getByLabel("Credencial", { exact: true })
    .fill("e2e-family-fictional-key");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator("[data-scene=welcome]")).toBeVisible();
  await page.reload();
  await expect(page.locator("[data-scene=welcome]")).toBeVisible();
  expect((await page.request.get("/api/editions/1/broadcast")).status()).toBe(
    200,
  );
  await page.goto("/admin?view=people");
  await expect(
    page.getByText("No tienes permiso para administrar cuentas."),
  ).toBeVisible();
});

async function enterAdmin(page: import("@playwright/test").Page) {
  await page.goto("/admin?view=people");
  await page.getByLabel("Código de acceso", { exact: true }).fill("ABCDEFGHJK");
  await page
    .getByLabel("Credencial", { exact: true })
    .fill("fictional-admin-secret-123");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Participantes y cuentas" }),
  ).toBeVisible();
}
async function createFiction(
  page: import("@playwright/test").Page,
  name: string,
) {
  await beginPerson(page, name);
  await personAccessStep(page);
  await page
    .getByRole("button", { name: "Generar credenciales", exact: true })
    .click();
  await page.getByRole("button", { name: "Crear cuenta", exact: true }).click();
}
test("lost creation response reconciles exact code, delivers once and cleans private UI on logout", async ({
  page,
}) => {
  await enterAdmin(page);
  let writes = 0;
  await page.route("**/api/admin/participants", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    writes++;
    const response = await route.fetch();
    expect(response.status()).toBe(201);
    await route.abort("failed");
  });
  await createFiction(page, "Alta con respuesta perdida");
  await expect(
    page.getByRole("heading", { name: "Resultado desconocido", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Entrega privada única" }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: "Reconsultar directorio", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Crear cuenta", exact: true }),
  ).toBeDisabled();
  await page
    .getByRole("button", { name: "Conciliar operación", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Revisar identidad recuperada" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Confirmar identidad y entrega privada" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Entrega privada única" }),
  ).toBeVisible();
  expect(writes).toBe(1);
  const delivery = await page.locator("aside").innerText(),
    pin = delivery.match(/PIN: (\d{6})/)?.[1],
    code = delivery.match(/Código de acceso: ([A-Z2-9]{10})/)?.[1];
  expect(pin).toBeTruthy();
  expect(code).toBeTruthy();
  expect(
    await page.evaluate(() => ({
      local: { ...localStorage },
      session: { ...sessionStorage },
    })),
  ).toEqual({ local: {}, session: {} });
  if (await page.getByRole("dialog").isVisible()) await closePanel(page);
  await page
    .getByRole("button", { name: "Cerrar sesión", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Participantes y cuentas" }),
  ).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(
    "Alta con respuesta perdida",
  );
  await expect(page.locator("body")).not.toContainText(pin as string);
  // A new browser identity must not see the previous directory, delivery or form state.
  await page
    .getByLabel("Código de acceso", { exact: true })
    .fill(code as string);
  await page.getByLabel("Credencial", { exact: true }).fill(pin as string);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(
    page.getByText("No tienes permiso para administrar cuentas."),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Entrega privada única" }),
  ).toHaveCount(0);
});

test("lost reset response never inferred from refetch and requires a deliberate fresh reset", async ({
  page,
}) => {
  await enterAdmin(page);
  await createFiction(page, "Reset con respuesta perdida");
  await page.getByRole("button", { name: "Ocultar y descartar" }).click();
  await page
    .getByRole("button", { name: "Generar nuevo PIN", exact: true })
    .click();
  let resets = 0;
  await page.route(
    "**/api/admin/accounts/*/reset-credentials",
    async (route) => {
      resets++;
      if (resets !== 1) return route.continue();
      const response = await route.fetch();
      expect(response.status()).toBe(200);
      await route.abort("failed");
    },
  );
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("button", { name: "Confirmar restablecimiento", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Resultado desconocido", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Reconsultar directorio", exact: true })
    .click();
  await expect(
    page.getByRole("button", {
      name: "Confirmar restablecimiento",
      exact: true,
    }),
  ).toBeDisabled();
  await expect(
    page.getByRole("heading", { name: "Entrega privada única" }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: "Conciliar operación", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText(
    "Esto no confirma el PIN anterior",
  );
  expect(resets).toBe(1);
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("button", { name: "Confirmar nueva operación", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Entrega privada única" }),
  ).toBeVisible();
  expect(resets).toBe(2);
  await expect(page.locator("aside")).toContainText(
    "Se conserva el código anterior",
  );
});

test("all catalog layers preview, save, reload and remain usable on mobile", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await enterAdmin(page);
  await beginPerson(page, "Personaje ficticio");
  await page
    .getByRole("combobox", { name: "Piel", exact: true })
    .selectOption("deep");
  await page
    .getByRole("combobox", { name: "Cabello", exact: true })
    .selectOption("none");
  await page
    .getByRole("combobox", { name: "Color del cabello", exact: true })
    .selectOption("black");
  await page
    .getByRole("combobox", { name: "Sombrero", exact: true })
    .selectOption("none");
  await page
    .getByRole("combobox", { name: "Uniforme", exact: true })
    .selectOption("green");
  await page
    .getByRole("combobox", { name: "Caballo", exact: true })
    .selectOption("cream");
  await page.getByLabel("Bufanda", { exact: true }).check();
  await expect(
    page
      .getByRole("dialog")
      .getByRole("img", { name: "Vista previa del personaje" }),
  ).toBeVisible();
  await personAccessStep(page);
  await page
    .getByRole("button", { name: "Generar credenciales", exact: true })
    .click();
  await page.getByRole("button", { name: "Crear cuenta", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Entrega privada única" }),
  ).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Perfil", exact: true }).click();
  await expect(
    page.getByRole("combobox", { name: "Piel", exact: true }),
  ).toHaveValue("deep");
  await expect(
    page.getByRole("combobox", { name: "Cabello", exact: true }),
  ).toHaveValue("none");
  await expect(page.getByLabel("Bufanda", { exact: true })).toBeChecked();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.getByLabel("Apodo", { exact: true }).focus();
  await page.keyboard.type("Teclado");
  await page
    .getByRole("button", { name: "Guardar perfil", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("Operación confirmada");
});

test("an absent ambiguous creation can only be repeated explicitly with its original code", async ({
  page,
}) => {
  await enterAdmin(page);
  let writes = 0;
  await page.route("**/api/admin/participants", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    writes++;
    if (writes === 1) return route.abort("failed");
    return route.continue();
  });
  await createFiction(page, "Alta sin commit");
  await expect(
    page.getByRole("heading", { name: "Resultado desconocido", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Conciliar operación", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Alta aún no encontrada" }),
  ).toBeVisible();
  expect(writes).toBe(1);
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("button", { name: "Confirmar repetición del alta" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Entrega privada única" }),
  ).toBeVisible();
  expect(writes).toBe(2);
  await closePanel(page);
  await expect(
    page.getByRole("button", { name: /Alta sin commit · Sin apodo/ }),
  ).toHaveCount(1);
});

test("admin requires a session, retains a valid login on refresh, and can recover from rejected logout", async ({
  page,
}) => {
  await page.goto("/admin?view=people");
  await expect(
    page.getByRole("heading", {
      name: "Acceso de administración",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Participantes y cuentas", exact: true }),
  ).toHaveCount(0);
  expect((await page.request.get("/api/admin/participants")).status()).toBe(
    401,
  );
  await page.getByLabel("Código de acceso", { exact: true }).fill("ABCDEFGHJK");
  await page
    .getByLabel("Credencial", { exact: true })
    .fill("fictional-admin-secret-123");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Participantes y cuentas", exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Cerrar sesión", exact: true }),
  ).toBeVisible();
  await page.route("**/api/auth/logout", (route) =>
    route.fulfill({
      status: 403,
      contentType: "application/json",
      body: JSON.stringify({
        code: "CSRF_REJECTED",
        message: "Fixture origin mismatch",
        requestId: "fixture",
      }),
    }),
  );
  if (await page.getByRole("dialog").isVisible()) await closePanel(page);
  await page
    .getByRole("button", { name: "Cerrar sesión", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText(
    "Esta dirección no está autorizada para cambios",
  );
  expect((await page.request.get("/api/auth/session")).status()).toBe(200);
  await page
    .getByRole("button", { name: "Reconsultar sesión", exact: true })
    .click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Participantes y cuentas", exact: true }),
  ).toBeVisible();
  await page.unroute("**/api/auth/logout");
  const response = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/auth/logout") && r.request().method() === "POST",
  );
  if (await page.getByRole("dialog").isVisible()) await closePanel(page);
  await page
    .getByRole("button", { name: "Cerrar sesión", exact: true })
    .click();
  expect((await response).status()).toBe(204);
  await expect(
    page.getByRole("heading", {
      name: "Acceso de administración",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Participantes y cuentas", exact: true }),
  ).toHaveCount(0);
  await page.reload();
  await expect(
    page.getByRole("heading", {
      name: "Acceso de administración",
      exact: true,
    }),
  ).toBeVisible();
  expect((await page.request.get("/api/admin/participants")).status()).toBe(
    401,
  );
});

test("logout with a lost committed response reconciles the session without claiming failure", async ({
  page,
}) => {
  await page.goto("/admin?view=people");
  await page.getByLabel("Código de acceso", { exact: true }).fill("ABCDEFGHJK");
  await page
    .getByLabel("Credencial", { exact: true })
    .fill("fictional-admin-secret-123");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Participantes y cuentas", exact: true }),
  ).toBeVisible();
  await page.route("**/api/auth/logout", async (route) => {
    const response = await route.fetch();
    expect(response.status()).toBe(204);
    await route.abort("failed");
  });
  if (await page.getByRole("dialog").isVisible()) await closePanel(page);
  await page
    .getByRole("button", { name: "Cerrar sesión", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText(
    "No se pudo confirmar el cierre",
  );
  await page.unroute("**/api/auth/logout");
  await page
    .getByRole("button", { name: "Reconsultar sesión", exact: true })
    .click();
  await expect(
    page.getByRole("heading", {
      name: "Acceso de administración",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Participantes y cuentas", exact: true }),
  ).toHaveCount(0);
  expect((await page.request.get("/api/admin/participants")).status()).toBe(
    401,
  );
});

test("logout after the session was already revoked returns to login without a misleading failure", async ({
  page,
}) => {
  await page.goto("/admin?view=people");
  await page.getByLabel("Código de acceso", { exact: true }).fill("ABCDEFGHJK");
  await page
    .getByLabel("Credencial", { exact: true })
    .fill("fictional-admin-secret-123");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Participantes y cuentas", exact: true }),
  ).toBeVisible();
  expect(
    (
      await page.request.post("/api/auth/logout", {
        headers: { Origin: process.env.E2E_ORIGIN ?? "http://localhost:3100" },
      })
    ).status(),
  ).toBe(204);
  if (await page.getByRole("dialog").isVisible()) await closePanel(page);
  await page
    .getByRole("button", { name: "Cerrar sesión", exact: true })
    .click();
  await expect(
    page.getByRole("heading", {
      name: "Acceso de administración",
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Participantes y cuentas", exact: true }),
  ).toHaveCount(0);
});
