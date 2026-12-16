import assert from "node:assert/strict";
import { DEFAULT_CHARACTER } from "../packages/contracts/src/auth.js";

const base = process.env.SMOKE_BASE_URL ?? "http://localhost:3212";
if (!["localhost", "127.0.0.1"].includes(new URL(base).hostname))
  throw new Error("Local smoke URL required");
const origin = process.env.APP_ORIGIN ?? "https://derby.test";
async function call(
  path: string,
  method = "GET",
  body?: unknown,
  cookie?: string,
) {
  return fetch(`${base}${path}`, {
    method,
    headers: {
      Origin: origin,
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}
const response = await call("/api/auth/login", "POST", {
  accessCode: "ABCDEFGHJK",
  pin: "fictional-admin-secret-123",
});
assert.equal(response.status, 200);
const adminCookie = response.headers.get("set-cookie")?.split(";")[0];
assert.ok(adminCookie);
const created = await call(
  "/api/admin/participants",
  "POST",
  {
    defaultDisplayName: "Docker ficticio",
    defaultNickname: null,
    defaultCharacter: DEFAULT_CHARACTER,
    accessCode: "BCDEFGHJKL",
    pin: "000042",
  },
  adminCookie,
);
assert.equal(created.status, 201);
const participant = await created.json();
const login = await call("/api/auth/login", "POST", {
  accessCode: "BCDEFGHJKL",
  pin: "000042",
});
assert.equal(login.status, 200);
const cookie = login.headers.get("set-cookie")?.split(";")[0];
assert.ok(cookie);
assert.match(
  login.headers.get("set-cookie") ?? "",
  /Secure; HttpOnly; SameSite=Strict/,
);
assert.equal(
  (await call("/api/admin/participants", "GET", undefined, cookie)).status,
  403,
);
assert.equal(
  (
    await call(
      `/api/admin/accounts/${participant.account.id}/reset-credentials`,
      "POST",
      { pin: "000043" },
      adminCookie,
    )
  ).status,
  200,
);
assert.equal(
  (await call("/api/auth/session", "GET", undefined, cookie)).status,
  401,
);
const family = await call("/api/auth/family-login", "POST", {
  editionId: 1,
  accessKey: "e2e-family-fictional-key",
});
assert.equal(family.status, 200);
const familyCookie = family.headers.get("set-cookie")?.split(";")[0];
assert.ok(familyCookie);
assert.equal(
  (await call("/api/admin/participants", "GET", undefined, familyCookie))
    .status,
  403,
);
assert.equal(
  (await call("/api/auth/logout", "POST", undefined, adminCookie)).status,
  204,
);
for (const [path, status] of [
  ["/health/live", 200],
  ["/health/ready", 200],
  ["/", 200],
  ["/admin", 200],
  ["/tv", 200],
  ["/api/missing", 404],
  ["/health/missing", 404],
  ["/assets/missing.js", 404],
  ["/docs", 404],
] as const)
  assert.equal((await call(path)).status, status);
console.log(
  "Docker auth, reset, revocation, family, permissions, health and SPA smoke passed",
);
