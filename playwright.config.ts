import { defineConfig } from "@playwright/test";
export default defineConfig({
  testIgnore: "photos.spec.ts",
  testDir: "tests/e2e",
  use: { baseURL: "http://localhost:3100" },
  webServer: {
    command: "pnpm exec tsx scripts/e2e-fixtures.ts && pnpm start",
    url: "http://localhost:3100/health/live",
    env: {
      PORT: "3100",
      NODE_ENV: "development",
      APP_ORIGIN: "http://localhost:3100",
      AUTH_HMAC_KEY: "e2e-fictional-hmac-key-000000000000",
      AUTH_PEPPER: "e2e-fictional-pepper-00000000000000",
      FAMILY_ACCESS_KEY: "e2e-family-fictional-key",
      TEST_DATABASE_URL:
        process.env.TEST_DATABASE_URL ??
        "postgres://derby:local_only@localhost:5433/derby_test",
      DATABASE_URL:
        process.env.TEST_DATABASE_URL ??
        "postgres://derby:local_only@localhost:5433/derby_test",
    },
    reuseExistingServer: false,
  },
});
