import { expect, test } from "@playwright/test";
import { visualBroadcast } from "../fixtures/broadcast.js";

for (const width of [320, 375, 390, 430, 1200]) {
  test(`roster identity, layout and live updates at ${width}px`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 850 });
    const state = visualBroadcast("bracket").currentCompetitionState;
    state.edition.status = "in_progress";
    state.tournament = { confirmedAt: null, rounds: [], byes: [] };
    state.participants = state.participants.slice(0, 5);
    const [first, own, third, fourth, fifth] = state.participants;
    if (!first || !own || !third || !fourth || !fifth)
      throw new Error("Missing roster fixture");
    first.displayName =
      "Nombre de ensayo extraordinariamente largo con varios apellidos";
    first.nickname = "Apodo de ensayo";
    first.rating = "1534.320658840940";
    own.displayName = "X".repeat(80);
    own.nickname = null;
    own.canBet = false;
    own.rating = "1579.517920006308";
    third.nickname = third.displayName;
    third.canRace = false;
    third.rating = null;
    fourth.nickname = null;
    fourth.canRace = false;
    fourth.canBet = false;
    fourth.rating = "0.000000000000";
    fifth.displayName = own.displayName; // Name equality must never select the current user.
    fifth.rating = "1596.746254818764";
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
          role: "player",
          participantId: own.id,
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
      r.fulfill({
        status: 403,
        json: {
          code: "FORBIDDEN",
          message: "Fixture without private data",
          requestId: "fixture",
        },
      }),
    );
    await page.goto("/?edition=1");
    const roster = page.getByRole("region", {
      name: "Participantes",
      exact: true,
    });
    const cards = roster.getByRole("listitem");
    await expect(cards).toHaveCount(5);
    await expect(roster.locator(".participant-roster-count")).toHaveText("5");
    await expect(cards.nth(0)).toContainText("Corredor · Pronosticador");
    await expect(
      cards.nth(0).locator(".participant-roster-secondary"),
    ).toHaveText(first.nickname);
    await expect(cards.nth(1).locator(".participant-roster-roles")).toHaveText(
      "Corredor",
    );
    await expect(cards.nth(2).locator(".participant-roster-roles")).toHaveText(
      "Pronosticador",
    );
    await expect(cards.nth(3).locator(".participant-roster-roles")).toHaveCount(
      0,
    );
    await expect(roster.locator(".participant-roster-secondary")).toHaveCount(
      1,
    );
    await expect(roster.locator(".is-own")).toHaveCount(1);
    await expect(cards.nth(1)).toHaveClass(/is-own/);
    await expect(cards.nth(1)).toContainText("Tú");
    await expect(
      roster.locator(".participant-roster-rating strong"),
    ).toHaveText(["1534", "1580", "—", "—", "1597"]);
    await expect(roster.getByRole("img")).toHaveCount(0);
    await expect(roster.getByRole("button")).toHaveCount(0);
    await roster.scrollIntoViewIfNeeded();
    const checkGeometry = async () => {
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      expect(
        await cards.evaluateAll((els) =>
          els.every((el) => {
            const card = el.getBoundingClientRect();
            const avatar = el
              .querySelector(".participant-roster-avatar")
              ?.getBoundingClientRect();
            const details = el
              .querySelector(".participant-roster-details")
              ?.getBoundingClientRect();
            const rating = el
              .querySelector(".participant-roster-rating")
              ?.getBoundingClientRect();
            return (
              avatar?.width === 52 &&
              avatar.height === 52 &&
              details &&
              rating &&
              details.right <= rating.left &&
              rating.right < card.right &&
              el.scrollWidth <= el.clientWidth
            );
          }),
        ),
      ).toBe(true);
      if (width < 640) {
        const xs = await cards.evaluateAll((els) =>
          els.map((el) => el.getBoundingClientRect().x),
        );
        expect(new Set(xs).size).toBe(1);
      }
    };
    await checkGeometry();
    await roster.screenshot({ path: info.outputPath(`roster-${width}.png`) });
    await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
    await checkGeometry();
    await roster.screenshot({
      path: info.outputPath(`roster-${width}-large-text.png`),
    });
    const update = async () => {
      state.stateVersion = (BigInt(state.stateVersion) + 1n).toString();
      await page.evaluate(
        (s) =>
          window.dispatchEvent(
            new CustomEvent("fixture-heartbeat", {
              detail: JSON.stringify(s),
            }),
          ),
        {
          editionId: state.editionId,
          stateVersion: state.stateVersion,
          sceneVersion: state.sceneVersion,
          serverTime: state.serverTime,
        },
      );
    };
    first.rating = "1800.000000000000";
    own.rating = "1200.000000000000";
    fourth.rating = "1800.000000000001";
    fifth.rating = "1199.999999999999";
    await update();
    await expect(
      roster.locator(".participant-roster-rating strong"),
    ).toHaveText(["1800", "1200", "—", "—", "—"]);
    await checkGeometry();
    state.participants = [first];
    await update();
    await expect(cards).toHaveCount(1);
    await expect(roster.locator(".participant-roster-count")).toHaveText("1");
    await expect(roster.locator(".is-own")).toHaveCount(0);
    state.participants = [];
    await update();
    await expect(cards).toHaveCount(0);
    await expect(roster.locator(".participant-roster-count")).toHaveText("0");
    await roster.screenshot({
      path: info.outputPath(`roster-${width}-empty.png`),
    });
  });
}
