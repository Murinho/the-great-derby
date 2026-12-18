import { expect, test, type Page } from "@playwright/test";
import { DEFAULT_CHARACTER } from "../../packages/contracts/src/auth.js";
import { adminView, closePanel } from "./admin-helpers.js";
const origin = process.env.E2E_ORIGIN ?? "http://localhost:3100";
async function login(page: Page) {
  await page.goto("/admin?view=people");
  await page.getByLabel("Código de acceso", { exact: true }).fill("ABCDEFGHJK");
  await page
    .getByLabel("Credencial", { exact: true })
    .fill("fictional-admin-secret-123");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.locator("[data-page-title]")).toHaveText(
    "Participantes y cuentas",
  );
}
async function person(page: Page, name: string, code: string) {
  const response = await page.request.post("/api/admin/participants", {
    headers: { Origin: origin },
    data: {
      defaultDisplayName: name,
      defaultNickname: "Ensayo",
      defaultCharacter: DEFAULT_CHARACTER,
      accessCode: code,
      pin: "000042",
    },
  });
  expect(response.status()).toBe(201);
  return response.json();
}
async function edition(page: Page, year: number) {
  const response = await page.request.post("/api/admin/editions", {
    headers: { Origin: origin, "Idempotency-Key": crypto.randomUUID() },
    data: { year, title: `Ensayo visual ${year}` },
  });
  expect(response.status()).toBe(201);
  return (await response.json()).result.editionId as number;
}
// Background SSE/reconnect reads must remain failed until the actual retry click.
// Capture runs before React's onClick starts the request; the marker lives only
// in this test document and is discarded by navigation.
async function armReadRetry(page: Page, buttonName: string) {
  await page.evaluate((name) => {
    document.addEventListener(
      "click",
      (event) => {
        const button =
          event.target instanceof Element
            ? event.target.closest("button")
            : null;
        if (button?.textContent?.trim() === name)
          document.documentElement.setAttribute("data-e2e-read-retry", name);
      },
      { capture: true },
    );
  }, buttonName);
}
async function retryWasClicked(page: Page, buttonName: string) {
  return (
    (await page.locator("html").getAttribute("data-e2e-read-retry")) ===
    buttonName
  );
}
async function noOverflow(page: Page) {
  const layout = await page.evaluate(() => ({
    viewport: innerWidth,
    document: document.documentElement.scrollWidth,
    panels: Array.from(
      document.querySelectorAll<HTMLDialogElement>("dialog[open]"),
      (panel) => ({
        width: panel.clientWidth,
        content: panel.scrollWidth,
      }),
    ),
    overflowing: Array.from(document.querySelectorAll<HTMLElement>("body *"))
      .filter((element) => element.getBoundingClientRect().right > innerWidth)
      .map((element) => ({
        tag: element.tagName,
        class: element.getAttribute("class"),
        right: element.getBoundingClientRect().right,
      })),
  }));
  expect(layout.document, JSON.stringify(layout)).toBeLessThanOrEqual(
    layout.viewport,
  );
  for (const panel of layout.panels)
    expect(panel.content, JSON.stringify(layout)).toBeLessThanOrEqual(
      panel.width,
    );
}
test("directory search, keyboard focus, access availability, deep links and responsive focused forms", async ({
  page,
}, info) => {
  await login(page);
  const p = await person(
    page,
    "Participante de ensayo con un nombre largo para revisión visual",
    "STUVXYZABC",
  );
  await page.reload();
  await page
    .getByLabel("Buscar por nombre o apodo", { exact: true })
    .fill("nombre largo");
  await expect(page.locator(".people-table tbody tr")).toHaveCount(1);
  const edit = page.getByRole("button", {
    name: /Ver y editar Participante de ensayo con un nombre largo/,
  });
  await edit.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`person=${p.id}`));
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(edit).toBeFocused();
  await edit.click();
  await page.getByRole("button", { name: "Acceso", exact: true }).click();
  page.once("dialog", (d) => d.accept());
  await page
    .getByRole("button", { name: "Deshabilitar cuenta", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Habilitar cuenta", exact: true }),
  ).toBeVisible();
  page.once("dialog", (d) => d.accept());
  await page
    .getByRole("button", { name: "Habilitar cuenta", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Deshabilitar cuenta", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Perfil", exact: true }).click();
  await page.reload();
  await expect(page.getByLabel("Nombre", { exact: true })).toHaveValue(
    p.defaultDisplayName,
  );
  const name = page.getByLabel("Nombre", { exact: true });
  const uniform = page.getByRole("combobox", { name: "Uniforme", exact: true });
  expect((await uniform.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  expect(
    await page
      .getByLabel("Bufanda", { exact: true })
      .evaluate((e) => e.closest("label")?.getBoundingClientRect().height),
  ).toBeGreaterThanOrEqual(44);
  await name.focus();
  expect(
    await name.evaluate((e) => {
      const s = getComputedStyle(e);
      return { border: s.borderTopWidth, outline: s.outlineWidth };
    }),
  ).toEqual({ border: "1px", outline: "3px" });
  for (const width of [360, 390, 430, 1280, 1440]) {
    await page.setViewportSize({ width, height: width < 640 ? 844 : 900 });
    await noOverflow(page);
    await expect(name).toBeVisible();
    if (width === 390 || width === 1440)
      await page.screenshot({
        path: info.outputPath(`profile-${width}.png`),
        fullPage: false,
      });
  }
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  for (const width of [360, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    await noOverflow(page);
    await expect(name).toBeVisible();
  }
  await closePanel(page);
  await noOverflow(page);
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "";
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page
    .getByRole("button", {
      name: /Ver y editar Participante de ensayo con un nombre largo/,
    })
    .click();
  // Focus stays inside the native modal, including reverse tab from its first control.
  await page.getByRole("button", { name: "Cerrar panel", exact: true }).focus();
  await page.keyboard.press("Shift+Tab");
  expect(
    await page.evaluate(() => !!document.activeElement?.closest("dialog")),
  ).toBe(true);
  await closePanel(page);
  await page.screenshot({
    path: info.outputPath("directory-desktop.png"),
    fullPage: true,
  });
  await page
    .getByLabel("Buscar por nombre o apodo", { exact: true })
    .fill("nadie-con-este-nombre");
  await expect(
    page.getByText("No hay coincidencias. Prueba otro nombre o apodo.", {
      exact: true,
    }),
  ).toBeVisible();
});

test("loading and rejected reads offer recovery without exposing an empty editable profile", async ({
  page,
}, info) => {
  await login(page);
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/admin/participants", async (route) => {
    await gate;
    if (await retryWasClicked(page, "Reconsultar directorio"))
      await route.continue();
    else await route.abort("failed");
  });
  await page.reload();
  await expect(
    page.getByText("Cargando directorio…", { exact: true }),
  ).toBeVisible();
  release();
  await expect(page.getByRole("alert")).toHaveText(
    "No se pudo cargar el directorio.",
  );
  await armReadRetry(page, "Reconsultar directorio");
  // Deliberately run the background refresh that used to remove the retry button
  // after the mock was removed, reproducing the CI ordering without sleeps.
  const backgroundFailure = page.waitForEvent("requestfailed", {
    predicate: (request) =>
      new URL(request.url()).pathname === "/api/admin/participants",
  });
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await backgroundFailure;
  await expect(page.getByRole("alert")).toHaveText(
    "No se pudo cargar el directorio.",
  );
  await expect(page.locator(".people-table")).toHaveCount(0);
  await page
    .getByRole("button", { name: "Reconsultar directorio", exact: true })
    .click();
  await expect(page.locator(".people-table")).toBeVisible();
  await page.unroute("**/api/admin/participants");
  const id = await edition(page, 2050 + info.repeatEachIndex * 10);
  await page.route(`**/api/admin/editions/${id}/snapshot`, async (route) => {
    if (await retryWasClicked(page, "Reconsultar edición"))
      await route.continue();
    else await route.abort("failed");
  });
  await page.goto(`/admin?edition=${id}&view=data`);
  await expect(page.getByRole("alert")).toContainText(
    "No se pudo consultar la edición",
  );
  await expect(page.getByLabel("Título del torneo")).toHaveCount(0);
  await armReadRetry(page, "Reconsultar edición");
  await page
    .getByRole("button", { name: "Reconsultar edición", exact: true })
    .click();
  await expect(page.getByLabel("Título del torneo")).toBeEnabled();
  await page.unroute(`**/api/admin/editions/${id}/snapshot`);
  await expect(page.getByLabel("Año", { exact: true })).toHaveAttribute(
    "readonly",
    "",
  );
});

test("mobile roster cards, confirmed retirement, navigation and pre-draw state preserve scope", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  const p = await person(page, "Espectador de ensayo móvil", "TUVXYZABCD"),
    id = await edition(page, 2051);
  await page.goto(`/admin?edition=${id}&view=roster`);
  await page
    .getByRole("button", { name: "Añadir al roster", exact: true })
    .click();
  await page.getByLabel("Identidad del directorio").selectOption(String(p.id));
  await page.getByLabel("Puede correr", { exact: true }).uncheck();
  await page.getByLabel("Puede pronosticar", { exact: true }).uncheck();
  await page
    .getByRole("button", { name: "Confirmar inscripción", exact: true })
    .click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await expect(page.locator(".roster-table tbody tr")).toHaveCount(1);
  await page.screenshot({
    path: info.outputPath("roster-mobile.png"),
    fullPage: true,
  });
  await page
    .getByRole("button", { name: `Editar inscripción #${p.id}`, exact: true })
    .click();
  page.once("dialog", (d) => d.dismiss());
  await page
    .getByRole("button", { name: "Retirar inscripción", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toBeVisible();
  page.once("dialog", (d) => d.accept());
  await page
    .getByRole("button", { name: "Retirar inscripción", exact: true })
    .click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await expect(page.locator(".roster-table tbody tr")).toHaveCount(0);
  const people = await (
    await page.request.get("/api/admin/participants")
  ).json();
  expect(people.some((v: { id: number }) => v.id === p.id)).toBe(true);
  await adminView(page, "Sorteo e inicio");
  await expect(
    page.getByText("0 corredores inscritos", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Generar sorteo", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Iniciar edición", exact: true }),
  ).toBeDisabled();
  await page.screenshot({
    path: info.outputPath("pre-draw-mobile.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({
    path: info.outputPath("pre-draw-desktop.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await adminView(page, "Ediciones");
  await page
    .getByRole("article")
    .filter({ hasText: "Ensayo visual 2051" })
    .getByRole("button")
    .click();
  await expect(page.locator("[data-page-title]")).toHaveText("Resumen");
  await expect(page.locator(".admin-topbar")).toContainText(
    "Ensayo visual 2051",
  );
  await expect(
    page.getByRole("heading", { name: "Clasificación inicial", exact: true }),
  ).toHaveCount(0);
  await page.reload();
  await expect(page.locator("[data-page-title]")).toHaveText("Resumen");
  await noOverflow(page);
});
