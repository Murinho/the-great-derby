import type pg from "pg";
import { expect, test, vi } from "vitest";
import type {
  EditionRow,
  MatchRow,
} from "../apps/server/src/editions/persistence.js";
import { raceProjections } from "../apps/server/src/editions/race.js";
import { statistics } from "../apps/server/src/editions/statistics.js";
import { LeaderboardSnapshot } from "../packages/contracts/src/tournament.js";

test("race projection reads revisions in a bounded batch, including a reversed latest revision and empty matches", async () => {
  const query = vi.fn(async (sql: string) => ({
    rows: sql.includes("max(revision_number)")
      ? [
          { match_id: 1, n: 3 },
          { match_id: 24, n: 2 },
        ]
      : [],
  }));
  const c = { query } as unknown as pg.PoolClient;
  const matches = Array.from({ length: 24 }, (_, index) => ({
    id: index + 1,
    provisional_winner_id: null,
  })) as MatchRow[];
  await raceProjections(c, matches, new Date());
  expect(query).toHaveBeenCalledTimes(3);
  expect(matches[0]?.latest_revision_number).toBe(3);
  expect(matches[23]?.latest_revision_number).toBe(2);
  expect(matches[1]?.latest_revision_number).toBeNull();
  expect(
    matches.every((m) => m.result === null && m.attempts?.length === 0),
  ).toBe(true);
  const [sql, ids] = query.mock.calls[2] as unknown as [string, number[][]];
  expect(sql).not.toContain("is_effective");
  expect(ids).toEqual([matches.map((m) => m.id)]);
  await raceProjections(c, [], new Date());
  expect(query).toHaveBeenCalledTimes(3);
});

function historyFixture(invalid = false) {
  const ranks = Array.from({ length: 25 }, (_, index) => ({
    participantId: index + 1,
    displayName: `Synthetic ${index + 1}`,
    wealth: "1000",
    rank: 1,
    championshipEligible: false,
  }));
  const saved = { schemaVersion: 1, ranking: ranks };
  const query = vi.fn(async (sql: string) => {
    if (sql.startsWith("SELECT w.participant_id"))
      return {
        rows: ranks.map((r) => ({
          participant_id: r.participantId,
          display_name: r.displayName,
          wealth: r.wealth,
          rank: r.rank,
          eligible: false,
        })),
      };
    if (sql.startsWith("SELECT * FROM settlement_revisions"))
      return {
        rows: [
          {
            leaderboard_before: invalid
              ? { schemaVersion: 99, ranking: ranks }
              : saved,
            leaderboard_after: saved,
          },
        ],
      };
    if (sql.startsWith("SELECT leaderboard_before"))
      return { rows: [{ leaderboard_before: saved }] };
    return { rows: [] };
  });
  return {
    c: { query } as unknown as pg.PoolClient,
    e: {
      id: 1,
      status: "in_progress",
      initial_leaderboard: saved,
    } as EditionRow,
  };
}
test("25 bettors validate shared history once and retain exact statistics", async () => {
  const { c, e } = historyFixture();
  const parse = vi.spyOn(LeaderboardSnapshot, "parse");
  try {
    const result = await statistics(c, e);
    expect(parse).toHaveBeenCalledTimes(4); // initial, previous, revision before/after
    expect(result.leaderboard).toHaveLength(25);
    for (const row of result.leaderboard)
      expect(row).toMatchObject({
        delta: 0,
        wealth: "1000",
        statistics: {
          won: 0,
          lost: 0,
          netProfit: "0",
          accuracy: null,
          roi: null,
        },
      });
  } finally {
    parse.mockRestore();
  }
});
test("shared history still rejects invalid persisted snapshots", async () => {
  const { c, e } = historyFixture(true);
  await expect(statistics(c, e)).rejects.toThrow();
});
