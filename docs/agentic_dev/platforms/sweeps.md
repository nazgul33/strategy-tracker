# Platforms: Sweeps
Scope: how the app reads every broker account that an account run names: the two close sweeps, the start-up sweep, the rule that no two syncs of one account overlap, what a sweep sends, how a failing account is logged and when the owner is told of it, and how a read catches up. A sweep only reads and books broker rows into Pending; it never places, changes or cancels an order and never presses a Pending day or settles an IB day.
Read with: [README.md](README.md), [orders-and-fills.md](orders-and-fills.md) (the sync and the intake each sweep runs), [telegram.md](telegram.md) (the lines a sweep sends), [accounts-and-secrets.md](accounts-and-secrets.md) (the sessions), [the cron table](../shared/jobs.md#the-cron-table).
Main code: `apps/server/src/wire/broker/sweeps.ts`, `apps/server/src/wire/broker/read-watch.ts`, `apps/server/src/pipeline/broker-sweep.ts`, `apps/server/src/wire/broker/wiring.ts`

## The close sweeps
Two cron jobs, both Mon–Fri in New York time, call `runBrokerSweep(deps, slot)`: `20 16 * * 1-5` (slot `close`, 16:20, after the regular session; the app expires no unfinished order before 20:00 on its trade date) and `10 20 * * 1-5` (slot `evening`, 20:10, after the after-hours session). `runBrokerSweep` answers `off` when `DayDeps.broker` is absent (no `BROKER_SECRET_KEY`), `closed` on a day the NYSE calendar shows closed (`dayInfo`), else the answer of `DayDeps.broker.sweep(slot)`. The job logs `[jobs] broker sweep <slot>: <answer>`; a throw is logged `broker sweep <slot> error: ...` and never stops the job.
A sweep works on each account of `RunBrokerRepo.liveAccountIds()` (accounts that a run which is not closed names; never a retired one), one after the other: it opens the account's session, runs `syncAccount` (reason `startup` for the start-up sweep, else `sweep`), sends one fills-waiting line for each run with new rows (`BrokerNotices.fillsWaiting`), one routing question for each ask (`BrokerNotices.askRoute`) and one warning for each late fill (`BrokerNotices.lateFill`; the count is not in the sweep's answer). It answers `<accounts> accounts, <final> orders final, <rows> fills waiting, <asks> asks`, where `accounts` counts the accounts it tried (a failed one too).
- Code: `apps/server/src/pipeline/broker-sweep.ts` (`runBrokerSweep`), `apps/server/src/pipeline/wire.ts` (`startJobs`), `apps/server/src/pipeline/day.ts` (`DayDeps`, `BrokerSweepReason`), `apps/server/src/wire/broker/sweeps.ts` (`makeBrokerSweeps`, `BrokerSweeps`, `SweepRepos`)
- Tests: `apps/server/test/broker-sweeps.test.ts`, `apps/server/test/pipeline-broker-sweep.test.ts`, `apps/server/test/pipeline-jobs.test.ts`

## The start-up sweep
`main` calls `broker.start()` right after it launches the IB start-up chain, without waiting for it. It runs one sweep with reason `startup` as a detached promise (HTTP is served meanwhile; it never rejects) and logs `[broker] start-up sweep: <answer>`. The reason makes the history read always go 7 days back, so a session that passed while the server was down is read and its fills reach Pending. Without a secret key there is no sweep. A sweep that a cron job or another caller already started is shared, so a start-up inside a close sweep reads once.
- Code: `apps/server/src/wire/broker/wiring.ts` (`makeBrokerWiring`, `BrokerWiring`), `apps/server/src/main.ts` (`main`)
- Tests: `apps/server/test/broker-sweeps.test.ts`, `apps/server/test/main-boot-order.test.ts`

## One sweep at a time
`BrokerSweeps.sweep` keeps one in-flight promise: every caller that comes while a sweep runs gets that promise, whatever reason it names, so there is one `todayOrders` read per account per sweep. Every read of an account, from a sweep or from `refresh(accountId)` (one account, with its lines; the entry for a live notice), goes through the account's promise chain: it starts when the earlier call for the account has settled. The account row is read at that turn, right before its session is asked for, so a read that waited behind an edit uses the new credentials. So no two syncs of one account overlap, which the unguarded `setRoute(..., 'asked')` and the number-then-insert store rely on (the guarded `markTaken` and `answer` stay as the second line). `idle()` waits for the running sweep, for every refresh from its first line (before it has joined its account's chain: its account read may still be out) and for every account chain, and looks again until none is left. `BrokerWiring.stop()` (called by `shutdown` before `closeDb`) closes the [live connections](live-connection.md#reconnects-read-again) first, awaits `idle()` and then `closeAll()` on the sessions; it never rejects. Every sweep the wiring runs ends with `refreshAccounts` of the live connections, and `start()` also opens them without waiting for the start-up sweep.
- Code: `apps/server/src/wire/broker/sweeps.ts` (`makeBrokerSweeps`, `BrokerSweeps`), `apps/server/src/wire/broker/wiring.ts` (`BrokerWiring`), `apps/server/src/wire/broker/sessions.ts` (`BrokerSessions`)
- Tests: `apps/server/test/broker-sweeps.test.ts`, `apps/server/test/main-boot-order.test.ts`

## A sweep that fails
An account whose session cannot open or whose sync throws is logged `account <id>: sweep failed: <kind>` (with the `[broker]` prefix of the wiring's log) and the sweep goes on with the next account. The kind (`kindOf`) is the `BrokerError` kind (`login`, `unreachable`, `refused`, `parse`) or, for any other error, its class name; never the message, a token or a credential. The sync's own per-order failure line (`broker order ...: sync failed: <kind>`) is worded the same way. An account row that is gone (retired in the meantime) is skipped. A sweep whose account list cannot be read logs `sweep failed: <kind>` and answers `failed`. Beside the log, [the owner is told](#when-the-owner-is-told-of-a-failed-read). What the failed account did not store is read again by a later read as far as [the read window](#a-read-goes-back-to-the-last-good-one) reaches.
- Code: `apps/server/src/wire/broker/sweeps.ts` (`makeBrokerSweeps`), `apps/server/src/domain/broker/error-kind.ts` (`kindOf`), `apps/server/src/domain/broker/sync.ts` (`syncAccount`)
- Tests: `apps/server/test/broker-sweeps.test.ts`, `apps/server/test/broker-sync.test.ts`

## A read goes back to the last good one
Each account has one row of `broker_account_reads` ([the table](tables.md#broker_account_reads-one-row-per-account)). `makeReadWatch` wraps every read, inside the account's chain: it loads the row, gives the read the New York session day of `lastReadAt` (`sessionDayOf`), and after a good read stores the instant the read began as `lastReadAt`, with no failure ([what is said then](#a-read-that-works-again)). `readFrom` starts the history at the earliest of the trading day before the session day, the oldest stored order that is not final and that day, at most 7 days back (a start-up read: always 7). So the first good read after an outage takes in what was missed.
`stateSince` drops what is older than the oldest run that is not closed on the account (`run_brokers.created_at`): a new run of an account that was not read for months starts one trading day back. An account with no such run keeps no state. A row that cannot be loaded or stored is logged `account <id>: read state not loaded: <kind>` or `... not stored: <kind>`, and the read and its lines go on.
- Code: `apps/server/src/wire/broker/read-watch.ts` (`makeReadWatch`, `ReadWatchRepos`), `apps/server/src/domain/broker/read-outage.ts` (`stateSince`, `NO_READS`), `apps/server/src/domain/broker/account-read.ts` (`readFrom`, `sessionDayOf`)
- Tests: `apps/server/test/broker-read-catch-up.test.ts`, `apps/server/test/broker-account-read.test.ts`
- Spec: `docs/superpowers/specs/2026-12-27-broker-read-alerts-design.md`

## When the owner is told of a failed read
A read here is opening the session and `syncAccount`; an error after that, in a line being sent, is not one. `failureOf` names the failure: a `BrokerError`'s kind, `secrets` for `SecretsUnreadable`, else `error`. `afterFailure` decides, inside the account's chain:
- `login` and `secrets` are the owner's to fix: a read of any kind counts and they are told at once. Any other failure of a read that a live notice asked for (`notice`) changes nothing.
- Every other counted failure adds one to `failures`; `failedAt` keeps the first instant of the outage. It is told at the second in a row.
- Once told, the same message comes again at once when the reason becomes a different one of the owner's, and as a reminder (`Still failing: ...`) with a 20:10 read (`evening`) on a later New York day than the last message.
- `toldAt` and `toldFailure` are set only when the message is out: a chat got it, or with no allowed chat it was recorded. Else the next counted failure tells it as the first.

A read that fails says nothing when the account was removed, or its `secrets_enc` or settings changed, while it ran (the failure is of the old credentials), and after `quiet()`, which `BrokerWiring.stop()` calls before anything closes. With a state that cannot be loaded nothing is told. The texts are in [telegram.md](telegram.md#the-read-messages).
- Code: `apps/server/src/domain/broker/read-outage.ts` (`failureOf`, `afterFailure`, `ReadTell`), `apps/server/src/wire/broker/read-watch.ts` (`makeReadWatch`), `apps/server/src/wire/broker/sweeps.ts` (`BrokerSweeps.quiet`)
- Tests: `apps/server/test/broker-read-outage.test.ts`, `apps/server/test/broker-read-alerts.test.ts`, `apps/server/test/broker-wiring-alerts.test.ts`
- Spec: `docs/superpowers/specs/2026-12-27-broker-read-alerts-design.md`

## A read that works again
A good read of any kind ends the outage (`afterSuccess`). When the owner was told of it, `can be read again` goes out with the first day read, before the lines of the sweep. When the day of the last good read is before that first day, the days from it to the day before are named to be entered by hand, with or without a failure stored (the server was off). A message of the two that reaches no chat stays owed: `toldAt` and `toldFailure` are kept for the first, and `lastReadAt` is not moved for the second, so the next good read sends it. A `toldAt` older than the outage that is open belongs to an ended one and does not count as told for it.
- Code: `apps/server/src/domain/broker/read-outage.ts` (`afterSuccess`), `apps/server/src/wire/broker/read-watch.ts` (`makeReadWatch`)
- Tests: `apps/server/test/broker-read-alerts.test.ts`

## Without a key
With no `BROKER_SECRET_KEY` there is no sweep. `BrokerWiring.start()` then sends, once at each start, one message naming every run that is not closed and has an account; with none it sends nothing. It never rejects (`broker-off notice failed: <kind>` is logged), and `stop()` waits for it.
- Code: `apps/server/src/wire/broker/wiring.ts` (`makeBrokerWiring`)
- Tests: `apps/server/test/broker-wiring-alerts.test.ts`

## Known limits
- Only a read that fails as a whole is told: an order whose executions cannot be read is only logged ([followups](../../superpowers/followups/2026-12-27-broker-read-alerts-followups.md)).
- Closing an account's only run and creating another forgets an open outage and the last good read ([followups](../../superpowers/followups/2026-12-27-broker-read-alerts-followups.md)).
- A fills-waiting line that a crash prevents is not sent again: the rows are in Pending and the web panel shows them ([followups](../../superpowers/followups/2026-12-21-trading-platforms-pr3-followups.md)).
