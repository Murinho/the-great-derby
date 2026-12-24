import { expect, test } from "@playwright/test";
import { victoryLeaderboardEndMs } from "../../apps/web/src/lib/presentation.js";
import { bracketBroadcast } from "../fixtures/tv-bracket.js";

for (const size of [
  { width: 1920, height: 1080 },
  { width: 1440, height: 900 },
]) {
  for (const n of [16, 25]) {
    test(`TV mirrored ${n} entrants at ${size.width}`, async ({ page }) => {
      await page.setViewportSize(size);
      let fixture = bracketBroadcast(n);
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
      await page.route("**/api/editions/1/broadcast", (r) =>
        r.fulfill({ json: fixture }),
      );
      await page.route("**/api/editions/1/events", (r) =>
        r.fulfill({
          contentType: "text/event-stream",
          body: `retry: 60000\n\nevent: heartbeat\ndata: ${JSON.stringify({ editionId: 1, stateVersion: fixture.stateVersion, sceneVersion: fixture.sceneVersion, serverTime: fixture.serverTime })}\n\n`,
        }),
      );
      await page.goto("/tv");
      await expect(page.locator("[data-race-id]")).toHaveCount(n - 1);
      await expect(page.locator("[data-bye]")).toHaveCount(n === 25 ? 7 : 0);
      await expect(
        page.getByText("LA GRAN FINAL", { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByText("CAMPEÓN DE CARRERAS", { exact: true }),
      ).toHaveCount(0);
      await expect(page.getByRole("toolbar")).toHaveCount(1);
      await expect(
        page.getByRole("button", { name: "Pantalla completa" }),
      ).toBeVisible();
      const viewport = page.locator(".tv-bracket-viewport");
      expect(
        await viewport.evaluate(
          (e) =>
            e.scrollWidth === e.clientWidth &&
            e.scrollHeight > e.clientHeight &&
            e.scrollTop > 0,
        ),
      ).toBe(true);
      const check = async () => {
        const final = await page.locator(".tv-tree-final").boundingBox();
        const canvas = await page.locator(".tv-bracket-canvas").boundingBox();
        expect(final).not.toBeNull();
        expect(canvas).not.toBeNull();
        expect(
          Math.abs(
            (final?.x ?? 0) +
              (final?.width ?? 0) / 2 -
              ((canvas?.x ?? 0) + (canvas?.width ?? 0) / 2),
          ),
        ).toBeLessThan(1);
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
        // SVG coordinate system and card boxes must share one scrolling canvas.
        expect(
          await page.locator(".tv-bracket-connectors").evaluate((svg) => {
            const canvas = svg.parentElement;
            if (!canvas) return false;
            const rect = canvas.getBoundingClientRect();
            const view = (svg as unknown as SVGSVGElement).viewBox.baseVal;
            return (
              Math.abs(rect.width / rect.height - view.width / view.height) <
              0.001
            );
          }),
        ).toBe(true);
      };
      await check();
      await page.screenshot({
        path: `docs/evidence/tv-bracket/${n}-${size.width}-pending.png`,
      });
      await viewport.evaluate((e) => {
        e.scrollTop = 100;
      });
      const scroll = await viewport.evaluate((e) => e.scrollTop);
      fixture = bracketBroadcast(n, true);
      fixture.stateVersion = "9007199254740994";
      fixture.currentCompetitionState.stateVersion = fixture.stateVersion;
      // Refocus triggers the existing authoritative requery, without navigation.
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect(
        page.getByText("CAMPEÓN DE CARRERAS", { exact: true }),
      ).toHaveCount(1);
      expect(await viewport.evaluate((e) => e.scrollTop)).toBe(scroll);
      await expect(page.getByLabel("Ganador oficial")).toHaveCount(n - 1);
      expect(
        await page.locator(".tv-tree-entrant strong").evaluateAll((names) =>
          names.every((name) => {
            const text = name.getBoundingClientRect();
            const row = name.parentElement?.getBoundingClientRect();
            return (
              !!row && text.y >= row.y - 1 && text.bottom <= row.bottom + 1
            );
          }),
        ),
      ).toBe(true);
      await check();
      await viewport.evaluate((e) => {
        e.scrollTop = (e.scrollHeight - e.clientHeight) / 2;
      });
      await page.screenshot({
        path: `docs/evidence/tv-bracket/${n}-${size.width}-completed.png`,
      });
      if (n === 25) {
        // Automatic victory playback also ends in the bracket. Reconciliation
        // must retain this canvas just like a manually selected bracket scene.
        const state = fixture.currentCompetitionState;
        const match = state.tournament.rounds[0]?.matches[0];
        if (!match?.result) throw new Error("Fixture result");
        state.edition.status = "in_progress";
        state.championships.final = false;
        state.championships.raceChampionId = null;
        fixture.scene = "victory";
        fixture.sceneData = {
          scene: "victory",
          match,
          winner: match.result.profileA,
        };
        fixture.sceneStartedAt = new Date(
          Date.parse(fixture.serverTime) -
            victoryLeaderboardEndMs(state.ranking.length) -
            1000,
        ).toISOString();
        fixture.refs.matchId = match.id;
        fixture.refs.revisionId = match.result.revisionId;
        fixture.stateVersion = "9007199254740995";
        state.stateVersion = fixture.stateVersion;
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await expect(
          page.getByText("LA GRAN FINAL", { exact: true }),
        ).toBeVisible();
        await viewport.evaluate((e) => {
          e.scrollTop = 100;
        });
        fixture.stateVersion = "9007199254740996";
        state.stateVersion = fixture.stateVersion;
        const profile = state.participants[0];
        if (!profile) throw new Error("Fixture participant");
        profile.displayName = "Nombre actualizado en vivo";
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await expect(
          page.locator(".tv-tree-final .tv-tree-entrant strong").first(),
        ).toHaveText(profile.displayName);
        await expect
          .poll(async () => viewport.evaluate((e) => e.scrollTop))
          .toBe(100);
      }
    });
  }
}

test("TV small and sparse draws, official completion gates and result correction", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  let fixture = bracketBroadcast(2);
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
  await page.route("**/api/editions/1/broadcast", (r) =>
    r.fulfill({ json: fixture }),
  );
  await page.route("**/api/editions/1/events", (r) =>
    r.fulfill({ contentType: "text/event-stream", body: "retry: 60000\n\n" }),
  );
  for (const n of [2, 3, 5, 8, 9, 12, 17, 24, 32]) {
    fixture = bracketBroadcast(n);
    await page.goto("/tv");
    await expect(page.locator("[data-race-id]")).toHaveCount(n - 1);
    await expect(page.locator("[data-bye]")).toHaveCount(
      2 ** Math.ceil(Math.log2(n)) - n,
    );
    await expect(
      page.locator(
        "[data-bye] .tv-tree-ribbon, [data-bye] [aria-label='Ganador oficial']",
      ),
    ).toHaveCount(0);
    await expect(page.locator(".tv-tree-final")).toHaveCount(1);
    if (n === 2)
      await expect(page.locator(".tv-bracket-headings span")).toHaveText([
        "Final",
      ]);
    if (n === 17)
      await expect(
        page.locator(".tv-bracket-headings span").first(),
      ).toHaveText("16vos");
  }
  fixture = bracketBroadcast(5, true);
  fixture.currentCompetitionState.edition.status = "in_progress";
  await page.goto("/tv");
  await expect(page.locator("[data-race-id]")).toHaveCount(4);
  await expect(
    page.getByText("CAMPEÓN DE CARRERAS", { exact: true }),
  ).toHaveCount(0);
  fixture.currentCompetitionState.edition.status = "completed";
  fixture.currentCompetitionState.championships.final = false;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(
    page.getByText("CAMPEÓN DE CARRERAS", { exact: true }),
  ).toHaveCount(0);
  fixture = bracketBroadcast(5);
  fixture.stateVersion = "9007199254740994";
  fixture.currentCompetitionState.stateVersion = fixture.stateVersion;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByLabel("Ganador oficial")).toHaveCount(0);
  await expect(
    page.getByText("Por definir", { exact: true }).first(),
  ).toBeVisible();
  fixture.currentCompetitionState.tournament = {
    confirmedAt: null,
    rounds: [],
    byes: [],
  };
  fixture.stateVersion = "9007199254740995";
  fixture.currentCompetitionState.stateVersion = fixture.stateVersion;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(
    page.getByText("El cuadro aún no está confirmado.", { exact: true }),
  ).toBeVisible();
});

// Standalone visual fixtures have no API backend.
test.beforeEach(async ({ page }) => {
  await page.route("**/api/editions/*/audio", (route) =>
    route.fulfill({ json: [] }),
  );
});
