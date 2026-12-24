import { afterEach, expect, test, vi } from "vitest";
import {
  authoritativeNow,
  clockAnchor,
  recordServerTime,
} from "../apps/web/src/lib/clock.js";
import {
  EditionSynchronization,
  monotonic,
  older,
  type SyncStatus,
  type Versions,
} from "../apps/web/src/lib/synchronization.js";

const controllers: EditionSynchronization[] = [];
afterEach(() => {
  for (const c of controllers.splice(0)) c.stop();
  vi.useRealTimers();
});
function setup(refresh?: () => Promise<unknown>) {
  vi.useFakeTimers();
  vi.setSystemTime(1000);
  const source = new EventTarget() as EventTarget & { close: () => void };
  source.close = vi.fn();
  let value: Versions = { stateVersion: "1", sceneVersion: "1" },
    failed = false;
  const statuses: SyncStatus[] = [];
  const revoke = vi.fn(),
    read = vi.fn(refresh ?? (async () => {}));
  const sync = new EditionSynchronization({
    editionId: 7,
    source: () => source,
    refresh: read,
    reads: () => [{ versions: value, fetching: false, failed }],
    active: () => true,
    status: (s) => statuses.push(s),
    revoke,
  });
  controllers.push(sync);
  function event(
    type: string,
    stateVersion = "1",
    sceneVersion = "1",
    editionId = 7,
  ) {
    source.dispatchEvent(
      new MessageEvent(type, {
        data: JSON.stringify({
          editionId,
          stateVersion,
          sceneVersion,
          ...(type === "heartbeat"
            ? { serverTime: "2026-12-18T00:00:00.000Z" }
            : {}),
        }),
      }),
    );
  }
  return {
    sync,
    source,
    read,
    event,
    revoke,
    statuses,
    set: (v: Versions) => {
      value = v;
      sync.changed();
    },
    fail: () => {
      failed = true;
      sync.changed();
    },
  };
}
test("exact monotonic versions include sceneVersion above Number precision", () => {
  expect(
    older(
      { stateVersion: "9007199254740993", sceneVersion: "3" },
      { stateVersion: "9007199254740992", sceneVersion: "4" },
    ),
  ).toBe(true);
  const old = {
    state: { stateVersion: "9007199254740993", sceneVersion: "8" },
  };
  expect(
    monotonic(old, {
      state: { stateVersion: "9007199254740992", sceneVersion: "8" },
    }),
  ).toBe(old);
});
test("duplicate, older, malformed and foreign events do not refetch", async () => {
  const t = setup();
  t.set({ stateVersion: "5", sceneVersion: "4" });
  t.event("heartbeat", "5", "4");
  await vi.runAllTicks();
  t.event("state.changed", "5", "4");
  t.event("state.changed", "4", "3");
  t.event("state.changed", "9", "9", 99);
  t.source.dispatchEvent(new MessageEvent("heartbeat", { data: "{invalid" }));
  await vi.runAllTicks();
  expect(t.read).not.toHaveBeenCalled();
  expect(t.statuses.at(-1)?.fresh).toBe(true);
});
test("an update arriving during a fetch causes a second reconciliation", async () => {
  let finish: () => void = () => {};
  const t = setup(
    () =>
      new Promise<void>((r) => {
        finish = r;
      }),
  );
  t.source.dispatchEvent(new Event("open"));
  await vi.runAllTicks();
  expect(t.read).toHaveBeenCalledTimes(1);
  t.event("state.changed", "3", "2");
  t.event("state.changed", "4", "3");
  finish();
  await vi.runAllTicks();
  expect(t.read).toHaveBeenCalledTimes(2);
  expect(t.statuses.at(-1)?.fresh).toBe(false);
  t.set({ stateVersion: "4", sceneVersion: "3" });
  finish();
  await vi.runAllTicks();
  expect(t.statuses.at(-1)?.fresh).toBe(true);
});
test("lost notification recovers through persisted heartbeat versions; older response is unreconciled", async () => {
  const t = setup();
  t.event("heartbeat", "7", "5");
  await vi.runAllTicks();
  expect(t.read).toHaveBeenCalledOnce();
  expect(t.statuses.at(-1)).toMatchObject({ connected: true, fresh: false });
  await vi.advanceTimersByTimeAsync(2000);
  expect(t.read.mock.calls.length).toBeGreaterThan(1);
  t.set({ stateVersion: "7", sceneVersion: "5" });
  expect(t.statuses.at(-1)?.fresh).toBe(true);
});
test("native reopen refetches even with unchanged versions; terminal revocation stops timers and retries", async () => {
  const t = setup();
  t.source.dispatchEvent(new Event("open"));
  await vi.runAllTicks();
  t.source.dispatchEvent(new Event("error"));
  t.source.dispatchEvent(new Event("open"));
  await vi.runAllTicks();
  expect(t.read).toHaveBeenCalledTimes(2);
  t.source.dispatchEvent(
    new MessageEvent("session.revoked", { data: '{"reason":"expired"}' }),
  );
  expect(t.source.close).toHaveBeenCalledOnce();
  expect(t.revoke).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(60000);
  t.event("heartbeat", "99", "99");
  expect(t.read).toHaveBeenCalledTimes(2);
});
test("30 second stale threshold, 2 second fallback, healthy heartbeat stops continuous polling", async () => {
  const t = setup();
  t.set({ stateVersion: "1", sceneVersion: "1" });
  t.event("heartbeat");
  await vi.advanceTimersByTimeAsync(28000);
  expect(t.read).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(2000);
  expect(t.statuses.at(-1)?.stale).toBe(true);
  expect(t.read).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(2000);
  expect(t.read).toHaveBeenCalledTimes(2);
  t.event("heartbeat");
  await vi.advanceTimersByTimeAsync(10000);
  expect(t.read).toHaveBeenCalledTimes(2);
});
test("successful transport cannot mark failed reads fresh; cleanup closes once", () => {
  const t = setup();
  t.fail();
  t.event("heartbeat");
  expect(t.statuses.at(-1)).toMatchObject({ connected: true, fresh: false });
  t.sync.stop();
  t.sync.stop();
  expect(t.source.close).toHaveBeenCalledOnce();
});
test("presentation distinguishes unrelated state updates from pending scene changes exactly", () => {
  const t = setup();
  const version = "9007199254740993";
  t.set({ stateVersion: version, sceneVersion: version });
  t.event("heartbeat", version, version);
  t.event("state.changed", "9007199254740994", version);
  expect(t.statuses.at(-1)).toMatchObject({
    fresh: false,
    observedSceneVersion: version,
  });
  t.event("state.changed", "9007199254740995", "9007199254740994");
  expect(t.statuses.at(-1)).toMatchObject({
    fresh: false,
    observedSceneVersion: "9007199254740994",
  });
  t.event("state.changed", version, version);
  expect(t.statuses.at(-1)?.observedSceneVersion).toBe("9007199254740994");
});
test("RTT conservative start estimate and monotonic clock ignore wall clock skew and suspension", () => {
  recordServerTime("2026-12-18T00:00:00.000Z", 100, 500);
  const a = clockAnchor("2026-12-18T00:00:00.000Z", 700);
  expect(a.rtt).toBe(400);
  expect(authoritativeNow(a, 500)).toBe(Date.parse("2026-12-18T00:00:00.000Z"));
  expect(authoritativeNow(a, 123500) - a.server).toBe(123000);
  expect(authoritativeNow(a, 400)).toBe(a.server);
});
