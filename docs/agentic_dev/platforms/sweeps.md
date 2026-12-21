# Platforms: Sweeps
Scope: how the app reads every broker account that an account run names: the two close sweeps, the start-up sweep, the rule that no two syncs of one account overlap, what a sweep sends and how a failing account is logged. A sweep only reads and books broker rows into Pending; it never places, changes or cancels an order and never presses a Pending day or settles an IB day.
Read with: [README.md](README.md), [orders-and-fills.md](orders-and-fills.md) (the sync and the intake each sweep runs), [telegram.md](telegram.md) (the lines a sweep sends), [accounts-and-secrets.md](accounts-and-secrets.md) (the sessions), [the cron table](../shared/jobs.md#the-cron-table).
Main code: `apps/server/src/wire/broker/sweeps.ts`, `apps/server/src/pipeline/broker-sweep.ts`, `apps/server/src/wire/broker/wiring.ts`

## The close sweeps
Two cron jobs, both Mon–Fri in New York time, call `runBrokerSweep(deps, slot)`: `20 16 * * 1-5` (slot `close`, 16:20, when the at-the-close orders of the day have expired) and `10 20 * * 1-5` (slot `evening`, 20:10, after the after-hours session). `runBrokerSweep` answers `off` when `DayDeps.broker` is absent (no `BROKER_SECRET_KEY`), `closed` on a day the NYSE calendar shows closed (`dayInfo`), else the answer of `DayDeps.broker.sweep(slot)`. The job logs `[jobs] broker sweep <slot>: <answer>`; a throw is logged `broker sweep <slot> error: ...` and never stops the job.
A sweep works on each account of `RunBrokerRepo.liveAccountIds()` (accounts that a run which is not closed names; never a retired one), one after the other: it opens the account's session, runs `syncAccount` (reason `sweep`), sends one fills-waiting line for each run with new rows (`BrokerNotices.fillsWaiting`) and one routing question for each ask (`BrokerNotices.askRoute`). It answers `<accounts> accounts, <final> orders final, <rows> fills waiting, <asks> asks`, where `accounts` counts the accounts it tried (a failed one too).
- Code: `apps/server/src/pipeline/broker-sweep.ts` (`runBrokerSweep`), `apps/server/src/pipeline/wire.ts` (`startJobs`), `apps/server/src/pipeline/day.ts` (`DayDeps`, `BrokerSweepReason`), `apps/server/src/wire/broker/sweeps.ts` (`makeBrokerSweeps`, `BrokerSweeps`, `SweepRepos`)
- Tests: `apps/server/test/broker-sweeps.test.ts`, `apps/server/test/pipeline-broker-sweep.test.ts`, `apps/server/test/pipeline-jobs.test.ts`

## The start-up sweep
`main` calls `broker.start()` after the IB start-up chain. It runs one sweep with reason `startup` as a detached promise (HTTP is served meanwhile; it never rejects) and logs `[broker] start-up sweep: <answer>`. The reason makes the history read go 7 days back, so a session that passed while the server was down is read and its fills reach Pending. Without a secret key there is no sweep. A sweep that a cron job or another caller already started is shared, so a start-up inside a close sweep reads once.
- Code: `apps/server/src/wire/broker/wiring.ts` (`makeBrokerWiring`, `BrokerWiring`), `apps/server/src/main.ts` (`main`)
- Tests: `apps/server/test/broker-sweeps.test.ts`, `apps/server/test/main-boot-order.test.ts`

## One sweep at a time
`BrokerSweeps.sweep` keeps one in-flight promise: every caller that comes while a sweep runs gets that promise, whatever reason it names, so there is one `todayOrders` read per account per sweep. Every `syncAccount` call, from a sweep or from `refresh(accountId)` (one account, with its lines; the entry for a live notice), goes through the account's promise chain: it starts when the earlier call for the account has settled. So no two syncs of one account overlap, which the unguarded `setRoute(..., 'asked')` and the number-then-insert store rely on (the guarded `markTaken` and `answer` stay as the second line). `idle()` waits for the running sweep and for every account chain. `BrokerWiring.stop()` (called by `shutdown` before `closeDb`) closes the [live connections](live-connection.md#reconnects-read-again) first, awaits `idle()` and then `closeAll()` on the sessions; it never rejects. Every sweep the wiring runs ends with `refreshAccounts` of the live connections, and `start()` also opens them without waiting for the start-up sweep.
- Code: `apps/server/src/wire/broker/sweeps.ts` (`makeBrokerSweeps`, `BrokerSweeps`), `apps/server/src/wire/broker/wiring.ts` (`BrokerWiring`), `apps/server/src/wire/broker/sessions.ts` (`BrokerSessions`)
- Tests: `apps/server/test/broker-sweeps.test.ts`, `apps/server/test/main-boot-order.test.ts`

## A sweep that fails
An account whose session cannot open or whose sync throws is logged `account <id>: sweep failed: <kind>` (with the `[broker]` prefix of the wiring's log) and the sweep goes on with the next account. The kind is the `BrokerError` kind (`login`, `unreachable`, `refused`, `parse`) or, for any other error, its class name; never the message, a token or a credential. An account row that is gone (retired in the meantime) is skipped. A sweep whose account list cannot be read logs `sweep failed: <kind>` and answers `failed`. The orders the failed account did not store are read again by the next sweep (the read window goes back to the oldest order that is not final).
- Code: `apps/server/src/wire/broker/sweeps.ts` (`makeBrokerSweeps`)
- Tests: `apps/server/test/broker-sweeps.test.ts`

## Known limits
- The sync's own per-order failure line (`broker order ...: sync failed:`) carries the error's masked message, not only its kind ([followups](../../superpowers/followups/2026-12-20-trading-platforms-pr2-followups.md)).
- A fills-waiting line that a crash prevents is not sent again: the rows are in Pending and the web panel shows them ([followups](../../superpowers/followups/2026-12-20-trading-platforms-pr2-followups.md)).
