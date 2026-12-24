import { expect, test, type Page } from "@playwright/test";
import { BroadcastSnapshot } from "../../packages/contracts/src/tournament.js";
import { bracketBroadcast } from "../fixtures/tv-bracket.js";

function victoryBroadcast() {
  const snapshot = bracketBroadcast(25, true);
  const state = snapshot.currentCompetitionState;
  const match = state.tournament.rounds[0]?.matches[0];
  if (!match?.result) throw new Error("Missing fixture result");
  state.edition.status = "in_progress";
  state.championships.final = false;
  state.championships.raceChampionId = null;
  const before = state.participants.map((p, i) => ({
    participantId: p.id,
    displayName: p.displayName,
    wealth: String(1500 - i * 10),
    rank: i + 1,
    championshipEligible: true,
  }));
  const after = before.map((r) => ({ ...r }));
  const [first, second] = after;
  if (!first || !second) throw new Error("Missing fixture ranking");
  [first.wealth, second.wealth] = [second.wealth, first.wealth];
  [first.rank, second.rank] = [second.rank, first.rank];
  after.sort((a, b) => a.rank - b.rank);
  state.ranking = after;
  match.result.rankingBefore = before;
  match.result.rankingAfter = after;
  snapshot.scene = "victory";
  snapshot.sceneData = {
    scene: "victory",
    match,
    winner: match.result.profileA,
  };
  snapshot.refs.matchId = match.id;
  snapshot.refs.attemptId = match.result.attemptId;
  snapshot.refs.revisionId = match.result.revisionId;
  return BroadcastSnapshot.parse(snapshot);
}

async function event(page: Page, type: string, snapshot: BroadcastSnapshot) {
  await page.evaluate(
    ({ type, editionId, stateVersion, sceneVersion, serverTime }) => {
      window.dispatchEvent(
        new CustomEvent("tv-test-event", {
          detail: {
            type,
            data: {
              editionId,
              stateVersion,
              sceneVersion,
              ...(type === "heartbeat" ? { serverTime } : {}),
            },
          },
        }),
      );
    },
    { type, ...snapshot },
  );
  await page.clock.runFor(0);
}

for (const reducedMotion of ["no-preference", "reduce"] as const) {
  test.describe(`TV playback with ${reducedMotion}`, () => {
    test.use({ reducedMotion });
    test("winner → ranking → bracket stays continuous through update bursts and slow clocks", async ({
      page,
    }) => {
      const snapshot = victoryBroadcast();
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      let response: (() => Promise<void>) | undefined;
      let reads = 0;
      await page.clock.install({ time: new Date(snapshot.serverTime) });
      // A controllable SSE transport exercises the real synchronization/query hooks.
      await page.addInitScript(() => {
        class TestEventSource extends EventTarget {
          private forward = (event: Event) => {
            const { type, data } = (event as CustomEvent).detail;
            this.dispatchEvent(
              new MessageEvent(type, { data: JSON.stringify(data) }),
            );
          };
          constructor() {
            super();
            window.addEventListener("tv-test-event", this.forward);
          }
          close() {
            window.removeEventListener("tv-test-event", this.forward);
          }
        }
        Object.defineProperty(window, "EventSource", {
          value: TestEventSource,
        });
      });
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
      await page.route("**/api/editions/*/audio", (r) =>
        r.fulfill({ json: [] }),
      );
      await page.route("**/api/editions/1/broadcast", async (r) => {
        reads++;
        if (response) await response();
        await r.fulfill({ json: snapshot });
      });
      await page.goto("/tv");
      const frame = page.locator(".broadcast-frame");
      await expect(frame).toHaveAttribute("data-scene", "victory");
      await event(page, "open", snapshot);
      await expect.poll(() => reads).toBeGreaterThanOrEqual(2);
      await expect(page.locator(".tv-live")).toHaveText("● En vivo");
      await page.clock.pauseAt(
        new Date(await page.evaluate(() => Date.now() + 100)),
      );
      await page.evaluate(() => {
        const frame = document.querySelector(".broadcast-frame");
        if (!frame) throw new Error("Missing TV frame");
        const history = [frame.getAttribute("data-scene")];
        document.documentElement.dataset.sceneHistory = JSON.stringify(history);
        new MutationObserver((mutations) => {
          for (const mutation of mutations) {
            if (history.at(-1) !== mutation.oldValue)
              history.push(mutation.oldValue);
          }
          const scene = frame.getAttribute("data-scene");
          if (history.at(-1) !== scene) history.push(scene);
          document.documentElement.dataset.sceneHistory =
            JSON.stringify(history);
        }).observe(frame, {
          attributes: true,
          attributeFilter: ["data-scene"],
          attributeOldValue: true,
        });
      });
      await page.clock.runFor(3000);
      await expect(frame).toHaveAttribute("data-scene", "victory");
      await page.clock.runFor(1100);
      await expect(frame).toHaveAttribute("data-scene", "leaderboard");
      const row = page.locator(".tv-ranking-row").first();
      await row.evaluate((e) => {
        e.setAttribute("data-continuity", "retained");
      });
      await page.clock.runFor(1300);
      await expect(page.locator(".tv-ranking-row > strong").first()).toHaveText(
        "1",
      );
      await expect(page.locator(".tv-ranking-person b").first()).toHaveText(
        snapshot.currentCompetitionState.ranking[0]?.displayName ?? "",
      );

      // 25 concurrent participant notifications must not unmount the scoreboard.
      let release: () => void = () => {};
      response = () =>
        new Promise<void>((resolve) => {
          release = resolve;
        });
      const previousReads = reads;
      for (let i = 0; i < 25; i++) {
        snapshot.stateVersion = (BigInt(snapshot.stateVersion) + 1n).toString();
        snapshot.currentCompetitionState.stateVersion = snapshot.stateVersion;
        await event(page, "state.changed", snapshot);
      }
      await expect.poll(() => reads).toBeGreaterThan(previousReads);
      await expect(frame).toHaveAttribute("data-scene", "leaderboard");
      await expect(page.locator('[data-continuity="retained"]')).toHaveCount(1);
      await event(page, "error", snapshot);
      await expect(page.locator(".tv-live")).toContainText("Reconectando");
      await expect(page.locator('[data-continuity="retained"]')).toHaveCount(1);
      // A delayed response reports an earlier conservative server time.
      snapshot.serverTime = new Date(
        Date.parse(snapshot.sceneStartedAt) + 3900,
      ).toISOString();
      response = undefined;
      release();
      await event(page, "open", snapshot);
      await expect(page.locator(".tv-live")).toHaveText("● En vivo");
      await page.clock.runFor(500);
      await expect(frame).toHaveAttribute("data-scene", "leaderboard");
      await expect(page.locator('[data-continuity="retained"]')).toHaveCount(1);
      await expect(page.locator(".tv-ranking-row > strong").first()).toHaveText(
        "1",
      );
      await expect(page.locator(".tv-ranking-person b").first()).toHaveText(
        snapshot.currentCompetitionState.ranking[0]?.displayName ?? "",
      );
      const reconciledReads = reads;
      for (let i = 0; i < 25; i++) await event(page, "state.changed", snapshot);
      expect(reads).toBe(reconciledReads);
      await page.clock.runFor(13400);
      await expect(frame).toHaveAttribute("data-scene", "bracket");
      expect(
        await page.evaluate(() =>
          JSON.parse(document.documentElement.dataset.sceneHistory ?? "[]"),
        ),
      ).toEqual(["victory", "leaderboard", "bracket"]);

      // Only an explicit replay (new persisted scene version) restarts playback.
      snapshot.sceneVersion = (BigInt(snapshot.sceneVersion) + 1n).toString();
      snapshot.currentCompetitionState.sceneVersion = snapshot.sceneVersion;
      snapshot.serverTime = new Date(
        Date.parse(snapshot.sceneStartedAt) + 19300,
      ).toISOString();
      snapshot.sceneStartedAt = snapshot.serverTime;
      await event(page, "state.changed", snapshot);
      await expect(frame).toHaveAttribute("data-scene", "victory");
      await page.clock.runFor(4200);
      await expect(frame).toHaveAttribute("data-scene", "leaderboard");

      // A notified scene change hides the old result before the read completes.
      response = () =>
        new Promise<void>((resolve) => {
          release = resolve;
        });
      snapshot.sceneVersion = (BigInt(snapshot.sceneVersion) + 1n).toString();
      snapshot.currentCompetitionState.sceneVersion = snapshot.sceneVersion;
      snapshot.scene = "correction";
      snapshot.sceneData = {
        scene: "correction",
        message: "Resultado en revisión",
      };
      snapshot.refs = {
        matchId: null,
        attemptId: null,
        revisionId: null,
        participantId: null,
      };
      const beforeCorrection = reads;
      await event(page, "state.changed", snapshot);
      await expect.poll(() => reads).toBeGreaterThan(beforeCorrection);
      await expect(frame).toHaveAttribute("data-scene", "correction");
      response = undefined;
      release();
      await page.clock.runFor(1000);
      await expect(frame).toHaveAttribute("data-scene", "correction");
      expect(errors).toEqual([]);
    });
  });
}

test("joining or reloading a result uses its current phase without restarting the ceremony", async ({
  page,
}) => {
  const snapshot = victoryBroadcast();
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
  await page.route("**/api/editions/*/audio", (r) => r.fulfill({ json: [] }));
  await page.route("**/api/editions/1/broadcast", (r) =>
    r.fulfill({ json: snapshot }),
  );
  await page.route("**/api/editions/1/events", (r) =>
    r.fulfill({ contentType: "text/event-stream", body: "retry: 60000\n\n" }),
  );
  for (const [elapsed, scene] of [
    [6500, "leaderboard"],
    [20000, "bracket"],
  ] as const) {
    snapshot.serverTime = new Date(
      Date.parse(snapshot.sceneStartedAt) + elapsed,
    ).toISOString();
    await page.goto("/tv");
    await expect(page.locator(".broadcast-frame")).toHaveAttribute(
      "data-scene",
      scene,
    );
    if (scene === "leaderboard")
      await expect(page.locator(".tv-ranking-person b").first()).toHaveText(
        snapshot.currentCompetitionState.ranking[0]?.displayName ?? "",
      );
    await page.reload();
    await expect(page.locator(".broadcast-frame")).toHaveAttribute(
      "data-scene",
      scene,
    );
  }
});
