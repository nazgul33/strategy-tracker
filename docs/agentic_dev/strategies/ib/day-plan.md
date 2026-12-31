# IB: Day plan
Scope: the tables of a day's stored orders (`ib_day_plans`) and of its cancel mark (`ib_day_cancels`), their repositories, the one writer of a day, "Resend" and the retry of an undelivered message from the stored parts, the notice that the sent orders no longer match (and the start-up clearing of its mark), and what a log row says of the parts it carried.
Read with: [Changed orders](morning-resend.md), [Day log](day-log.md), [The 04:30 job](morning.md), [After a split](split-after.md), [the migration](../../shared/migrations.md).
Main code: `apps/server/src/domain/ib/fix-day.ts`, `apps/server/src/wire/ib-books-notices.ts`, `apps/server/src/wire/ib-stored-send.ts`, `apps/server/src/domain/ib/plan-state.ts`, `apps/server/src/domain/ib/day-plan.ts`, `apps/server/src/domain/ib/day-change.ts`, `apps/server/src/wire/ib-after-write.ts`, `apps/server/src/domain/ib/repo-types-plan.ts`, `apps/server/src/db/repos-ib-plan.ts`, `apps/server/src/db/schema-ib.ts`

## The two tables
`ib_day_plans` holds one row per part of a run's trade date: `part` is `limit` or `close`, unique on run, trade date and part. A row holds the cycle number (`cycle_seq`, nullable), the orders, the state and the explanation as text, the engine version, `fixed_at` and the price it was planned on: `price`, `price_source` (`premarket`, `regular`, `candle`, `last-close`, `provisional-close`), `price_at` (when the price was seen) and, for a candle, `candle_size` (`30m`, `1h`) and `candle_start_at`. The price columns are all null for a row without a price. Moments are epoch seconds. A row is written once: the repository has no update and no delete.

`fix` writes the parts of one run and day and the log row in one transaction, and answers the log row's id. It answers null and writes nothing when one of the parts exists, the day has a cancel mark, a `limit` part is given while a `close` part exists, or a `close` part is given with no `limit` part stored or given. A duplicate key also answers null, and a deadlock of two first writers is tried again. `backfill` writes the parts of a day that has none, with no log row, and answers how many.

`ib_day_cancels` is the mark that a day's sent orders are void: one row per run and trade date, `cause` `split` (with the split's day in `split_on`) or `pause`. `put` answers false when the day has its mark, and the first cause stands.
- Code: `apps/server/src/db/schema-ib.ts` (`ibDayPlans`, `ibDayCancels`), `apps/server/src/domain/ib/repo-types-plan.ts` (`IbDayPlanRepo`, `IbDayCancelRepo`, `IbCancelBy`), `apps/server/src/db/repos-ib-plan.ts` (`getIbPlanRepos`)
- Tests: `apps/server/test/ib-day-plan-repo-cases.ts`, `apps/server/test/db-ib-day-plans.test.ts`, `apps/server/test/ib-day-plan-repo-fake.test.ts`

## A day is fixed once: fixDay
`fixDayLocked` is the one writer of a day's parts and of its first orders message; `fixDay` is it under the run lock. The 04:30 job ([step 8](morning.md#how-a-pass-serves-one-run)) and the waiting orders' sender ([after a split](split-after.md#the-waiting-orders-sender)) go through it. Its precondition: the caller has checked, under the same lock, that the day has no `SENT_KINDS` row, for as long as sent rows are written without parts (changed orders). `fixDayLocked` does not look for one, so a caller that skips the check can send a day a second message; `fixDay` cannot hold the check, and a caller that may meet a sent row takes the lock itself. It takes the first case that holds: the run is gone or not active (`inactive`); the day has a cancel mark (`cancelled`); the day has a part (`already`). Otherwise the plan is read from the day's stored price, the pending splits and the split block included. A blocked plan answers `blocked` and writes nothing, so the day hold stays. An unblocked plan has its text built in the language read right then, and then `ibDayPlanRepo.fix` writes both parts and the `morning` row (`parts` `both`), stamped with the writer's clock; a `fix` that writes nothing answers `already`. After the write, inside `guardPending`, the day hold is deleted and the send turn taken: the answer is `fixed`, and the caller sends the message outside the lock. A throw there leaves the parts stored and the row's delivery `none`. The repositories handed in are never bound to an open transaction, as `fix` opens its own.
- Code: `apps/server/src/domain/ib/fix-day.ts` (`fixDayLocked`, `fixDay`, `IbFixAnswer`, `IbLoggedDay`, `liftDayHold`, `guardPending`), `apps/server/src/domain/ib/day-plan.ts` (`partsOfPlan`), `apps/server/src/pipeline/ib-day-run.ts` (`planRun`), `apps/server/src/wire/ib-waiting-send.ts` (`sendWaitingOrders`)
- Tests: `apps/server/test/ib-fix-day.test.ts`, `apps/server/test/db-ib-fix-day.test.ts`

## "Resend" repeats the stored orders
`logStoredDay` sends what the order day's parts hold once more and never plans, asks no price and writes no part. Under the run lock it answers null, writing nothing, for a run that is not active, an order day with a cancel mark, and a day with no part. It also answers null, logging one line (`ib stored orders cannot be sent again:`), when a part's orders, the newest part's state or explanation or its cycle cannot be read, when the state is of a blocked plan, has no last close or is of kind `held` or `cycle-ended`, or when its reference price is missing or neither `premarket` nor `regular`. The orders are the union of the parts' orders; the state (read back by `planOfState`), the explanation and the engine version are the newest part's. The text is `renderIbOrders` of that plan in the language set now, with no replace line, and the message carries the buttons of the stored assumed splits and days. It writes a `resend` row (delivery `pending`, `parts` naming the parts there are: `limit`, `close` or `both`), stamped with the writer's clock and never earlier than the day's newest sent row, then deletes the day hold and takes the send turn inside `guardPending`. `planOfState` answers null for a text that is no state; the state keeps no day not counted yet and no day's `book`, and a field an older state lacks reads as its neutral value (`logStoredDay` reads a missing reverse threshold as the cycle's standard one, `resolveTenths`).
- Code: `apps/server/src/wire/ib-stored-send.ts` (`logStoredDay`), `apps/server/src/domain/ib/plan-state.ts` (`planOfState`)
- Tests: `apps/server/test/ib-stored-send.test.ts`, `apps/server/test/ib-plan-state.test.ts`

## The "Resend" route
`POST /api/ib/runs/:id/resend` reads no body: `logStoredDay`, then the message goes to every allowed chat after the run's earlier message (its send turn). The answer is `{ logId, sent, delivered }`, `sent` false only when no copy was recorded and `delivered` true when a chat got the message (the row's delivery is `telegram`; `web` and `none` read false); 409 `ib-nothing-to-send` when `logStoredDay` answers null, nothing written; 404 `not found` for an unknown run. A pending or expected split does not hold the owner's own press back. The web words the log kind `resend` "Sent again" (`ib.logKind.resend`).
- Code: `apps/server/src/http/routes/ib-log.ts` (`ibLogRouter`), `apps/server/src/wire/ib-stored-send.ts` (`logStoredDay`)
- Tests: `apps/server/test/http-ib-log.test.ts`, `apps/server/test/http-ib-delivered.test.ts`, `apps/server/test/ib-log-kind.test.ts`

## The retry of an undelivered message
The passes send a day again when its newest `SENT_KINDS` row has delivery `none` ([how a pass serves one run](morning.md#how-a-pass-serves-one-run)): `sendAgain` calls `logStoredDay` with `undeliveredOnly`, which also answers null once another message got through (`dayDelivery(...).retry` false), and while a split of the ticker is pending in `price_split_pending` or expected by the calendar (`expectedSplitNow`), as those orders are about to be void. The books may have moved since: the orders sent are the stored ones.
- Code: `apps/server/src/pipeline/ib-day-paused.ts` (`sendAgain`), `apps/server/src/wire/ib-stored-send.ts` (`logStoredDay`), `apps/server/src/domain/ib/delivery.ts` (`dayDelivery`)
- Tests: `apps/server/test/ib-day-undelivered.test.ts`, `apps/server/test/ib-day-insert-throw.test.ts`

## When the sent orders no longer match
`storedDaysOf` reads part rows as days, ascending, leaving out the cancelled dates; a day's orders are the union of its parts', null when a part cannot be read. `differsFrom` is the one rule of "the orders sent no longer match", given a day, a plan and the plan's cycle number: every fixed part when the cycle looks finished (`looksFinished`: the day names a cycle number and the plan's is another, or the plan is blocked `unsettled` or `no-funds`; a day with no number names no other cycle); none for any other block; else the parts whose orders are not the plan's part of the same name (`dayAgainst`; an unreadable part differs). So a change that moves only the buys leaves the `limit` part the same, and a fill dated today moves nothing.

`dayChange` holds the plan of the order day (`orderDayPlan`, the plan the run page shows) against the day's stored parts, under the run lock. It answers null when the run is not active, the day has a cancel mark or no part, or nothing differs; else the plan, its cycle number, the stored day and the parts that differ. `dayChange` writes no part and no log row; like every read of the run it freezes the next cycle when the last one has ended.
- Code: `apps/server/src/domain/ib/day-plan.ts` (`storedDaysOf`, `dayAgainst`, `differsFrom`, `looksFinished`, `IbStoredDay`, `IbStoredPart`), `apps/server/src/domain/ib/day-change.ts` (`dayChange`, `dayChangeLocked`, `orderDayPlan`)
- Tests: `apps/server/test/ib-day-change.test.ts`

## The plain notice
`noticeBooksChanged` tells the owner, once per run and day, that the orders sent no longer match the books (`dayChange` answers). The stored orders stay: no part is written and no orders are sent again. Its callers are [the writes of the owner's](#what-a-write-of-the-owners-sends), [the step after gained candles or a changed close](telegram-gained.md#the-notice-after-a-past-day-gains-candles) and [the end of every pass](morning.md#what-a-pass-does-after-serving-its-runs), so that a notice that reached nobody goes out once a chat works.

The text (`ib-books-changed`): "{name}  {ticker} — The orders sent today ({date}) no longer match the books. They stay as sent, nothing is sent again; changes apply from the next trading morning. Check them at your broker." A second line (`ib-books-changed-ended`) is added when the cycle looks finished (`looksFinished`): "The cycle now looks finished: the orders sent today belong to a finished cycle." For `unsettled` the assumed splits and days follow as the waiting message words them, with their buttons. It goes to every allowed chat (notice kind `ib-orders-changed`).

The `books-changed` mark ([marks](telegram.md#marks-in-ib_day_notices)) is claimed under the run lock, in the same hold as the comparison, and the message is sent after the lock. The notice is told when a chat got every chunk, or, with no chat allowed, when the web copy was recorded; a copy recorded for a chat whose send failed does not count. A notice not told has its mark removed under the lock, so a later call sends it (each try records its own copy in the web feed). A told one writes a log row of kind `changed` (the plan's state under the parts' cycle number, so that the day stays in one cycle; no orders, no delivery), which is not checkable ([day-log.md](day-log.md)). `stillCurrent` is asked before the claim. With the claim the call takes the run's [send turn](../../shared/runs-and-locks.md#send-turns-one-runs-messages-in-row-order), waits for it before the send and lets it go after it, so the notice goes out behind an orders message still being sent. The call never throws and answers whether it told now; a caller never holds the run's lock.

At start-up, after the sweeps and before the bot and the jobs exist, `clearUntoldBooksMarks` removes, for every active or paused run, the `books-changed` mark of the current order day that has no `changed` log row of that run and day (a server that stopped between the claim and the send), so that the next trigger tells the owner. A mark with its row stays. It never throws; a failure is logged.
- Code: `apps/server/src/wire/ib-after-write.ts` (`noticeBooksChanged`, `IbAfterWriteDeps`), `apps/server/src/wire/ib-books-notices.ts` (`noticeChangedRuns`, `clearUntoldBooksMarks`), `apps/server/src/main.ts` (`main`), `packages/telegram/src/ib-day.ts` (`renderIbBooksChanged`), `packages/telegram/src/i18n-ib-day.ts` (`IB_DAY_CATALOG`)
- Tests: `apps/server/test/ib-books-changed.test.ts`, `apps/server/test/ib-after-candles-pass.test.ts`, `apps/server/test/ib-day-books-notice.test.ts`, `apps/server/test/ib-books-changed-boot.test.ts`, `packages/telegram/test/ib-day.test.ts`

## What a write of the owner's sends
`afterWrite(run, deps, label)` runs after a write is stored, under no lock. A day skipped today that the write unblocked gets its first orders (`sendWaitingOrders`, this run only): `sent`. Else the plain notice (`noticeBooksChanged`): `differ` whenever `dayChange` answers, told now or not; else null. It never throws, and no write sends a day's orders again. A day with no price of today, stored or fetched, keeps waiting. `afterSplitAnswer(ticker, deps, label)` is the form for the answer to a split: the ticker's waiting orders, then the notice for each active run on it that was not sent.

| Write | Sends |
| --- | --- |
| Telegram "Filled as assumed" | `afterWrite` after the reply, when a day was settled |
| the web settles, the Undo, "Confirm checked" (also on `PressAborted`) | `afterWrite`; the answer is `orders` |
| a fill add, edit or delete; a cash correction; a correction's delete | `afterWrite`, the answer dropped |
| the answer to a split on the web (a correction that is not cash) and on Telegram, a decided pair | `afterSplitAnswer` |
| an entered split, a removed owner's split | `sendWaitingOrders` for the ticker |
| any settings save, a reverse change taken back | `afterWrite`; the save with `reverseFrom: 'now'` answers `orders` |

A screenshot's rows, a pending row's edit or reject, a status change and "Resend" call neither.
- Code: `apps/server/src/wire/ib-after-write.ts` (`afterWrite`, `afterSplitAnswer`, `IbOrdersAnswer`), `apps/server/src/http/routes/ib-entries.ts` (`httpAfterWriteDeps`, `ibRouteHelpers`), `apps/server/src/http/routes/ib-pending.ts` (`ibPendingRouter`), `apps/server/src/http/routes/ib-settings.ts` (`ibSettingsRouter`), `apps/server/src/wire/ib-actions.ts` (`makeIbActions`)
- Tests: `apps/server/test/ib-after-write.test.ts`, `apps/server/test/http-ib-settle-notice.test.ts`, `apps/server/test/wire-ib-actions-fills-orders.test.ts`

## The order of a day's orders
The `limit` part is the resting limit take-profit (`isTakeProfitLimit`); every other order is the `close` part, a take-profit of type `loc` and the orders of a reverse day included. A day with nothing held has an empty `limit` part, stored all the same. Both parts hold the day's reference price, its source and its moment, and the same state and explanation. `unionOrders` is the close orders and then the limit orders, which is the engine's own order (the limit take-profit comes last), so the union of a day's parts compares equal to its plan.
- Code: `apps/server/src/domain/ib/day-plan.ts` (`isLimitPart`, `splitOrders`, `unionOrders`, `partsOfPlan`), `packages/strategies/src/ib/take-profit.ts` (`isTakeProfitLimit`)
- Tests: `apps/server/test/ib-day-plan.test.ts`

## What a log row says of its parts
`ib_day_logs.parts` is `limit`, `close` or `both`: the parts of the day's plan the row's message carried. It is `both` for the `morning` row `fixDay` writes, the parts there are for a `resend` row of the stored orders (`logStoredDay`), and null for a row that names none, which every other row is. `ibDayLogRepo.unplanned` answers, for every run and trade date with no row in `ib_day_plans`, the newest `morning` or `resend` row (its id, run, day and the moment it was written), ascending id.
- Code: `apps/server/src/domain/ib/repo-types-log.ts` (`IbDayLogRow`, `IbDayLogRepo`), `apps/server/src/db/repos-ib-plan.ts` (`insertDayLog`, `unplannedLogs`)
- Tests: `apps/server/test/ib-day-plan-repo-cases.ts`

## Removed or legacy
- `resendAnswer`, `ResendAnswer`, `NOT_RESENT` and `resendAfter` (the routes' `resent` and `delivered` answers) and the web's `resentText` and `IbResent` are gone: see [what a write sends](#what-a-write-of-the-owners-sends).
- `logIbPlan` (a "Resend" that planned the day), `IbResendOpts.undelivered` (a retry that planned it) and `differsFromReached` are gone: both send the stored parts.

## Known limits
- "Resend" and the retry build the text in the language set now, not in the one of the first message.
- A booked take-profit share count named in the first message is not repeated: it is not part of the state.
- An old day sent on the last close cannot be sent again.
- The notice says "the books" and uses up the day's one notice also when a pass is the first to tell of orders that differ for another cause: a corrected or backfilled close of a settled day that moves reverse mode's five-close average, removed candles of an unsettled day, or a deploy during the day whose engine plans the day differently.
- A crash between a delivered notice and its `changed` row (or a row that could not be written) repeats the notice once after a restart.
- A failed removal of the mark after a notice that was not told (logged with run and day) leaves the owner untold until a restart clears it.
- A `resend` row of changed orders has no parts: "Resend" and the retry send the stored orders all the same, and a day with no part is not retried.
