import { expect, test } from "@playwright/test";

for (const [path, title] of [
  ["/", "Acceso de participantes"],
  ["/admin", "Acceso de administración"],
  ["/tv", "Acceso familiar a TV"],
])
  test(`shell ${path}`, async ({ page }) => {
    await page.goto(path ?? "/");
    await expect(
      page.getByRole("heading", { name: title, exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole("heading", { name: title, exact: true }),
    ).toBeVisible();
    await page
      .getByRole("link", { name: "Participantes", exact: true })
      .click();
    await expect(page).toHaveURL("/");
  });
