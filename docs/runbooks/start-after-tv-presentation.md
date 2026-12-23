# Tournament start after pre-start TV presentation

## Cause and fix

`edition.started` incorrectly treated an existing `broadcast_state` row as
evidence of prior economic initialization. Legitimate pre-start TV commands
create that row, so a prepared edition could reject start with
`RECONCILIATION_FAILED`, regardless of participant count. The rejected
transaction does not initialize wallets or credits.

Start now checks only wallets and ledger for prior economic state. It initializes
the welcome scene through the existing broadcast upsert, in the same locked
transaction as ratings, wallets, ledger, leaderboard, audit and receipt. Existing
scene versions advance; they never reset. Start restores automatic presentation
and clears presentation references. No migration or data repair is required.

## Recovery

Deploy the reviewed fix, reload the admin console, and start the same prepared
edition through its normal confirmation. Preserve participants, photos, roster
and bracket. Confirm the edition is in progress, eligible participants have
1,000 DC each, and the read-only reconciliation succeeds. Do not manually credit
wallets or delete ledger/presentation rows. If the error persists, investigate
pre-existing economic state rather than bypassing the guard.

## Regression coverage

- Pre-start welcome/intermission/bracket commands followed by start with 2, 13
  and 25 participants; exact wallet/ledger totals and successful reconciliation.
- Concurrent retries with the same operation ID produce one start and one event.
- Pre-existing wallets/credits still reject start without changing the version.
- A deferred commit failure restores pre-start presentation state and rolls back
  all start effects; retry then succeeds.
