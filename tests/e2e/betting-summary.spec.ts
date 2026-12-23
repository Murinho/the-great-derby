import { expect, type Page, test } from "@playwright/test";
import { bettingSummaryFixture } from "../fixtures/betting-summary.js";

async function fixture(page: Page) {
  const f = bettingSummaryFixture();
  const { state, person } = f;
  const other = structuredClone(state);
  other.editionId = other.edition.id = 2;
  other.edition.title = "Otra edición de ensayo";
  other.tournament.rounds = [];
  const otherPerson = { ...person, editionId: 2, betHistory: [] };
  let release: (() => void) | undefined;
  let privateGate = Promise.resolve();
  await page.addInitScript(() => {
    class FixtureSource extends EventTarget {
      constructor() {
        super();
        setTimeout(() => this.dispatchEvent(new Event("open")), 0);
        window.addEventListener("fixture-change", (event) => {
          this.dispatchEvent(
            new MessageEvent("state.changed", {
              data: (event as CustomEvent).detail,
            }),
          );
        });
      }
      close() {}
    }
    Object.defineProperty(window, "EventSource", { value: FixtureSource });
  });
  await page.route("**/api/auth/session", (route) =>
    route.fulfill({
      json: {
        kind: "account",
        accountId: 3,
        participantId: person.identity.id,
        role: "player",
        expiresAt: "2099-12-18T00:00:00.000Z",
        permissions: ["account.read"],
      },
    }),
  );
  await page.route("**/api/editions", (route) =>
    route.fulfill({ json: [state.edition, other.edition] }),
  );
  await page.route(/\/api\/editions\/[12]\/snapshot$/, (route) =>
    route.fulfill({
      json: route.request().url().includes("/2/") ? other : state,
    }),
  );
  await page.route(/\/api\/editions\/[12]\/me$/, async (route) => {
    await privateGate;
    await route.fulfill({
      json: route.request().url().includes("/2/") ? otherPerson : person,
    });
  });
  async function open() {
    await page.goto("/?edition=1");
    await page
      .getByRole("button", { name: "Pronosticar", exact: true })
      .click();
    await expect(page.getByText("Cargando datos privados…")).toHaveCount(0);
  }
  async function refresh(syncPrivate = true) {
    state.stateVersion = (BigInt(state.stateVersion) + 1n).toString();
    if (syncPrivate) person.stateVersion = state.stateVersion;
    await page.evaluate(
      (data) =>
        window.dispatchEvent(
          new CustomEvent("fixture-change", { detail: JSON.stringify(data) }),
        ),
      {
        editionId: 1,
        stateVersion: state.stateVersion,
        sceneVersion: state.sceneVersion,
      },
    );
  }
  return {
    ...f,
    open,
    refresh,
    holdPrivate: () => {
      privateGate = new Promise<void>((resolve) => {
        release = resolve;
      });
    },
    releasePrivate: () => release?.(),
  };
}

test("waiting card uses a static normal state and opens the existing betting form", async ({
  page,
}, info) => {
  const f = await fixture(page);
  f.match.status = "scheduled";
  f.match.result = null;
  f.person.betHistory = [];
  await page.setViewportSize({ width: 320, height: 900 });
  await f.open();
  const waiting = page.getByRole("region", { name: "Esperando carrera" });
  await expect(waiting).toContainText("Preparando la siguiente carrera");
  await expect(waiting).toContainText(
    "Las apuestas aparecerán aquí cuando se abran.",
  );
  await expect(waiting).toContainText("Se actualizará automáticamente");
  await expect(waiting.locator("button, [role=progressbar]")).toHaveCount(0);
  await page.screenshot({
    path: info.outputPath("waiting-320.png"),
    fullPage: true,
  });
  f.match.status = "presented";
  f.state.currentMatch = f.match;
  await f.refresh();
  await expect(waiting).toBeVisible();
  f.match.status = "betting_open";
  await f.refresh();
  await expect(waiting).toHaveCount(0);
  await expect(page.getByLabel("Cantidad (DC)", { exact: true })).toBeVisible();
});

test("shared summary renders authoritative finances, power, refund and no-bet variants without overflow", async ({
  page,
}, info) => {
  const f = await fixture(page);
  await page.setViewportSize({ width: 390, height: 900 });
  await f.open();
  const card = page.getByRole("article", {
    name: "Resumen de la carrera anterior",
  });
  const net = card.locator(".betting-net strong");
  await expect(net).toHaveText("+200 DC");
  await expect(card.locator(".betting-finances")).toHaveText(
    "Apostaste200 DCRecibiste400 DC",
  );
  await expect(card).toContainText("Incluye tus 200 DC apostados.");
  await expect(card).toContainText("Carrera 1 · Resultado confirmado");
  await expect(card).not.toContainText("407");
  await expect(card.locator(".power-badge")).toHaveCount(0);
  await page.screenshot({
    path: info.outputPath("won-390.png"),
    fullPage: true,
  });
  f.bet.powerFactor = 3;
  f.bet.payout = "800";
  await f.refresh();
  await expect(net).toHaveText("+600 DC");
  await expect(card.locator(".power-badge")).toHaveText("×3");
  await expect(card.locator(".betting-finances")).toContainText(
    "Recibiste800 DC",
  );
  f.bet.status = "lost";
  f.bet.selectedParticipantId = f.result.profileB.id;
  f.bet.payout = "0";
  await f.refresh();
  await expect(net).toHaveText("−200 DC");
  await expect(card.locator(".betting-outcome")).toHaveText("Sin acierto");
  await page.screenshot({
    path: info.outputPath("lost-390.png"),
    fullPage: true,
  });
  f.bet.status = "voided";
  f.bet.payout = f.bet.amount;
  await f.refresh();
  await expect(card.locator(".betting-outcome")).toHaveText("Reembolsada");
  await expect(net).toHaveCount(0);
  await expect(card).toContainText("Devuelto200 DC");
  f.person.betHistory = [];
  await f.refresh();
  await expect(card.locator(".betting-outcome")).toHaveText("Sin apuesta");
  await expect(card).toContainText("No tuviste apuesta en la carrera anterior");
  await expect(
    card.locator(".betting-finances, .power-badge, .betting-net"),
  ).toHaveCount(0);
  await expect(card).not.toContainText("DC");
  await page.screenshot({
    path: info.outputPath("no-bet-390.png"),
    fullPage: true,
  });

  f.person.betHistory = [f.bet];
  f.bet.status = "won";
  f.bet.amount = "200";
  f.bet.payout = "200";
  await f.refresh();
  await expect(net).toHaveText("0 DC");
  f.bet.amount = `1${"0".repeat(100)}`;
  f.bet.payout = `2${"0".repeat(100)}`;
  f.result.profileA.displayName = "NombreDeEnsayoSinEspacios".repeat(3);
  f.result.profileB.displayName = "OtroNombreDeEnsayoSinEspacios".repeat(2);
  await f.refresh();
  for (const outcome of ["won", "lost", "no-bet"] as const) {
    f.person.betHistory = outcome === "no-bet" ? [] : [f.bet];
    if (outcome !== "no-bet") {
      f.bet.status = outcome;
      f.bet.payout = outcome === "lost" ? "0" : `2${"0".repeat(100)}`;
    }
    await f.refresh();
    await expect(card.locator(".betting-outcome")).toHaveText(
      { won: "Acertaste", lost: "Sin acierto", "no-bet": "Sin apuesta" }[
        outcome
      ],
    );
    for (const width of [320, 360, 390, 430, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await card.screenshot({
        path: info.outputPath(`${outcome}-long-${width}.png`),
      });
    }
  }
  await page.setViewportSize({ width: 640, height: 900 });
  await page.evaluate(() => {
    document.documentElement.style.zoom = "2";
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: info.outputPath("large-text.png"),
    fullPage: true,
  });
});

for (const outcome of ["won", "lost", "voided", "no-bet"] as const) {
  test(`opening a new betting window clears the previous ${outcome} summary`, async ({
    page,
  }) => {
    const f = await fixture(page);
    if (outcome === "no-bet") f.person.betHistory = [];
    else {
      f.bet.status = outcome;
      f.bet.payout =
        outcome === "won" ? "400" : outcome === "lost" ? "0" : f.bet.amount;
    }
    await f.open();
    const card = page.getByRole("article", {
      name: "Resumen de la carrera anterior",
    });
    await expect(card).toHaveClass(
      `betting-summary betting-summary-${outcome}`,
    );
    await expect(page.locator(".betting-wait-strip")).toBeVisible();

    f.match.status = "locked";
    f.next.status = "betting_open";
    f.state.currentMatch = f.next;
    await f.refresh();

    const amount = page.getByLabel("Cantidad (DC)", { exact: true });
    const previous = page.locator(
      ".betting-summary, .betting-wait-strip, .betting-waiting",
    );
    await expect(amount).toBeVisible();
    await expect(previous).toHaveCount(0);
    await page.getByRole("button", { name: "Mi saldo", exact: true }).click();
    await page
      .getByRole("button", { name: "Pronosticar", exact: true })
      .click();
    await expect(amount).toBeVisible();
    await expect(previous).toHaveCount(0);
    await page.reload();
    await page
      .getByRole("button", { name: "Pronosticar", exact: true })
      .click();
    await expect(amount).toBeVisible();
    await expect(previous).toHaveCount(0);
  });
}

test("SSE preparation, opening, closing, replacement, reload, rollback and tournament completion", async ({
  page,
}) => {
  const f = await fixture(page);
  await f.open();
  const card = page.locator(".betting-summary");
  await expect(card).toContainText("Carrera 1");
  f.next.status = "presented";
  f.state.currentMatch = f.next;
  await f.refresh();
  await expect(card).toContainText("Carrera 1");
  await page.reload();
  await page.getByRole("button", { name: "Pronosticar", exact: true }).click();
  await expect(card).toContainText("Carrera 1");
  for (const status of ["betting_open", "betting_closed", "repeat"] as const) {
    f.next.status = status;
    await f.refresh();
    await expect(card).toHaveCount(0);
    await expect(page.locator(".betting-wait-strip")).toHaveCount(0);
    if (status === "betting_open")
      await expect(
        page.getByLabel("Cantidad (DC)", { exact: true }),
      ).toBeVisible();
    else
      await expect(
        page.getByText(/No registraste un pronóstico para esta carrera/),
      ).toBeVisible();
  }
  f.match.status = "locked";
  f.next.status = "settled";
  f.next.result = { ...f.result, revisionId: 20 };
  f.state.currentMatch = null;
  await f.refresh();
  await expect(card).toContainText("Carrera 2");
  await expect(card.locator(".betting-outcome")).toHaveText("Sin apuesta");
  await expect(page.locator(".betting-wait-strip")).toHaveCount(0);
  await page.getByRole("button", { name: "Mi saldo", exact: true }).click();
  await page.getByRole("button", { name: "Pronosticar", exact: true }).click();
  await expect(card).toContainText("Carrera 2");
  f.next.status = "provisional";
  f.next.result = null;
  f.state.currentMatch = f.next;
  await f.refresh();
  await expect(card).toHaveCount(0);
  f.next.status = "settled";
  f.next.result = {
    ...f.result,
    revisionId: 22,
    winnerId: f.result.profileB.id,
  };
  f.state.currentMatch = null;
  await f.refresh();
  await expect(card).toContainText(f.result.profileB.displayName);
  f.state.edition.status = "completed";
  f.next.status = "locked";
  await f.refresh();
  await expect(card).toContainText("El torneo ha terminado.");
  await expect(page.locator(".betting-wait-strip")).toHaveText(
    "El torneo ha terminado",
  );
  await expect(page.locator(".betting-space")).not.toContainText(
    /Se actualizará|Puedes participar|Esperando la siguiente/,
  );
});

test("partial reads and edition changes never become false results or no-bet states", async ({
  page,
}) => {
  const f = await fixture(page);
  f.bet.status = "confirmed";
  f.bet.payout = null;
  f.bet.revisionId = null;
  await f.open();
  const card = page.locator(".betting-summary");
  await expect(
    page.getByText("Actualizando pronóstico…", { exact: true }),
  ).toBeVisible();
  await expect(card).toHaveCount(0);
  f.bet.status = "won";
  f.bet.payout = "400";
  f.bet.revisionId = f.result.revisionId;
  await f.refresh(false);
  await expect(card).toHaveCount(0);
  await expect(
    page.getByText("Actualizando pronóstico…", { exact: true }),
  ).toBeVisible();
  await f.refresh();
  await expect(card).toBeVisible();
  f.holdPrivate();
  await page
    .getByRole("combobox", { name: "Edición", exact: true })
    .selectOption("2");
  await page.getByRole("button", { name: "Pronosticar", exact: true }).click();
  await expect(page.getByText("Cargando datos privados…")).toBeVisible();
  await expect(card).toHaveCount(0);
  f.releasePrivate();
  await expect(
    page.getByRole("region", { name: "Esperando carrera" }),
  ).toBeVisible();
  await expect(card).toHaveCount(0);
});

test("split snapshot refresh preserves the existing betting draft", async ({
  page,
}) => {
  const f = await fixture(page);
  f.match.status = "betting_open";
  f.match.result = null;
  f.state.currentMatch = f.match;
  f.person.betHistory = [];
  await f.open();
  const amount = page.getByLabel("Cantidad (DC)", { exact: true });
  await amount.fill("123");
  await f.refresh(false);
  await expect(
    page.getByText("Actualizando pronóstico…", { exact: true }),
  ).toBeVisible();
  await expect(amount).toBeHidden();
  await f.refresh();
  await expect(amount).toBeVisible();
  await expect(amount).toHaveValue("123");
});

test("official void, rescheduling and later forfeit retain a neutral refund", async ({
  page,
}) => {
  const f = await fixture(page);
  f.match.status = "locked";
  f.next.status = "voided_pending_resolution";
  f.state.currentMatch = f.next;
  f.person.betHistory.push({
    ...f.bet,
    id: 92,
    matchId: f.next.id,
    status: "voided",
    payout: f.bet.amount,
    revisionId: 19,
  });
  await f.open();
  const card = page.locator(".betting-summary");
  await expect(card).toHaveCount(0);
  await expect(page.locator(".prediction-card .outcome-badge")).toHaveText(
    "Anulado · Reembolsado",
  );
  f.next.status = "repeat";
  await f.refresh();
  await expect(card).toHaveCount(0);
  await expect(page.locator(".prediction-card .outcome-badge")).toHaveText(
    "Reembolsado",
  );
  f.next.status = "settled";
  f.next.result = {
    ...f.result,
    kind: "forfeit",
    revisionId: 21,
    ratingAAfter: null,
    ratingBAfter: null,
  };
  f.state.currentMatch = null;
  await f.refresh();
  await expect(card).toContainText("Carrera 2");
  await expect(card.locator(".betting-outcome")).toHaveText("Reembolsada");
  await expect(card).toContainText("Devuelto200 DC");
  await expect(card).not.toContainText(/Sin acierto|Pérdida neta|Sin apuesta/);
  f.state.edition.status = "completed";
  await f.refresh();
  await expect(page.locator(".betting-wait-strip")).toHaveText(
    "El torneo ha terminado",
  );
});
