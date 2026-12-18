import { useEffect, useState } from "react";

const anchors = new Map<
  string,
  { server: number; local: number; rtt: number }
>();
export function recordServerTime(
  serverTime: string,
  sent: number,
  received: number,
) {
  // Midpoint offset estimate +/- RTT/2. Use its conservative lower bound for the
  // official start signal: network uncertainty can delay it, never advance it.
  anchors.set(serverTime, {
    server: Date.parse(serverTime),
    local: received,
    rtt: received - sent,
  });
  if (anchors.size > 64) anchors.delete(anchors.keys().next().value ?? "");
}
export function clockAnchor(serverTime: string, local: number) {
  return (
    anchors.get(serverTime) ?? { server: Date.parse(serverTime), local, rtt: 0 }
  );
}
export function authoritativeNow(
  anchor: { server: number; local: number },
  local: number,
) {
  return anchor.server + Math.max(0, local - anchor.local);
}
export function useServerNow(serverTime: string) {
  const [now, setNow] = useState(() => Date.parse(serverTime));
  useEffect(() => {
    const anchor = clockAnchor(serverTime, performance.now());
    const tick = () => setNow(authoritativeNow(anchor, performance.now()));
    tick();
    const timer = setInterval(tick, 100);
    window.addEventListener("focus", tick);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", tick);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [serverTime]);
  return now;
}
