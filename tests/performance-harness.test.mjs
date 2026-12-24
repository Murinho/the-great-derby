import { expect, test } from "vitest";
import { localDatabase, summary } from "../scripts/performance/metrics.mjs";

test("destructive performance setup refuses remote, useful and option-redirected databases", () => {
  for (const value of [
    "postgres://localhost/derby",
    "postgres://remote.invalid/derby_test",
    "https://localhost/derby_test",
    "postgres://localhost/derby_test?host=remote.invalid",
    "postgres://localhost/derby_test#ignored",
  ])
    expect(() => localDatabase(value)).toThrow();
  expect(localDatabase("postgres://127.0.0.1/derby_perf_test").pathname).toBe(
    "/derby_perf_test",
  );
});
test("nearest-rank percentiles are well defined for small and empty samples", () => {
  expect(summary([])).toEqual({
    n: 0,
    mean: 0,
    p50: 0,
    p95: 0,
    p99: 0,
    max: 0,
  });
  expect(summary([5, 1, 3, 2, 4])).toEqual({
    n: 5,
    mean: 3,
    p50: 3,
    p95: 5,
    p99: 5,
    max: 5,
  });
});
