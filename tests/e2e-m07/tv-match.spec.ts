import { expect, test } from "@playwright/test";
import { bracketBroadcast } from "../fixtures/tv-bracket.js";
import { visualBroadcast } from "../fixtures/broadcast.js";

type MatchScene =
  | "versus"
  | "betting_open"
  | "betting_closed"
  | "countdown"
  | "racing"
  | "repeat"
  | "grand_final";

function matchBroadcast(scene: MatchScene, roundNumber = 1) {
  const snapshot = bracketBroadcast(17, true);
  const state = snapshot.currentCompetitionState;
  const match = state.tournament.rounds.find(
    (r) => r.roundNumber === roundNumber,
  )?.matches[0];
  if (!match?.result) throw new Error("Missing fixture match");
  const { profileA, profileB, ratingABefore, ratingBBefore } = match.result;
  match.result = null;
  match.status = scene === "betting_open" ? "betting_open" : "betting_closed";
  match.odds = {
    ratingA: ratingABefore,
    ratingB: ratingBBefore,
    probabilityA: "0.500000000000000000000000000000",
    probabilityB: "0.500000000000000000000000000000",
    multiplierACents: "200",
    multiplierBCents: "200",
    profileA,
    profileB,
  };
  state.edition.status = "in_progress";
  state.championships.final = false;
  state.championships.raceChampionId = null;
  state.currentMatch = match;
  snapshot.scene = scene;
  snapshot.sceneData = { scene, match };
  snapshot.refs.matchId = match.id;
  return snapshot;
}

for (const size of [
  { width: 1920, height: 1080 },
  { width: 3840, height: 2160 },
  { width: 1440, height: 900 },
]) {
  test(`TV match stages and status spacing at ${size.width}`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    let fixture = matchBroadcast("versus");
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

    for (const scene of [
      "versus",
      "betting_open",
      "betting_closed",
      "countdown",
      "racing",
      "repeat",
      "grand_final",
    ] as const) {
      fixture = matchBroadcast(scene, scene === "grand_final" ? 5 : 1);
      await page.goto("/tv");
      await expect(page.locator(".tv-round")).toHaveText(
        scene === "grand_final" ? "Final" : "16vos de final",
      );
      await page.evaluate(() => document.fonts.ready);
      const frame = await page.locator(".broadcast-frame").boundingBox();
      const status = await page.locator(".tv-race-status").boundingBox();
      if (!frame || !status) throw new Error("Missing TV layout");
      // Keep the whole status block within the TV's lower safe margin.
      expect(status.y + status.height).toBeLessThan(
        frame.y + frame.height - frame.width * 0.03,
      );
      if (["versus", "betting_open", "betting_closed"].includes(scene)) {
        const ribbon = await page
          .locator(".tv-race-status > .tv-ribbon")
          .boundingBox();
        if (!ribbon) throw new Error("Missing status ribbon");
        await expect(page.locator(".tv-odds small")).toHaveCount(2);
        for (const probability of await page.locator(".tv-odds small").all()) {
          const box = await probability.boundingBox();
          if (!box) throw new Error("Missing probability");
          expect(ribbon.y - box.y - box.height).toBeGreaterThan(
            frame.width * 0.0125,
          );
        }
        if (size.width === 1920 && scene !== "versus")
          await page.screenshot({
            path: `docs/evidence/tv-match/${scene}-1080.png`,
            style: ".tv-local-controls { visibility: hidden; }",
          });
      }
    }
    for (const [index, label] of [
      "16vos de final",
      "Octavos de final",
      "Cuartos de final",
      "Semifinal",
      "Final",
    ].entries()) {
      fixture = matchBroadcast("versus", index + 1);
      await page.goto("/tv");
      await expect(page.locator(".tv-round")).toHaveText(label);
    }
  });
}

// Standalone visual fixtures have no API backend.
test.beforeEach(async ({ page }) => {
  await page.route("**/api/editions/*/audio", (route) =>
    route.fulfill({ json: [] }),
  );
});

for (const width of [1920, 3840]) {
  test(`TV balances, exact tooltips and awards use $ at ${width}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: (width * 9) / 16 });
    let snapshot = visualBroadcast("leaderboard");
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
      r.fulfill({ json: snapshot }),
    );
    await page.route("**/api/editions/1/events", (r) =>
      r.fulfill({
        contentType: "text/event-stream",
        body: "retry: 60000\n\n",
      }),
    );
    for (const variant of ["normal", "huge", "zero"]) {
      snapshot = visualBroadcast("leaderboard", variant);
      if (variant === "zero") {
        const row = snapshot.currentCompetitionState.ranking[0];
        if (!row) throw new Error("Missing currency fixture row");
        row.wealth = "0";
      }
      await page.goto("/tv");
      const amount = page.locator(".tv-coins").first();
      await expect(amount).toHaveText(
        variant === "huge"
          ? "≈ $1.00000 × 10^267"
          : variant === "zero"
            ? "$0"
            : "$1,200",
      );
      const exact =
        variant === "huge"
          ? `1${"0".repeat(267)}`
          : variant === "zero"
            ? "0"
            : "1200";
      await expect(amount).toHaveAttribute(
        "title",
        `$${BigInt(exact).toLocaleString("es-MX")}`,
      );
      await expect(page.locator(".broadcast-frame")).not.toContainText(
        /\bDC\b|Derby [Cc]oins|\$\$/,
      );
      await page.evaluate(() => document.fonts.ready);
      for (const element of await page.locator(".tv-coins").all()) {
        expect(
          await element.evaluate((el) => el.scrollWidth <= el.clientWidth),
        ).toBe(true);
      }
      await page.screenshot({
        path: info.outputPath(`${variant}-${width}.png`),
      });
    }
    snapshot = visualBroadcast("coin_champion");
    await page.goto("/tv");
    await expect(page.locator(".tv-champions b")).toHaveText([
      "$1,100",
      "$1,100",
    ]);
    await expect(
      page.getByRole("img", { name: "Trofeo del campeonato por saldo" }),
    ).toBeVisible();
    await expect(page.locator(".broadcast-frame")).not.toContainText(
      /\bDC\b|Derby [Cc]oins|\$\$/,
    );
    await page.screenshot({ path: info.outputPath(`champions-${width}.png`) });
  });
}
