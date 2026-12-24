import { expect, test } from "@playwright/test";

const origin = process.env.E2E_ORIGIN ?? "http://localhost:3100";
test("desktop control, delegated consent and mobile exact review, receipt and private balance", async ({
  page,
  browser,
}, info) => {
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
      year: 2054,
      title: "Navidad · Ensayo M04",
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
  ];
  for (const [i, code] of [
    "ABCDEFABCD",
    "ABCDEFABCE",
    "ABCDEFABCF",
    "ABCDEFABCG",
  ].entries()) {
    const p = await post("/api/admin/participants", {
      defaultDisplayName: names[i],
      defaultNickname: "Ensayo",

      accessCode: code,
      pin: "000042",
    });
    people.push(p);
    await post(`/api/admin/editions/${edition}/participants`, {
      expectedStateVersion: await version(),
      participantId: p.id,
      canRace: i < 2,
      canBet: true,
      initialRating: i < 2 ? "1500.000000000000" : null,
      ratingSource: i < 2 ? "new_default" : null,
      ratingSourceEditionId: null,
    });
  }
  for (const path of ["bracket/generate", "bracket/confirm", "start"])
    await post(`/api/admin/editions/${edition}/${path}`, {
      expectedStateVersion: await version(),
    });
  await page.goto(`/admin?view=race&edition=${edition}`);
  await expect(
    page.getByRole("button", { name: "Presentar", exact: true }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "Presentar", exact: true }).click();
  await page
    .getByRole("button", { name: "Abrir apuestas", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Cerrar apuestas", exact: true }),
  ).toBeEnabled();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({
    path: info.outputPath("m04-control-desktop.png"),
    fullPage: true,
  });
  await page
    .getByRole("button", { name: "Registrar pronóstico", exact: true })
    .click();
  await page
    .getByLabel("Buscar participante", { exact: true })
    .fill("delegación");
  await page
    .getByRole("button", {
      name: "Participante por delegación · Ensayo",
      exact: true,
    })
    .click();
  await page.getByRole("dialog").locator("button.rider-card").last().click();
  await page.getByLabel("Cantidad ($)", { exact: true }).fill("100");
  await page.getByRole("button", { name: "×2", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Revisar pronóstico", exact: true }),
  ).toBeDisabled();
  await page.getByRole("checkbox").check();
  await page
    .getByRole("button", { name: "Revisar pronóstico", exact: true })
    .click();
  await page.screenshot({
    path: info.outputPath("m04-delegated-review.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page
      .getByRole("dialog")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
  await page.screenshot({
    path: info.outputPath("m04-admin-mobile-review.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  const delegatedRequest = page.waitForRequest(
    (request) =>
      request.method() === "POST" && request.url().endsWith("/delegated-bets"),
  );
  await page
    .getByRole("button", { name: "Confirmar pronóstico", exact: true })
    .click();
  expect((await delegatedRequest).postDataJSON()).toMatchObject({
    amount: "100",
    powerFactor: 2,
    ownerId: people[3]?.id,
    delegatedConsent: true,
  });
  await expect(
    page.getByRole("heading", { name: "Pronóstico confirmado", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".confirmed-prediction")).toHaveCount(1);
  await expect(page.locator(".confirmed-prediction-stake dd")).toHaveText(
    "$100",
  );
  await expect(
    page.locator(".confirmed-prediction .power-badge"),
  ).toContainText("Poder ×2");
  await expect(page.locator(".confirmed-prediction-return dd")).toHaveText(
    "$300",
  );
  await page
    .locator(".confirmed-prediction")
    .screenshot({ path: info.outputPath("confirmed-delegated-desktop.png") });
  await page.setViewportSize({ width: 320, height: 844 });
  await page
    .locator(".confirmed-prediction")
    .screenshot({ path: info.outputPath("confirmed-delegated-mobile.png") });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("button", { name: "Cerrar panel", exact: true }).click();
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    viewport: { width: 390, height: 844 },
  });
  const mobile = await context.newPage();
  try {
    await mobile.goto(`${origin}/?edition=${edition}`);
    await mobile
      .getByLabel("Código de acceso", { exact: true })
      .fill("ABCDEFABCF");
    await mobile.getByLabel("PIN", { exact: true }).fill("000042");
    await mobile.getByRole("button", { name: "Entrar", exact: true }).click();
    await mobile
      .getByRole("button", { name: "Pronosticar", exact: true })
      .click();
    await expect(mobile.locator(".rider-card").first()).toBeEnabled();
    await mobile.locator(".rider-card").first().click();
    await mobile.getByLabel("Cantidad ($)", { exact: true }).fill("100");
    await expect(
      mobile.getByLabel("Cantidad ($)", { exact: true }),
    ).toHaveValue("100");
    await mobile.getByRole("button", { name: "×3", exact: true }).click();
    await expect(mobile.locator(".rider-card").first()).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await mobile.getByLabel("Cantidad ($)", { exact: true }).focus();
    await expect(
      mobile.getByLabel("Cantidad ($)", { exact: true }),
    ).toBeFocused();
    await expect(mobile.locator(".participant-masthead")).toContainText(
      "EDICIÓN 2054",
    );
    await expect(
      mobile.getByRole("navigation", { name: "Superficies" }),
    ).toHaveCount(0);
    await mobile.screenshot({
      path: info.outputPath("m04-mobile-selection.png"),
      fullPage: true,
    });
    await mobile
      .getByRole("button", { name: "Revisar pronóstico", exact: true })
      .click();
    await mobile.screenshot({
      path: info.outputPath("m04-mobile-review.png"),
      fullPage: true,
    });
    await mobile.route("**/api/editions/*/matches/*/bets", async (route) => {
      await route.fetch();
      await route.abort("failed");
    });
    const betRequest = mobile.waitForRequest(
      (request) =>
        request.method() === "POST" && request.url().endsWith("/bets"),
    );
    await mobile
      .getByRole("button", { name: "Confirmar pronóstico", exact: true })
      .click();
    expect((await betRequest).postDataJSON()).toMatchObject({
      amount: "100",
      powerFactor: 3,
    });
    await expect(mobile.getByText(/Resultado desconocido/)).toBeVisible();
    await expect(
      mobile.getByRole("heading", {
        name: "Pronóstico confirmado",
        exact: true,
      }),
    ).toHaveCount(0);
    await mobile
      .getByRole("button", { name: "Consultar comprobante", exact: true })
      .click();
    await expect(
      mobile.getByRole("heading", {
        name: "Pronóstico confirmado",
        exact: true,
      }),
    ).toBeVisible();
    await expect(mobile.locator(".confirmed-prediction")).toHaveCount(1);
    await expect(
      mobile.locator(".confirmed-prediction .power-badge"),
    ).toContainText("Poder ×3");
    await expect(mobile.locator(".confirmed-prediction-return dd")).toHaveText(
      "$400",
    );
    await mobile
      .locator(".confirmed-prediction")
      .screenshot({ path: info.outputPath("confirmed-own-mobile.png") });
    // A newer private read cannot establish an outcome against an older public
    // lifecycle. Reconciliation must replace the submitted confirmation first.
    const newerPrivate = await (
      await mobile.request.get(`/api/editions/${edition}/me`)
    ).json();
    newerPrivate.stateVersion = (
      BigInt(newerPrivate.stateVersion) + 1n
    ).toString();
    newerPrivate.betHistory[0].status = "voided";
    newerPrivate.betHistory[0].payout = newerPrivate.betHistory[0].amount;
    await mobile.route(`**/api/editions/${edition}/me`, (route) =>
      route.fulfill({ json: newerPrivate }),
    );
    await mobile.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(mobile.locator(".confirmed-prediction")).toHaveCount(0);
    await expect(
      mobile.getByText("Actualizando pronóstico…", { exact: true }),
    ).toBeVisible();
    await expect(
      mobile.locator(".prediction-card:visible, .betting-summary:visible"),
    ).toHaveCount(0);
    await mobile.unroute(`**/api/editions/${edition}/me`);
    await mobile.reload();
    await mobile
      .getByRole("button", { name: "Pronosticar", exact: true })
      .click();
    await expect(mobile.locator(".confirmed-prediction h2")).toHaveText(
      "Ya tienes un pronóstico",
    );
    await mobile.getByRole("button", { name: "Mi saldo", exact: true }).click();
    await expect(mobile.locator(".wallet-card")).toContainText("$900");
    await expect(mobile.locator(".wallet-card")).toContainText("$100");
    await mobile.screenshot({
      path: info.outputPath("m04-mobile-wallet.png"),
      fullPage: true,
    });
    for (const width of [360, 390, 430]) {
      await mobile.setViewportSize({ width, height: 844 });
      expect(
        await mobile.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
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
      path: info.outputPath("m04-mobile-zoom.png"),
      fullPage: true,
    });
    await mobile.evaluate(() => {
      document.documentElement.style.zoom = "1";
    });
    await page
      .getByRole("button", { name: "Registrar pronóstico", exact: true })
      .click();
    await page
      .getByLabel("Buscar participante", { exact: true })
      .fill("Jinete de prueba B");
    await page
      .getByRole("button", { name: "Jinete de prueba B · Ensayo", exact: true })
      .click();
    await page
      .getByRole("dialog")
      .locator("button.rider-card:not([disabled])")
      .click();
    await page.getByLabel("Cantidad ($)", { exact: true }).fill("100");
    await page.getByRole("checkbox").check();
    await page
      .getByRole("button", { name: "Revisar pronóstico", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Confirmar pronóstico", exact: true })
      .click();
    await expect(page.locator(".confirmed-prediction h2")).toHaveText(
      "Pronóstico confirmado",
    );
    await expect(
      page.locator(".confirmed-prediction .power-badge"),
    ).toHaveCount(0);
    await expect(page.locator(".confirmed-prediction-player")).toHaveText(
      "Jinete de prueba B",
    );
    await expect(page.locator(".confirmed-prediction-return dd")).toHaveText(
      "$200",
    );
    await page
      .getByRole("button", { name: "Cerrar panel", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Registrar pronóstico", exact: true })
      .click();
    await page
      .getByLabel("Buscar participante", { exact: true })
      .fill("Jinete de prueba A");
    await page
      .getByRole("button", {
        name: "Jinete de prueba A con nombre largo · Ensayo",
        exact: true,
      })
      .click();
    await page
      .getByRole("dialog")
      .locator("button.rider-card:not([disabled])")
      .first()
      .click();
    await page.getByLabel("Cantidad ($)", { exact: true }).fill("100");
    await page.getByRole("checkbox").check();
    await page
      .getByRole("button", { name: "Revisar pronóstico", exact: true })
      .click();
    const current = (
      await (
        await page.request.get(`/api/admin/editions/${edition}/snapshot`)
      ).json()
    ).publicState.currentMatch.id;
    await post(
      `/api/admin/editions/${edition}/matches/${current}/close-betting`,
      { expectedState: "betting_open" },
    );
    await expect(
      page.getByRole("button", { name: "Confirmar pronóstico", exact: true }),
    ).toBeDisabled();
    await expect(page.getByText(/Las apuestas están cerradas/)).toBeVisible();
    await page
      .getByRole("button", { name: "Cerrar panel", exact: true })
      .click();
    await expect(
      page.getByText("Apuestas cerradas", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Abrir apuestas", exact: true }),
    ).toHaveCount(0);
  } finally {
    await context.close();
  }
});
