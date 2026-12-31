# IB: Day plan
Scope: the tables of a day's stored orders (`ib_day_plans`) and of its cancel mark (`ib_day_cancels`), their repositories, and what a log row says of the parts it carried. Nothing in the app reads or writes the two tables yet.
Read with: [Day log](day-log.md), [the migration](../../shared/migrations.md).
Main code: `apps/server/src/domain/ib/repo-types-plan.ts`, `apps/server/src/db/repos-ib-plan.ts`, `apps/server/src/db/schema-ib.ts`

## The two tables
`ib_day_plans` holds one row per part of a run's trade date: `part` is `limit` or `close`, unique on run, trade date and part. A row holds the cycle number (`cycle_seq`, nullable), the orders, the state and the explanation as text, the engine version, `fixed_at` and the price it was planned on: `price`, `price_source` (`premarket`, `regular`, `candle`, `last-close`, `provisional-close`), `price_at` (when the price was seen) and, for a candle, `candle_size` (`30m`, `1h`) and `candle_start_at`. The price columns are all null for a row without a price. Moments are epoch seconds. A row is written once: the repository has no update and no delete.

`fix` writes the parts of one run and day and the log row in one transaction, and answers the log row's id. It answers null and writes nothing when one of the parts exists, the day has a cancel mark, a `limit` part is given while a `close` part exists, or a `close` part is given with no `limit` part stored or given. A duplicate key also answers null, and a deadlock of two first writers is tried again. `backfill` writes the parts of a day that has none, with no log row, and answers how many.

`ib_day_cancels` is the mark that a day's sent orders are void: one row per run and trade date, `cause` `split` (with the split's day in `split_on`) or `pause`. `put` answers false when the day has its mark, and the first cause stands.
- Code: `apps/server/src/db/schema-ib.ts` (`ibDayPlans`, `ibDayCancels`), `apps/server/src/domain/ib/repo-types-plan.ts` (`IbDayPlanRepo`, `IbDayCancelRepo`, `IbCancelBy`), `apps/server/src/db/repos-ib-plan.ts` (`getIbPlanRepos`)
- Tests: `apps/server/test/ib-day-plan-repo-cases.ts`, `apps/server/test/db-ib-day-plans.test.ts`, `apps/server/test/ib-day-plan-repo-fake.test.ts`

## What a log row says of its parts
`ib_day_logs.parts` is `limit`, `close` or `both`: the parts of the day's plan the row's message carried. It is null for a row that names none, which every row written so far is. `ibDayLogRepo.unplanned` answers, for every run and trade date with no row in `ib_day_plans`, the newest `morning` or `resend` row (its id, run, day and the moment it was written), ascending id.
- Code: `apps/server/src/domain/ib/repo-types-log.ts` (`IbDayLogRow`, `IbDayLogRepo`), `apps/server/src/db/repos-ib-plan.ts` (`insertDayLog`, `unplannedLogs`)
- Tests: `apps/server/test/ib-day-plan-repo-cases.ts`
