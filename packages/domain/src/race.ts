/** A phase is a projection of persisted timestamps, never a timer mutation. */
export function attemptPhase(
  now: number,
  startsAt: number,
  deadlineAt: number,
  active = true,
) {
  return !active
    ? ("ended" as const)
    : now < startsAt
      ? ("countdown" as const)
      : now < deadlineAt
        ? ("racing" as const)
        : ("expired" as const);
}
