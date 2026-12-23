import { ErrorEnvelope } from "@derby/contracts";
import type { z } from "zod";
import { recordServerTime } from "./clock.js";
export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
  ) {
    super(code);
  }
}
export async function request<T>(
  path: string,
  schema: z.ZodType<T>,
  method = "GET",
  body?: unknown,
  signal?: AbortSignal,
  headers: Record<string, string> = {},
  timeoutMs = 15_000,
): Promise<T> {
  const target = new URL(path, window.location.origin);
  if (!path.startsWith("/") || target.origin !== window.location.origin)
    throw new Error("Same-origin request required");
  const sent = performance.now();
  const response = await fetch(path, {
    method,
    credentials: "same-origin",
    mode: "same-origin",
    // WebKit derives Origin:null for non-CORS writes under no-referrer.
    // Send only our origin as referrer; external targets and redirects stay forbidden.
    referrerPolicy: "strict-origin",
    redirect: "error",
    cache: "no-store",
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
      : AbortSignal.timeout(timeoutMs),
    headers: {
      ...(body === undefined || body instanceof FormData
        ? {}
        : { "Content-Type": "application/json" }),
      ...headers,
    },
    ...(body === undefined
      ? {}
      : { body: body instanceof FormData ? body : JSON.stringify(body) }),
  });
  if (signal?.aborted) throw new DOMException("Aborted request", "AbortError");
  if (!response.ok) {
    if (
      response.status === 401 &&
      ![
        "/api/auth/session",
        "/api/auth/login",
        "/api/auth/family-login",
      ].includes(path)
    )
      window.dispatchEvent(new Event("auth-lost"));
    const error = ErrorEnvelope.safeParse(await response.json());
    throw new HttpError(
      response.status,
      error.success ? error.data.code : "INTERNAL_ERROR",
    );
  }
  const value = schema.parse(
    response.status === 204 ? null : await response.json(),
  );
  if (value && typeof value === "object") {
    const v = value as Record<string, unknown>;
    const serverTime =
      v.serverTime ??
      (v.publicState as Record<string, unknown> | undefined)?.serverTime;
    if (typeof serverTime === "string")
      recordServerTime(serverTime, sent, performance.now());
  }
  return value;
}
export function get<T>(
  path: string,
  schema: z.ZodType<T>,
  signal?: AbortSignal,
) {
  return request(path, schema, "GET", undefined, signal);
}
