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

test("bounded IP windows, identity backoff escalation and recovery", async () => {
  const { WindowLimiter, IdentityLimiter, backoff } = await import(
    "../apps/server/src/auth/security.js"
  );
  expect([4, 5, 6, 7, 8, 9, 100].map(backoff)).toEqual([
    0, 60, 120, 240, 480, 900, 900,
  ]);
  const window = new WindowLimiter(2, 1000, 1);
  window.take("ip", 0);
  window.take("ip", 0);
  expect(() => window.take("ip", 0)).toThrow();
  expect(() => window.take("other", 0)).toThrow();
  expect(() => window.take("other", 1001)).not.toThrow();
  const identity = new IdentityLimiter();
  for (let i = 0; i < 5; i++) identity.fail("x", 0);
  expect(() => identity.check("x", 1000)).toThrow();
  expect(() => identity.check("x", 60001)).not.toThrow();
  identity.fail("x", 60001);
  expect(() => identity.check("x", 60002)).toThrow();
  expect(() => identity.check("x", 180002)).not.toThrow();
});

test("native hash rejection releases capacity for subsequent four operations", async () => {
  const hasher = new CredentialHasher("p".repeat(32));
  // Exercise a synchronous native argument-validation failure inside the async wrapper.
  await expect(hasher.hash(undefined as unknown as string)).rejects.toThrow();
  await expect(
    Promise.all(Array.from({ length: 4 }, () => hasher.hash("000042"))),
  ).resolves.toHaveLength(4);
});

test("asynchronous native callback failure also releases the shared hash capacity", async () => {
  const { argon2 } = await import("node:crypto");
  let first = true;
  const hasher = new CredentialHasher(
    "p".repeat(32),
    (algorithm, parameters, callback) => {
      if (first) {
        first = false;
        queueMicrotask(() =>
          callback(new Error("fixture native failure"), Buffer.alloc(0)),
        );
      } else argon2(algorithm, parameters, callback);
    },
  );
  await expect(hasher.hash("000042")).rejects.toThrow(
    "Credential hashing failed",
  );
  const hashes = await Promise.all(
    Array.from({ length: 4 }, () => hasher.hash("000042")),
  );
  expect(hashes).toHaveLength(4);
  expect(await hasher.verify("000042", hashes[0] ?? "")).toBe(true);
});
