import { defineConfig } from "@playwright/test";
import base from "./playwright.tv.config.js";
export default defineConfig({
  ...base,
  testMatch: "participant-bracket.spec.ts",
});
