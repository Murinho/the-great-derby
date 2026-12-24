import { expect, test } from "vitest";
import { coins } from "../apps/web/src/lib/coins.js";

test.each([
  ["0", "$0"],
  ["250", "$250"],
  [1234n, "$1,234"],
  ["-1234", "-$1,234"],
  [-250n, "-$250"],
  ["9007199254740993", "$9,007,199,254,740,993"],
  [
    "123456789012345678901234567890",
    "$123,456,789,012,345,678,901,234,567,890",
  ],
] as const)("fictional currency %s displays as %s", (value, expected) => {
  expect(coins(value)).toBe(expected);
});
