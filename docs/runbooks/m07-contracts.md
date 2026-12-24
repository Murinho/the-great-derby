# M07 — Broadcast and synchronization contracts

Implementation date: 2026-12-18. Sources: the M07 milestone, 06.1–06.4,
BR-RT/BR-TV, broadcast architecture and the three approved visual boards, read
from Notion on this date. Read-only source copies are in `docs/specifications`.
M06 implementation evidence takes precedence over its older “pending” labels.

## HTTP and persistence

OpenAPI 0.7.0 has **50 API methods on 47 paths**, including health. Integration
checks count actual methods generated from registered Fastify routes.

- `GET /api/editions/:editionId/broadcast`: authorized account or edition-bound
  family session. Short read-only REPEATABLE READ transaction, including its
  embedded public competition projection, versions and all scene references.
- `POST /api/admin/editions/:editionId/broadcast`: admin, same-origin JSON,
  durable UUID v4 `Idempotency-Key`, strict tagged `BroadcastInput`.
- Existing `GET /api/editions/:editionId/events`: authenticated SSE.

BroadcastInput variants:

```ts
{ command: "set_scene", expectedSceneVersion, scene,
  matchId, attemptId, revisionId, participantId } // references explicit, nullable
{ command: "replay", expectedSceneVersion, matchId, attemptId, revisionId }
{ command: "neutral", expectedSceneVersion, mode?: "automatic" | "manual" }
```

No expectedStateVersion is added to broadcast or prediction confirmation.
`neutral` without mode is the remote skip operation. It selects bracket, paused
intermission, provisional correction, or ordinary intermission as appropriate.
There is no persisted scene named neutral and no skip endpoint. Replay selects
victory for the latest compatible effective result and resets presentation time.

All variants use the existing Edition-first READ COMMITTED transaction,
account/session revalidation, canonical actor/scope/body fingerprint, durable
reservation, audit, receipt, version increments and postcommit notification.
Identical authorized retries return the original receipt without effects/events.
An ineffective/reversed, foreign, obsolete or mismatched reference rejects;
concurrent scene versions serialize and only one new intent can win.

Broadcast writes never update matches, attempts, revisions, wallets, ledger,
bets, ratings, advancement, rollback boundaries or frozen final snapshots.
Presentation after closure reads the existing frozen public data.

## Small representation extension

Migration `0002_superb_jimmy_woo.sql` adds `presentation_mode VARCHAR(16) NOT NULL
DEFAULT 'automatic'` with named check `ck_broadcast_state_presentation_mode` to
**existing broadcast_state**. The original 14 tables and scene enum remain intact.
Generated Drizzle SQL/snapshot were reviewed: only this column/check are added.
Older rows receive automatic mode. No extra mode table or infrastructure.

Automatic follows committed competition state; attempt phase is derived from
persisted timestamps. Manual allows compatible scene selection. Cosmetic changes
and predictions preserve a compatible manual presentation; match, attempt, result,
settlement and edition pause/resume/close transitions restore automatic mode in
the same transaction. Switching mode itself performs no competition command.

Reads have a defensive eligibility check: an invalid/reversed reference renders
correction with cleared refs. A newly observed version also suppresses a celebration
while the replacement read is in flight. No outgoing-animation queue retains an
obsolete winner. Reload/reconnect joins the persisted timeline instead of replaying
missed results. A presentation clock never generates backend tick writes.

## Scene eligibility

The server returns all 20 catalog choices with `allowed`, Spanish `reason` and
exact permitted refs. These same rules run under the write lock. Extra refs reject.

| Scene                                | Eligibility / references                                                                                               |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| welcome, intermission, correction    | Operational presentation, no refs                                                                                      |
| bracket                              | Existing tournament rounds, no refs                                                                                    |
| versus                               | Current/next scheduled or presented match, both opponents known; match only                                            |
| betting_open, betting_closed, repeat | Unpaused current match in exactly that status; match only                                                              |
| countdown                            | Active current attempt before startsAt; match and attempt                                                              |
| racing                               | Same active attempt, racing/expired phase; match and attempt                                                           |
| victory                              | Latest effective result, no newer active match, unpaused; match, exact result attempt (nullable for forfeit), revision |
| leaderboard                          | Existing public ranking; latest result refs only while compatible; otherwise no refs                                   |
| grand_final                          | Final with two known finalists, scheduled/presented, no other active match; final match only                           |
| race_champion, coin_champion, awards | Racing champion established, unpaused; public championships, no refs                                                   |
| closing                              | Completed edition; no refs                                                                                             |
| participant_intro, draw, upset       | Explicitly unavailable conditional P1 entries; no invented upset threshold                                             |

Countdown automatically becomes racing from timestamps without a new persisted
scene/version. Victory presentation: 4 s victory directly followed by one full
ranking pass, with six participants per page and 8 s per page (including a partial
last page), then bracket or awards after the final. An empty ranking keeps one
8 s page. No bracket is inserted before ranking. Awards pagination starts at the
end of that full pass.
All viewers join the phase derived from sceneStartedAt; local presentation time
advances monotonically across refetches. Only a new scene/revision/replay resets it.
Neutral skips it; replay deliberately restarts only presentation. Manual leaderboard
can carry before/after only from its matching effective revision and unchanged
current wealth/ranks. Without a valid baseline it displays current state.

## Synchronization and timing

One EventSource owner per surface; child snapshot/private/broadcast readers share
TanStack Query caches. Native retry is 2000 ms. Events contain only editionId,
stateVersion and sceneVersion; heartbeat adds serverTime. A persisted authorization
and version read runs every 15 s. Terminal reason is expired/revoked/scope_lost.
Streams hold no PG transaction/connection. A single backpressured write or >64 KiB
buffer disconnects/destroys the slow socket. Disconnect/shutdown releases listeners,
timers and registrations; 50 connections are admitted, the next receives 503.

The client independently tracks highest state/scene versions with BigInt. It rejects
regressing accepted responses, ignores duplicate/older/foreign/malformed events,
and keeps dirty changes that arrive during a refetch. Active reads must agree with
the highest versions before unsafe actions are enabled. Transport connected and
data reconciled are separate states. Reopen, focus, online and foreground refetch
even without a change event. After 30 s without a valid connection/heartbeat,
active editions poll every 2 s; healthy streams stop fallback polling.

TV/preview retain the mounted presentation during ordinary state reconciliation
or transport loss, labeled as the last readable state. A notified higher sceneVersion
hides an obsolete celebration immediately while its authoritative read is pending,
including failed reads. Confirmed corrections still interrupt immediately. This
distinction does not relax command freshness checks or add polling/subscriptions.

A commit whose notification is lost is visible at the next heartbeat/snapshot.
A restarted process immediately reads persisted versions; no event replay or
Last-Event-ID guarantee is used. Heartbeat recovery can therefore take up to the
15-second heartbeat interval; the <5 s recovery target concerns restored transport
and reconciliation, not a guarantee of instant discovery of a silently lost event.

Timers use authoritative attempt timestamps and serverTime with measured HTTP RTT.
The midpoint estimate's conservative lower bound avoids an early start signal.
`performance.now()` advances locally between synchronizations, independent of wall
clock edits. Reload/reconnect does not restart or extend attempts. Pause preserves
the original deadline. At zero, TV waits for admin resolution and never adjudicates.

Pending writes retain their original UUID and exact payload in actor/edition-scoped
sessionStorage. Lookup 404 remains unknown; retry is explicit and reuses the intent.
Receipt confirmation triggers current reads, never historical state replacement.
STALE_COMMAND refreshes and requires another deliberate confirmation. Session loss,
identity/session change and edition switch clear private cache/intent ownership.

## Assets and presentation

Shared renderer powers preview and TV. Original catalog-driven SVG portraits use
all existing character layers and validated fallback; original SVG crest and both
trophies replace unavailable high-resolution artwork, without embedding boards.
Local WOFF2 Cinzel/Inter/Barlow Condensed are bundled with exact dependency versions.
Their font-family aliases are confined to broadcast, preserving existing screens.
Palette uses existing semantic tokens plus midnight/warm cream tokens.

TV uses 16:9, proportional container units, safe margins, symmetric portraits,
frozen odds only, round/section bracket, six-row ranking pages and exact competition
ranks. Motion layout moves stable participant IDs simultaneously for 1.5 s: old
state 0.5 s, figures 0.5 s, reorder 1.5 s, settle 0.3 s, delta reveal 0.5 s. Coin
figures swap exact strings. Values over 24 digits use an explicitly marked
scientific approximation on TV, with the full exact value in the title; participant
views retain complete values. No Number arithmetic interpolates money.

Titles use M06 eligibility/provisional/final data. Joint coin winners have equal
prominence, two per eight-second page when necessary; Double Crown shows one participant and two trophies. No eligible
champion is explicit. Reduced motion suppresses celebration/layout movement.
Optional audio starts only after a gesture; its gain affects application audio,
never system volume. Fullscreen/audio failures have readable local fallbacks.
