import { describe, expect, it } from "vitest";
import {
  compactRating,
  rosterRating,
} from "../apps/web/src/lib/roster-rating.js";

describe("roster Elo presentation", () => {
  it.each([
    ["1534.320658840940", "1534"],
    ["1579.517920006308", "1580"],
    ["1596.746254818764", "1597"],
    ["1200.000000000000", "1200"],
    ["1200.000000000001", "1200"],
    ["1799.999999999999", "1800"],
    ["1800.000000000000", "1800"],
    ["1499.499999999999", "1499"],
    ["1499.500000000000", "1500"],
  ])("formats %s as %s without changing the rating", (rating, expected) => {
    expect(rosterRating(rating)).toBe(expected);
  });

  it.each([
    "0.000000000000",
    "1199.999999999999",
    "1800.000000000001",
    "99999999.999999999999",
    "-12.500000000000",
    "-0.100000000000",
    null,
    "",
    "NaN",
    "Infinity",
    "1500oops",
    "1500.0000000000001",
  ])("does not display or default invalid Elo %s", (rating) => {
    expect(rosterRating(rating)).toBe("—");
    expect(compactRating(rating)).toBe("—");
  });

  it.each([
    ["1200.000000000000", "1200"],
    ["1200.000000000001", "1200.000000000001"],
    ["1500.250000000000", "1500.25"],
    ["1799.999999999999", "1799.999999999999"],
    ["1800.000000000000", "1800"],
  ])(
    "preserves valid Elo %s in the admin display as %s",
    (rating, expected) => {
      expect(compactRating(rating)).toBe(expected);
    },
  );
});
