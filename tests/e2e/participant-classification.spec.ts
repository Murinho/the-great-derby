import { expect, test, type Page } from "@playwright/test";
import { ParticipantSnapshot } from "../../packages/contracts/src/tournament.js";
import { visualBroadcast } from "../fixtures/broadcast.js";

async function openTable(page: Page) {
  const state = visualBroadcast("leaderboard").currentCompetitionState;
  state.edition.status = "in_progress";
  state.championships.final = false;
  state.participants = state.participants.slice(0, 4);
  state.leaderboard = state.leaderboard.slice(0, 4);
  state.ranking = state.ranking.slice(0, 4);
  for (const [i, p] of state.participants.entries()) {
    p.displayName = `Ensayo ${String.fromCharCode(65 + i)}`;
    const entry = state.leaderboard.find((r) => r.participantId === p.id);
    if (entry) entry.displayName = p.displayName;
  }
  const own = state.participants[1];
  const row = state.leaderboard[1];
  if (!own || !row) throw new Error("Missing table fixture");
  row.statistics = {
    won: 1,
    lost: 1,
    accuracy: "50.00",
    currentStreak: 1,
    maxStreak: 1,
    netProfit: "250",
    settledStake: "1000",
    roi: "25.00",
    largestRise: 2,
    largestRecovery: 3,
  };
  row.delta = -1;
  const first = state.leaderboard[0];
  if (first) first.delta = 3;
  // A duplicate name must not highlight the wrong participant or break ties.
  const tied = state.leaderboard[2];
  if (tied) tied.displayName = own.displayName;
  let unavailable = false;
  await page.addInitScript(() => {
    class TestSource extends EventTarget {
      constructor() {
        super();
        setTimeout(() => this.dispatchEvent(new Event("open")), 0);
        window.addEventListener("fixture-heartbeat", (event) =>
          this.dispatchEvent(
            new MessageEvent("heartbeat", {
              data: (event as CustomEvent).detail,
            }),
          ),
        );
      }
      close() {}
    }
    Object.defineProperty(window, "EventSource", { value: TestSource });
  });
  await page.route("**/api/auth/session", (r) =>
    r.fulfill({
      json: {
        kind: "account",
        accountId: 1,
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
    r.fulfill(
      unavailable
        ? {
            status: 503,
            json: {
              code: "UNAVAILABLE",
              message: "Fixture unavailable",
              requestId: "fixture",
            },
          }
        : { json: state },
    ),
  );
  await page.route("**/api/editions/1/me", (r) =>
    r.fulfill({
      json: ParticipantSnapshot.parse({
        editionId: 1,
        stateVersion: state.stateVersion,
        sceneVersion: state.sceneVersion,
        serverTime: state.serverTime,
        identity: own,
        wallet: { available: "700", committed: "400", wealth: "1100" },
        powers: [],
        currentBet: null,
        betHistory: [],
        walletTransactions: [],
        personalStatistics: { ...row.statistics, confirmed: 0 },
      }),
    }),
  );
  await page.goto("/?edition=1");
  await page
    .getByRole("button", { name: "Clasificación", exact: true })
    .click();
  await expect(page.locator(".participant-leaderboard")).toBeVisible();
  return {
    state,
    own,
    row,
    fail: () => {
      unavailable = true;
    },
    update: async () => {
      state.stateVersion = (BigInt(state.stateVersion) + 1n).toString();
      await page.evaluate(
        (s) =>
          window.dispatchEvent(
            new CustomEvent("fixture-heartbeat", {
              detail: JSON.stringify(s),
            }),
          ),
        {
          editionId: 1,
          stateVersion: state.stateVersion,
          sceneVersion: state.sceneVersion,
          serverTime: state.serverTime,
        },
      );
    },
  };
}

async function checkLayout(page: Page) {
  expect(
    await page
      .locator(".leaderboard-rows td:nth-child(4)")
      .evaluateAll((els) =>
        els.every((el) =>
          ["none", "normal", '""'].includes(
            getComputedStyle(el, "::before").content,
          ),
        ),
      ),
  ).toBe(true);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(
    await page
      .locator(
        ".participant-statistic, .participant-statistic dd, .leaderboard-rows td",
      )
      .evaluateAll((els) =>
        els.every((el) => el.scrollWidth <= el.clientWidth + 1),
      ),
  ).toBe(true);
  expect(
    await page.locator(".leaderboard-rows tr").evaluateAll((rows) =>
      rows.every((row) => {
        const cells = [...row.children].map((cell) =>
          cell.getBoundingClientRect(),
        );
        return cells.every(
          (cell, i) => !i || cell.left >= (cells[i - 1]?.right ?? 0) - 1,
        );
      }),
    ),
  ).toBe(true);
}

for (const width of [320, 375, 390, 430]) {
  test(`Tabla design and live authoritative values at ${width}px`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 900 });
    const { state, own, row, update, fail } = await openTable(page);
    await expect(
      page.getByRole("heading", {
        name: "Gran Derby Navideño",
        level: 1,
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Clasificación", exact: true }),
    ).toHaveCount(0);
    await expect(page.getByText("Ver detalles de mis pronósticos")).toHaveCount(
      0,
    );
    await expect(
      page.locator(".participant-classification details"),
    ).toHaveCount(0);
    await expect(page.locator(".own-position")).toHaveText(
      `Tu posición: 2 · ${own.displayName}`,
    );
    await expect(page.locator(".participant-rank")).toHaveText([
      "1",
      "2",
      "2",
      "4",
    ]);
    await expect(page.locator(".own-row")).toHaveCount(1);
    await expect(page.locator(".own-row .exact-coins")).toHaveText("1,100");
    await expect(page.locator(".participant-statistic dt")).toHaveText([
      "Aciertos",
      "Beneficio neto",
      "Racha actual / máxima",
      "Retorno de Inversión",
      "Importe válido liquidado",
      "Mayor ascenso / remontada",
    ]);
    await expect(page.locator(".participant-statistic dd")).toHaveText([
      "1/2 · 50.00%",
      "+250 DC",
      "1 / 1",
      "25.00%",
      "1,000 DC",
      "2 / 3 puestos",
    ]);
    for (const tile of await page.locator(".participant-statistic").all())
      await expect(tile).toBeVisible();
    await expect(page.locator(".participant-ranking-status")).toContainText(
      "Provisional",
    );
    await expect(page.locator(".champions")).toHaveCount(0);
    await expect(page.locator(".participant-rank-change").first()).toHaveText(
      "+3 ▲",
    );
    await expect(page.locator(".own-row .participant-rank-change")).toHaveText(
      "-1 ▼",
    );
    await page.evaluate(() => document.fonts.ready);
    await checkLayout(page);
    await page.screenshot({
      path: info.outputPath(`tabla-${width}.png`),
      fullPage: true,
    });
    // Keyboard access and the original fixed navigation are retained.
    const selected = page.getByRole("button", {
      name: "Clasificación",
      exact: true,
    });
    await expect(selected).toHaveAttribute("aria-current", "page");
    await selected.focus();
    await expect(selected).toBeFocused();
    await page.evaluate(() =>
      window.scrollTo(0, document.documentElement.scrollHeight),
    );
    expect(
      await page
        .locator(".participant-statistics > small")
        .evaluate(
          (el) =>
            el.getBoundingClientRect().bottom <=
            (document.querySelector(".prediction-nav")?.getBoundingClientRect()
              .top ?? 0),
        ),
    ).toBe(true);
    await page.screenshot({
      path: info.outputPath(`tabla-bottom-${width}.png`),
    });
    // The next SSE version replaces values, without alternative client calculations.
    row.rank = 7;
    row.wealth = `1${"0".repeat(80)}`;
    row.displayName = "N".repeat(80);
    row.statistics.netProfit = `-${"9".repeat(70)}`;
    row.statistics.roi = "-99.99";
    await update();
    await expect(page.locator(".own-position")).toHaveText(
      `Tu posición: 7 · ${row.displayName}`,
    );
    await expect(page.locator(".own-row .exact-coins")).toHaveText(
      BigInt(row.wealth).toLocaleString("es-MX"),
    );
    await expect(page.locator(".statistic-negative")).toHaveText(
      `${BigInt(row.statistics.netProfit).toLocaleString("es-MX")} DC`,
    );
    await checkLayout(page);
    await page.screenshot({
      path: info.outputPath(`tabla-extreme-${width}.png`),
      fullPage: true,
    });
    row.statistics = {
      won: 0,
      lost: 0,
      accuracy: null,
      currentStreak: 0,
      maxStreak: 0,
      netProfit: "0",
      settledStake: "0",
      roi: null,
      largestRise: 0,
      largestRecovery: 0,
    };
    await update();
    await expect(page.locator(".participant-statistic dd")).toHaveText([
      "0/0 · Sin datos",
      "0 DC",
      "0 / 0",
      "Sin datos",
      "0 DC",
      "0 / 0 puestos",
    ]);
    state.leaderboard = state.leaderboard.filter(
      (r) => r.participantId !== own.id,
    );
    await update();
    await expect(page.locator(".own-position")).toHaveText(
      "Tu posición: no disponible",
    );
    await expect(page.locator(".participant-statistics")).toHaveCount(0);
    state.leaderboard = [];
    await update();
    await expect(
      page.getByText(
        "La clasificación estará disponible al iniciar la edición.",
      ),
    ).toBeVisible();
    await checkLayout(page);
    fail();
    await update();
    await expect(
      page.getByRole("alert").filter({ hasText: "No se pudo actualizar" }),
    ).toBeVisible();
    await expect(page.locator(".participant-leaderboard")).toBeVisible();
  });
}
