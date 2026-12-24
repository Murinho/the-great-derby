import {
  BettorStatistics,
  Championships,
  LeaderboardSnapshot,
  RunnerStatistics,
} from "@derby/contracts/tournament";
import { bettorStatistics, financialChampions } from "@derby/domain";
import type pg from "pg";
import { bracket, type EditionRow, roster } from "./persistence.js";
import { ranking } from "./race.js";

export async function statistics(c: pg.PoolClient, e: EditionRow) {
  const ranks = await ranking(c, e.id),
    people = await roster(c, e.id),
    matches = await bracket(c, e.id);
  const revisions = (
    await c.query(
      "SELECT * FROM settlement_revisions WHERE edition_id=$1 AND is_effective ORDER BY id",
      [e.id],
    )
  ).rows;
  const bets = (
    await c.query(
      "SELECT b.*,t.available_delta payout FROM bets b JOIN settlement_revisions r ON r.id=b.settlement_revision_id AND r.is_effective AND r.kind='physical' JOIN wallet_transactions t ON t.bet_id=b.id AND t.settlement_revision_id=r.id WHERE b.edition_id=$1 AND b.status IN ('won','lost') ORDER BY r.id,b.id",
      [e.id],
    )
  ).rows;
  // M03 stored its initial snapshot as rows; normalize without rewriting history.
  const initialRaw = e.initial_leaderboard as {
    schemaVersion: 1;
    rows?: unknown;
    ranking?: unknown;
  } | null;
  const initial = initialRaw
    ? LeaderboardSnapshot.parse({
        schemaVersion: 1,
        ranking: initialRaw.ranking ?? initialRaw.rows,
      }).ranking
    : ranks;
  // Display the last committed change, including compensation; statistics below
  // still use only effective physical results.
  const last = (
    await c.query(
      "SELECT leaderboard_before FROM settlement_revisions WHERE edition_id=$1 ORDER BY id DESC LIMIT 1",
      [e.id],
    )
  ).rows[0];
  const previous = last
    ? LeaderboardSnapshot.parse(last.leaderboard_before).ranking
    : initial;
  // Every bettor uses the same effective history. Validate each persisted
  // snapshot once per operation, retaining the same order and strict schemas.
  const history = ranks.length
    ? [
        initial,
        ...revisions.flatMap((r) => [
          LeaderboardSnapshot.parse(r.leaderboard_before).ranking,
          LeaderboardSnapshot.parse(r.leaderboard_after).ranking,
        ]),
      ]
    : [];
  const leaderboard = ranks.map((row) => {
    const rankHistory = history.map(
      (snapshot) =>
        snapshot.find((r) => r.participantId === row.participantId)?.rank ??
        row.rank,
    );
    return {
      ...row,
      delta:
        (previous.find((r) => r.participantId === row.participantId)?.rank ??
          row.rank) - row.rank,
      statistics: BettorStatistics.parse(
        bettorStatistics(
          bets
            .filter((b) => b.owner_id === row.participantId)
            .map((b) => ({
              won: b.status === "won",
              amount: b.amount,
              payout: b.payout,
            })),
          rankHistory.length ? rankHistory : [row.rank],
        ),
      ),
    };
  });
  const attempts = (
    await c.query(
      "SELECT match_id,count(*)::int n FROM race_attempts WHERE edition_id=$1 GROUP BY match_id",
      [e.id],
    )
  ).rows;
  const runnerStatistics = people
    .filter((p) => p.can_race)
    .map((p) => {
      const path = revisions.flatMap((r) => {
        const m = matches.find((m) => m.id === r.match_id);
        if (
          !m ||
          ![m.participant_a_id, m.participant_b_id].includes(p.participant_id)
        )
          return [];
        return [
          {
            matchId: m.id,
            opponentId:
              m.participant_a_id === p.participant_id
                ? m.participant_b_id
                : m.participant_a_id,
            kind: r.kind,
            won: r.winner_id === p.participant_id,
          },
        ];
      });
      const times = revisions
        .filter(
          (r) =>
            r.kind === "physical" &&
            r.winner_id === p.participant_id &&
            r.observed_finish_ms !== null &&
            r.timing_method,
        )
        .map((r) => r.observed_finish_ms as number);
      const first = matches.find((m) =>
        [m.participant_a_id, m.participant_b_id].includes(p.participant_id),
      );
      return RunnerStatistics.parse({
        participantId: p.participant_id,
        initialElo: p.initial_rating,
        currentElo: p.current_rating ?? p.initial_rating,
        finalElo: e.status === "completed" ? p.current_rating : null,
        physicalWins: path.filter((r) => r.kind === "physical" && r.won).length,
        physicalLosses: path.filter((r) => r.kind === "physical" && !r.won)
          .length,
        forfeitsWon: path.filter((r) => r.kind === "forfeit" && r.won).length,
        forfeitsLost: path.filter((r) => r.kind === "forfeit" && !r.won).length,
        byes:
          first?.round_number === 2 &&
          !matches.some(
            (m) =>
              m.next_match_id === first.id &&
              m.next_match_slot ===
                (first.participant_a_id === p.participant_id ? 1 : 2),
          )
            ? 1
            : 0,
        attempts: matches
          .filter((m) =>
            [m.participant_a_id, m.participant_b_id].includes(p.participant_id),
          )
          .reduce(
            (sum, m) =>
              sum + (attempts.find((a) => a.match_id === m.id)?.n ?? 0),
            0,
          ),
        fastestFinishMs: times.length ? Math.min(...times) : null,
        path,
      });
    });
  const final = matches.find((m) => m.next_match_id === null),
    result = revisions.find((r) => r.match_id === final?.id);
  const raceChampionId = result?.winner_id ?? null;
  const coinChampionIds = financialChampions(ranks);
  return {
    leaderboard,
    runnerStatistics,
    championships: Championships.parse({
      final: e.status === "completed",
      raceChampionId,
      raceRunnerUpId: raceChampionId
        ? final?.participant_a_id === raceChampionId
          ? final?.participant_b_id
          : final?.participant_a_id
        : null,
      coinChampionIds,
      doubleCrownIds: coinChampionIds.filter((id) => id === raceChampionId),
    }),
  };
}
