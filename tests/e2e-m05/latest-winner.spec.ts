import { expect, test } from "@playwright/test";
import { raceResultFixture } from "../fixtures/race-result.js";

test("latest winner presentation, responsive edge cases and snapshot recovery", async ({
  page,
}, info) => {
  const { state, match, result } = raceResultFixture();
  await page.route("**/api/auth/session", (route) =>
    route.fulfill({
      json: {
        kind: "family_viewer",
        editionId: 1,
        expiresAt: "2099-12-18T00:00:00.000Z",
        permissions: ["edition.read"],
      },
    }),
  );
  await page.route("**/api/editions", (route) =>
    route.fulfill({ json: [state.edition] }),
  );
  await page.route("**/api/editions/1/snapshot", (route) =>
    route.fulfill({ json: state }),
  );
  await page.route("**/api/editions/1/events", (route) =>
    route.fulfill({
      contentType: "text/event-stream",
      body: `event: heartbeat\ndata: ${JSON.stringify({ editionId: 1, stateVersion: state.stateVersion, sceneVersion: state.sceneVersion, serverTime: state.serverTime })}\n\n`,
    }),
  );
  await page.goto("/?edition=1");
  const card = page.getByRole("article", {
    name: "Último ganador",
    exact: true,
  });
  await expect(card).toContainText("Ganador de ensayo");
  await expect(card.locator(".latest-winner-elo-rating")).toHaveText(
    "1515 Habilidad",
  );
  await expect(card.locator(".latest-winner-elo")).toHaveText("1515 Habilidad");
  await expect(card).not.toContainText("Cambio:");
  // Portraits are decorative beside the winner's visible name. This fixture has
  // no uploaded photo, so verify the visible initials without querying ARIA roles.
  const portrait = card.locator(".participant-photo");
  await expect(portrait).toBeVisible();
  await expect(portrait).toHaveAttribute("aria-hidden", "true");
  await expect(portrait).toHaveText("GE");
  await expect(portrait.locator("img")).toHaveCount(0);
  await expect(card).not.toContainText(
    /Liquidación|Avanza|Intento|Tiempo|pronósticos|Bracket|1500|1484/,
  );

  for (const width of [320, 360, 390, 430, 1280, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(card).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    const name = await card.locator(".latest-winner-name").boundingBox();
    const pill = await card.locator(".latest-winner-elo").boundingBox();
    if (!name || !pill) throw new Error("Missing card content");
    expect(pill.y).toBeGreaterThanOrEqual(name.y + name.height);
    await card.screenshot({
      path: info.outputPath(`latest-winner-${width}.png`),
    });
  }

  match.result = {
    ...result,
    profileA: {
      ...result.profileA,
      displayName: "NombreDeEnsayoSinEspacios".repeat(3),
    },
    ratingAAfter: "1800.000000000000",
  };
  state.stateVersion = (BigInt(state.stateVersion) + 1n).toString();
  await page.reload();
  await expect(card.locator(".latest-winner-elo")).toHaveText("1800 Habilidad");
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await card.screenshot({
      path: info.outputPath(`latest-winner-long-${width}.png`),
    });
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
  await page.evaluate(() => {
    document.documentElement.style.zoom = "1";
  });

  // Exercise real image loading, failure fallback, and recovery on a new photo
  // URL while keeping the same mounted card and its decorative semantics.
  for (const [index, loads] of [true, false, true].entries()) {
    const url = `/api/participants/${result.profileA.id}/photo/00000000-0000-4000-8000-00000000000${index + 1}`;
    await page.route(`**${url}`, (route) =>
      loads
        ? route.fulfill({
            contentType: "image/svg+xml",
            body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#38715c"/></svg>',
          })
        : route.abort(),
    );
    match.result = {
      ...result,
      profileA: { ...result.profileA, photo: { url } },
    };
    state.stateVersion = (BigInt(state.stateVersion) + 1n).toString();
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(portrait).toBeVisible();
    await expect(portrait).toHaveAttribute("aria-hidden", "true");
    const image = portrait.locator("img");
    if (loads) {
      await expect(image).toBeVisible();
      await expect(image).toHaveAttribute("src", url);
      await expect
        .poll(() =>
          image.evaluate(
            (element: HTMLImageElement) =>
              element.complete && element.naturalWidth > 0,
          ),
        )
        .toBe(true);
    } else {
      await expect(image).toHaveCount(0);
      await expect(portrait).toHaveText("GE");
    }
  }

  for (const side of ["a", "b"] as const) {
    for (const rating of ["1200", "1800"]) {
      match.result = {
        ...result,
        winnerId: side === "a" ? result.profileA.id : result.profileB.id,
        ratingABefore: `${rating}.000000000000`,
        ratingBBefore: `${rating}.000000000000`,
        ratingAAfter: `${rating}.000000000000`,
        ratingBAfter: `${rating}.000000000000`,
      };
      state.stateVersion = (BigInt(state.stateVersion) + 1n).toString();
      await page.reload();
      await expect(card.locator(".latest-winner-elo-rating")).toHaveText(
        `${rating} Habilidad`,
      );
      await expect(card.locator(".latest-winner-elo")).toHaveText(
        `${rating} Habilidad`,
      );
      await expect(card).not.toContainText("Cambio:");
    }
  }

  for (const invalid of [
    "0.000000000000",
    "1199.999999999999",
    "1800.000000000001",
  ]) {
    match.result = { ...result, ratingAAfter: invalid };
    state.stateVersion = (BigInt(state.stateVersion) + 1n).toString();
    await page.reload();
    await expect(card).toHaveCount(0);
  }

  // Foreground recovery uses the same authoritative snapshot query as SSE.
  match.status = "provisional";
  match.result = {
    ...result,
    revisionId: null,
    ratingAAfter: null,
    ratingBAfter: null,
  };
  state.stateVersion = (BigInt(state.stateVersion) + 1n).toString();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(card).toHaveCount(0);
  match.status = "settled";
  match.result = { ...result, revisionId: 12, winnerId: result.profileB.id };
  state.stateVersion = (BigInt(state.stateVersion) + 1n).toString();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(card.locator(".latest-winner-name")).toHaveText(
    result.profileB.displayName,
  );
  await expect(card.locator(".latest-winner-elo")).toHaveText("1485 Habilidad");
  match.result.ratingBAfter = "1499.999999999999";
  state.stateVersion = (BigInt(state.stateVersion) + 1n).toString();
  await page.reload();
  await expect(card.locator(".latest-winner-elo")).toHaveText("1500 Habilidad");
  match.result.ratingBAfter = null;
  state.stateVersion = (BigInt(state.stateVersion) + 1n).toString();
  await page.reload();
  await expect(card).toHaveCount(0);
});
