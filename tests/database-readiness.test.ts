import { expect, test } from "vitest";
import {
  checkDatabaseSchema,
  SchemaNotReady,
} from "../apps/server/src/db/readiness.js";

test.each(["42P01", "42703"])(
  "readiness rejects missing required schema (%s) without exposing the database error",
  async (code) => {
    const privateError = Object.assign(
      new Error("private connection and schema details"),
      { code },
    );
    const result = checkDatabaseSchema({
      query: async () => {
        throw privateError;
      },
    });
    await expect(result).rejects.toBeInstanceOf(SchemaNotReady);
    await expect(result).rejects.not.toThrow("private");
  },
);
test("schema probe accepts a migrated database and preserves other failure categories", async () => {
  await expect(
    checkDatabaseSchema({ query: async () => ({ rows: [] }) }),
  ).resolves.toBeUndefined();
  const permissionError = Object.assign(new Error("fixture denied"), {
    code: "42501",
  });
  await expect(
    checkDatabaseSchema({
      query: async () => {
        throw permissionError;
      },
    }),
  ).rejects.toBe(permissionError);
});
