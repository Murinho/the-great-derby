import { defineConfig } from "@playwright/test";
import base from "./playwright.tv.config.js";

// Read-only API fixtures; this visual/interaction suite needs no database reset.
export default defineConfig({
  ...base,
  testDir: "tests",
  testMatch: [
    "e2e/participant-navigation.spec.ts",
    "e2e/participant-profile.spec.ts",
    "e2e/participant-classification.spec.ts",
    "e2e/betting-summary.spec.ts",
    "e2e/participant-design.spec.ts",
    "e2e-m04/confirmed-prediction.spec.ts",
    "e2e-m05/latest-winner.spec.ts",
    "e2e-m07/participant-bracket.spec.ts",
    "e2e-m07/participant-roster.spec.ts",
  ],
});
