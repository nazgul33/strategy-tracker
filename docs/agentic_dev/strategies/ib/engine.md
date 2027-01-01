# IB: Engine
Scope: what an Infinite Buying run's position, T and mode are replayed from, a stored close read through the recorded splits, the running T and K, the daily budget, reverse mode (entry, stay, exit and its orders), the take-profit judgement, the engine version and the cycle's fee rate.
Read with: [Reverse settings](reverse.md), [Day log](day-log.md), [Assumed fills](assumed.md), [States](states.md#mode).
Main code: `packages/strategies/src/ib/replay.ts`, `packages/strategies/src/ib/books.ts`, `packages/strategies/src/ib/math.ts`, `packages/strategies/src/ib/orders.ts`, `packages/strategies/src/ib/explain.ts`, `packages/strategies/src/ib/take-profit.ts`, `packages/strategies/src/ib/types.ts`, `apps/server/src/domain/ib/load.ts`, `apps/server/src/domain/ib/cycles.ts`

## Position, T and mode are replayed, never stored
An IB run's position, T and mode are never stored. They are replayed from `ib_fills`, `ib_corrections`, `ib_holds`, the stored closes and the splits recorded for its ticker, morning by morning, within the cycle frozen in `ib_cycles`. The T above which a morning enters reverse mode, and whether the price trigger applies to it, come from [the cycle's schedule](reverse.md#the-cycles-schedule). The daily log is never read back as books ([what the log records](day-log.md#what-the-log-records-and-what-reads-it-back)).

`loadIbParts` reads the run's records once per read (the stored closes from 20 calendar days before the first cycle's start); `bookedSliceOf` cuts one cycle out of them: the fills booked after the cycle opened (up to the next cycle's mark, `cycleFillRows`) and the corrections that belong to it (those dated within it, except a `split` or `manual` dated the next cycle's start, which belongs to the ended cycle that held shares before it: [the cash of a fraction](writes.md#the-cash-of-a-fraction)), with the cycle's params (`paramsOf`). The latest cycle's slice also carries the assumed split corrections (see [splits.md](splits.md#a-recorded-split-of-the-latest-cycle-is-assumed-until-answered)), and the books the app shows add the assumed fills that count (`sliceOf`, see [assumed.md](assumed.md#assumed-fills-count-in-the-books-and-are-never-stored)). `assumption(parts, cycle)` is kept on the parts object and the cycle row it was computed for (a `WeakMap` in `apps/server/src/domain/ib/assumed.ts`), so one read computes it once however many readers ask: no flow changes a parts object in place after `loadIbParts` (a would-be write copies it and a write that stores loads it again), and no reader changes the answer. A would-be write's own corrections are computed each time; `sliceOf` hands the `bookedSliceOf` it built to `assumption`, which shares it with the fit check and the early days. `ensureCycle` replays the latest cycle to the order day (a closed run: no later than the first trading day after its close date) and opens the next cycle while the replay finds the last one ended and `nextCycle` answers a row (a pool of at least N cents); it opens none when the end falls after a closed run's close date, or while the end [rests on an assumption](states.md#no-cycle-opens-on-an-assumption).
- Code: `apps/server/src/domain/ib/load.ts` (`loadIbParts`, `bookedSliceOf`, `cycleFillRows`, `paramsOf`), `apps/server/src/domain/ib/assumed.ts` (`assumption`), `apps/server/src/domain/ib/slice.ts` (`sliceOf`), `apps/server/src/domain/ib/cycles.ts` (`ensureCycle`, `nextCycle`, `nextCycleAt`), `apps/server/src/domain/ib/closed.ts` (`asOfDay`), `packages/strategies/src/ib/replay.ts` (`ibReplay`)
- Tests: `apps/server/test/ib-load.test.ts`, `apps/server/test/ib-cycles.test.ts`, `apps/server/test/ib-assumption-once.test.ts`, `packages/strategies/test/ib-replay.test.ts`
- Spec: `docs/superpowers/specs/2026-11-28-ib-v4-method.md` (11.2, 11.3)

## The morning the replay answers
`ibReplay` walks every trading morning from the cycle's first trading day (its start, or the next trading day) to the target. On each morning:
- the last close is the stored close dated the previous trading day (the last such row when there are several), else null; on the target morning a null last close adds the warning `missing-close`;
- `prevCloses` are the last five stored closes dated before the morning, oldest first, each read in the morning's share basis;
- the kind is, in this order: `cycle-ended` when the books hold no shares and the cycle has sold (a sell fill, or a `manual` or `split` correction that takes a position with shares to none: [the books walk](#the-books-walk-and-the-order-of-a-days-events); the walk stops there); `held` while a hold covers the morning (`fromDate` on or before it and `toDate` null or after it; the mode test is skipped that morning); `first-buy` when no share is held (no share has been bought yet: the mode is normal); otherwise the mode test below, then `reverse`, or `first-half` while T is below N / 2 and `second-half` from N / 2 on.

The answer (`IbMorning`) carries the books, T, the mode, the reverse day, the day reverse mode was entered, `reverseReason`, the threshold and the price trigger that applied (`reverseAboveTenths`, `reverseOnPrice`), the last close, `prevCloses` and the warnings. A target before the cycle's first morning, or a target that is not a trading day, throws a RangeError, unless the cycle ended on an earlier morning (the walk stops there and answers `cycle-ended` for that morning). The exit test and the cost test read the scales of `reverseExitAbove`'s fraction and of `PPM`, not literals.
- Code: `packages/strategies/src/ib/replay.ts` (`ibReplay`), `packages/strategies/src/ib/types.ts` (`IbMorning`, `IbDayKind`)
- Tests: `packages/strategies/test/ib-replay.test.ts`, `packages/strategies/test/ib-replay-closes.test.ts`

## The books walk and the order of a day's events
A fill dated day d counts from the next trading morning; a correction counts from its own morning. Within a day the corrections come first, then the fills by place (`before-close`, `close`, `after-close`: `PLACE_RANK`), then by id (`events`). Where a fill's place comes from is in [settles.md](settles.md#a-fill-has-a-place-in-its-day).

The replay walks the mornings with `ibBooksStepper`: it answers what `ibBooks` answers for each morning while applying only the events each new morning adds (everything dated before the morning, then the morning's own corrections), and throws a RangeError for a morning earlier than the one before it. `ibBookIssue` walks the same events and answers `negative-shares` or `negative-cash` at the end of the first day that leaves either below zero.

A `split` correction that takes a position with shares to none (a reverse split rounding the last shares down) counts as the cycle's last sale (`sells` rises by one, as for a `manual` correction that leaves none), so the replay ends the cycle on the split's morning, and it writes off the cost of the shares removed from the realized figure (`roundDiv(sharesBefore × avgBefore, 100)`, the cents the shares cost). Only that zero case does either: a split that leaves shares, or meets none, changes neither `sells` nor the realized figure. The cash is untouched (a split pays none); the fraction's cash comes with the owner's "fix shares and price" answer ([the cash of a fraction](writes.md#the-cash-of-a-fraction)). A recorded split that would do this and is not answered yet is assumed in the replay, so the end waits on the answer ([a recorded split is assumed until answered](splits.md#a-recorded-split-of-the-latest-cycle-is-assumed-until-answered), `endsOnAssumption`).
- Code: `packages/strategies/src/ib/books.ts` (`events`, `PLACE_RANK`, `apply`, `ibBooks`, `ibBooksStepper`, `ibBookIssue`), `apps/server/src/domain/ib/cycles.ts` (`endsOnAssumption`)
- Tests: `packages/strategies/test/ib-books-split-zero.test.ts`, `apps/server/test/ib-cycles-end-morning.test.ts`, `packages/strategies/test/ib-books-stepper.test.ts`, `packages/strategies/test/ib-books-place.test.ts`, `packages/strategies/test/ib-books.test.ts`

## A stored close is read through the recorded splits
The replay reads a stored close through `ibCloseAt` with the ticker's recorded splits. For a morning d, a close dated c and a split of day E with ratio r:
- a provider's split (its closes are stored adjusted) multiplies the close by r when c is before E and either d is before E or the run denies the split;
- an owner's split (its closes are stored as traded) divides it by r when c is before E, d is on or after E and the run does not deny it.

A close dated on or after E is read as stored. A run denies a split with a `none` correction dated that day; a closed run also denies an unanswered split dated after its close date. Several splits combine into one fraction, rounded half up once. A split dated after the close whose `ratioNum` or `ratioDen` is not a whole number of at least 1 makes `ibCloseAt` throw, naming the split's day, instead of reading a wrong price. The run page and the dashboard value the holding through the same conversion.
- Code: `packages/strategies/src/split-prices.ts` (`ibCloseAt`), `apps/server/src/domain/ib/splits.ts` (`priceSplitsOf`), `apps/server/src/domain/ib/view.ts` (`booksView`), `apps/server/src/domain/dashboard.ts` (`ibCloseAt`)
- Tests: `packages/strategies/test/split-prices.test.ts`, `packages/strategies/test/ib-replay.test.ts`, `apps/server/test/dashboard-ib.test.ts`

## T is a running figure of the cycle's fills
T is kept by the books walk (`ibBooks` and `ibBooksStepper`; `IbBooks.t` is an exact `IbFrac` in bigint, no float), so that every reader (replay, plan, log check, simulator, cycle view, write checks, dashboard) gets the same T from the same walk:
- T is 0 when the cycle opens.
- Each buy fill, planned or typed, booked or assumed, adds `(N − T) × used ÷ before`: `(N − T) × the cash it used ÷ the cash before it`. `used` is the cash the fill took, cost plus fee, exactly what the walk takes off the cash; `before` is the cycle cash just before it, the surplus never included. T becomes N when `before` is 0 or less or `used` is not less than it.
- Each sell fill multiplies T by `remaining ÷ (remaining + sold)`. T becomes 0 when nothing remains (or nothing was held before the sell).
- Splits and `manual`, `none` and `cash` corrections leave T as it is: a cash correction moves the budget, not T.
- A day's fills apply in the order `events` and `PLACE_RANK` give.
- T never exceeds N.
- Code: `packages/strategies/src/ib/books.ts` (`apply`, `tOf`, `ibBooks`, `ibBooksStepper`), `packages/strategies/src/ib/types.ts` (`IbBooks`, `IbFrac`)
- Tests: `packages/strategies/test/ib-books-t.test.ts`
- Spec: `docs/superpowers/specs/2026-12-04-ib-t-rework-design.md` (1. The T rule), `docs/superpowers/specs/2026-11-28-ib-v4-method.md` (11.2, D52)

## K keeps T exact and its fraction small
The walk keeps `K`, the unused turns per cent of cash (`(N − T) ÷ cash`, a fraction of bigints), and works T out as `N − K × cash`, clamped to 0..N:
- A buy leaves K as it is, so T's denominator never grows over a cycle.
- Only a sell or a cash correction rounds T, half up to 10⁻⁹ of a turn, and sets K from the cash after it, so that the denominator is at most `10⁹ × cash`. A "fix shares and price" that carries cash does the same (see [writes.md](writes.md#the-cash-of-a-fraction)).
- With no cash left (0 or below) the walk keeps T itself, so a cash correction to 0 and back leaves T as it was, and only a buy that takes the last cash makes T = N.
- For a cycle that has only bought, T is exactly `N × spent ÷ pool` and the budget exactly `pool ÷ N` (all the cash once less than that is left), fee or no fee.
- Code: `packages/strategies/src/ib/books.ts` (`tOf`, `setK`, `start`)
- Tests: `packages/strategies/test/ib-books-t.test.ts`
- Spec: `docs/superpowers/specs/2026-12-04-ib-t-rework-design.md` (Keeping T's fraction small)

## The normal daily budget
The normal daily budget is `cash / (N − T)` of the morning's books, at most the cash: all the cash when N − T is 1 or less. `ibBudgetCents` in `packages/strategies/src/ib/math.ts` gives it rounded half up to the cent for the plan's `budgetCents`; the orders size themselves on the exact fraction. The orders are sized on `B / (1 + fee rate)`. On the cycle's first morning T is 0, so the budget is `cash / N`. A later `first-buy` morning (no share held and nothing sold yet) keeps the cycle's T and its budget `cash / (N − T)`: while the first buy has not filled T is still 0 and the budget `cash / N`. A split that takes the last share is a sale, so no `first-buy` morning follows it: the cycle has ended. `IbCycleParams.costPpm` is required, so that a replay judges the stay conditions with the cycle's fee rate.
- Code: `packages/strategies/src/ib/math.ts` (`ibBudgetCents`), `packages/strategies/src/ib/orders.ts` (`budget`), `packages/strategies/src/ib/types.ts` (`IbCycleParams`), `apps/server/src/domain/ib/view-plan.ts` (`planView`)
- Tests: `packages/strategies/test/ib-books-t.test.ts`, `packages/strategies/test/ib-orders.test.ts`
- Spec: `docs/superpowers/specs/2026-12-04-ib-t-rework-design.md` (2. The normal-mode budget)

## Reverse mode: entry, stay and exit
Reverse mode is entered, before each day's orders while shares are held, when the morning's T is above the threshold, or, when the price trigger applies to the morning, when the last close is strictly below `average × (1 − accepted volatility range)` (`reverseExitAbove`). T is compared with the threshold exactly (`cmpTenths`; the threshold and the trigger per morning are in [the reverse settings](reverse.md#the-threshold-and-the-price-trigger)).

It stays on while at least one of three stay conditions holds:
1. the last close is below that line;
2. the cash cannot buy one share at the last close with the fee: `lastClose × (1 000 000 + costPpm) > cashCents × 100 × 1 000 000`;
3. T is above the threshold.

It leaves when none holds; with no last close it stays. The test runs each morning on the books of that morning and the previous trading day's close, and its result applies to that morning's orders, so what a day's fills and close change takes effect the next morning. `reverseReason` is `'t'` or `'price'` (`'t'` when both fire the same morning). The reverse day is 1 on the morning of entry and counts up on each later morning the mode stays; a held morning is not counted. The plan's explanation prints the three stay conditions in the stay test (`reverse-stay-test`).
- Code: `packages/strategies/src/ib/replay.ts` (`ibReplay`), `packages/strategies/src/ib/math.ts` (`reverseExitAbove`, `cmpTenths`), `packages/strategies/src/ib/explain.ts` (`ibExplain`)
- Tests: `packages/strategies/test/ib-replay-price.test.ts`, `packages/strategies/test/ib-replay-reverse.test.ts`, `packages/strategies/test/ib-replay.test.ts`
- Spec: `docs/superpowers/specs/2026-12-04-ib-t-rework-design.md` (3. Reverse mode)

## A reverse day's orders
A reverse day's buy is `cash / 4`, at most `cash / (N − T)`, whatever the trigger. The sell quantity is `max(1, floor(2 × shares / N))`. The star price is the mean of the morning's previous closes (up to five), rounded to the cent; with none the plan has no orders and warns `missing-close`, with fewer than five it warns `short-closes`, and when a trading day is missing between the first of those closes and the day before the morning (`IbMorning.gapCloses`, set by `ibReplay`; rows dated on non-trading days are left out of that check but stay in the closes) it warns `gap-closes`. The server never reaches the empty reverse day: with the previous trading day's close missing, `planView` blocks every mode with `no-close` (unless an earlier block already applies). While that day has a stored plan (a cancelled day has none) it is "not counted yet": its assumed fills are not in the books, so T, the mode and whether today is reverse day 1 can still change. On reverse day 1, and on any day whose buy amount cannot buy one share at the star price less one cent, the day is one market-on-close sell and no buy. On the other days it is a LOC sell at the star price and a LOC buy at the star price less one cent, with the ladder and the big-number cap as in normal mode. A reverse day places no take-profit and no quarter sell.
- Code: `packages/strategies/src/ib/replay.ts` (`ibReplay`, `skipsTradingDay`), `packages/strategies/src/ib/orders.ts` (`reverseDay`, `budget`), `packages/strategies/src/ib/math.ts` (`reverseStarPrice`), `apps/server/src/domain/ib/view-plan.ts` (`planView`)
- Tests: `packages/strategies/test/ib-orders-reverse.test.ts`, `packages/strategies/test/ib-replay-closes.test.ts`, `apps/server/test/ib-sim.test.ts`
- Spec: `docs/superpowers/specs/2026-11-28-ib-v4-method.md` (11.7)

## The take-profit judgement takes one limit part
`ibJudgeTakeProfit` judges one take-profit from one limit part (the moment it was fixed, `fixedAt` in epoch seconds, and its orders), the day's candles of every session, the daily high and 09:30 New York of the day (`regularOpenAt`). It is null when the part holds no placed limit take-profit (type `limit`, kind take-profit, a price, no range remark). The window is every candle of the day that ends after `fixedAt` (`fixedAt < start + 30 minutes`): the candle running at the moment of the fix counts, one that ended at or before it does not. In this order, the first that holds decides:
1. A `pre` or `regular` candle of the window has a high at or above the price (the earliest such candle): filled at that price with the order's shares, place before the close, `seen` the candle (its start and session).
2. The daily high is at or above the price, and the part was fixed before 09:30 or no `regular` candle is stored at all: filled, before the close, `seen` the day's high. So for a part fixed from 09:30 on with regular candles stored the day's high does not count. The high is read even when candles are stored, because the regular candles' highest high measured below the daily bar's high on many days.
3. A `post` candle of the window has a high at or above the price (the earliest such candle): filled, place after the close, `seen` the candle.
4. Otherwise `uncertain` with no `seen`: the stored prices do not show the price reached while the order was live, and the app does not say "not filled".

What the server hands it: [a take-profit is judged by the candles](assumed-candles.md#a-take-profit-is-judged-by-the-candles).
- Code: `packages/strategies/src/ib/take-profit.ts` (`ibJudgeTakeProfit`, `isPlacedTakeProfitLimit`, `IbJudgeInput`, `IbTakeProfitJudgement`)
- Tests: `packages/strategies/test/ib-take-profit.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-ib-candles-in-use-design.md` ("Which candles judge a take-profit")

## The engine version
`IB_ENGINE_VERSION` is 6 (`packages/strategies/src/ib/types.ts`): version 5 changed what T and the budget are computed from, version 6 made a split that takes the last shares a sale that ends the cycle and writes off their cost. Every log row stores the version it was written with (`engineVersion`); a row of another version is [not checkable](day-log.md#the-log-check): after the bump every row written before it (versions 5 and older) is listed as logged and its check answers 409 `ib-log-not-checkable`; only the web's log listing and the check read the version. A new row and a new sim store the current one; nothing stored is migrated, and a stored sim keeps its own version and figures. The bump changes no stored books: a run's books are replayed on every read, so a run that holds a `split` answer taking its last shares with no sale is read differently from the first read after the deploy (its cycle ends on the split's morning, the next cycle opens with the cash, and realized drops by the written-off cost); a split that leaves shares is read as before.
- Code: `packages/strategies/src/ib/types.ts` (`IB_ENGINE_VERSION`), `apps/server/src/domain/ib/day-log.ts` (`logRow`, `logStanding`)
- Tests: `apps/server/test/http-ib-log-engine.test.ts`
- Spec: `docs/superpowers/specs/2026-12-04-ib-t-rework-design.md` (6. Switch-over)

## Each cycle carries its own fee rate
An IB cycle carries its own fee rate (`ib_cycles.cost_ppm`), which the replay, the plan and the assumed fills of that cycle read. A settings save that carries a fee rate writes the current cycle (the latest one, after an ended cycle is frozen) and the run (`strategy_runs.cost_ppm`), never an earlier cycle and never an ended latest one (no funds for the next, or ended by an accepted write before its end morning: `writeLocked` passes `latestEnded`); the next cycle opens with the run's rate. Fills already booked keep their fees; the fees of fills still assumed (days not settled yet) are worked out again at the new rate. The settings modal says so in `ib.settingsNote` and `ib.settingsSaved`.
- Code: `apps/server/src/db/repos-ib.ts` (`updateSettings`), `apps/server/src/domain/ib/runs.ts` (`patchIbSettings`, `writeLocked`), `apps/server/src/domain/ib/entry.ts` (`endedNow`), `apps/server/src/domain/ib/cycles.ts` (`nextCycle`), `apps/server/src/domain/ib/load.ts` (`paramsOf`)
- Tests: `apps/server/test/http-ib-runs-update.test.ts`, `apps/server/test/db-ib.test.ts`, `apps/server/test/http-ib-settings-ended-cycle.test.ts`

## Removed or legacy
- The budget `pool / N`, the cash trigger (`cash < pool / N`) and the `returned` flag are gone, and so are `ibT` and the holding formula. A log row of engine 4 may still say `reverseReason` `cash` and carry `unitCents`; the web keeps the catalog keys such a row names (`ib.reason.cash`, `ib.budgetSource.unit`, `ib.budgetSource.cash`, `ib.explain.t`, `ib.explain.returned`, `ib.explain.reverse-exit-test`, `ib.statUnit`) so that it is shown as logged.

## Known limits
- T is rounded half up to 10⁻⁹ of a turn at every sell and cash correction, so a hand calculation of a long cycle may differ in the ninth decimal: `docs/superpowers/followups/2026-12-04-ib-t-rework-followups.md`.
- A fee-rate change re-judges every morning of the current cycle (assumed fees, sizing, stay condition 2), so an earlier log row of the cycle may check `same: false`: `docs/superpowers/followups/2026-12-04-ib-t-rework-followups.md`.
- A close exactly on the price line is not below it: it neither enters reverse mode by price nor meets stay condition 1: `docs/superpowers/followups/2026-12-04-ib-t-rework-followups.md`.
