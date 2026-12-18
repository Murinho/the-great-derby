# M07 — Admin controls and command recovery

Date: 2026-12-18. Branch: `feat/m7-tv-visuals`.

## Diagnosis

The local database had not received M07's existing migration adding
`broadcast_state.presentation_mode`. Broadcast commands and competitive commands
that reconcile presentation (including pause) therefore failed and rolled back.
The client correctly retained their uncertain intents, which blocks further writes.

Recovery and race dialogs also blocked closing while a command was uncertain,
but their receipt/retry controls existed only behind the native modal. The
background is inert, so the organizer could not reach recovery. A browser test
reproduced the missing reachable control before the fix.

Two related read-failure paths contributed to the same symptom: a cached failed
broadcast read lacked an explicit retry, and stale-read guards prevented closing
unsubmitted participant/roster/start panels.

## Fix

- Apply the already versioned migration through the configured migrator. The local
  runtime and migration targets were verified to address the same loopback database;
  the missing column was checked before and after. No database reset or event
  command was run against the development database.
- Probe the required schema at startup and readiness. A known missing table/column
  exits with an actionable migration message. A database outage retains independent
  liveness and returns readiness 503. No private database errors are returned.
- Share command status/recovery between the shell and active command dialogs.
  Pause, retry-attempt and result confirmations now expose receipt lookup and
  same-intent retry inside the modal; its background copy is hidden.
- Allow unsubmitted forms to close when only data freshness blocks writes.
- Offer explicit recovery of a failed cached broadcast read.
- Add the M07 browser suite to CI and align its Docker image tag with the smoke test.

No changes to receipts, operation UUIDs, authoritative results, transactions,
idempotency or write eligibility. A missing receipt still does not establish that a
command failed. Recovery preserves the original UUID and payload.

## Local recovery

After updating, reload an already open admin page once. If an old intent remains,
use **Consultar comprobante**. If it is not yet visible, **Reintentar misma intención**
sends the preserved UUID and payload. Do not clear session storage to bypass it.
Successful recovery unlocks subsequent commands and refreshes authoritative state.

An installation missing the migration must run `pnpm db:migrate` with its trusted
migration configuration and restart the server before using M07. Runtime never
applies migrations. This fix does not authorize deployment or remote migration.

## Validation

| Check                                                            | Result                               |
| ---------------------------------------------------------------- | ------------------------------------ |
| `pnpm build`, `pnpm lint`, `pnpm format:check`, `pnpm typecheck` | Passed                               |
| `pnpm test`                                                      | 111 tests passed                     |
| Dedicated PostgreSQL integration                                 | 156 tests passed                     |
| Base browser suite / M04 / M05 / M06                             | 20 / 1 / 1 / 2 Chromium tests passed |
| New admin continuity tests, `--repeat-each=3`                    | 15 Chromium tests passed             |
| M07 full browser suite                                           | 7 Chromium tests passed              |
| M07 WebKit over temporary local HTTPS                            | 7 WebKit tests passed                |
| Docker image / restricted-runtime smoke                          | Passed                               |
| Local development `/health/ready`                                | Ready after migration                |

Regression coverage exercises repeated broadcast changes and pause/resume without
reload, cached broadcast read failure, failure before commit with temporarily absent
receipt, lost response after commit, mobile modal recovery, offline unsubmitted
forms, and lost retry/result responses. Pause assertions check the exact original
UUID/body on every attempt, one state-version increment and its durable receipt.
Fixtures and destructive test setup use only the dedicated `*_test` database.
The existing M06 lost-rollback-response check now scopes its status assertion to
the active dialog and recovers there directly, replacing its reload workaround.

Screenshots: [Chromium](../evidence/m07-admin-continuity/chromium/),
[WebKit](../evidence/m07-admin-continuity/webkit/). Captures contain fictional
fixtures; uncertain-operation captures show recovery before receipt lookup.
