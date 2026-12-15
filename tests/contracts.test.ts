import fc from "fast-check";
import { expect, test } from "vitest";
import { parseConfig } from "../apps/server/src/config.js";
import {
  Coins,
  Elo,
  ErrorEnvelope,
  Id,
  LedgerDelta,
  OperationId,
  Probability,
  StateVersion,
} from "../packages/contracts/src/index.js";

test("canonical integers preserve arbitrary precision", () => {
  fc.assert(
    fc.property(fc.bigInt({ min: 0n, max: 10n ** 700n }), (n) => {
      expect(Coins.parse(n.toString())).toBe(n.toString());
    }),
  );
  expect(StateVersion.parse("9007199254740993")).toBe("9007199254740993");
  for (const s of ["-1", "01", "1.0", "1e3", " NaN", "Infinity", "+1", ""])
    expect(Coins.safeParse(s).success).toBe(false);
  for (const s of ["-0", "+1", "01"])
    expect(LedgerDelta.safeParse(s).success).toBe(false);
  expect(StateVersion.safeParse("9223372036854775808").success).toBe(false);
});
test("IDs, decimal precision and errors", () => {
  for (const n of [0, -1, 1.5, 2147483648])
    expect(Id.safeParse(n).success).toBe(false);
  expect(OperationId.safeParse("not-uuid").success).toBe(false);
  expect(Elo.parse("1500.000000000000")).toBe("1500.000000000000");
  expect(Elo.safeParse("1500.1").success).toBe(false);
  expect(
    Probability.safeParse("0.500000000000000000000000000000").success,
  ).toBe(true);
  expect(
    ErrorEnvelope.safeParse({
      code: "INTERNAL_ERROR",
      message: "Error",
      requestId: "abc",
    }).success,
  ).toBe(true);
});
test("configuration validates early without secrets", () => {
  expect(parseConfig({ DATABASE_URL: "postgres://local/db" }).PORT).toBe(3000);
  expect(() => parseConfig({ DATABASE_URL: "secret", PORT: "0" })).toThrow(
    "Invalid environment",
  );
  try {
    parseConfig({ DATABASE_URL: "private-secret" });
  } catch (e) {
    expect(String(e)).not.toContain("private-secret");
  }
});
