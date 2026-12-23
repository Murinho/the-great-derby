import { expect, type Page } from "@playwright/test";
export async function adminView(page: Page, name: string) {
  const panel = page.getByRole("dialog");
  if (await panel.isVisible())
    await panel
      .getByRole("button", { name: "Cerrar panel", exact: true })
      .click();
  if (
    await page.getByRole("button", { name: "☰ Menú", exact: true }).isVisible()
  ) {
    await page.getByRole("button", { name: "☰ Menú", exact: true }).click();
    await page
      .getByRole("navigation", { name: "Navegación móvil", exact: true })
      .getByRole("button", { name, exact: true })
      .click();
  } else
    await page
      .getByRole("navigation", { name: "Administración", exact: true })
      .getByRole("button", { name, exact: true })
      .click();
  await expect(page.locator("[data-page-title]")).toHaveText(name);
}
export async function beginPerson(page: Page, name: string) {
  await page
    .getByRole("button", { name: "Nuevo participante", exact: true })
    .click();
  await page.getByLabel("Nombre", { exact: true }).fill(name);
  await page.getByRole("button", { name: "Continuar", exact: true }).click();
}
export async function personAccessStep(page: Page) {
  await expect(
    page.getByRole("button", { name: "Generar credenciales", exact: true }),
  ).toBeVisible();
}
export async function closePanel(page: Page) {
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Cerrar panel", exact: true })
    .click();
}
