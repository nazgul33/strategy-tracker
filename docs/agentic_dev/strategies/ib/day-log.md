# IB: Day log
Scope: `ib_day_logs`: the kinds of a row and which ones say the orders went out, how a plan sent outside a pass is logged, the reads of the log, the moment a sent row is stamped with, the orders sent for a day, the log check, and why a closed cycle reads no stored price.
Read with: [Engine](engine.md), [Reverse settings](reverse.md), [The 04:30 job](morning.md), [Cycle view](cycle-view.md).
Main code: `apps/server/src/domain/ib/day-log.ts`, `apps/server/src/domain/ib/sent-orders.ts`, `apps/server/src/domain/ib/resend.ts`, `apps/server/src/domain/ib/log-check.ts`, `apps/server/src/domain/ib/log-light.ts`, `apps/server/src/db/repos-ib.ts`, `apps/server/src/http/routes/ib-log.ts`

## What the log records and what reads it back
`ib_day_logs` records what was sent and is never read back as books (the books are replayed: [Engine](engine.md#position-t-and-mode-are-replayed-never-stored)). A row holds the plan's state (with the cycle number `cycleSeq`), its orders, its explanation and the engine version (`logRow`). Its order rows are read back for three things:
1. The order rows of the `morning` and `resend` rows of a trade date, with the moment each was written and the cycle number logged with it, are what the day's take-profit is judged from, and the newest row's orders (as judged) are the orders the assumption for that day is made from. A row the engine could not have written is unreadable and flags its day (`bad-log`) when it is the newest (see [assumed.md](assumed.md#a-day-the-app-cannot-judge-is-flagged)).
2. The same row of the order day is compared with the plan to say whether the orders at the broker still stand: `sentAgainst` answers `none` (nothing sent for the plan's day), `same` or `differs` (also for an unreadable row, and for a blocked plan against a row that has orders). It is the run detail's `sent`, and `resendIfChanged` reads it.
3. A `morning` or `resend` row for today tells that the run was served.
- Code: `apps/server/src/domain/ib/day-log.ts` (`logRow`), `apps/server/src/domain/ib/view.ts` (`sentAgainst`), `apps/server/src/domain/ib/resend.ts` (`resendIfChanged`), `apps/server/src/domain/ib/sent-orders.ts` (`ordersOf`)
- Tests: `apps/server/test/ib-load.test.ts`, `apps/server/test/ib-view.test.ts`

## Row kinds and `SENT_KINDS`
A row's kind is one of `morning` (the 04:30 job's plan, provisional or not), `resend` (a plan sent again, see the next section), `provisional` (a provisional plan logged before it counts as sent), `skipped` (a day the 04:30 job could not serve) and `paused` (a day the run was paused or held: written once a day by the 04:30 job for a paused run, the owner's pause included, and for a plan blocked `paused`, and by a split hold through `logPaused`). `SENT_KINDS` (`morning` and `resend`) is the one list of the rows that say a day's orders went out; every reader uses it: the 04:30 job, `/status`, pausing a run, the send after a recorded split, the take-profit line and the cycle view. A `provisional` row is not in it.
- Code: `apps/server/src/domain/ib/sent-orders.ts` (`SENT_KINDS`), `apps/server/src/db/schema-ib.ts` (`ibDayLogs`), `apps/server/src/domain/ib/repo-types.ts` (`IbLogKind`), `apps/server/src/pipeline/ib-day.ts` (`SENT_KINDS`, `pausedDay`), `apps/server/src/domain/ib/split-hold.ts` (`logPaused`), `apps/server/src/wire/ib-status.ts` (`SENT_KINDS`), `apps/server/src/domain/ib/runs.ts` (`setIbStatus`)
- Tests: `apps/server/test/ib-log-kind.test.ts`

## A plan sent outside a pass
A plan the owner or the app sends outside a pass is logged by `logPlan` (a provisional one is sent outside a pass only by "Resend" and by the send after a recorded split):
- A final plan is a `resend` row at any hour.
- A provisional plan is a `resend` row, with `provisional: true` in its state, when it is sent on its order day from 04:30 New York (`MORNING_PASS_AT` in `apps/server/src/domain/ib/order-day.ts`, compared with the clock the send planned with, `NyNow.time`). The orders are at the broker as the 04:30 ones are, so the row counts as sent for the replacement, the take-profit judgement, the assumption and the "was it served" checks.
- A provisional plan is a `provisional` row before 04:30, or on an earlier day than its order day (from 16:00 the order day is the next trading day, so a "Resend" pressed in the evening logs tomorrow's plan). The 04:30 pass then still plans and checks the run (the split-pending skip, the safety-net split hold, the expected-split and unsettled waits).

The 04:30 job writes a `morning` row, provisional or not. The Telegram text says that the orders replace the ones sent earlier that day when they do, and why when the row they replace was provisional and the new plan is final (`isProvisionalRow`).
- Code: `apps/server/src/domain/ib/resend.ts` (`logPlan`, `logIbPlan`, `resendIfChanged`, `isProvisionalRow`), `apps/server/src/domain/ib/order-day.ts` (`MORNING_PASS_AT`, `orderDay`)
- Tests: `apps/server/test/ib-log-kind.test.ts`, `apps/server/test/ib-resend-provisional.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-reference-price-design.md` (2. A provisional plan that goes out on its order day is a sent row)

## The reads of the log
- `ibDayLogRepo.listSent(runId, from)` and `ibDayLogRepo.sentForDates(runId, dates)` answer only a row's id, trade date, orders, cycle number and moment `sentAt` (read in SQL, ascending id), never the whole state, for every `morning` or `resend` row. `loadIbParts` reads `listSent` from the latest cycle's start; `sentForDates` is how `loadDaysExpected` reads the rows of the days it labels. The cycle number is the state's integer `cycleSeq`, null when the state is not JSON or holds no such integer.
- `ibDayLogRepo.listLight(runId)` and `ibDayLogRepo.listForDate(runId, tradeDate)` serve the cycle view and nothing else. `listLight` answers every row of the run, ascending id: `id`, `tradeDate`, `kind`, `at`, and `stateKind`, `reverseDay`, `t`, `refPrice`, `refSource` and `lastClose`, each extracted from the state in SQL by `JSON_VALUE` only when the state is valid JSON and holds the field as a string or an integer, else null; `lightFields` then keeps a price only when it is digits, and a kind or a source only when it is one the engine writes. `listForDate` answers every row of that day whole, with `at`.
- `latestForDate(runId, tradeDate, kinds)` answers the newest row of a day among the kinds given (the "was it served" checks pass `SENT_KINDS`), and `get(runId, id)` one row of the run.
- Code: `apps/server/src/db/repos-ib.ts` (`sentRows`, `listSent`, `sentForDates`, `listLight`, `listForDate`, `latestForDate`), `apps/server/src/domain/ib/log-light.ts` (`lightFields`), `apps/server/src/domain/ib/pending-days.ts` (`loadDaysExpected`), `apps/server/src/domain/ib/repo-types.ts` (`IbDayLogRepo`)
- Tests: `apps/server/test/db-ib-sent.test.ts`, `apps/server/test/db-ib-log-light.test.ts`, `apps/server/test/ib-fakes-log-light.test.ts`
- Spec: `docs/superpowers/specs/2026-12-02-ib-sim-design.md` (Stage 3: the run page)

## A sent row's moment comes from the app's clock
A sent row's moment is `ib_day_logs.created_at` read as epoch seconds by the database (`unix_timestamp`, `sentRows` in `apps/server/src/db/repos-ib.ts`): the moment the orders were written, not the moment they reached the owner. It is written from the app's own clock, not the database's: `NewIbDayLog.at` (epoch seconds, whole) is stored as `FROM_UNIXTIME(at)` by `ibDayLogRepo.insert` (a TIMESTAMP column, zone-independent), and the database's now only stands in when it is absent. The reason: a database clock one second behind the app's would put a row written at 04:30:00 into the 04:00 candle's half hour, and a pre-market spike before the orders existed would count as reached.

The writers of a `morning` or `resend` row pass the clock they planned with: the 04:30 job `epochSeconds(deps.now)` (`apps/server/src/domain/ib/day-log.ts`; the real time without an injected clock), and `logPlan` in `apps/server/src/domain/ib/resend.ts` `deps.now.at` (`NyNow.at`, whole epoch seconds, set by `nyNowOf` from the one clock reading that gives the date and the time). `skipped` and `paused` rows are stamped by the database.
- Code: `apps/server/src/db/repos-ib.ts` (`insert`, `sentRows`), `apps/server/src/domain/ib/day-log.ts` (`epochSeconds`, `logRow`), `apps/server/src/domain/ib/order-day.ts` (`nyNowOf`, `NyNow`), `apps/server/src/domain/ib/repo-types.ts` (`NewIbDayLog`)
- Tests: `apps/server/test/db-ib-sent.test.ts`, `apps/server/test/ib-day-sent-at.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-ib-candles-in-use-design.md` (Which candles judge a take-profit)

## The orders sent for a day
`sentOrdersOf` groups the sent rows by trade date, ascending. `IbSentOrders` has the newest row's orders (null when its row cannot be read) and cycle number, and `rows`: every sent row of the day (`IbSentDayRow`: id, `sentAt`, cycle number, orders), ascending id. A row's orders are readable only when the whole list is what the engine could have written (known sides, types, kinds and remarks, a price of digits on every order but a market-on-close one, which has none, and a whole share count above 0; `ordersOf`). `sentAgainst` and the job's "was it served" check read the newest row only.
- Code: `apps/server/src/domain/ib/sent-orders.ts` (`sentOrdersOf`, `ordersOf`, `IbSentOrders`, `IbSentDayRow`)
- Tests: `apps/server/test/ib-sent-rows.test.ts`, `apps/server/test/ib-load.test.ts`

## The log check
`GET /api/ib/runs/:id/log/:logId/check` re-checks one row: 404 `not found` for an unknown run, a run of another strategy, a malformed id or a log id that is no row of the run; then 409 `ib-log-not-checkable` when the row is not checkable; else 200 `{ same, fields, ordersChanged, now }`, prices as decimal strings.

A row is checkable only in the latest cycle of a run that is not closed, and only when its `engineVersion` is the current `IB_ENGINE_VERSION` (`logStanding`, `checkable`); any other row answers 409 `ib-log-not-checkable` and is shown as logged. The row's cycle is the last one that started on or before its trade date, else the first (`cycleOfLog`).

`checkLog(row, parts)` replays the row's day in its cycle with the fills, corrections, holds and closes stored now and compares the result with the row (`kind`, `mode`, `reverseDay`, `t`, `shares`, `avg`, `cashCents`, `starPrice`, `ref.price`, `lastClose`, and the orders). It reads only. The run is taken as active: whether the day was held comes from the holds. A row is judged by the rules it was written with:
- **Reverse settings.** When the row's state records `reverseAboveTenths` (a value that fits the cycle's splits), the row is replayed with that value and the recorded `reverseOnPrice` (absent: off) fixed for its morning (`scheduleFixedOn(schedule, morning, tenths, onPrice)`: the changes before the morning kept, those on or after it replaced by one change on it). So the 04:30 row of a day re-planned "now" still checks clean, and so does the `resend` row sent after it. A row without the field is read with the schedule stored now (such a row is of an earlier engine and is not checkable at all), and so is a row whose recorded value does not fit (a state edited by hand).
- **Reference.** A row is judged by the reference it was sent with, as its state holds it (`loggedRef`: a `premarket` or `last-close` price above 0), and the day's stored reference is not read: `checkLog(row, parts)` has no third argument and the route does not read `ibRefPriceRepo`. A row whose state says `provisional-close`, or holds no usable price, is replayed as provisional on the replayed last close. So after the day's price is stored the provisional `morning` row and the `resend` row that replaced it both check `same: true`, and a row of a day whose reference a later call stored is not read as changed.
- **Assumptions.** Of what is assumed now the re-check keeps only the days, the day not counted yet and the early days dated before the logged day (`assumedBefore`); they make the plan of now complete and are not compared.
- **Split blocks.** A row blocked by an expected split or a split block is read again with what its state holds (`loggedSplitBlock`; see [split-expected.md](split-expected.md#the-plan-while-blocked) and [split-holds.md](split-holds.md#the-plans-split-block)).
- Code: `apps/server/src/http/routes/ib-log.ts` (`ibLogRouter`), `apps/server/src/domain/ib/day-log.ts` (`logStanding`, `cycleOfLog`, `logContextOf`), `apps/server/src/domain/ib/log-check.ts` (`checkLog`, `loggedRef`, `assumedBefore`, `loggedSplitBlock`), `packages/strategies/src/ib/reverse.ts` (`scheduleFixedOn`)
- Tests: `apps/server/test/http-ib-log.test.ts`, `apps/server/test/http-ib-log-engine.test.ts`, `apps/server/test/ib-log-check.test.ts`, `apps/server/test/ib-log-check-reverse.test.ts`, `apps/server/test/ib-log-check-ref.test.ts`, `apps/server/test/ib-log-check-early.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-reference-price-design.md` (8. The log check judges a row by its own reference), `docs/superpowers/specs/2026-12-03-ib-reverse-threshold-design.md` (Calls made after the builder check, 1)

## A closed cycle reads no `price_history`
Nothing shown for a closed IB cycle reads `price_history`: its figures come from its own fills and corrections (`cycleViewOf`) and its log rows are shown as stored. An ended cycle and its log rows list the splits recorded after its end (`laterSplits`: every recorded split, of either source, dated after the cycle's last fill), because their figures are in the shares of their own days.
- Code: `apps/server/src/domain/ib/view-cycles.ts` (`cycleViewOf`, `splitsAfter`), `apps/server/src/domain/ib/day-log.ts` (`logStanding`, `logDto`)
- Tests: `apps/server/test/http-ib-log.test.ts`

## Removed or legacy
- The paged log route (`GET /api/ib/runs/:id/log`) answers 404 and `ibDayLogRepo.listBefore` is gone: the cycle view's routes read the log (see [cycle-view.md](cycle-view.md#worked-out-at-every-request-stored-nowhere)). `GET /api/ib/runs/:id/log/:logId/check` stays.
- No code writes a `last-close` reference any more; `loggedRef` still reads one in a row stored before that rule.
- A row written by an earlier engine version is not checkable and is shown as logged ([the engine version](engine.md#the-engine-version)).

## Known limits
- The 04:30 boundary is a clock, not "the pass has served this run": a "Resend" pressed in the seconds after 04:30:00, before the pass reaches the run, writes a `resend` row, and the pass and the later ones then skip that run's checks for the day, as any sent row does: `docs/superpowers/followups/2026-12-05-ib-reference-price-followups.md`.
