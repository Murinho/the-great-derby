import { defineConfig } from "@playwright/test";
import base from "./playwright.config.js";
if (!base.webServer || Array.isArray(base.webServer))
  throw new Error("Expected one test server");
const origin = process.env.E2E_ORIGIN ?? "http://localhost:3100";
// This scenario starts an edition. Keep it isolated from the tournament suite,
// since only one in-progress edition may exist in the shared test database.
export default defineConfig({
  ...base,
  use: { ...base.use, baseURL: origin },
  webServer: {
    ...base.webServer,
    env: { ...base.webServer.env, APP_ORIGIN: origin },
  },
  testIgnore: [],
  testMatch: "photos.spec.ts",
  workers: 1,
});
