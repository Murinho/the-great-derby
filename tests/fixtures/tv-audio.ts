import type { Page } from "@playwright/test";
import type { BroadcastAudioPlayback } from "../../packages/contracts/src/tournament.js";

/** Scene-only browser fixtures have no backend or uploaded soundtrack. */
export async function mockTVAudio(page: Page) {
  const playback: BroadcastAudioPlayback = {
    version: "0",
    transportVersion: "0",
    trackId: null,
    playing: false,
    volume: 35,
    updatedAt: "2026-12-24T00:00:00.000Z",
    serverTime: "2026-12-24T00:00:00.000Z",
  };
  await page.route("**/api/editions/*/audio", (route) =>
    route.fulfill({ json: [] }),
  );
  await page.route("**/api/editions/*/audio/playback", (route) =>
    route.fulfill({ json: playback }),
  );
}
