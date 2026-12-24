import {
  Heartbeat,
  SessionRevoked,
  StateChanged,
} from "@derby/contracts/tournament";

export type Versions = { stateVersion: string; sceneVersion: string };
export function versionsOf(value: unknown): Versions | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (v.state) return versionsOf(v.state);
  if (v.publicState) return versionsOf(v.publicState);
  return typeof v.stateVersion === "string" &&
    typeof v.sceneVersion === "string"
    ? { stateVersion: v.stateVersion, sceneVersion: v.sceneVersion }
    : null;
}
export function older(a: Versions, b: Versions) {
  return (
    BigInt(a.stateVersion) < BigInt(b.stateVersion) ||
    BigInt(a.sceneVersion) < BigInt(b.sceneVersion)
  );
}
export function monotonic<T>(previous: unknown, next: T): T {
  const a = versionsOf(previous),
    b = versionsOf(next);
  return a && b && older(b, a) ? (previous as T) : next;
}
export type SyncStatus = {
  connected: boolean;
  fresh: boolean;
  stale: boolean;
  observedSceneVersion: string;
};
type Source = Pick<EventTarget, "addEventListener"> & { close: () => void };
/** One owner per surface. Dirty updates survive an in-flight reconciliation;
 * transport health and reconciled data freshness are independent. */
export class EditionSynchronization {
  highest: Versions = { stateVersion: "0", sceneVersion: "0" };
  private source: Source;
  private stopped = false;
  private connected = false;
  private lastValid = 0;
  private started = Date.now();
  private dirty = false;
  private running = false;
  private queued = false;
  private timer: ReturnType<typeof setInterval>;
  private retry?: ReturnType<typeof setTimeout>;
  constructor(
    private options: {
      editionId: number;
      source: () => Source;
      refresh: () => Promise<unknown>;
      reads: () => {
        versions: Versions | null;
        fetching: boolean;
        failed: boolean;
      }[];
      active: () => boolean;
      status: (status: SyncStatus) => void;
      revoke: () => void;
      clock?: () => number;
    },
  ) {
    this.started = this.now();
    this.source = options.source();
    this.source.addEventListener("open", () => {
      if (this.stopped) return;
      this.connected = true;
      this.lastValid = this.now();
      this.request();
    });
    this.source.addEventListener("error", () => {
      if (this.stopped) return;
      this.connected = false;
      // Keep last valid timestamp: fallback starts after 30 s, not immediately.
      this.report();
    });
    this.source.addEventListener("state.changed", (e) =>
      this.event(e as MessageEvent, false),
    );
    this.source.addEventListener("heartbeat", (e) =>
      this.event(e as MessageEvent, true),
    );
    this.source.addEventListener("session.revoked", (e) => {
      try {
        if (
          !SessionRevoked.safeParse(JSON.parse((e as MessageEvent).data))
            .success
        )
          return;
        this.stop();
        options.revoke();
      } catch {
        /* invalid event cannot revoke identity */
      }
    });
    this.timer = setInterval(() => {
      if (this.stopped) return;
      const stale = this.now() - (this.lastValid || this.started) >= 30000;
      if (stale && options.active()) this.request();
      this.report();
    }, 2000);
  }
  private now() {
    return this.options.clock?.() ?? Date.now();
  }
  observe(v: Versions | null) {
    if (!v || this.stopped) return;
    if (BigInt(v.stateVersion) > BigInt(this.highest.stateVersion))
      this.highest.stateVersion = v.stateVersion;
    if (BigInt(v.sceneVersion) > BigInt(this.highest.sceneVersion))
      this.highest.sceneVersion = v.sceneVersion;
    this.report();
  }
  changed() {
    if (this.stopped) return;
    const reads = this.options.reads();
    for (const read of reads) this.observe(read.versions);
    this.report();
    if (
      !this.running &&
      reads.some(
        (r) =>
          r.versions &&
          older(r.versions, this.highest) &&
          !r.fetching &&
          !r.failed,
      )
    )
      this.request();
  }
  private event(event: MessageEvent, heartbeat: boolean) {
    if (this.stopped) return;
    try {
      const parsed = (heartbeat ? Heartbeat : StateChanged).safeParse(
        JSON.parse(event.data),
      );
      if (!parsed.success || parsed.data.editionId !== this.options.editionId)
        return;
      const newer = older(this.highest, parsed.data);
      // Only open/heartbeat proves transport liveness, never a duplicate change.
      if (heartbeat) {
        this.lastValid = this.now();
        this.connected = true;
      }
      this.observe(parsed.data);
      if (newer) this.request();
      else this.report();
    } catch {
      /* ignore malformed messages */
    }
  }
  private report() {
    if (this.stopped) return;
    const stale = this.now() - (this.lastValid || this.started) >= 30000;
    const reads = this.options.reads();
    const coherent =
      reads.length > 0 &&
      reads.every(
        (r) => !!r.versions && !r.failed && !older(r.versions, this.highest),
      );
    this.options.status({
      connected: this.connected && !stale,
      fresh: this.connected && !stale && coherent,
      stale,
      observedSceneVersion: this.highest.sceneVersion,
    });
  }
  request = () => {
    if (this.stopped) return;
    this.dirty = true;
    if (this.running || this.queued) return;
    this.queued = true;
    queueMicrotask(() => {
      this.queued = false;
      if (!this.stopped) void this.flush();
    });
  };
  private async flush() {
    if (this.stopped || this.running) return;
    this.running = true;
    try {
      // A change during refresh sets dirty, causing another complete read.
      do {
        this.dirty = false;
        await this.options.refresh();
      } while (this.dirty && !this.stopped);
    } catch {
      /* retain last known data; explicit recovery/fallback will retry */
    } finally {
      this.running = false;
      this.report();
      const behind = this.options
        .reads()
        .some(
          (r) => r.versions && older(r.versions, this.highest) && !r.failed,
        );
      if (behind && !this.stopped) {
        clearTimeout(this.retry);
        this.retry = setTimeout(this.request, 2000);
      }
    }
  }
  stop() {
    if (this.stopped) return;
    this.stopped = true;
    clearInterval(this.timer);
    clearTimeout(this.retry);
    this.source.close();
  }
}
