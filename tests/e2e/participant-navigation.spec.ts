import { expect, test } from "@playwright/test";
import { ParticipantSnapshot } from "../../packages/contracts/src/tournament.js";
import { visualBroadcast } from "../fixtures/broadcast.js";

test("participant tabs keep profile separate and show champions only on authoritative completion", async ({
  page,
}, info) => {
  const state = visualBroadcast("awards").currentCompetitionState;
  const own = state.participants[0];
  const row = state.leaderboard[0];
  if (!own || !row) throw new Error("Missing fixture participant");
  const second = structuredClone(state);
  second.editionId = 2;
  second.edition.id = 2;
  second.edition.title = "Segunda ficción aislada";
  second.edition.status = "in_progress";
  state.edition.status = "in_progress";
  let hold = true;
  let release = () => {};
  let loaded = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.addInitScript(() => {
    class TestSource extends EventTarget {
      constructor() {
        super();
        setTimeout(() => this.dispatchEvent(new Event("open")), 0);
        window.addEventListener("fixture-heartbeat", (event) => {
          this.dispatchEvent(
            new MessageEvent("heartbeat", {
              data: (event as CustomEvent).detail,
            }),
          );
        });
      }
      close() {}
    }
    Object.defineProperty(window, "EventSource", { value: TestSource });
  });
  await page.route("**/api/auth/session", (route) =>
    route.fulfill({
      json: {
        kind: "account",
        accountId: 1,
        role: "player",
        participantId: own.id,
        expiresAt: "2099-12-18T00:00:00.000Z",
        permissions: ["account.read"],
      },
    }),
  );
  await page.route("**/api/editions", (route) =>
    route.fulfill({ json: [state.edition, second.edition] }),
  );
  await page.route(/\/api\/editions\/[12]\/snapshot$/, async (route) => {
    if (hold) await loaded;
    const selected = route.request().url().includes("/2/") ? second : state;
    await route.fulfill({ json: selected });
  });
  await page.route(/\/api\/editions\/[12]\/me$/, (route) => {
    const selected = route.request().url().includes("/2/") ? second : state;
    return route.fulfill({
      json: ParticipantSnapshot.parse({
        editionId: selected.editionId,
        stateVersion: selected.stateVersion,
        sceneVersion: selected.sceneVersion,
        serverTime: selected.serverTime,
        identity: own,
        wallet: null,
        powers: [],
        currentBet: null,
        betHistory: [],
        walletTransactions: [],
        personalStatistics: { ...row.statistics, confirmed: 0 },
      }),
    });
  });
  await page.goto("/?edition=1");
  const nav = page.getByRole("navigation", { name: "Participante" });
  await expect(nav.getByRole("button")).toHaveCount(5);
  expect(
    await nav
      .getByRole("button")
      .evaluateAll((buttons) =>
        buttons.map((b) => b.getAttribute("aria-label")),
      ),
  ).toEqual(["Torneo", "Pronosticar", "Mi saldo", "Clasificación", "Perfil"]);
  await nav.getByRole("button", { name: "Clasificación", exact: true }).click();
  await expect(page.getByText("Cargando datos privados…")).toBeVisible();
  await expect(page.locator(".champions")).toHaveCount(0);
  hold = false;
  release();
  await expect(page.locator(".leaderboard")).toBeVisible();
  // Populated champion fields, an empty next-match list and final=true do not close an edition.
  await expect(page.locator(".champions")).toHaveCount(0);
  state.edition.status = "completed";
  state.stateVersion = (BigInt(state.stateVersion) + 1n).toString();
  await page.evaluate(
    (data) =>
      window.dispatchEvent(
        new CustomEvent("fixture-heartbeat", { detail: JSON.stringify(data) }),
      ),
    {
      editionId: 1,
      stateVersion: state.stateVersion,
      sceneVersion: state.sceneVersion,
      serverTime: state.serverTime,
    },
  );
  await expect(
    page.getByRole("heading", { name: "Campeón del Derby", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", {
      name: "Maestros del Derby · Título compartido",
      exact: true,
    }),
  ).toBeVisible();
  expect(
    await page
      .locator(".prediction-page > section")
      .evaluateAll((sections) => sections.map((s) => s.className)),
  ).toEqual([
    "champions",
    "leaderboard participant-leaderboard",
    "statistics-summary participant-statistics",
  ]);
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(
      nav.getByRole("button", { name: "Clasificación", exact: true }),
    ).toHaveAttribute("aria-current", "page");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: info.outputPath(`classification-${width}.png`),
      fullPage: true,
    });
  }
  // A selected edition gets a separate workspace/query, without the previous champions.
  hold = true;
  loaded = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page
    .getByRole("combobox", { name: "Edición", exact: true })
    .selectOption("2");
  await nav.getByRole("button", { name: "Clasificación", exact: true }).click();
  await expect(page.getByText("Cargando datos privados…")).toBeVisible();
  await expect(page.locator(".champions")).toHaveCount(0);
  hold = false;
  release();
  await expect(page.locator(".leaderboard")).toBeVisible();
  await expect(page.locator(".champions")).toHaveCount(0);
  await page.evaluate(
    (data) =>
      window.dispatchEvent(
        new CustomEvent("fixture-heartbeat", { detail: JSON.stringify(data) }),
      ),
    {
      editionId: 2,
      stateVersion: second.stateVersion,
      sceneVersion: second.sceneVersion,
      serverTime: second.serverTime,
    },
  );
  await expect(
    page.getByRole("combobox", { name: "Edición", exact: true }),
  ).toHaveValue("2");
  await nav.getByRole("button", { name: "Perfil", exact: true }).click();
  await expect(page.locator(".prediction-page details")).toHaveCount(0);
  await expect(page.getByLabel("Mi nombre", { exact: true })).toHaveValue(
    own.displayName,
  );
  await page.getByLabel("Mi apodo", { exact: true }).fill("Sin guardar");
  await nav.getByRole("button", { name: "Torneo", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Guardar mi perfil", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("textbox", { name: "Mi nombre", exact: true }),
  ).toHaveCount(0);
  await nav.getByRole("button", { name: "Perfil", exact: true }).click();
  await expect(page.locator(".prediction-page details")).toHaveCount(0);
  await expect(page.getByLabel("Mi apodo", { exact: true })).toHaveValue("");
  let saves = 0;
  await page.route("**/api/editions/2/me/profile", async (route) => {
    saves++;
    await route.fulfill({
      status: 422,
      json: {
        code: "VALIDATION_ERROR",
        message: "Invalid fixture profile",
        requestId: "fixture",
      },
    });
  });
  const save = page.getByRole("button", {
    name: "Guardar mi perfil",
    exact: true,
  });
  await page.getByLabel("Mi nombre", { exact: true }).fill("");
  await save.click();
  expect(
    await page
      .getByLabel("Mi nombre", { exact: true })
      .evaluate((input: HTMLInputElement) => input.validity.valueMissing),
  ).toBe(true);
  expect(saves).toBe(0);
  await page.getByLabel("Mi nombre", { exact: true }).fill(own.displayName);
  await save.click();
  await expect(
    page.getByText("Operación rechazada: VALIDATION_ERROR", { exact: true }),
  ).toBeVisible();
  expect(saves).toBe(1);
  await expect(save).toBeEnabled();
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(
      nav.getByRole("button", { name: "Perfil", exact: true }),
    ).toHaveAttribute("aria-current", "page");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: info.outputPath(`profile-${width}.png`),
      fullPage: true,
    });
  }
});
