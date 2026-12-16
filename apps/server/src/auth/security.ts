import { z } from "zod";
export class AuthError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    public readonly retryAfter?: number,
  ) {
    super(code);
  }
}
const Settings = z
  .strictObject({
    origin: z
      .url()
      .refine(
        (v) =>
          new URL(v).origin === v &&
          (v.startsWith("https://") ||
            /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(v)),
      ),
    hmacKey: z.string().min(32),
    pepper: z.string().min(32),
    familyKey: z.string().min(16).max(128),
  })
  .refine((v) => v.hmacKey !== v.pepper);
export type AuthSettings = z.infer<typeof Settings>;
export function parseAuthSettings(env: NodeJS.ProcessEnv): AuthSettings {
  const result = Settings.safeParse({
    origin: env.APP_ORIGIN,
    hmacKey: env.AUTH_HMAC_KEY,
    pepper: env.AUTH_PEPPER,
    familyKey: env.FAMILY_ACCESS_KEY,
  });
  if (!result.success) throw new Error("Invalid authentication configuration");
  if (
    env.NODE_ENV === "production" &&
    !result.data.origin.startsWith("https://")
  )
    throw new Error("HTTPS origin required");
  return result.data;
}
export function backoff(failures: number): number {
  return failures < 5 ? 0 : Math.min(900, 60 * 2 ** Math.min(4, failures - 5));
}
// Capacity is bounded; saturated buckets reject new keys rather than evicting protection.
export class WindowLimiter {
  private readonly entries = new Map<
    string,
    { count: number; until: number }
  >();
  constructor(
    private readonly maximum: number,
    private readonly windowMs: number,
    private readonly capacity = 4096,
  ) {}
  take(key: string, now = Date.now()): void {
    for (const [k, v] of this.entries)
      if (v.until <= now) this.entries.delete(k);
    let entry = this.entries.get(key);
    if (!entry) {
      if (this.entries.size >= this.capacity)
        throw new AuthError(429, "RATE_LIMITED", 60);
      entry = { count: 0, until: now + this.windowMs };
      this.entries.set(key, entry);
    }
    if (++entry.count > this.maximum)
      throw new AuthError(
        429,
        "RATE_LIMITED",
        Math.max(1, Math.ceil((entry.until - now) / 1000)),
      );
  }
}
export class IdentityLimiter {
  private readonly entries = new Map<
    string,
    { failures: number; locked: number; expires: number }
  >();
  check(key: string, now = Date.now()): void {
    for (const [k, v] of this.entries)
      if (v.expires <= now) this.entries.delete(k);
    const entry = this.entries.get(key);
    if (entry && entry.locked > now)
      throw new AuthError(
        429,
        "RATE_LIMITED",
        Math.ceil((entry.locked - now) / 1000),
      );
    if (!entry && this.entries.size >= 4096)
      throw new AuthError(429, "RATE_LIMITED", 60);
  }
  fail(key: string, now = Date.now()): void {
    this.check(key, now);
    const failures = (this.entries.get(key)?.failures ?? 0) + 1;
    this.entries.set(key, {
      failures,
      locked: now + backoff(failures) * 1000,
      expires: now + 3600_000,
    });
  }
}
