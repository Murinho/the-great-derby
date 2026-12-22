import { defineConfig } from "@playwright/test";
import base from "./playwright.config.js";
// This scenario starts an edition. Keep it isolated from the tournament suite,
// since only one in-progress edition may exist in the shared test database.
export default defineConfig({
  ...base,
  testIgnore: [],
  testMatch: "photos.spec.ts",
  workers: 1,
});
