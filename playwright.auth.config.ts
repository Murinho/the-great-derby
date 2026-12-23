import { defineConfig } from "@playwright/test";
import base from "./playwright.tv.config.js";

// Authentication recovery uses intercepted responses and needs no database.
export default defineConfig({
  ...base,
  testDir: "tests/e2e",
  testMatch: "auth-recovery.spec.ts",
});
