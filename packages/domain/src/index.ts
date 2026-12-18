/** A bye is a structural first-round slot, never a match. The draw accepts only
 * identities and an unbiased integer source; ratings cannot influence it. */
export type DrawSlot = { participantId: number } | { winnerOf: number };
export interface DrawMatch {
  key: number;
  roundNumber: number;
  bracketPosition: number;
  executionOrder: number;
  a: DrawSlot;
  b: DrawSlot;
}
export function drawBracket(
  ids: readonly number[],
  randomInt: (max: number) => number,
): DrawMatch[] {
  if (
    ids.length < 2 ||
    ids.length > 32768 ||
    new Set(ids).size !== ids.length ||
    ids.some((id) => !Number.isInteger(id) || id <= 0)
  )
    throw new Error("Invalid roster");
  function shuffle<T>(values: readonly T[]): T[] {
    const result = [...values];
    for (let i = result.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      if (!Number.isInteger(j) || j < 0 || j > i)
        throw new Error("Invalid random source");
      [result[i], result[j]] = [result[j] as T, result[i] as T];
    }
    return result;
  }
  const entrants = shuffle(ids);
  const size = 2 ** Math.ceil(Math.log2(ids.length));
  const realPairs = ids.length - size / 2;
  const paired = new Set(
    shuffle(Array.from({ length: size / 2 }, (_, i) => i)).slice(0, realPairs),
  );
  const matches: DrawMatch[] = [];
  let cursor = 0;
  let slots: DrawSlot[] = [];
  let order = 0;
  function match(
    roundNumber: number,
    position: number,
    a: DrawSlot,
    b: DrawSlot,
  ): DrawSlot {
    const key = matches.length + 1;
    matches.push({
      key,
      roundNumber,
      bracketPosition: position,
      executionOrder: ++order,
      a,
      b,
    });
    return { winnerOf: key };
  }
  for (let i = 0; i < size / 2; i++) {
    const a = { participantId: entrants[cursor++] as number };
    slots.push(
      paired.has(i)
        ? match(1, i + 1, a, { participantId: entrants[cursor++] as number })
        : a,
    );
  }
  let round = 2;
  while (slots.length > 1) {
    order = 0;
    const next: DrawSlot[] = [];
    for (let i = 0; i < slots.length; i += 2)
      next.push(
        match(round, i / 2 + 1, slots[i] as DrawSlot, slots[i + 1] as DrawSlot),
      );
    slots = next;
    round++;
  }
  return matches;
}
export { eloAfter, matchEstimates, predictionPreview } from "./economy.js";
export { attemptPhase } from "./race.js";
export {
  bettorStatistics,
  financialChampions,
  percentage,
} from "./statistics.js";
