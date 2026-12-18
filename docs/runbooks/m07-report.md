# M07 — Implementation evidence and handoff

Date: 2026-12-18. Branch: **feat/m7-tv-visuals**, as explicitly requested.
Prepared for review; no push, PR, merge, deployment, infrastructure purchase,
Notion edit or real-event data change was performed.

## Delivered behavior

Two broadcast methods complete the 50-method / 47-path OpenAPI catalog. The strict,
public-only BroadcastSnapshot shares a coherent REPEATABLE READ projection with
its versions and official competition data. Admin commands use existing durable
receipts and Edition-first locking. Cross-scope, obsolete, reversed, mismatched and
stale scene references reject. Replay/skip leave competitive/economic state and
rollback eligibility intact, including closed editions' frozen snapshots.

Automatic/manual recovery uses the small existing-table extension documented in
[m07-contracts](m07-contracts.md). Competition transitions atomically supersede
manual presentation. Rollback interrupts celebration with correction; an observed
newer version suppresses obsolete celebration while reconciliation runs.

TV and console preview share the same renderer: welcome/intermission/correction,
round/section bracket, symmetric versus and frozen betting odds, countdown/race,
repeat, confirmed victory, paginated ranking, actual finalists' journeys,
independent/shared/dual/no-eligible championships, awards and closure. TV is a
separate edition-bound family session and never reads private/admin snapshots.
Local fullscreen/audio/volume are gesture-controlled and hidden during output.

Synchronization distinguishes transport health from reconciled data, compares
both versions with BigInt, retains dirty updates during reads, blocks unsafe new
actions, refetches on reconnect/focus/foreground and has bounded stale fallback.
Heartbeat loss and process restart recover persisted data. Pending intents preserve
UUID/body, support temporarily absent receipts and refetch current snapshots after
confirmation. Forms survive temporary read failures.

## Validation record

Final checks are recorded below after execution; no remote/physical measurement
is implied by the local suites.

| Check                                                                    | Result                                                                        |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| `pnpm install --frozen-lockfile`                                         | Passed; lockfile unchanged by install                                         |
| `pnpm db:generate`                                                       | Passed; 14 tables, no ungenerated schema changes                              |
| Drizzle migration review                                                 | Only presentation_mode column/default/named check; new snapshot reviewed      |
| `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm build`         | Passed                                                                        |
| `pnpm test`                                                              | 108 tests, 11 files passed                                                    |
| Dedicated PostgreSQL integration                                         | 154 tests, 2 files passed                                                     |
| `pnpm test:e2e --workers=1`                                              | 20/20 Chromium passed                                                         |
| `pnpm test:e2e:m04`                                                      | 1/1 Chromium passed                                                           |
| `pnpm test:e2e:m05`                                                      | 1/1 Chromium passed                                                           |
| `pnpm test:e2e:m06`                                                      | 2/2 Chromium passed                                                           |
| `pnpm test:e2e:m07`                                                      | 2/2 Chromium passed                                                           |
| `E2E_ORIGIN=https://localhost:3443 E2E_BROWSER=webkit pnpm test:e2e:m07` | 2/2 WebKit/HTTPS passed                                                       |
| `pnpm db:migrate` using explicit dedicated test migration URL            | Passed; applying the already migrated test DB is idempotent                   |
| `docker build -t derby:m07 .` / restricted-runtime smoke                 | Passed; restricted runtime, non-root UID, broadcast replay and clean shutdown |
| `git diff --check`                                                       | Passed                                                                        |

Integration includes each P0 eligibility phase and invalid combinations; foreign
references, stale/concurrent scene intents, ten identical UUID retries, conflicting
payload, atomic failure before receipt completion, replay/skip invariance, rollback
versus replay/selection in both observed lock orders, closed frozen data, family
allowlists, attempt reload/expiry/pause, and persisted authorization changes.
The M01–M06 transactional/concurrency/economy regression suites also run.

Client tests cover duplicate/out-of-order/foreign/malformed events, state and scene
versions beyond Number precision, updates during in-flight reads, stale responses,
heartbeat recovery, native reopen, terminal shutdown, 30 s threshold, 2 s fallback
and its cessation, failed reads, cleanup, RTT uncertainty and monotonic timing.
A deterministic writer test forces both buffer-limit and write-backpressure cases.

M07 browser flow uses four independent contexts: admin, two participants, family TV.
It covers open/close, countdown/reload, ongoing race/reload, repeat, effective result,
rollback during victory and corrected resettlement; broadcast response lost after
commit; temporary receipt 404 followed by lookup; manual/automatic presentation;
leaderboard/4K, final and closure/reload. It verifies equal portrait bounds, family
read/write restrictions and that TV makes no admin/private/snapshot requests.
The participant's entered amount survives offline/online recovery. Separate isolated
visual fixtures cover 32-person bracket sections, long names, 1/2/2/4 ranks,
268-digit wealth and shared/many/dual/no-eligible ceremony variants. They are not evidence
of domain transactions; M06/integration tests provide that evidence.

Preliminary failures were resolved without weakening assertions or expanding race
timeouts: the scene matrix was split into independently bounded phase cases; an
old millisecond-dependent expiry fixture now uses deterministically expired dates;
family-shell assertions were updated to the actual TV surface. A preliminary run
started during a dist rebuild was discarded and rerun serially. Local font faces
were scoped to broadcast to preserve M03's 200% zoom layout. Portrait symmetry and
clipped ceremony footers were corrected and rechecked in screenshots.

## Connection rehearsal

Actual machine-readable results: [sse-rehearsal.json](../evidence/m07/sse-rehearsal.json).
One local Fastify process, loopback HTTP on macOS, Docker PostgreSQL, PG pool max 5,
synthetic family readers. Three cohort samples at 25 and 50 simultaneous streams;
latency is command-dispatch through commit/fanout to the last cohort reader. The
stored result records p95/max for these tiny cohorts, not a representative production
p95 or an SLA. The 51st stream rejected with 503. A notification intentionally
omitted by another service instance recovered through persisted heartbeat versions;
its measured delay is recorded separately. Persisted family revocation terminated
all streams; shutdown released resources, and a restarted process recovered a
commit made without notification. No DB connection remains dedicated to a stream.

The silently lost notification takes roughly one 15-second heartbeat interval to
be discovered. This differs from the target of <5 s reconciliation after restored
transport. Normal p95 <1 s and real-device recovery <5 s remain rehearsal targets,
not production guarantees established by this local test.

## Visual evidence and assets

Actual screenshots: [Chromium](../evidence/m07/chromium/) and
[WebKit/HTTPS](../evidence/m07/webkit/). Prefix `fixture-` means isolated presentation
data. Other captures use API-created fictional tournament data.

- `tv-welcome`, `tv-bracket`, `tv-versus`, `tv-betting-open`, `tv-betting-closed`,
  `tv-countdown`, `tv-racing`, `tv-repeat`, `tv-victory`, `tv-correction`.
- `tv-leaderboard-1080`, `tv-leaderboard-4k`, `tv-grand-final`,
  `tv-race_champion`, `tv-coin_champion`, `tv-awards`, `tv-closing`.
- `admin-broadcast-desktop`, `admin-broadcast-360/390/430`,
  `admin-broadcast-unknown`, `participant-reconnecting-390`.
- `fixture-tv-bracket-normal`, leaderboard normal/huge, awards shared/many/dual,
  coin_champion none.

All three approved boards were inspected, including the corrected illustrated
jockey control board. Rendered 1080p, 4K, desktop and mobile captures were inspected
against their composition, palette, status treatment, typography and safe margins.
Original SVG portraits use the existing catalog and fallback. Crest/trophies are
local SVG; no board is embedded as UI. Bundled Cinzel/Inter/Barlow Condensed use
local WOFF2 with broadcast-only aliases. Motion layout animates public ranking;
reduced-motion output is covered. No external photos/audio or private assets.

Flat semantic color contrast was measured using WCAG relative luminance:
[contrast.json](../evidence/m07/contrast.json). Ivory/midnight 14.85:1,
ivory/emerald 10.18:1, ivory/burgundy 6.87:1, gold/midnight 8.48:1.
These measurements do not certify every gradient/state or a physical TV.

## Deliberate limits and next milestones

Conditional P1 participant cinematics, draw reveal and upset remain explicitly
unavailable. No upset threshold, extra award, competitive endpoint or infrastructure
was invented. TV abbreviates wealth over 24 digits with a visible approximation
marker and full exact title; participant financial views keep every digit.

M08: broader application-wide visual/compatibility refinement, further illustration
quality and real viewing-distance feedback. M09: physical Safari/iPhone, Android,
extended-display TV, family rehearsal, real audio/fullscreen behavior, remote CI,
cloud sizing/latency and backup/restore validation. Browser emulation is not a
physical-device test. Cloud/deployment and spending remain unauthorized.

Human diff/visual review and those external gates remain pending. No critical local
synchronization/privacy/economic test is intentionally waived in this report.
