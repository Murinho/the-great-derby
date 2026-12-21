import { describe, expect, it } from "vitest";
import { rosterRating } from "../apps/web/src/lib/roster-rating.js";

describe("roster Elo presentation", () => {
  it.each([
    ["1534.320658840940", "1534"],
    ["1579.517920006308", "1580"],
    ["1596.746254818764", "1597"],
    ["0.000000000000", "0"],
    ["1499.499999999999", "1499"],
    ["1499.500000000000", "1500"],
    ["99999999.999999999999", "100000000"],
    ["-12.500000000000", "−13"],
    ["-0.100000000000", "0"],
    [null, "—"],
    ["", "—"],
    ["NaN", "—"],
    ["Infinity", "—"],
    ["1500oops", "—"],
    ["1500.0000000000001", "—"],
  ])("formats %s as %s without changing the rating", (rating, expected) => {
    expect(rosterRating(rating)).toBe(expected);
  });
});
