import { expect, type Page, test } from "@playwright/test";
import { ParticipantSnapshot } from "../../packages/contracts/src/tournament.js";
import { raceResultFixture } from "../fixtures/race-result.js";

async function fixture(page: Page) {
  const { state, match } = raceResultFixture();
  const own = state.participants[2];
  const statistics = state.leaderboard[0]?.statistics;
  if (!own || !statistics) throw new Error("Missing fixture participant");
  const second = { ...state.edition, id: 2, title: "Otra edición de ensayo" };
  let actor = 1;
  let reads = 0;
  const person = ParticipantSnapshot.parse({
    editionId: 1,
    stateVersion: state.stateVersion,
    sceneVersion: state.sceneVersion,
    serverTime: state.serverTime,
    identity: own,
    wallet: { available: "1000", committed: "0", wealth: "1000" },
    powers: [],
    currentBet: null,
    betHistory: [],
    walletTransactions: [],
    personalStatistics: { ...statistics, confirmed: 0 },
  });
  await page.addInitScript(() => {
    class TestSource extends EventTarget {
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
    Object.defineProperty(window, "EventSource", { value: TestSource });
  });
  await page.route("**/api/auth/session", (route) =>
    route.fulfill({
      json: {
        kind: "account",
        accountId: actor,
        participantId: own.id,
        role: "player",
        expiresAt: "2099-12-18T00:00:00.000Z",
        permissions: ["account.read"],
      },
    }),
  );
  await page.route("**/api/editions", (route) =>
    route.fulfill({ json: [state.edition, second] }),
  );
  await page.route(/\/api\/editions\/[12]\/snapshot$/, (route) => {
    const isSecond = route.request().url().includes("/2/");
    return route.fulfill({
      json: isSecond ? { ...state, editionId: 2, edition: second } : state,
    });
  });
  await page.route(/\/api\/editions\/[12]\/me$/, (route) => {
    reads++;
    return route.fulfill({
      json: ParticipantSnapshot.parse({
        ...person,
        editionId: route.request().url().includes("/2/") ? 2 : 1,
      }),
    });
  });
  const nav = page.getByRole("navigation", { name: "Participante" });
  const balance = nav.getByRole("button", { name: "Mi saldo", exact: true });
  const dot = balance.locator(".balance-notification");
  async function open(edition = 1) {
    const before = reads;
    await page.goto(`/?edition=${edition}`);
    await expect.poll(() => reads).toBeGreaterThan(before);
    await expect(balance).toBeVisible();
  }
  async function refresh() {
    state.stateVersion = (BigInt(state.stateVersion) + 1n).toString();
    person.stateVersion = state.stateVersion;
    const before = reads;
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
    await expect.poll(() => reads).toBeGreaterThan(before);
  }
  function movement(
    id: number,
    kind: (typeof person.walletTransactions)[number]["kind"],
  ) {
    const initial = kind === "initial_credit";
    const reserved = kind === "bet_reserved";
    person.walletTransactions.unshift({
      id,
      kind,
      availableDelta: {
        initial_credit: "1000",
        bet_reserved: "-100",
        bet_won: "200",
        bet_lost: "0",
        bet_refunded: "100",
        settlement_reversed: "-200",
      }[kind],
      committedDelta: initial
        ? "0"
        : reserved || kind === "settlement_reversed"
          ? "100"
          : "-100",
      availableAfter: person.wallet?.available ?? "0",
      matchId: initial ? null : match.id,
      betId: initial ? null : 1,
      revisionId: initial || reserved ? null : id,
      operationId: "00000000-0000-4000-8000-000000000001",
      timestamp: state.serverTime,
    });
  }
  function finish(kind: "bet_won" | "bet_lost" | "bet_refunded", id = 3) {
    person.currentBet = null;
    person.betHistory = [
      {
        id: 1,
        matchId: match.id,
        ownerId: person.identity.id,
        selectedParticipantId: state.participants[0]?.id ?? 1,
        amount: "100",
        multiplierCents: "200",
        powerFactor: 1,
        status:
          kind === "bet_won" ? "won" : kind === "bet_lost" ? "lost" : "voided",
        payout: kind === "bet_won" ? "200" : kind === "bet_lost" ? "0" : "100",
        revisionId: id,
      },
    ];
    movement(id, kind);
  }
  return {
    state,
    person,
    nav,
    balance,
    dot,
    open,
    refresh,
    movement,
    finish,
    setActor: (id: number) => {
      actor = id;
    },
  };
}

test("Saldo flags settled predictions, survives reload and clears when viewed", async ({
  page,
}, info) => {
  const f = await fixture(page);
  // A finished public race and initial credit do not mean this user predicted.
  f.movement(1, "initial_credit");
  await f.open();
  await f.balance.click();
  await expect(
    page.getByRole("heading", { name: "Mi Saldo", exact: true }),
  ).toBeVisible();
  await expect(f.dot).toHaveCount(0);
  await f.nav.getByRole("button", { name: "Torneo", exact: true }).click();
  f.movement(2, "bet_reserved");
  await f.refresh();
  await expect(f.dot).toHaveCount(0);

  f.finish("bet_won");
  await f.refresh();
  await expect(f.dot).toBeVisible();
  await expect(f.balance).toHaveAccessibleDescription(
    "Cambios de saldo sin revisar",
  );
  await f.open();
  await expect(f.dot).toBeVisible();
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    const button = await f.balance.boundingBox();
    const dot = await f.dot.boundingBox();
    if (!button || !dot) throw new Error("Missing balance tab indicator");
    expect(dot.x).toBeGreaterThan(button.x + button.width / 2);
    expect(dot.y).toBeLessThan(button.y + button.height / 2);
    expect(dot.x + dot.width).toBeLessThanOrEqual(button.x + button.width);
    await expect(f.dot).toHaveCSS("background-color", "rgb(242, 140, 40)");
    await page.screenshot({
      path: info.outputPath(`saldo-unread-${width}.png`),
    });
  }
  await f.nav
    .getByRole("button", { name: "Clasificación", exact: true })
    .click();
  await expect(f.dot).toBeVisible();
  await f.balance.click();
  await expect(f.dot).toHaveCount(0);
  await expect(f.balance).not.toHaveAttribute("aria-describedby");
  await f.open();
  await expect(f.dot).toHaveCount(0);
  await f.refresh();
  await expect(f.dot).toHaveCount(0);

  // Compensating a result does not finish a prediction; re-settling it does.
  f.movement(4, "settlement_reversed");
  await f.refresh();
  await expect(f.dot).toHaveCount(0);
  f.finish("bet_lost", 5);
  await f.refresh();
  await expect(f.dot).toBeVisible();
  await f.balance.click();
  await expect(f.dot).toHaveCount(0);
  // Updates already displayed in Saldo are viewed without another tab visit.
  f.finish("bet_refunded", 6);
  await f.refresh();
  await expect(f.dot).toHaveCount(0);
  await f.nav.getByRole("button", { name: "Torneo", exact: true }).click();
  await expect(f.dot).toHaveCount(0);
});

for (const kind of ["bet_lost", "bet_refunded"] as const) {
  test(`Saldo notifies ${kind} predictions`, async ({ page }) => {
    const f = await fixture(page);
    await f.open();
    f.finish(kind);
    await f.refresh();
    await expect(f.dot).toBeVisible();
    await f.balance.click();
    await expect(f.dot).toHaveCount(0);
    await f.open();
    await expect(f.dot).toHaveCount(0);
  });
}

test("viewed markers are isolated by account and edition", async ({ page }) => {
  const f = await fixture(page);
  f.finish("bet_won");
  await f.open();
  await expect(f.dot).toBeVisible();
  await f.balance.click();
  await expect(f.dot).toHaveCount(0);
  await f.open(2);
  await expect(f.dot).toBeVisible();
  await f.balance.click();
  await expect(f.dot).toHaveCount(0);
  f.setActor(2);
  await f.open();
  await expect(f.dot).toBeVisible();
  f.setActor(1);
  await f.open();
  await expect(f.dot).toHaveCount(0);
});

test("Saldo can acknowledge updates when browser storage is unavailable", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new Error("Storage unavailable in fixture");
      },
    });
  });
  const f = await fixture(page);
  f.finish("bet_won");
  await f.open();
  await expect(f.dot).toBeVisible();
  await f.balance.click();
  await expect(f.dot).toHaveCount(0);
  await f.nav.getByRole("button", { name: "Torneo", exact: true }).click();
  await f.refresh();
  await expect(f.dot).toHaveCount(0);
});

test("opening Saldo while private data loads acknowledges it once displayed", async ({
  page,
}) => {
  const f = await fixture(page);
  f.finish("bet_won");
  let release = () => {};
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/editions/1/me", async (route) => {
    await ready;
    await route.fallback();
  });
  await page.goto("/?edition=1");
  await f.balance.click();
  await expect(page.getByText("Cargando datos privados…")).toBeVisible();
  expect(
    await page.evaluate(() => localStorage.getItem("derby.balance-viewed:1:1")),
  ).toBeNull();
  release();
  await expect(
    page.getByRole("heading", { name: "Mi Saldo", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".wallet-card")).toBeVisible();
  await expect(f.dot).toHaveCount(0);
  await f.open();
  await expect(f.dot).toHaveCount(0);
});
