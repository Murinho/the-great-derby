import { expect, test } from "vitest";
import { advancePresentationTime } from "../apps/web/src/lib/presentation-clock.js";

test("presentation advances continuously when a slower refetch adjusts the server clock backward", () => {
  const start = { key: "scene:1", elapsed: 5400, local: 10000 };
  const next = advancePresentationTime(start, start.key, 3900, 10500);
  expect(next.elapsed).toBe(5900);
  expect(advancePresentationTime(next, start.key, 4000, 11000).elapsed).toBe(
    6400,
  );
});

test("late join and foreground catch up without replaying previous phases", () => {
  const start = { key: "scene:1", elapsed: 12000, local: 1000 };
  const next = advancePresentationTime(start, start.key, 19000, 1100);
  expect(next.elapsed).toBe(19000);
  expect(advancePresentationTime(next, start.key, 18000, 1200).elapsed).toBe(
    19100,
  );
  expect(advancePresentationTime(next, start.key, 12000, 121100).elapsed).toBe(
    139000,
  );
});

test("explicit scene/revision changes reset immediately; unrelated refreshes do not", () => {
  const old = { key: "scene:1", elapsed: 19000, local: 1000 };
  expect(advancePresentationTime(old, "scene:2", 0, 1100).elapsed).toBe(0);
  expect(advancePresentationTime(old, "scene:2", 7000, 1100).elapsed).toBe(
    7000,
  );
  expect(advancePresentationTime(old, "scene:2", -100, 1100).elapsed).toBe(0);
});
