import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "tests/e2e",
  use: { baseURL: "http://127.0.0.1:3100" },
  webServer: {
    command: "pnpm start",
    url: "http://127.0.0.1:3100/health/live",
    env: {
      PORT: "3100",
      NODE_ENV: "production",
      DATABASE_URL: "postgres://unused:unused@localhost:1/unused",
    },
    reuseExistingServer: false,
  },
});
