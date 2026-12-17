import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
// Unit tests must exercise workspace sources even on a clean checkout before build.
export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^@derby\/contracts\/tournament$/,
        replacement: fileURLToPath(
          new URL("./packages/contracts/src/tournament.ts", import.meta.url),
        ),
      },
      {
        find: /^@derby\/domain$/,
        replacement: fileURLToPath(
          new URL("./packages/domain/src/index.ts", import.meta.url),
        ),
      },
      {
        find: /^@derby\/contracts\/auth$/,
        replacement: fileURLToPath(
          new URL("./packages/contracts/src/auth.ts", import.meta.url),
        ),
      },
      {
        find: /^@derby\/contracts$/,
        replacement: fileURLToPath(
          new URL("./packages/contracts/src/index.ts", import.meta.url),
        ),
      },
    ],
  },
});
