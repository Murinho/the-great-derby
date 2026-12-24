import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "tests/e2e-m07",
  testMatch: [
    "tv-bracket.spec.ts",
    "tv-match.spec.ts",
    "tv-playback.spec.ts",
    "tv-leaderboard.spec.ts",
  ],
  workers: 1,
  use: { baseURL: "http://localhost:5178", reducedMotion: "reduce" },
  webServer: {
    command:
      "pnpm --filter @derby/web dev --host 127.0.0.1 --port 5178 --strictPort",
    url: "http://localhost:5178",
    reuseExistingServer: false,
  },
});
