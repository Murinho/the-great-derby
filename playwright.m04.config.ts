import { defineConfig } from "@playwright/test";
import base from "./playwright.config.js";
if (!base.webServer || Array.isArray(base.webServer))
  throw new Error("Expected one test server");
const server = base.webServer;
export default defineConfig({
  ...base,
  testDir: "tests/e2e-m04",
  webServer: {
    ...server,
    env: {
      ...server.env,
      APP_ORIGIN: process.env.E2E_ORIGIN ?? "http://localhost:3100",
    },
  },
  use: {
    ...base.use,
    baseURL: process.env.E2E_ORIGIN ?? "http://localhost:3100",
    ignoreHTTPSErrors: true,
    browserName: process.env.E2E_BROWSER === "webkit" ? "webkit" : "chromium",
  },
});
