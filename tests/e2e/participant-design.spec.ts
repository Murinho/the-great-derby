import { expect, test } from "@playwright/test";
import { bettingSummaryFixture } from "../fixtures/betting-summary.js";
import { bracketBroadcast } from "../fixtures/tv-bracket.js";

for (const width of [320, 375, 390, 430, 1200]) {
  test(`four-person tournament matches the participant composition at ${width}px`, async ({
    page,
  }, info) => {
    const state = bracketBroadcast(4, true).currentCompetitionState;
    const final = state.tournament.rounds.at(-1)?.matches[0];
    if (final?.b.kind !== "participant") throw new Error("Missing final");
    final.status = "scheduled";
    final.result = null;
    state.edition.status = "in_progress";
    state.edition.year = 2031;
    state.edition.title = "Edición de ensayo";
    state.championships = {
      final: false,
      raceChampionId: null,
      raceRunnerUpId: null,
      coinChampionIds: [],
      doubleCrownIds: [],
    };
    const own = state.participants.find(
      (p) => final.b.kind === "participant" && p.id === final.b.participantId,
    );
    if (!own) throw new Error("Missing participant");
    const person = bettingSummaryFixture().person;
    person.identity = own;
    person.betHistory = [];
    person.stateVersion = state.stateVersion;
    person.sceneVersion = state.sceneVersion;
    await page.setViewportSize({ width, height: 850 });
    await page.route("**/api/auth/session", (r) =>
      r.fulfill({
        json: {
          kind: "account",
          accountId: 3,
          participantId: own.id,
          role: "player",
          expiresAt: "2099-12-18T00:00:00.000Z",
          permissions: ["account.read"],
        },
      }),
    );
    await page.route("**/api/editions", (r) =>
      r.fulfill({ json: [state.edition] }),
    );
    await page.route("**/api/editions/1/snapshot", (r) =>
      r.fulfill({ json: state }),
    );
    await page.route("**/api/editions/1/me", (r) =>
      r.fulfill({ json: person }),
    );
    await page.route("**/api/editions/1/events", (r) =>
      r.fulfill({ contentType: "text/event-stream", body: "" }),
    );
    await page.goto("/?edition=1");
    await expect(page.locator(".latest-winner")).toBeVisible();
    await expect(page.locator(".participant-masthead")).toContainText(
      "EDICIÓN 2031",
    );
    await expect(
      page.locator(".participant-tree-card[data-race-id]"),
    ).toHaveCount(3);
    await expect(page.locator(".participant-roster-count")).toHaveText("4");
    await expect(page.locator(".participant-roster-card.is-own")).toHaveCount(
      1,
    );
    await page.evaluate(() => document.fonts.ready);
    expect(
      await page
        .locator(".participant-masthead h1")
        .evaluate((el) => getComputedStyle(el).fontFamily),
    ).toContain("Playfair Display");
    expect(
      await page
        .locator(".participant-roster-name strong")
        .first()
        .evaluate((el) => getComputedStyle(el).fontFamily),
    ).toContain("Participant Inter");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    expect(
      await page.locator(".prediction-nav button").evaluateAll((items) =>
        items.every((el) => {
          const r = el.getBoundingClientRect();
          return r.width >= 44 && r.height >= 44;
        }),
      ),
    ).toBe(true);
    await page.screenshot({
      path: info.outputPath(`tournament-${width}.png`),
      fullPage: true,
    });
    await page.locator(".participant-bracket-intro").screenshot({
      path: info.outputPath(`tournament-intro-${width}.png`),
    });
    await page
      .locator(".participant-bracket-frame > .participant-corner-landscape")
      .screenshot({
        path: info.outputPath(`bracket-footer-${width}.png`),
      });
    await page.locator(".participant-bracket-legend").screenshot({
      path: info.outputPath(`tournament-legend-${width}.png`),
    });
    await page
      .getByRole("button", { name: "Mi recorrido", exact: true })
      .click();
    await expect(page.locator(".participant-tree-card:focus")).toContainText(
      own.displayName,
    );
    // Focus changes before smooth scrolling finishes. Let "Mi recorrido" settle
    // before Playwright scrolls the next shortcut into view for its click.
    await expect
      .poll(() =>
        page.locator(".participant-tree-card:focus").evaluate((el) => {
          const r = el.getBoundingClientRect();
          return Math.abs(r.top + r.height / 2 - (innerHeight - 100) / 2);
        }),
      )
      .toBeLessThanOrEqual(1);
    await page.getByRole("button", { name: "Ver final", exact: true }).click();
    await expect(page.locator(".participant-tree-final")).toBeFocused();
    await expect
      .poll(() =>
        page.locator(".participant-tree-final").evaluate((el) => {
          const r = el.getBoundingClientRect();
          return r.top >= 0 && r.bottom <= innerHeight - 70;
        }),
      )
      .toBe(true);
    await page.screenshot({ path: info.outputPath(`final-${width}.png`) });
    const roster = page.getByRole("region", {
      name: "Participantes",
      exact: true,
    });
    await roster.screenshot({
      path: info.outputPath(`participants-${width}.png`),
    });
  });
}

test("participant loading, empty and unavailable editions remain readable", async ({
  page,
}, info) => {
  const { state } = bettingSummaryFixture();
  let editions: (typeof state.edition)[] = [state.edition];
  let fail = false;
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.setViewportSize({ width: 320, height: 850 });
  await page.route("**/api/auth/session", (r) =>
    r.fulfill({
      json: {
        kind: "account",
        accountId: 3,
        participantId: 3,
        role: "player",
        expiresAt: "2099-12-18T00:00:00.000Z",
        permissions: ["account.read"],
      },
    }),
  );
  await page.route("**/api/editions", async (r) => {
    await gate;
    await r.fulfill({
      status: fail ? 503 : 200,
      json: fail
        ? {
            code: "UNAVAILABLE",
            message: "Fixture unavailable",
            requestId: "fixture",
          }
        : editions,
    });
  });
  await page.route("**/api/editions/1/snapshot", (r) =>
    r.fulfill({
      status: 503,
      json: {
        code: "UNAVAILABLE",
        message: "Fixture unavailable",
        requestId: "fixture",
      },
    }),
  );
  await page.route("**/api/editions/1/me", (r) =>
    r.fulfill({
      status: 503,
      json: {
        code: "UNAVAILABLE",
        message: "Fixture unavailable",
        requestId: "fixture",
      },
    }),
  );
  await page.goto("/");
  await expect(
    page.getByText("Cargando ediciones…", { exact: true }),
  ).toBeVisible();
  release();
  await expect(
    page.getByText("No se pudo consultar el torneo.", { exact: true }),
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath("tournament-error.png") });
  editions = [];
  await page.reload();
  await expect(
    page.getByText(/Aún no hay ediciones autorizadas/),
  ).toBeVisible();
  await page.getByRole("button", { name: "Pronosticar", exact: true }).click();
  await expect(
    page.getByText("Aún no hay ediciones autorizadas para esta cuenta.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByText("Cargando datos privados…")).toHaveCount(0);
  fail = true;
  await page.reload();
  await expect(
    page.getByText("No se pudieron consultar las ediciones."),
  ).toBeVisible();
});
