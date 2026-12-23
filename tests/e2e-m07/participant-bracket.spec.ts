import { expect, test } from "@playwright/test";
import { bracketBroadcast } from "../fixtures/tv-bracket.js";

for (const n of [16, 25]) {
  for (const width of [320, 375, 390, 430, 1200]) {
    test(`${n} entrants at ${width}px: scroll, details, live results and completion`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: 850 });
      let state = bracketBroadcast(n).currentCompetitionState;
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
            participantId: 1,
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
      const canvas = page.locator(".participant-bracket-canvas");
      const viewport = page.locator(".participant-bracket-viewport");
      const final = page.locator(".participant-tree-final");
      await expect(canvas).toBeVisible();
      await expect(
        page.locator(".participant-tree-card[data-race-id]"),
      ).toHaveCount(n - 1);
      await expect(
        page.locator(".participant-bracket-stage").filter({ hasText: "16vos" }),
      ).toHaveCount(n === 25 ? 2 : 0);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      expect(
        await viewport.evaluate((el) =>
          Math.abs(el.scrollLeft - (el.scrollWidth - el.clientWidth) / 2),
        ),
      ).toBeLessThan(1);
      // Verify rendered SVG geometry against actual card edges, including byes.
      expect(
        await canvas.evaluate((el) => {
          const origin = el.getBoundingClientRect();
          return [
            ...el.querySelectorAll<SVGPathElement>("path[data-feeder]"),
          ].every((path) => {
            const from = [
              ...el.querySelectorAll<HTMLElement>(".participant-tree-card"),
            ].find(
              (card) =>
                path.dataset.feeder ===
                (card.dataset.raceId
                  ? `race-${card.dataset.raceId}`
                  : `bye-${card.dataset.bye}`),
            );
            // Race feeders carry their authoritative identity; bye geometry is
            // covered independently by the topology unit fixtures.
            if (!from) return path.dataset.feeder?.startsWith("bye-");
            const start = path.getPointAtLength(0);
            const rect = from.getBoundingClientRect();
            return (
              Math.abs(start.x - (rect.x - origin.x + rect.width / 2)) < 1 &&
              Math.min(
                Math.abs(start.y - (rect.y - origin.y)),
                Math.abs(start.y - (rect.bottom - origin.y)),
              ) < 1
            );
          });
        }),
      ).toBe(true);
      const geometry = await page
        .locator(".participant-tree-card")
        .evaluateAll((els) => els.map((e) => (e as HTMLElement).style.cssText));
      await page
        .getByRole("button", { name: "Mi recorrido", exact: true })
        .click();
      await expect(
        page.getByRole("button", { name: "Mi recorrido", exact: true }),
      ).toHaveAttribute("aria-pressed", "true");
      await expect(page.locator(".route-possible").first()).toBeAttached();
      await page.getByRole("button", { name: "Ver final" }).click();
      // Scrolling is smooth unless reduced motion is requested. Re-read both
      // rectangles until the card reaches its destination before testing wheel
      // scrolling, which would otherwise interrupt the animation.
      await expect(async () => {
        const bounds = await final.boundingBox();
        const vb = await viewport.boundingBox();
        if (!bounds || !vb) throw new Error("Missing bracket bounds");
        expect(bounds.y).toBeGreaterThanOrEqual(79);
        expect(bounds.y + bounds.height).toBeLessThan(850);
        expect(
          Math.abs(bounds.x + bounds.width / 2 - (vb.x + vb.width / 2)),
        ).toBeLessThan(2);
        expect(bounds.y + bounds.height / 2).toBeCloseTo((850 - 100) / 2, 0);
      }).toPass({ timeout: 5000 });
      const pageY = await page.evaluate(() => scrollY);
      await viewport.hover();
      await page.mouse.wheel(0, 130);
      await expect
        .poll(() => page.evaluate(() => scrollY))
        .toBeGreaterThan(pageY + 80);
      await page.getByRole("button", { name: "Ver final" }).focus();
      await page.keyboard.press("Enter");
      await final.click();
      await expect(page.getByRole("dialog")).toContainText("Ganador de C");
      await page.keyboard.press("Escape");
      // Long names are available via tap detail, without hover.
      const own = page
        .locator(".participant-tree-card[data-race-id]")
        .filter({
          hasText: state.participants[0]?.displayName ?? "Missing fixture name",
        })
        .first();
      await own.click();
      await expect(page.getByRole("dialog")).toContainText(
        state.participants[0]?.displayName ?? "Missing fixture name",
      );
      await page.getByRole("button", { name: "Cerrar panel" }).click();
      await page.getByRole("button", { name: "Ver final" }).click();
      await page
        .locator(".participant-bracket")
        .screenshot({ path: info.outputPath("bracket-pending.png") });
      await viewport.evaluate((el) => {
        el.scrollLeft = 30;
      });
      const scroll = await page.evaluate(() => ({
        y: document
          .querySelector(".participant-tree-final")
          ?.getBoundingClientRect().y,
        x: document.querySelector(".participant-bracket-viewport")?.scrollLeft,
      }));
      let version = BigInt(state.stateVersion);
      const update = async () => {
        state.stateVersion = (++version).toString();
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
      await page.screenshot({
        path: info.outputPath("unfinished.png"),
        fullPage: true,
      });
      state = bracketBroadcast(n, true).currentCompetitionState;
      state.edition.status = "in_progress";
      await update();
      await expect(
        page.locator(".participant-tree-entrant.winner").first(),
      ).toBeAttached();
      await expect(final).not.toContainText("CAMPEÓN DE CARRERAS");
      expect(
        await page
          .locator(".participant-tree-card")
          .evaluateAll((els) =>
            els.map((e) => (e as HTMLElement).style.cssText),
          ),
      ).toEqual(geometry);
      const afterScroll = await page.evaluate(() => ({
        y: document
          .querySelector(".participant-tree-final")
          ?.getBoundingClientRect().y,
        x: document.querySelector(".participant-bracket-viewport")?.scrollLeft,
      }));
      expect(afterScroll.x).toBe(scroll.x);
      expect(afterScroll.y ?? 0).toBeCloseTo(scroll.y ?? 0, 0);
      state.edition.status = "completed";
      await update();
      await expect(final).toContainText("CAMPEÓN DE CARRERAS");
      await expect(page.locator(".route-possible")).toHaveCount(0);
      await page.getByRole("button", { name: "Ver final" }).click();
      await page
        .locator(".participant-bracket")
        .screenshot({ path: info.outputPath("bracket-completed.png") });
      await page.screenshot({
        path: info.outputPath("finished.png"),
        fullPage: true,
      });
      // Correction removes stale championship and winner/path state.
      state = bracketBroadcast(n).currentCompetitionState;
      await update();
      await expect(final).toContainText("El título espera");
      await expect(
        page.locator(".participant-tree-entrant.winner"),
      ).toHaveCount(0);
      await expect(page.locator(".route-possible").first()).toBeAttached();
    });
  }
}
