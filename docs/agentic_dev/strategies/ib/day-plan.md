# IB: Day plan
Scope: the tables of a day's stored orders (`ib_day_plans`) and of its cancel mark (`ib_day_cancels`), their repositories, the one writer of a day, and what a log row says of the parts it carried. Nothing in the app reads the stored orders yet.
Read with: [Day log](day-log.md), [The 04:30 job](morning.md), [After a split](split-after.md), [the migration](../../shared/migrations.md).
Main code: `apps/server/src/domain/ib/fix-day.ts`, `apps/server/src/domain/ib/day-plan.ts`, `apps/server/src/domain/ib/repo-types-plan.ts`, `apps/server/src/db/repos-ib-plan.ts`, `apps/server/src/db/schema-ib.ts`

## The two tables
`ib_day_plans` holds one row per part of a run's trade date: `part` is `limit` or `close`, unique on run, trade date and part. A row holds the cycle number (`cycle_seq`, nullable), the orders, the state and the explanation as text, the engine version, `fixed_at` and the price it was planned on: `price`, `price_source` (`premarket`, `regular`, `candle`, `last-close`, `provisional-close`), `price_at` (when the price was seen) and, for a candle, `candle_size` (`30m`, `1h`) and `candle_start_at`. The price columns are all null for a row without a price. Moments are epoch seconds. A row is written once: the repository has no update and no delete.

`fix` writes the parts of one run and day and the log row in one transaction, and answers the log row's id. It answers null and writes nothing when one of the parts exists, the day has a cancel mark, a `limit` part is given while a `close` part exists, or a `close` part is given with no `limit` part stored or given. A duplicate key also answers null, and a deadlock of two first writers is tried again. `backfill` writes the parts of a day that has none, with no log row, and answers how many.

`ib_day_cancels` is the mark that a day's sent orders are void: one row per run and trade date, `cause` `split` (with the split's day in `split_on`) or `pause`. `put` answers false when the day has its mark, and the first cause stands.
- Code: `apps/server/src/db/schema-ib.ts` (`ibDayPlans`, `ibDayCancels`), `apps/server/src/domain/ib/repo-types-plan.ts` (`IbDayPlanRepo`, `IbDayCancelRepo`, `IbCancelBy`), `apps/server/src/db/repos-ib-plan.ts` (`getIbPlanRepos`)
- Tests: `apps/server/test/ib-day-plan-repo-cases.ts`, `apps/server/test/db-ib-day-plans.test.ts`, `apps/server/test/ib-day-plan-repo-fake.test.ts`

## A day is fixed once: fixDay
`fixDayLocked` is the one writer of a day's parts and of its first orders message; `fixDay` is it under the run lock. The 04:30 job ([step 8](morning.md#how-a-pass-serves-one-run)) and the waiting orders' sender ([after a split](split-after.md#the-waiting-orders-sender)) go through it, both after finding no `SENT_KINDS` row of the day under the same lock. It takes the first case that holds: the run is gone or not active (`inactive`); the day has a cancel mark (`cancelled`); the day has a part (`already`). Otherwise the plan is read from the day's stored price, the pending splits and the split block included. A blocked plan answers `blocked` and writes nothing, so the day hold stays. An unblocked plan has its text built in the language read right then, and then `ibDayPlanRepo.fix` writes both parts and the `morning` row (`parts` `both`), stamped with the writer's clock; a `fix` that writes nothing answers `already`. After the write, inside `guardPending`, the day hold is deleted and the send turn taken: the answer is `fixed`, and the caller sends the message outside the lock. A throw there leaves the parts stored and the row's delivery `none`. The repositories handed in are never bound to an open transaction, as `fix` opens its own.
- Code: `apps/server/src/domain/ib/fix-day.ts` (`fixDayLocked`, `fixDay`, `IbFixAnswer`, `IbLoggedDay`, `liftDayHold`, `guardPending`), `apps/server/src/domain/ib/day-plan.ts` (`partsOfPlan`), `apps/server/src/pipeline/ib-day-run.ts` (`planRun`), `apps/server/src/wire/ib-waiting-send.ts` (`sendWaitingOrders`)
- Tests: `apps/server/test/ib-fix-day.test.ts`, `apps/server/test/db-ib-fix-day.test.ts`

## The order of a day's orders
The `limit` part is the resting limit take-profit (`isTakeProfitLimit`); every other order is the `close` part, a take-profit of type `loc` and the orders of a reverse day included. A day with nothing held has an empty `limit` part, stored all the same. Both parts hold the day's reference price, its source and its moment, and the same state and explanation. `unionOrders` is the close orders and then the limit orders, which is the engine's own order (the limit take-profit comes last), so the union of a day's parts compares equal to its plan.
- Code: `apps/server/src/domain/ib/day-plan.ts` (`isLimitPart`, `splitOrders`, `unionOrders`, `partsOfPlan`), `packages/strategies/src/ib/take-profit.ts` (`isTakeProfitLimit`)
- Tests: `apps/server/test/ib-day-plan.test.ts`

## What a log row says of its parts
`ib_day_logs.parts` is `limit`, `close` or `both`: the parts of the day's plan the row's message carried. It is `both` for the `morning` row `fixDay` writes, and null for a row that names none, which every other row is. `ibDayLogRepo.unplanned` answers, for every run and trade date with no row in `ib_day_plans`, the newest `morning` or `resend` row (its id, run, day and the moment it was written), ascending id.
- Code: `apps/server/src/domain/ib/repo-types-log.ts` (`IbDayLogRow`, `IbDayLogRepo`), `apps/server/src/db/repos-ib-plan.ts` (`insertDayLog`, `unplannedLogs`)
- Tests: `apps/server/test/ib-day-plan-repo-cases.ts`
