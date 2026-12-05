# Shared: Candle storage
Scope: the `price_bars` and `price_bar_tickers` tables, which candles are stored, the repository's writes and deletes (`store`, the hold columns, `restart`, `remove`, the use dates) and the split adjustment of stored candles.
Read with: [candles-collect.md](candles-collect.md), [candles-job.md](candles-job.md), [candles-ui.md](candles-ui.md).
Main code: `apps/server/src/db/schema-price-bars.ts`, `apps/server/src/db/repos-price-bars.ts`, `apps/server/src/db/price-bar-adjust.ts`, `packages/market-data/src/intraday.ts`

## The price_bars table
Intraday candles are stored in `price_bars` (`apps/server/src/db/schema-price-bars.ts`, re-exported from `apps/server/src/db/schema.ts`). The key is (`ticker`, `bar_size`, `start_at`): `bar_size` is `30m`, or `1h`, which is a one-time backfill and is never kept up to date; `start_at` is epoch seconds, a BIGINT. The other columns are `trade_date` (the New York date of the session window the candle sits in), `session` (`pre`, `regular` or `post`, from the answer's own `meta.tradingPeriods`), open, high, low and close in myriadths, `volume` (0 outside the regular session, as the provider gives it) and `fetched_at`. The index `price_bars_ticker_day_idx` is on ticker, size and trade date. Infinite Buying reads the 30-minute candles through `priceBarRepo.barsOn` (what it judges with them: `docs/agentic_dev/strategies/ib/assumed.md`) and the simulator reads both sizes through `priceBarRepo.simBars` (`docs/agentic_dev/strategies/ib/sim.md`).
- Code: `apps/server/src/db/schema-price-bars.ts` (`priceBars`), `apps/server/src/db/repos-price-bars.ts` (`barsOn`, `simBars`)
- Tests: `apps/server/test/db-price-bars.test.ts`, `apps/server/test/db-price-bars-days.test.ts`, `apps/server/test/migration-sql-price-bars.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-intraday-candles-design.md` (The table)

## The price_bar_tickers table
`price_bar_tickers` has a row per collected ticker: its `source` (`run`, `owner` or `sim`), the times of its two backfills (`backfilled_30m_at`, `backfilled_1h_at`, null for none), the hold columns (next section), `created_at`, and three nullable New York days that say who uses the ticker's candles (migration `0034`, which also added the source `sim`): `sim_used_on` (the day a simulation last asked for them), `used_on` (the day the daily check last found the ticker in use) and `removal_told_on` (the day the owner was told the candles will be removed). `tickers.ensure(ticker, source)` makes the row or overwrites its source; `markBackfilled` stamps a backfill mark with the database's now (false when no row matched) and `unmark` clears one.
- Code: `apps/server/src/db/schema-price-bars.ts` (`priceBarTickers`), `apps/server/src/db/repos-price-bars.ts` (`ensure`, `markBackfilled`, `unmark`)
- Tests: `apps/server/test/db-price-bars-use.test.ts`, `apps/server/test/migration-sql-price-bars.test.ts`

## The hold columns
`held_at` is null, or the time the ticker was first held because its candles came back in other terms than the stored ones: by a factor of 1.4 or more, or by the factor of a split the split calendar lists ([how a ticker is held](candles-collect.md#what-is-compared)). Three nullable evidence columns (migration `0029`) say what the check that held it saw: `held_compared` (INT, the candles compared), `held_differed` (INT, how many of them differed) and `held_factor_ppm` (BIGINT, the median of fetched close over stored close among the ones that differed, in millionths: 500000 is "came back at half the price"). For a hold by the line of 1.4, `held_compared` counts the compared candles up to the newest one that differed; for a hold by the split calendar's factor it counts every compared candle dated before the entry's day (not cut at the newest match), `held_differed` is the number that matched the entry's factor and `held_factor_ppm` their median (`collectBars`; [the two comparisons](candles-collect.md#what-is-compared)). Two nullable dates (migration `0030`): `held_through`, the trade date of the newest candle that differed when it was held (only candles dated on or before it say whether the hold may end; a later hold keeps the later day), and `restarted_on`, the New York day of the last "Start again" (nothing clears it; see [the split adjustment](#a-split-dated-on-or-before-a-restart-adjusts-nothing)). `asked_at` (a nullable timestamp, migration `0031`) is when the owner was told of the hold as a decision: `tickers.markAsked(ticker)` stamps it with the database's now, and a new hold, a release and a restart clear it. The hold is the ticker's, not a size's, and is in the database, so a restart of the server keeps it.
- Code: `apps/server/src/db/schema-price-bars.ts` (`heldAt`, `heldThrough`, `restartedOn`, `askedAt`), `apps/server/src/db/repos-price-bars.ts` (`markAsked`)
- Tests: `apps/server/test/db-price-bars-hold.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-candle-holds-design.md` (What a hold remembers)

## Holding and releasing a ticker
`priceBarRepo.tickers.hold(ticker, evidence?)` is one statement, a deadlock retried, written by hand as an `INSERT ... ON DUPLICATE KEY UPDATE`: MariaDB evaluates its assignments left to right, each seeing the columns the earlier ones changed, so `asked_at = if(held_at is null, null, asked_at)` is written before `held_at = coalesce(held_at, now())`. Drizzle's `onDuplicateKeyUpdate` emits the assignments in the table's column order, `held_at` first, and cannot say it. Two first holds of a ticker that has no row at once take no gap lock of an update before the insert, so they cannot deadlock by design.

It stamps `held_at` with the database's now only when it is null (an existing row keeps the time of its first hold and its source) and makes the row, with the source `run`, for a ticker that has none. A hold on a ticker that is not held yet clears `asked_at` in the same statement (a new hold starts with no question asked); one on a ticker already held leaves it. Given evidence (`{ compared, differed, factorPpm, through }`) it replaces the three figures and keeps the later of the stored `held_through` and the evidence's `through` (a null one leaves the stored day); with none everything stays as it was (`collectBars` always gives it). `release(ticker)` clears `held_at`, the three figures, `held_through` and `asked_at`.
- Code: `apps/server/src/db/repos-price-bars.ts` (`hold`, `release`), `apps/server/src/domain/repo-types.ts` (`HoldEvidence`)
- Tests: `apps/server/test/db-price-bars-hold.test.ts`, `apps/server/test/price-bar-fakes-hold.test.ts`

## What tickers.get and status answer
`tickers.get` answers, for a ticker with a row, the two backfill marks (`backfilled30m`, `backfilled1h`, and `backfilled30mAt` in epoch ms), `held`, `heldThrough`, `askedAt` and `restartedOn`; null for no row. `status()` answers one row per ticker, ascending, with its counts (`count30m`, `count1h`) and its oldest and newest 30-minute starts (`oldest30m`, `newest30m`, epoch seconds), and also `newestTradeDate30m`, `held`, `hold: { at, compared, differed, factorPpm, through }` (`at` in epoch milliseconds, read by the database as `unix_timestamp(held_at) * 1000`; `hold` is null for a ticker that is not held), `askedAt` (epoch ms), `restartedOn`, `createdAt` (epoch ms: when its row was made, the first time the app collected it), `backfilled30mAt` (epoch ms, read by the database as `unix_timestamp(backfilled_30m_at) * 1000`; null when not marked), `simUsedOn`, `usedOn` and `removalToldOn`. Every instant is read as epoch milliseconds by the database, so the connection's time zone does not matter.
- Code: `apps/server/src/db/repos-price-bars.ts` (`get`, `status`), `apps/server/src/domain/repo-types.ts` (`PriceBarStatusRow`)
- Tests: `apps/server/test/db-price-bars-hold.test.ts`, `apps/server/test/db-price-bars-use.test.ts`

## Which candles are stored
A candle is stored only when it is on the grid of a listed session window (its start is the window's start plus a whole number of candle sizes; the row the provider adds while a candle forms, stamped with the current second, is not) and over by the clock (its start plus the size, or its window's end when that comes first, is at or before the moment the collector read its clock, just before the request): `parseIntradayBars` and `finishedBars` in `packages/market-data/src/intraday.ts`, and nothing else decides it. A row with a missing price (or one not above 0) or in no listed window is left out, and an answer with no usable windows or rows yields no candle. The request itself and its two kinds of empty answer: `docs/agentic_dev/shared/prices-and-closes.md`.
- Code: `packages/market-data/src/intraday.ts` (`parseIntradayBars`, `finishedBars`)
- Tests: `packages/market-data/test/intraday.test.ts`, `packages/market-data/test/intraday-answers.test.ts`, `apps/server/test/price-bars-collect.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-intraday-candles-design.md` (Which candles are stored)

## store is the only writer of candles
`priceBarRepo.store` (`apps/server/src/db/repos-price-bars.ts`) is the only writer of candles and has two write rules: a candle dated today (the New York date it is given) is written again by every run, every column and `fetched_at` (a late print reaches the provider minutes after a window ended), and a candle of an earlier day is written only when no row with its key exists (the insert's update assigns the key column its own value). Rows are written 500 to a statement.

It reads the ticker's split rows with a locking read (`FOR UPDATE`) in its own transaction and answers `splits-changed`, writing nothing, when the provider's splits among them (`splitsKey`: `<effectiveOn>:<numerator>/<denominator>`, oldest first, joined by a comma) differ from the key the caller read before its request (`providerSplitsKey`); otherwise it writes and answers `stored` (an empty list writes nothing and still answers by the guard). With no split row the lock is a gap lock, so the guard relies on REPEATABLE READ (READ COMMITTED takes no gap lock). A deadlock with a split being recorded is retried, five attempts in all.
- Code: `apps/server/src/db/repos-price-bars.ts` (`store`, `splitsKey`, `providerSplitsKey`, `writeBars`, `BAR_CHUNK`)
- Tests: `apps/server/test/db-price-bars.test.ts`, `apps/server/test/price-bars-guards.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-intraday-candles-design.md` (Splits)

## restart deletes a held ticker's candles
`priceBarRepo.restart(ticker, today)` ("Start again") is one of the two deleters of candles ([`remove`](#remove-deletes-an-unused-tickers-candles-and-row) is the other). For a held ticker, in one transaction (the ticker's split rows locked first, as `store` reads them, then its `price_bar_tickers` row), it deletes every candle of the ticker, both sizes, clears `held_at`, the three figures, `held_through`, `asked_at` and both backfill marks, writes `today` to `restarted_on` (the route passes `deps.today()`) and answers `restarted`. It answers `not-held` (nothing changed) for a ticker that is not held and `not-found` for one with no row, and a deadlock is retried like `store`'s. The route: [the restart route](candles-ui.md#post-apiprice-barstickerrestart).
- Code: `apps/server/src/db/repos-price-bars.ts` (`restart`, `lockSplits`)
- Tests: `apps/server/test/db-price-bars-hold.test.ts`, `apps/server/test/db-price-bars-restarted.test.ts`, `apps/server/test/http-price-bars-restart.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-candle-holds-design.md` ("Start again")

## The use dates
`tickers.useForSim(ticker, today)` makes a ticker with no row with the source `sim` and `sim_used_on` = `today` (an `INSERT IGNORE`, whose affected rows tell a made row from one that was there: `made`) and, for a row that was there (`existed`; it keeps its source and its marks), writes `sim_used_on` = `today` and clears `removal_told_on` in an `UPDATE`. A row removed between the two is made again, five rounds at most (then it throws). `ensure` overwrites the source and is not used for this.

`tickers.dropIfEmpty(ticker)` deletes the ticker's row when no candle of it is stored (one transaction: the split rows locked first, then the row, then a probe for one candle) and says whether it did. `tickers.simTickers(from)` answers the tickers whose `sim_used_on` is on or after `from`, whatever their source: `simBarTickers` in `apps/server/src/domain/bar-tickers.ts` gives it today less 59 days (`SIM_COLLECT_DAYS` 60, counting the day itself), so a sim ticker is collected while its last use is less than 60 days before today. `tickers.setUse(ticker, { usedOn?, removalToldOn? })` writes the fields it is given (`null` clears `removalToldOn`) and nothing for a ticker with no row.
- Code: `apps/server/src/db/repos-price-bars.ts` (`useForSim`, `dropIfEmpty`, `simTickers`, `setUse`), `apps/server/src/domain/bar-tickers.ts` (`simBarTickers`, `SIM_COLLECT_DAYS`)
- Tests: `apps/server/test/db-price-bars-use.test.ts`, `apps/server/test/price-bar-fakes-use.test.ts`, `apps/server/test/price-bars-job-sim.test.ts`
- Spec: `docs/superpowers/specs/2026-12-02-ib-sim-design.md` (Stage 1: candles for sims)

## remove deletes an unused ticker's candles and row
`priceBarRepo.remove(ticker, expect?)` is the second deleter of candles: in one transaction (the ticker's split rows locked first, then its row `FOR UPDATE`, as `restart` does) it deletes every candle of the ticker, both sizes, and then its `price_bar_tickers` row, and answers true. It answers false, deleting nothing, for a ticker with no row and, given `expect` (the three use dates `simUsedOn`, `usedOn` and `removalToldOn` the caller read), for a row whose dates differ on the locked row (a simulation or the check wrote one since). Stored daily prices, recorded splits and calendar entries stay. Its caller: [the daily removal check](candles-job.md#a-removal).
- Code: `apps/server/src/db/repos-price-bars.ts` (`remove`)
- Tests: `apps/server/test/db-price-bars-use.test.ts`, `apps/server/test/bar-removal.test.ts`

## A provider's split adjusts the stored candles
A provider's split adjusts the stored candles inside `priceSplitRepo.record` (`apps/server/src/db/repos-bars.ts`), in the transaction that writes the split row and the refreshed daily prices: `adjustBarsBefore` (`apps/server/src/db/price-bar-adjust.ts`) updates every candle of the ticker, both sizes, with `trade_date` strictly before the split day, in one statement of integer arithmetic. A price becomes `price * denominator / numerator` rounded half up to the myriadth and a volume `volume * numerator / denominator` rounded down (the provider's own adjusted figure can differ in the last digit). It runs for the outcomes `recorded` and `replaced-owner`, not for `exists`. An owner's split (`recordOwner`) changes no candle, as it changes no stored daily price; a provider's split that replaces an owner's adjusts the candles once, at that record. How a split is recorded and announced: `docs/agentic_dev/shared/splits.md`.
- Code: `apps/server/src/db/price-bar-adjust.ts` (`adjustBarsBefore`), `apps/server/src/db/repos-bars.ts` (`record`, `recordOwner`)
- Tests: `apps/server/test/db-price-bars-split.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-intraday-candles-design.md` (Splits)

## A split dated on or before a restart adjusts nothing
`adjustBarsBefore` adjusts nothing when the ticker was started again on or after the split's day (`price_bar_tickers.restarted_on >= effectiveOn`): the candles fetched since are in the provider's terms of that day, which had the split in them already, and a second adjustment would put them in terms of their own. The ticker's row is read with a lock inside the transaction, after the split row and before any candle (the order `store` and `restart` lock in); one `[price-bars] split of <day> not applied to <ticker>'s candles: they were fetched after it was started again on <day>` line (`skippedSplitLine`) says so, and the split row, the refreshed daily prices and the announcement are as always. A split dated after the restart adjusts as always.
- Code: `apps/server/src/db/price-bar-adjust.ts` (`adjustBarsBefore`, `skippedSplitLine`)
- Tests: `apps/server/test/db-price-bars-restarted.test.ts`, `apps/server/test/price-bars-hold-restart.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-candle-holds-design.md` ("Start again" and a split reported afterwards)

## The invariant of stored candles
A stored candle dated before a recorded provider's split is in post-split terms, adjusted exactly once, except the candles of a ticker started again on or after that split's day, which are in the provider's terms of the restart and are not adjusted. A skipped adjustment that should have been applied (the refetched candles lacking the split) is caught by the next comparison, which holds the ticker, only while an answer still contains a candle dated before the split's day: about four trading days for the `5d`, and no `60d` is asked for a ticker that is up to date; later, nothing compares them. The guards that keep the invariant: [candles-collect.md](candles-collect.md).
- Code: `apps/server/src/db/price-bar-adjust.ts` (`adjustBarsBefore`), `apps/server/src/market/price-bars.ts` (`collectBars`)
- Tests: `apps/server/test/price-bars-guards.test.ts`, `apps/server/test/price-bars-hold-repro.test.ts`

## Removed or legacy
- A hold made before migration `0029` has the three figures null; one made before `0030` has no `held_through` day and is judged on every candle.

## Known limits
- The adjustment is rounded to the myriadth, so it can differ from the provider's own adjusted figure in the last digit: `docs/superpowers/followups/2026-12-01-intraday-candles-followups.md`.
- `store`'s deadlock retry (five attempts) has no test, and its guard relies on REPEATABLE READ: `docs/superpowers/followups/2026-12-01-intraday-candles-followups.md`.
