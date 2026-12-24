import { useEffect, useState } from "react";
import { authoritativeNow, clockAnchor } from "./clock.js";

type PresentationTime = { key: string; elapsed: number; local: number };

/** Clock resynchronization may catch presentation up, but never replay it.
 * Competitive timers keep their separate, conservative server clock. */
export function advancePresentationTime(
  previous: PresentationTime,
  key: string,
  serverElapsed: number,
  local: number,
): PresentationTime {
  return {
    key,
    local,
    elapsed: Math.max(
      0,
      serverElapsed,
      previous.key === key
        ? previous.elapsed + Math.max(0, local - previous.local)
        : 0,
    ),
  };
}

export function usePresentationElapsed(
  serverTime: string,
  startedAt: number,
  key: string,
) {
  const [time, setTime] = useState<PresentationTime>(() => ({
    key,
    elapsed: Math.max(0, Date.parse(serverTime) - startedAt),
    local: performance.now(),
  }));
  useEffect(() => {
    const anchor = clockAnchor(serverTime, performance.now());
    const tick = () => {
      const local = performance.now();
      const elapsed = authoritativeNow(anchor, local) - startedAt;
      setTime((previous) =>
        advancePresentationTime(previous, key, elapsed, local),
      );
    };
    tick();
    const timer = setInterval(tick, 100);
    window.addEventListener("focus", tick);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", tick);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [serverTime, startedAt, key]);
  // A new scene/replay must use its own timestamp on the first render, before
  // effects run; otherwise the old scene's elapsed time flashes its final phase.
  return time.key === key
    ? time.elapsed
    : Math.max(0, Date.parse(serverTime) - startedAt);
}
