import { defineConfig } from "@playwright/test";
import base from "./playwright.m05.config.js";
export default defineConfig({ ...base, testDir: "tests/e2e-m07", workers: 1 });
