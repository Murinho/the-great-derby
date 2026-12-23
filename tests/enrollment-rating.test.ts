import { expect, test } from "vitest";
import { enrollmentRating } from "../apps/web/src/lib/enrollment-rating.js";

test("new racers use 1500 by default and explicit overrides use exact organizer-assigned ratings", () => {
  for (const raw of ["1500", "1500.0", "1500.000000000000"])
    expect(enrollmentRating(true, raw)).toEqual({
      initialRating: "1500.000000000000",
      ratingSource: "new_default",
      ratingSourceEditionId: null,
    });
  for (const raw of ["1200.000000000001", "1800.000000000000"])
    expect(enrollmentRating(true, raw)).toEqual({
      initialRating: raw,
      ratingSource: "custom",
      ratingSourceEditionId: null,
    });
  expect(enrollmentRating(true, "1750.25")?.initialRating).toBe(
    "1750.250000000000",
  );
});
test("eligibility-only edits retain validated historical provenance", () => {
  for (const ratingSource of [
    "carried_forward",
    "historical_manual",
  ] as const) {
    const previous = {
      initialRating: "1600.000000000000",
      ratingSource,
      ratingSourceEditionId: 17,
    };
    expect(enrollmentRating(true, "1600", previous)).toEqual(previous);
    expect(enrollmentRating(true, "1600.000000000000", previous)).toEqual(
      previous,
    );
  }
  const assigned = {
    initialRating: "1500.000000000000",
    ratingSource: "custom" as const,
    ratingSourceEditionId: null,
  };
  expect(enrollmentRating(true, "1500", assigned)).toEqual(assigned);
});
test("changing a historical rating clears its old source reference instead of claiming unvalidated history", () => {
  const previous = {
    initialRating: "1600.000000000000",
    ratingSource: "carried_forward" as const,
    ratingSourceEditionId: 17,
  };
  for (const raw of ["1601", "1500"])
    expect(enrollmentRating(true, raw, previous)).toEqual({
      initialRating: `${raw}.000000000000`,
      ratingSource: "custom",
      ratingSourceEditionId: null,
    });
});
test("non-racers clear rating metadata and can become new racers without a historical reference", () => {
  expect(
    enrollmentRating(false, "invalid", {
      initialRating: "1600.000000000000",
      ratingSource: "historical_manual",
      ratingSourceEditionId: 17,
    }),
  ).toEqual({
    initialRating: null,
    ratingSource: null,
    ratingSourceEditionId: null,
  });
  expect(
    enrollmentRating(true, "1500", {
      initialRating: null,
      ratingSource: null,
      ratingSourceEditionId: null,
    })?.ratingSource,
  ).toBe("new_default");
  expect(enrollmentRating(false, "")).toEqual({
    initialRating: null,
    ratingSource: null,
    ratingSourceEditionId: null,
  });
});
test("invalid, out-of-range or excessive-scale Elo is rejected without rounding", () => {
  for (const raw of [
    "",
    "1199.999999999999",
    "1800.000000000001",
    "1500.0000000000001",
    "NaN",
    "Infinity",
    "1.5e3",
    "01500",
    "-1500",
    "1500.",
    " 1500 ",
  ])
    expect(enrollmentRating(true, raw), raw).toBeNull();
});
