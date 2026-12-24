import { expect, test, type Page } from "@playwright/test";
import { mockTVAudio } from "../fixtures/tv-audio.js";
import { BroadcastSnapshot } from "../../packages/contracts/src/tournament.js";
import { bracketBroadcast } from "../fixtures/tv-bracket.js";

function victoryBroadcast(count = 25) {
  const snapshot = bracketBroadcast(count, true);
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
      await mockTVAudio(page);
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
      await expect(page.locator(".tv-ranking-row strong").first()).toHaveText(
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
      await expect(page.locator(".tv-ranking-row strong").first()).toHaveText(
        "1",
      );
      await expect(page.locator(".tv-ranking-person b").first()).toHaveText(
        snapshot.currentCompetitionState.ranking[0]?.displayName ?? "",
      );
      const reconciledReads = reads;
      for (let i = 0; i < 25; i++) await event(page, "state.changed", snapshot);
      expect(reads).toBe(reconciledReads);
      await page.clock.runFor(19200);
      await event(page, "heartbeat", snapshot);
      await page.clock.runFor(19200);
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
        Date.parse(snapshot.sceneStartedAt) + 44300,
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
  await mockTVAudio(page);
  await page.route("**/api/editions/1/broadcast", (r) =>
    r.fulfill({ json: snapshot }),
  );
  await page.route("**/api/editions/1/events", (r) =>
    r.fulfill({ contentType: "text/event-stream", body: "retry: 60000\n\n" }),
  );
  for (const [elapsed, scene] of [
    [6500, "leaderboard"],
    [20500, "leaderboard"],
    [36500, "leaderboard"],
    [44000, "bracket"],
  ] as const) {
    snapshot.serverTime = new Date(
      Date.parse(snapshot.sceneStartedAt) + elapsed,
    ).toISOString();
    await page.goto("/tv");
    await expect(page.locator(".broadcast-frame")).toHaveAttribute(
      "data-scene",
      scene,
    );
    if (scene === "leaderboard") {
      const pageIndex = Math.floor((elapsed - 4000) / 8000);
      await expect(page.locator(".tv-ranking-person b").first()).toHaveText(
        snapshot.currentCompetitionState.ranking[pageIndex * 6]?.displayName ??
          "",
      );
    }
    await page.reload();
    await expect(page.locator(".broadcast-frame")).toHaveAttribute(
      "data-scene",
      scene,
    );
    if (scene === "leaderboard") {
      const pageIndex = Math.floor((elapsed - 4000) / 8000);
      await expect(page.locator(".tv-ranking-person b").first()).toHaveText(
        snapshot.currentCompetitionState.ranking[pageIndex * 6]?.displayName ??
          "",
      );
    }
  }
});

for (const count of [13, 25]) {
  for (const championship of [false, true]) {
    const nextScene = championship ? "awards" : "bracket";
    test(`victory shows all ${count} participants for eight seconds per page before ${nextScene}`, async ({
      page,
    }) => {
      // Assert page contents and duration without the initial rank-swap animation.
      await page.emulateMedia({ reducedMotion: "reduce" });
      const snapshot = victoryBroadcast(count);
      const state = snapshot.currentCompetitionState;
      if (championship) {
        state.championships.raceChampionId = state.participants[0]?.id ?? null;
        state.championships.coinChampionIds = state.participants
          .slice(1, 7)
          .map((p) => p.id);
      }
      await page.clock.install({ time: new Date(snapshot.serverTime) });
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
        r.fulfill({ json: snapshot }),
      );
      await page.route("**/api/editions/1/events", (r) =>
        r.fulfill({
          contentType: "text/event-stream",
          body: "retry: 60000\n\n",
        }),
      );
      await page.goto("/tv");
      const frame = page.locator(".broadcast-frame");
      const names = page.locator(".tv-ranking-person b");
      await expect(frame).toHaveAttribute("data-scene", "victory");
      await page.clock.pauseAt(
        new Date(await page.evaluate(() => Date.now() + 100)),
      );
      await page.evaluate(() => {
        const frame = document.querySelector(".broadcast-frame");
        if (!frame) throw new Error("Missing TV frame");
        const history: {
          scene: string | null;
          names: string[];
          time: number;
        }[] = [];
        const record = () => {
          const scene = frame.getAttribute("data-scene");
          const names = Array.from(
            frame.querySelectorAll(".tv-ranking-person b"),
            (e) => e.textContent ?? "",
          );
          const previous = history.at(-1);
          if (
            previous?.scene === scene &&
            JSON.stringify(previous.names) === JSON.stringify(names)
          )
            return;
          history.push({ scene, names, time: performance.now() });
          document.documentElement.dataset.pageHistory =
            JSON.stringify(history);
        };
        record();
        new MutationObserver(record).observe(frame, {
          attributes: true,
          attributeFilter: ["data-scene"],
          childList: true,
          subtree: true,
          characterData: true,
        });
      });
      await page.clock.runFor(4000);
      const seen: string[] = [];
      for (let offset = 0; offset < count; offset += 6) {
        const expected = state.ranking
          .slice(offset, offset + 6)
          .map((r) => r.displayName);
        await expect(frame).toHaveAttribute("data-scene", "leaderboard");
        await expect(names).toHaveText(expected);
        seen.push(...(await names.allTextContents()));
        await page.clock.runFor(8000);
      }
      expect(seen).toEqual(state.ranking.map((r) => r.displayName));
      await expect(frame).toHaveAttribute("data-scene", nextScene);
      const history: { scene: string; names: string[]; time: number }[] =
        await page.evaluate(() =>
          JSON.parse(document.documentElement.dataset.pageHistory ?? "[]"),
        );
      const pages = history.filter((entry) => entry.scene === "leaderboard");
      expect(pages.map((entry) => entry.names)).toEqual(
        Array.from({ length: Math.ceil(count / 6) }, (_, index) =>
          state.ranking
            .slice(index * 6, index * 6 + 6)
            .map((r) => r.displayName),
        ),
      );
      const end = history.find((entry) => entry.scene === nextScene);
      expect(end).toBeDefined();
      for (const [index, entry] of pages.entries()) {
        const next = pages[index + 1] ?? end;
        expect((next?.time ?? 0) - entry.time).toBe(8000);
      }
      if (championship) {
        const coinNames = page
          .locator(".tv-award")
          .nth(1)
          .locator(".tv-ribbon");
        await expect(coinNames).toHaveText(
          state.participants.slice(1, 3).map((p) => p.displayName),
        );
        await page.clock.runFor(8000);
        await expect(coinNames).toHaveText(
          state.participants.slice(3, 5).map((p) => p.displayName),
        );
      }
    });
  }
}
