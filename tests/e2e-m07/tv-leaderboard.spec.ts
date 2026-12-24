import { expect, test, type Page } from "@playwright/test";
import { mockTVAudio } from "../fixtures/tv-audio.js";
import { visualBroadcast } from "../fixtures/broadcast.js";
import { raceResultFixture } from "../fixtures/race-result.js";

type Snapshot = ReturnType<typeof visualBroadcast>;

async function serveTable(page: Page, snapshot: () => Snapshot) {
  await page.route("**/api/auth/session", (r) =>
    r.fulfill({
      json: {
        kind: "family_viewer",
        editionId: 1,
        expiresAt: "2099-12-18T00:00:00.000Z",
        permissions: ["edition.read"],
      },
    }),
  );
  await mockTVAudio(page);
  await page.route("**/api/editions/1/broadcast", (r) =>
    r.fulfill({ json: snapshot() }),
  );
  await page.route("**/api/editions/1/events", (r) =>
    r.fulfill({ contentType: "text/event-stream", body: "retry: 60000\n\n" }),
  );
}

for (const width of [1280, 1920]) {
  test(`TV table covers 25 participants without footer or overflow at ${width}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: (width * 9) / 16 });
    const snapshot = visualBroadcast("leaderboard");
    const state = snapshot.currentCompetitionState;
    state.ranking = state.ranking.slice(0, 25);
    const first = state.ranking[0];
    const third = state.ranking[2];
    if (!first || !third) throw new Error("Missing ranking fixture");
    third.rank = 3;
    await page.clock.install({ time: new Date(snapshot.serverTime) });
    await serveTable(page, () => snapshot);
    await page.goto("/tv");
    const table = page.getByRole("table", { name: "Clasificación por saldo" });
    await expect(table.getByRole("columnheader")).toHaveText([
      "Puesto",
      "Participante",
      "Patrimonio",
      "Cambio",
    ]);
    await page.evaluate(() => document.fonts.ready);
    await expect(page.locator(".tv-page")).toHaveCount(0);
    await expect(table.locator(".tv-rank-crown")).toHaveCount(1);
    const seen: string[] = [];
    for (let index = 0; index < 5; index++) {
      const expected = state.ranking.slice(index * 6, index * 6 + 6);
      await expect(table.locator(".tv-ranking-row strong")).toHaveText(
        expected.map((r) => String(r.rank)),
      );
      const names = await table
        .locator(".tv-ranking-person b")
        .allTextContents();
      expect(names).toEqual(expected.map((r) => r.displayName));
      seen.push(...names);
      await expect(table.locator(".tv-ranking-row")).toHaveCount(
        expected.length,
      );
      // All cells and badges remain inside their rows at every global page.
      expect(
        await table.locator(".tv-ranking-row").evaluateAll((rows) =>
          rows.every((row) => {
            const bounds = row.getBoundingClientRect();
            return [
              ...row.querySelectorAll(
                "td, .tv-rank-medallion, .tv-change-badge, .tv-coins",
              ),
            ].every((el) => {
              const box = el.getBoundingClientRect();
              return (
                box.left >= bounds.left - 1 &&
                box.right <= bounds.right + 1 &&
                box.top >= bounds.top - 1 &&
                box.bottom <= bounds.bottom + 1 &&
                el.scrollWidth <= el.clientWidth + 1
              );
            });
          }),
        ),
      ).toBe(true);
      if (index === 0 || index === 4)
        await page.screenshot({
          path: info.outputPath(`page-${index + 1}-${width}.png`),
          style: ".tv-local-controls { visibility: hidden; }",
        });
      if (index === 0)
        await page.screenshot({
          path: `docs/evidence/tv-leaderboard/table-${width}.png`,
          style: ".tv-local-controls { visibility: hidden; }",
        });
      const frame = await page.locator(".broadcast-frame").boundingBox();
      const bounds = await table.boundingBox();
      if (!frame || !bounds) throw new Error("Missing TV layout");
      expect(bounds.x).toBeGreaterThanOrEqual(frame.x + width * 0.05);
      expect(bounds.y + bounds.height).toBeLessThan(
        frame.y + frame.height - width * 0.05,
      );
      await page.clock.runFor(8000);
    }
    expect(seen).toEqual(state.ranking.map((r) => r.displayName));
    await expect(table.locator(".tv-ranking-row strong").first()).toHaveText(
      "1",
    );
    // The existing helper's longest exact display (24 digits) must also fit.
    first.wealth = "999999999999999999999999";
    await page.reload();
    await expect(table.locator(".tv-coins").first()).toHaveText(
      "$999,999,999,999,999,999,999,999",
    );
    expect(
      await table
        .locator(".tv-coins")
        .first()
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    await page.screenshot({
      path: info.outputPath(`exact-large-${width}.png`),
      style: ".tv-local-controls { visibility: hidden; }",
    });
  });
}

test("TV medals follow shared global ranks; movement, missing data and photos stay distinct", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  const snapshot = visualBroadcast("leaderboard");
  const state = snapshot.currentCompetitionState;
  state.ranking = state.ranking.slice(0, 6);
  const [first, second, third] = state.participants;
  if (!first || !second || !third) throw new Error("Missing photo fixture");
  first.photo = {
    url: `/api/participants/${first.id}/photo/00000000-0000-4000-8000-000000000001`,
  };
  second.photo = {
    url: `/api/participants/${second.id}/photo/00000000-0000-4000-8000-000000000002`,
  };
  await page.route(`**${first.photo.url}`, (r) =>
    r.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" fill="#d4af67"/><circle cx="40" cy="30" r="15" fill="#183d2c"/><path d="M10 80a30 30 0 0 1 60 0" fill="#183d2c"/></svg>',
    }),
  );
  await page.route(`**${second.photo.url}`, (r) => r.fulfill({ status: 404 }));
  await serveTable(page, () => snapshot);
  await page.goto("/tv");
  const table = page.getByRole("table");
  await expect(table.locator(".tv-rank-medallion[data-rank='2']")).toHaveCount(
    2,
  );
  await expect(table.locator(".tv-rank-medallion[data-rank='3']")).toHaveCount(
    0,
  );
  await expect(
    table.getByRole("img", { name: "Cambio de puesto no disponible" }),
  ).toHaveCount(6);
  const portraits = table.locator(".participant-photo");
  await expect(portraits.nth(0).locator("img")).toBeVisible();
  await expect(portraits.nth(1).locator("img")).toHaveCount(0);
  await expect(portraits.nth(1)).not.toHaveText("");
  await expect(portraits.nth(2)).not.toHaveText("");
  const match = raceResultFixture().match;
  if (!match.result) throw new Error("Missing result fixture");
  match.result.rankingAfter = state.ranking;
  match.result.rankingBefore = state.ranking.map((r, i) => ({
    ...r,
    rank: i === 0 ? 3 : i === 1 ? 1 : r.rank,
  }));
  state.tournament.rounds = [{ roundNumber: 1, matches: [match] }];
  snapshot.refs.matchId = match.id;
  await page.reload();
  await expect(table.getByRole("img", { name: "Sube 2 puestos" })).toHaveText(
    "↑ 2",
  );
  await expect(table.getByRole("img", { name: "Baja 1 puesto" })).toHaveText(
    "↓ 1",
  );
  await expect(
    table.getByRole("img", { name: "Sin cambio de puesto" }),
  ).toHaveCount(4);
  await page.screenshot({
    path: info.outputPath("movement-and-photos.png"),
    style: ".tv-local-controls { visibility: hidden; }",
  });
  for (const count of [0, 1, 3, 5, 6, 7, 12]) {
    state.ranking = visualBroadcast(
      "leaderboard",
    ).currentCompetitionState.ranking.slice(0, count);
    snapshot.refs.matchId = null;
    await page.goto("/tv");
    await expect(table.locator(".tv-ranking-row")).toHaveCount(
      Math.min(6, count),
    );
    await expect(table.getByText("Aún no hay clasificación.")).toHaveCount(
      count === 0 ? 1 : 0,
    );
    await expect(page.locator(".tv-page")).toHaveCount(0);
  }
});

test("TV loading and error states remain available", async ({ page }) => {
  const snapshot = visualBroadcast("leaderboard");
  await serveTable(page, () => snapshot);
  let release: () => void = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/editions/1/broadcast", async (r) => {
    await pending;
    await r.fulfill({
      status: 503,
      json: { code: "UNAVAILABLE", message: "Ensayo", requestId: "fixture" },
    });
  });
  await page.goto("/tv");
  await expect(
    page.getByText("Preparando la transmisión…", { exact: true }),
  ).toBeVisible();
  release();
  await expect(
    page.getByText("No se pudo consultar la transmisión.", { exact: true }),
  ).toBeVisible();
  await expect(page.locator(".tv-leaderboard")).toHaveCount(0);
});

test("admin broadcast preview retains its original table and surrounding presentation", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  const snapshot = visualBroadcast("leaderboard");
  const state = snapshot.currentCompetitionState;
  state.ranking = state.ranking.slice(0, 5);
  await serveTable(page, () => snapshot);
  await page.goto("/tv");
  await expect(page.locator(".tv-leaderboard--medallions")).toBeVisible();
  const title = await page.locator(".tv-title").evaluate((el) => el.outerHTML);
  const masthead = await page
    .locator(".tv-masthead")
    .evaluate((el) => el.outerHTML);
  const background = await page
    .locator(".broadcast-frame")
    .evaluate((el) => getComputedStyle(el).backgroundImage);
  await page.route("**/api/auth/session", (r) =>
    r.fulfill({
      json: {
        kind: "account",
        accountId: 1,
        role: "admin",
        participantId: null,
        expiresAt: "2099-12-18T00:00:00.000Z",
        permissions: ["account.read", "participants.manage"],
      },
    }),
  );
  await page.route("**/api/editions", (r) =>
    r.fulfill({ json: [state.edition] }),
  );
  await page.route("**/api/admin/participants", (r) => r.fulfill({ json: [] }));
  await page.route("**/api/admin/editions/1/snapshot", (r) =>
    r.fulfill({
      json: {
        publicState: state,
        config: state.rules,
        roster: [],
        allowedActions: [],
        activeAttempt: null,
        provisionalResult: null,
        bettingCount: 0,
        activeBets: [],
        rollbackEligibility: {
          targetRevisionId: null,
          allowed: false,
          reason: "Ensayo",
        },
        recentSettlements: [],
        broadcastControl: {
          scene: "leaderboard",
          sceneVersion: state.sceneVersion,
        },
      },
    }),
  );
  await page.goto("/admin?edition=1&view=broadcast");
  await expect(page.locator(".tv-leaderboard")).toBeVisible();
  await expect(
    page.locator(
      ".tv-leaderboard--medallions, .tv-rank-medallion, .tv-ranking-table",
    ),
  ).toHaveCount(0);
  await expect(page.locator(".tv-page")).toHaveText(
    "1–5 de 5 · Página 1 de 1 · Final",
  );
  await expect(page.locator(".tv-ranking-row > strong")).toHaveText(
    state.ranking.map((r) => String(r.rank)),
  );
  expect(await page.locator(".tv-title").evaluate((el) => el.outerHTML)).toBe(
    title,
  );
  expect(
    await page.locator(".tv-masthead").evaluate((el) => el.outerHTML),
  ).toBe(masthead);
  expect(
    await page
      .locator(".broadcast-frame")
      .evaluate((el) => getComputedStyle(el).backgroundImage),
  ).toBe(background);
  await page.screenshot({
    path: info.outputPath("admin-preview.png"),
    fullPage: true,
  });
});
