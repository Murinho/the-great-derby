import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { HttpError, request } from "../apps/web/src/lib/http.js";
import { DirectoryDTO } from "../packages/contracts/src/auth.js";
import { LiveResponse } from "../packages/contracts/src/index.js";

const dispatch = vi.fn();
beforeEach(() => {
  vi.stubGlobal("window", {
    location: { origin: "https://derby.test" },
    dispatchEvent: dispatch,
  });
  dispatch.mockClear();
});
afterEach(() => vi.unstubAllGlobals());
test("client refuses external destinations, sends same-origin cookies and accepts 204", async () => {
  const fetcher = vi.fn(async () => new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetcher);
  await expect(
    request("https://evil.test", LiveResponse.nullable(), "POST", {
      secret: "fixture",
    }),
  ).rejects.toThrow("Same-origin");
  expect(fetcher).not.toHaveBeenCalled();
  expect(
    await request("/api/auth/logout", LiveResponse.nullable(), "POST"),
  ).toBeNull();
  expect(fetcher).toHaveBeenCalledWith(
    "/api/auth/logout",
    expect.objectContaining({
      credentials: "same-origin",
      mode: "same-origin",
      referrerPolicy: "strict-origin",
      redirect: "error",
      cache: "no-store",
    }),
  );
});
test("ambiguous transport failure is never retried and successful malformed output is rejected", async () => {
  const fetcher = vi
    .fn()
    .mockRejectedValueOnce(new TypeError("fixture lost response"));
  vi.stubGlobal("fetch", fetcher);
  await expect(
    request("/api/admin/participants", LiveResponse, "POST", { fixture: true }),
  ).rejects.toBeInstanceOf(TypeError);
  expect(fetcher).toHaveBeenCalledTimes(1);
  fetcher.mockResolvedValueOnce(
    new Response(JSON.stringify({ status: "ok", secret: "unexpected" }), {
      status: 200,
    }),
  );
  await expect(
    request("/api/admin/participants", LiveResponse),
  ).rejects.toThrow();
});
test("401 clears private state but rejected login does not replace an existing identity", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            code: "SESSION_REVOKED",
            message: "Sesión revocada",
            requestId: "fixture",
          }),
          { status: 401 },
        ),
    ),
  );
  await expect(
    request("/api/admin/participants", DirectoryDTO),
  ).rejects.toBeInstanceOf(HttpError);
  expect(dispatch).toHaveBeenCalledTimes(1);
  await expect(
    request("/api/auth/login", LiveResponse, "POST", {
      accessCode: "ABCDEFGHJK",
      pin: "000042",
    }),
  ).rejects.toBeInstanceOf(HttpError);
  expect(dispatch).toHaveBeenCalledTimes(1);
  const cancelled = new AbortController();
  cancelled.abort();
  await expect(
    request(
      "/api/admin/participants",
      DirectoryDTO,
      "GET",
      undefined,
      cancelled.signal,
    ),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(dispatch).toHaveBeenCalledTimes(1);
});
