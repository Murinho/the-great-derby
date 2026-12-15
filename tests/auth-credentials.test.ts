import { expect, test } from "vitest";
import {
  accessCodeDigest,
  CredentialHasher,
  generateAccessCode,
  generatePlayerPin,
  generateSessionToken,
  generateStrongCredential,
  HashCapacityError,
  tokenDigest,
} from "../apps/server/src/auth/credentials.js";

test("credential formats and keyed lookup do not expose plaintext", () => {
  for (let i = 0; i < 100; i++) {
    expect(generateAccessCode()).toMatch(
      /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{10}$/,
    );
    expect(generatePlayerPin()).toMatch(/^\d{6}$/);
    expect(generateStrongCredential().length).toBeGreaterThanOrEqual(20);
  }
  const a = accessCodeDigest("ABCDEFGHJK", "a".repeat(32));
  expect(a).toHaveLength(32);
  expect(a.equals(accessCodeDigest("ABCDEFGHJK", "a".repeat(32)))).toBe(true);
  expect(a.equals(accessCodeDigest("ABCDEFGHJK", "b".repeat(32)))).toBe(false);
  const token = generateSessionToken();
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(tokenDigest(token)).toHaveLength(32);
});
test("real asynchronous Argon2id verifies leading zero PIN, independent salts and pepper", async () => {
  const hasher = new CredentialHasher("p".repeat(32));
  const first = await hasher.hash("000042");
  const second = await hasher.hash("000042");
  expect(first).not.toBe(second);
  expect(first).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  expect(await hasher.verify("000042", first)).toBe(true);
  expect(await hasher.verify("42", first)).toBe(false);
  expect(
    await new CredentialHasher("q".repeat(32)).verify("000042", first),
  ).toBe(false);
  expect(await hasher.verify("000042", "invalid")).toBe(false);
});
test("hash operations reject excess concurrency and release capacity", async () => {
  const hasher = new CredentialHasher("p".repeat(32));
  const pending = Array.from({ length: 4 }, () => hasher.hash("000042"));
  await expect(hasher.hash("000042")).rejects.toBeInstanceOf(HashCapacityError);
  await Promise.all(pending);
  await expect(hasher.hash("000042")).resolves.toMatch(/^\$argon2id/);
});

test("strict auth contracts reject role injection and invalid catalog keys", async () => {
  const { LoginInput, PlayerPin, Character, DEFAULT_CHARACTER, SessionDTO } =
    await import("../packages/contracts/src/auth.js");
  expect(PlayerPin.parse("000042")).toBe("000042");
  expect(
    LoginInput.safeParse({
      accessCode: "ABCDEFGHJK",
      pin: "000042",
      role: "admin",
    }).success,
  ).toBe(false);
  expect(
    Character.safeParse({
      ...DEFAULT_CHARACTER,
      horse: "https://example.com/photo",
    }).success,
  ).toBe(false);
  expect(
    SessionDTO.safeParse({
      kind: "family_viewer",
      editionId: 1,
      accountId: 1,
      expiresAt: "2026-12-15T00:00:00.000Z",
      permissions: ["edition.read"],
    }).success,
  ).toBe(false);
});
