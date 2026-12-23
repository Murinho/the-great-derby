import { expect, test } from "@playwright/test";

for (const mode of ["player", "admin", "family"] as const) {
  test(`${mode} offers a session check only when sign-in is uncertain`, async ({
    page,
  }) => {
    let sessionUnavailable = true;
    let authenticated = false;
    let loginRequests = 0;
    let outcome: number | "network" | "lost" = 401;
    const path = mode === "player" ? "/" : mode === "admin" ? "/admin" : "/tv";
    const session =
      mode === "family"
        ? {
            kind: "family_viewer",
            editionId: 1,
            expiresAt: "2099-12-18T00:00:00.000Z",
            permissions: ["edition.read"],
          }
        : {
            kind: "account",
            accountId: 3,
            participantId: 3,
            role: mode === "admin" ? "admin" : "player",
            expiresAt: "2099-12-18T00:00:00.000Z",
            permissions: ["account.read"],
          };
    await page.route("**/api/**", async (route) => {
      const apiPath = new URL(route.request().url()).pathname;
      if (apiPath === "/api/auth/session") {
        if (sessionUnavailable) return route.abort("failed");
        return route.fulfill(
          authenticated
            ? { json: session }
            : { status: 401, json: { code: "UNAUTHORIZED" } },
        );
      }
      if (
        apiPath === "/api/auth/login" ||
        apiPath === "/api/auth/family-login"
      ) {
        loginRequests++;
        if (outcome === "lost") authenticated = true;
        if (typeof outcome === "string") return route.abort("failed");
        return route.fulfill({
          status: outcome,
          json: {
            code:
              outcome === 429
                ? "RATE_LIMITED"
                : outcome === 403
                  ? "CSRF_REJECTED"
                  : "UNAUTHORIZED",
            message: "Fictional authentication response",
            requestId: "fixture",
          },
        });
      }
      return route.fulfill({ status: 404, json: {} });
    });
    const check = page.getByRole("button", {
      name: "Reconsultar sesión",
      exact: true,
    });
    const retry = page.getByRole("button", {
      name: "Reconsultar",
      exact: true,
    });
    const submit = page.getByRole("button", { name: "Entrar", exact: true });
    async function fillCredentials() {
      await page
        .getByLabel(mode === "family" ? "Edición" : "Código de acceso", {
          exact: true,
        })
        .fill(mode === "family" ? "1" : "ABCDEFGHJK");
      await page
        .getByLabel(mode === "player" ? "PIN" : "Credencial", { exact: true })
        .fill("123456");
    }
    await page.goto(path);
    await expect(page.getByRole("alert")).toHaveText(
      "No se pudo consultar tu sesión.",
    );
    sessionUnavailable = false;
    await retry.click();
    await expect(submit).toBeVisible();
    await expect(check).toHaveCount(0);
    await fillCredentials();

    for (const status of [401, 429, 403]) {
      outcome = status;
      await submit.click();
      await expect(page.getByRole("alert")).toHaveText(
        status === 401
          ? /Acceso rechazado/
          : status === 429
            ? /Demasiados intentos/
            : /Esta dirección no está autorizada/,
      );
      await expect(check).toHaveCount(0);
    }

    for (const failure of [503, "network"] as const) {
      outcome = failure;
      await submit.click();
      await expect(page.getByRole("alert")).toContainText(
        "Resultado desconocido",
      );
      await expect(check).toBeVisible();
      const attempts = loginRequests;
      if (failure === 503) {
        sessionUnavailable = true;
        await check.click();
        await expect(page.getByRole("alert")).toHaveText(
          "No se pudo consultar tu sesión.",
        );
        sessionUnavailable = false;
        await retry.click();
      } else {
        await check.click();
      }
      await expect(submit).toBeVisible();
      await expect(page.getByRole("alert")).toHaveCount(0);
      await expect(check).toHaveCount(0);
      expect(loginRequests).toBe(attempts);
      await fillCredentials();
    }

    // The server accepted sign-in, but its response never reached the browser.
    outcome = "lost";
    await submit.click();
    await expect(check).toBeVisible();
    const attempts = loginRequests;
    await check.click();
    if (mode === "family")
      await expect(page.locator(".tv-access")).toBeVisible();
    else
      await expect(
        page.getByRole("button", { name: "Cerrar sesión" }),
      ).toBeVisible();
    await expect(submit).toHaveCount(0);
    await expect(check).toHaveCount(0);
    expect(loginRequests).toBe(attempts);
  });
}
