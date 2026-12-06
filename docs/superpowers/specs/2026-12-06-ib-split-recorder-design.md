# The split recorder and its notices (G3) — Design

Owner's decisions, 2026-12-06; fix group G3 of the IB issue triage (`main` at bdf4782, which holds G1 and G2). Items: 152.1, 152.2,
152.3/161.16, 152.4, 157.1, 157.2/161.6/161.61, 157.3/161.7/161.62, 157.4/161.5, 157.5/161.9, 157.6, 157.7, 154.4, 155.3, 161.1, 161.2,
161.3, 161.4, 161.8, 161.10, 161.39, and, conditionally, 160.1 to 160.6 with 161.32/161.55. Plus three leftovers of G2 (#228): the third
`sameRatio` copy, `kept_apart` kept on a provider's row that replaces an owner's, and the broken "old markers" deploy query. The issues are
#152, #154, #155, #157, #160, #161 and #228 (#161's bullets numbered by their order among the body's top-level bullets). Earlier documents this
one changes: Part 4 of `docs/superpowers/specs/2026-11-29-ib-assumed-fills-design.md` (the recorder),
`docs/superpowers/followups/2026-11-29-ib-splits-followups.md` (known limits 4, 5, 7, 11, 18 to 23) and
`docs/superpowers/followups/2026-12-05-ib-splits-followups.md` (the deploy query, what is left to G3).

## Intent and why

The recorder is the one place that makes the stored prices agree with the provider's splits. Today it learns only the splits inside whatever
window a price request happens to ask (157.7), forgets a split it failed to record (154.4, 157.2), may leave stored days on the old basis
(157.1), never corrects a ratio the provider later changes (155.3), and announces every split of a ticker's history at once (152.1). After G3
every split the provider reports is recorded sooner or later, every stored price before a recorded split is on the basis the record
describes, and the owner hears about the splits that matter now, once.

## The owner's decisions (binding)

1. **D2: how far the recorder looks (157.7, 154.4, 160.5).** A reported split that could not be recorded is remembered and retried until it is
   recorded, whatever the window; and once a day one daily-bars request per ticker in use (the runs of the three strategies and the candle
   tickers) over about three months hands its splits to the recorder. No whole-history request at a run's creation.
2. **D1: which recorded splits get a notice (152.1, 152.2).** A Telegram notice only for the reported split and for splits within an IB run's
   latest cycle on that ticker or within the last ten trading days; older ones are recorded quietly, and the reported split's notice gets one
   line "Also recorded N older splits: dates". The merge step and the after-split step still run for a quiet record; only the notice is
   skipped.
3. **D3: a provider's split later reported with another ratio (155.3, 157.3)** is corrected: the stored prices are refreshed again, the
   stored candles are adjusted by the difference and the row is updated, in one transaction; one notice names the IB runs whose answer now has
   another ratio, and the runs that were assuming the split; each such active run's changed orders for the order day are sent again with
   the replace line, as after a settle (both added after the builder check). Warned once, not on every request.
4. **D6: the bar cache's newest-first order (157.6)** is closed as by design; no change.
5. **D4: remove the start-up step `known-splits.ts` (160.x, 161.32, 161.55)** and **D5: remove the recorder's rewrite of a `last-close`
   reference row**, each only if the owner's production query (Deploy notes) answers zero rows. The plan puts each in its own late task that is
   dropped otherwise.

The controller's calls (engineering choices the recon recommended; each is marked "the controller's call" where it is made): 157.1 adjust the
left-out rows in place; 157.2 one transaction per group and pending counted by days; 157.5 a time limit on the Telegram send rather than a
detached chain; 152.3/161.16 leave out of the notice the runs that assume nothing; 152.4 the "prices were refreshed" text only when they were;
157.4 no stored-days read at all; pending retries at most once an hour, and a pending split keeping how it first arrived (decision 2);
the provider's values winning over arithmetic on a corrected ratio (decision 5); the small #161 items; the quiet gap pieces of the bar cache (decision 1); moving the split repository types
and repository out of two files near their limit (decision 9).

## Goals

- A split the provider reports is recorded, however long its refresh keeps failing and wherever the request window lies.
- Every stored daily price dated before a recorded provider's split is on the basis of its recorded ratio, also a day the refresh answer left
  out, also after the provider changes the ratio.
- A group of splits is recorded whole or not at all.
- One notice per split that matters now; history is recorded quietly and summed up in one line.
- No price request waits without limit on Telegram.

## Non-goals

- G4 (split mornings, 154.3 and #195), G11 (candle terms, 189.x, 196.x): their rules are unchanged. The daily sweep inherits 189.4.
- Mean-reversion and VR books across a split (unchanged: they are pointed at their books).
- A web page for pending splits; the owner sees them through the existing skip messages and the logs (Left open).
- Re-checking a whole history for splits (D2 rejected it).

## Constraints

- No file over ~300 lines: `apps/server/src/db/repos-bars.ts` is at 240, `apps/server/src/domain/repo-types.ts` at 331 (decision 9 moves the
  split parts out of both), `apps/server/src/market/splits.ts` at 149 (the group rules go to a sibling).
- Money and prices in bigint myriadths; ratios compared by cross-multiplication; every price adjustment written into SQL as whole numbers
  (`sql.raw` of the parts, as `adjustBarsBefore` does).
- `IB_ENGINE_VERSION` stays as it is: no stored row is read differently.
- The recorder never throws (unchanged).

## Decisions

### 1. Which recorded splits get a notice (D1; 152.1, 152.2)

**The rule.** After a record, a split is *announced* (the split notice is sent) when it changed something the owner holds and it matters
now:

- it replaced an owner's row (always announced, refresh or not); or
- a stored daily price is dated before it (`oldest < effectiveOn`, per member, not per group: this is 152.2), and either
  - it was *reported*: in the request's own list, or a pending row (decision 2), unless the caller handed it as quiet (below); or
  - it is *recent or current*: dated on or after the tenth trading day before today (`RECENT_TRADING_DAYS = 10`), or on or after the latest
    cycle's start of an active or paused IB run on the ticker.

A split recorded alone with no stored price before it, not replacing an owner's row, is recorded and nothing follows it (unchanged: no merge,
no notice, no after-split step). Every other new record runs the whole `onRecorded` chain; a split that is not announced is *quiet*: the merge
step and the after-split step run, the notice step sends nothing, and the recorder logs one line `[splits] TICKER: recorded the split of DATE
quietly (older than ten trading days and before every IB run's current cycle)`.

**The cycle starts** come from a new dependency of the recorder, `cycleStarts(ticker): Promise<ISODate[]>` (the latest cycle's `startDate`
of every active or paused IB run on the ticker; `main.ts` builds it from `ibRunRepo.list` and `ibCycleRepo.latest`). When it rejects, every
member of the group counts as current (announced, as today) and one `[splits]` line says so.

**The summary line.** The quiet members of a group are listed on the notice of the newest announced member of the same group (the reported
split, or the newest reported one when several are): `split-recorded-older`, "Also recorded N older split(s) without a notice: DATE
NUM-for-DEN, …", oldest first. With no quiet member the line is absent.

**Quiet reports (the controller's call).** `RecordSplits` gains an option `{ quiet?: boolean }`: the reported splits of such a call are judged
as joined ones (announced only when recent or current). The bar cache hands the splits of its gap pieces as quiet and those of its tail as
reported: a simulator reading 2015 to 2025 is not a reason to announce a split of 2016 (answer B of the recon). The step of decision 10, if it
stays, also hands its splits as quiet. The daily sweep (decision 3) does not: a split it finds is one no routine request saw, and the owner
should hear of it when a stored price is dated before it.

**The context handed on.** `onRecorded(split, ctx)` replaces `onRecorded(split, replacedOwner)`, with
`RecordedContext = { replacedOwner: boolean; refreshed: boolean; announce: boolean; older: { effectiveOn, numerator, denominator }[];
amendedFrom: { numerator, denominator } | null }` (`older` is non-empty only on the member that carries the summary line). `inOrder`,
`makeIbSplitMerge` (reads `replacedOwner`), `makeSplitNotice` (returns at once when `announce` is false) and `makeIbAfterSplit` (reads
nothing new) take it.

- Code: `apps/server/src/market/splits.ts` (`makeSplitRecorder`, `RecordSplits`, `SplitRecorderDeps`), a new
  `apps/server/src/market/split-group.ts` (the group, `announced`, `RECENT_TRADING_DAYS`), `apps/server/src/main.ts`,
  `apps/server/src/market/bars.ts`, `apps/server/src/wire/split-notice.ts`, `apps/server/src/wire/ib-split-merge.ts`,
  `apps/server/src/wire/ib-after-split.ts`, `packages/telegram/src/splits.ts`.

### 2. A split that could not be recorded is remembered (D2, part one; 154.4, 157.2)

**Storage.** A new shared table `price_split_pending` (migration 0040): `ticker` VARCHAR(16), `effective_on` DATE, `numerator` INT,
`denominator` INT, `quiet` BOOLEAN NOT NULL, `first_seen_at` TIMESTAMP DEFAULT now, `last_tried_at` TIMESTAMP NOT NULL DEFAULT now;
primary key (`ticker`, `effective_on`). Repository `priceSplitPendingRepo`: `list(ticker)`, `tickers()`, `put(rows)` (insert, or on a
duplicate key update the ratio and `last_tried_at` and keep `first_seen_at` and `quiet`), `tried(ticker, days)` (sets `last_tried_at` to now)
and `remove(ticker, days)`.

**How it first arrived (the controller's call).** `quiet` is whether the call that first reported the split was quiet (decision 1). A
pending row joins later calls with its stored `quiet`, not the later call's: a split first reported by a non-quiet call stays announceable as
a reported split (decision 1's rule) even when a quiet call (a bar-cache gap piece) finally records it, and a split first reported quietly
stays judged as a joined one even when a non-quiet call records it. When the request itself reports the same day again, the stored `quiet`
still wins.

**Written** for every split this call could not record: the reported split whose refresh fetch failed (its joined splits are not known), and
every member of a group whose write failed (decision 4). When even the pending write fails, one `[splits]` line says so and the split is
retried only as today (by the next request that reports it).

**Read** at the start of every recorder call for the ticker: each pending row not in the request's list joins it as reported, with the
pending row's ratio (the request's own report of that day wins), but only when its `last_tried_at` is at least one hour old
(`PENDING_RETRY_MS = 3_600_000`); the daily sweep (decision 3) always tries every pending row of its ticker. Each try sets `last_tried_at`
(`tried`, or `put` on a new failure). **Why the limit (the controller's call):** a try is a refresh of the ticker's whole stored history,
and the recorder is now called on every price request of the ticker (34 candle runs a day, the close jobs, every bar read); with a provider
that keeps failing, a pending split would otherwise set off full-history requests many times an hour with no end. A split the request itself
reports is tried at once whatever `last_tried_at` says, as today. So the recorder is now called for every answer, also one that reports no
split: `fetchCloseOutcome`, the bar cache and the candle collector stop skipping the call on an empty list (the recorder returns `{ 0, 0 }`
after one indexed read when nothing is reported and nothing is pending; a failed read of the pending rows is logged and counts as none).

**Removed** in the transaction that records the split (decision 4), or when the provider's row of that day already has that ratio, or when a
refresh answer covering the day (a stored price dated before it) no longer lists the split and no request reported it this time: then
`[splits] TICKER: the provider no longer reports the split of DATE; it is no longer retried` and nothing is recorded.

**Effect.** While a split is pending, every price request of the ticker retries it and answers pending as today: the close counts as missing,
the IB pass skips the day `split-pending` on its final pass, the bar cache throws, the collector answers `split-pending`. This now lasts until
the split is recorded, instead of about ten trading days after which closes were stored on the new basis with no record.

**Counted by day (157.2, 161.61).** `pending` is the size of the set of days not recorded in this call, so a day that fails in two refreshes
of one call counts once.

- Code: `apps/server/src/db/schema.ts` (`priceSplitPending`), a new `apps/server/src/db/repos-price-splits.ts`, `apps/server/src/market/splits.ts`,
  `apps/server/src/pipeline/close.ts` (`fetchCloseOutcome`), `apps/server/src/market/bars.ts`, `apps/server/src/market/price-bars.ts`.

### 3. The daily split sweep (D2, part two; 157.7, 160.5)

Every day at 10:45 New York (`45 10 * * *`: clear of the candle runs at minutes 3 and 33, the calendar reads at :15 and the 09:45 removal),
a new job `sweepSplits` asks, one ticker after another, `fetchDailyBarsAndSplits(ticker, today − 92 days, last finished day)` and hands the
answer's splits to the recorder (not quiet, decision 1). The bars are not stored. The tickers: the candle job's list (`tickerList` in
`apps/server/src/pipeline/price-bars.ts`: the active and paused runs of the three strategies, the owner's extra tickers, the simulation
tickers of the last 60 days) plus every ticker with a pending row (`priceSplitPendingRepo.tickers()`), so a pending split of a ticker no
longer in use is still retried once a day. A ticker whose request fails is logged and the next one is asked; a second start while one runs is
skipped (the job's running flag, as the other jobs). One log line at the end: `[splits] sweep: N tickers, N recorded, N pending, N failed`.

- Code: a new `apps/server/src/pipeline/split-sweep.ts` (`sweepSplits`, `SWEEP_DAYS = 92`), `apps/server/src/pipeline/wire.ts` (the cron).

### 4. A group is recorded in one transaction; left-out days are adjusted (157.1, 157.2, 157.4; the controller's calls)

`priceSplitRepo.record(split, bars, lastCloseRef)` becomes `priceSplitRepo.recordGroup(ticker, splits, bars, refs)`: one transaction (with
the deadlock retry of today) that, for each split oldest first,

1. reads the ticker's row of that day with a lock: a provider's row of the same ratio is `exists` and nothing below is done for it; a
   provider's row of another ratio is amended (decision 5); an owner's row is turned into the provider's (`replaced-owner`, `kept_apart`
   set to false); else the row is inserted (`recorded`);
2. adjusts by the ratio (for an amendment, by the difference) every stored `price_history` row of the ticker dated before the split
   (`adjustHistoryBefore`, new, beside `adjustBarsBefore`: open, high, low and close, half up, as the candles are; a null part stays null);
3. adjusts the stored candles (`adjustBarsBefore`, unchanged, with its `restartedOn` rule);

then upserts the refreshed bars once (500 to a statement), deletes the pending rows of every day it wrote, and (until decision 11) rewrites the
`last-close` reference rows of `refs`. It answers one outcome per split.

The bars the refresh carries overwrite the adjusted rows of their days, so the arithmetic counts only for a stored day the answer left out:
that day now moves with the split instead of staying on the old basis (157.1). Not deleting it: `bar_coverage` says it is covered and it would
never be fetched again; not refusing the record: a day the provider never returns would keep the ticker pending forever. The `[splits]` line
for a left-out day stays, with the count taken from the update (rows adjusted before the split less the bars the answer carries before it).
The recorder no longer reads the stored rows at all (157.4): `listForTicker` leaves `SplitRecorderDeps`; `oldestDate` stays.

A split with no stored price before it is written by the same call with no bars. A failure anywhere rolls the whole group back: every
member is written to `price_split_pending` and counted pending; nothing is half recorded (157.2).

- Code: `apps/server/src/db/repos-price-splits.ts` (`recordGroup`), `apps/server/src/db/price-bar-adjust.ts` (`adjustHistoryBefore`),
  `apps/server/src/market/splits.ts` (`recordWithBars` goes), `apps/server/src/domain/repo-types-splits.ts` (`PriceSplitRepo`).

### 5. Another ratio for a recorded provider's split is corrected (D3; 155.3, 157.3)

A split reported (by a request, a pending row, or a refresh answer as a joined split: 157.3) on a day whose provider's row has another ratio
is due like a new one. It is written by `recordGroup` as an amendment: the row takes the new ratio, the stored daily prices and candles
before it are adjusted by the difference (old ratio over new, in lowest terms: for a row recorded 2-for-1 and reported 3-for-1, prices before
it are multiplied by 2/3), and the refreshed bars are upserted, in the same transaction as any other member; with no stored price before it,
only the row and the candles change. **Which value a day ends with (the controller's call):** every daily row the provider's refresh answer
carries is overwritten with the provider's value (the arithmetic on it is only an intermediate step); only a day the answer leaves out keeps
the arithmetic (old over new). That arithmetic assumes the left-out day was on the old ratio's basis, which holds for every day this design
writes; it does not hold for a day an earlier refresh already left on the basis before the split (today's 157.1 days, see Left open). The outcome is `amended`; `onRecorded` runs with `amendedFrom` set, so the merge step sees a pair the
new ratio may form, the after-split step releases what the new ratio explains, and the notice (always announced, whatever the date: the
owner's books were read on the old ratio) has its own head, `split-amended-head` or, with no refresh, `split-amended-head-plain`, followed by
the usual groups: an IB run whose answer has the old ratio is now in the "answered with another ratio" group (`split-recorded-ib-mismatch`,
`differingRatio`), which names the runs whose answer must change.

**Runs that were assuming the split (the owner's decision).** On an amendment notice, the active and paused IB runs on the ticker with no
answer on the split's day (the `ib` group, still subject to decision 6's cycle rule) are named with their own line, `split-amended-ib`,
instead of `split-recorded-ib`: they assumed the old ratio and now assume the new one, so their books and orders change.

**Their changed orders are sent again (the owner's decision, changed after the builder check).** After the notice, each such run that is
*active* (a paused run gets nothing) has its order day's orders sent again with the replace line when they changed, exactly as after a
settle: `sendChangedOrders(run, lang, deps, { onlyReplace: true })`. That path sends nothing for a blocked or provisional plan, for an order
day against which no orders were sent, or for orders equal to the last sent row; after 16:00 New York the order day is the next trading day,
for which nothing was sent, so nothing goes out then either (the morning's 04:30 job plans it on the new ratio).

Where it runs: in `makeIbAfterSplit` (the last step of the `onRecorded` chain, after the merge and the notice, so the owner reads the
notice first), only when `ctx.amendedFrom` is set, after that step's own sends (a run it already sent there is not sent twice). The chain
runs after `recordGroup`'s transaction has committed and the recorder holds no run lock; `sendChangedOrders` takes each run's own lock for its
read and write (`resendIfChanged`) and sends after releasing it. It must never be reached under a run lock held by the caller: as for the
merge step, no path that holds a run lock records a provider's split (the 04:30 pass and the reference route ask for splits before taking
a lock). Each message goes through `broadcastNotice` and so has decision 7's 15-second send limit; a failure is logged and the next run is
tried (`sendChangedOrders` never rejects).

**Warned once.** The per-request `console.warn` goes. After the amendment the row has the reported ratio and nothing more is said; while an
amendment cannot be made it is a pending row (decision 2), logged once when the row is first written and then as any retry.

- Code: `apps/server/src/db/repos-price-splits.ts` (`recordGroup`), `apps/server/src/market/split-group.ts`, `apps/server/src/wire/split-notice.ts`,
  `packages/telegram/src/splits.ts` (`renderSplitRecordedHead`).

### 6. The notice says only what happened (152.3/161.16, 152.4, 161.39)

- **Runs that assume nothing are left out (the controller's call).** `makeSplitNotice` gets `ibCycleRepo` and drops an IB run whose latest
  cycle began after the split day (`startDate > effectiveOn`; the IB rule assumes only splits on or after the latest cycle's start), and an MR
  or VR run created after the split day (its `createdAt` read as a New York day). A run whose cycle cannot be read is kept, as today. When runs
  trade the ticker and all were dropped, the line is `split-recorded-none-affected` instead of `split-recorded-none`.
- **Refreshed or not (the controller's call).** `SplitRecordedView` gains `refreshed`; the heads that say "The stored prices were refreshed."
  are used only when `ctx.refreshed`; a provider's split replacing an owner's with nothing to refresh uses `split-recorded-head-replaced-plain`.
- **The renderer outside the `try` (161.39).** The view is built in the `try` (its catch logs "the runs could not be listed" and falls back
  to the head); the rendering is outside it.

- Code: `apps/server/src/wire/split-notice.ts` (`makeSplitNotice`, `ibGroups`), `packages/telegram/src/splits.ts` (`renderSplitRecorded`,
  `SplitRecordedView`).

### 7. A time limit on every Telegram send (157.5, 161.9; the controller's call)

The `onRecorded` chain stays awaited inside the price request: the merge must be written before the 04:30 and 07:00 plans read the pair, and
the after-split step expects to run in order under its own locks. What has no limit is the send: `makeSend` gives every `sendMessage` a
15-second limit (`SEND_TIMEOUT_MS`, an `AbortSignal.timeout` handed to grammY's method, which takes a signal as its last argument; the plan
checks the signature). A send that runs out rejects, `broadcastNotice` logs it as a failed send of that chat as it does any failure (the row
is recorded first, so the System notices feed still has it), and the chain goes on. Every other caller of `send` gains the same limit.

- Code: `apps/server/src/wire/send.ts` (`makeSend`, `SEND_TIMEOUT_MS`, `MessageApi`).

### 8. The bar cache's order stays (D6, 157.6)

No change. `docs/agentic_dev/shared/prices-and-closes.md` already explains the newest-first order in the bar cache section; the item is
closed as by design.

### 9. Small items

- **161.1.** `parseSplits` takes a `date` only when it is a safe integer whose instant is a valid date (between 1970 and 2100); else the
  event is left out with the existing "without a date" warning.
- **161.2.** An event without a usable ratio is worded `ignoring the split event of DATE, it has no ratio` when either part is missing, and as
  today (`its ratio N:D cannot be used`) otherwise.
- **161.3.** `recordOwner` uses a plain insert; a duplicate key (errno 1062, raw or on `.cause`, a new `isDuplicateKey` beside `isDeadlock`)
  answers `recorded: false`. (G2 left `INSERT IGNORE` in both branches.)
- **161.4.** The deadlock comment in `recordGroup` points at `barCoverageRepo.add`'s.
- **161.8.** Every log line of `apps/server/src/market/splits.ts`, `apps/server/src/market/split-group.ts`, `apps/server/src/pipeline/split-sweep.ts`
  and `apps/server/src/wire/split-notice.ts` begins with `[splits]` (the notice's as `[splits] split notice: …`). `parseSplits` keeps
  `[market-data]`.
- **161.10.** `ibCloseAt` throws an `Error` naming the split day when a ratio part is not a whole number of at least 1 (never reached through
  the validated writes; it replaces a division by zero or a `BigInt` throw).
- **#228, `sameRatio`.** The copy in `apps/server/src/market/splits.ts` goes; the recorder uses `sameRatio(a, b, 0)` of
  `apps/server/src/domain/split-calendar.ts`.
- **#228, `kept_apart`.** Cleared when a provider's row replaces an owner's (decision 4, step 1).
- **#228, the old-markers query** in `docs/superpowers/followups/2026-12-05-ib-splits-followups.md` is replaced by the working form (Deploy
  notes).
- **Files (the controller's call).** `PriceSplitRow`, `NewPriceSplit`, `PriceSplitRepo` and the new pending repository type move from
  `apps/server/src/domain/repo-types.ts` to `apps/server/src/domain/repo-types-splits.ts` (re-exported, as #228 asks); `priceSplitRepo` and
  `priceSplitPendingRepo` move from `apps/server/src/db/repos-bars.ts` to `apps/server/src/db/repos-price-splits.ts` (`getBarRepos` keeps
  returning `priceSplitRepo`, or the repos object gains both; the plan picks the smaller change).

### 10. Remove the start-up step, if production holds none (D4; 160.x, 161.32, 161.55)

Conditional: done only if the owner reports zero rows for the query in the Deploy notes. Then `apps/server/src/market/known-splits.ts`,
`apps/server/test/known-splits.test.ts` and its `main.ts` line go; the "Known splits at start" section of `docs/agentic_dev/shared/splits.md`
moves to "Removed or legacy"; #160 closes and 161.32 and 161.55 are obsolete. If rows come back, the step stays (handing its splits as quiet,
decision 1), the rows are looked at by hand, and #160 stays open. The plan's task for this is last but one and can be dropped.

### 11. Remove the `last-close` rewrite, if production holds none (D5)

Conditional: done only if the owner reports zero rows for the query in the Deploy notes. Then `recordGroup` loses `refs`, the recorder stops
looking up the close before the split day, and the "Removed or legacy" line of `docs/agentic_dev/shared/splits.md` says the rewrite is gone.
Otherwise it stays as it is. The plan's task for this is last and can be dropped.

### 12. Migration

`0040` (named `price_split_pending`), generated by `db:generate` from the schema: one `CREATE TABLE` with every column of decision 2,
`quiet` and `last_tried_at` included. No statement is edited by hand, so no
`migration-sql` test pins it. No stored row changes.

## Texts (en / ko)

Telegram (`packages/telegram/src/i18n.ts`, or a split catalog beside it if the file would pass ~300 lines). Korean goes to the owner's review
in #224.

| Key | en | ko |
| --- | --- | --- |
| `split-recorded-head-replaced-plain` (new) | {ticker}: the provider now reports a {num}-for-{den} split on {date}. It replaces the split entered by hand. No stored price is dated before it, so none changed. | {ticker}: 가격 제공처가 이제 {date}의 {num}대 {den} 분할을 보고합니다. 직접 입력한 분할을 대체했습니다. 그 이전 날짜의 저장된 가격이 없어 바뀐 가격은 없습니다. |
| `split-amended-head` (new) | {ticker}: the provider now reports the split of {date} as {num}-for-{den}; it was recorded as {oldNum}-for-{oldDen}. The record and the stored prices were corrected. | {ticker}: 가격 제공처가 이제 {date}의 분할을 {num}대 {den}(으)로 보고합니다. 기록된 비율은 {oldNum}대 {oldDen}였습니다. 기록과 저장된 가격을 바로잡았습니다. |
| `split-amended-head-plain` (new) | {ticker}: the provider now reports the split of {date} as {num}-for-{den}; it was recorded as {oldNum}-for-{oldDen}. The record was corrected; no stored price is dated before it. | {ticker}: 가격 제공처가 이제 {date}의 분할을 {num}대 {den}(으)로 보고합니다. 기록된 비율은 {oldNum}대 {oldDen}였습니다. 기록을 바로잡았습니다. 그 이전 날짜의 저장된 가격은 없습니다. |
| `split-amended-ib` (new) | IB runs that assumed the split now assume it as {num}-for-{den}, and their books change. An active run whose orders were sent today gets them again, with the replace line, when they changed: {list}. | 분할을 가정하던 IB 런은 이제 {num}대 {den}(으)로 가정하며 장부가 바뀝니다. 오늘 주문을 보낸 활성 런은 주문이 바뀌었으면 대체 안내와 함께 다시 받습니다: {list}. |
| `split-recorded-older` (new) | Also recorded {count} older split(s) without a notice: {list}. | 알림 없이 기록한 이전 분할 {count}건: {list}. |
| `split-recorded-none-affected` (new) | No active or paused run is affected: the runs on it (for IB, their current cycles) began after the split. | 영향을 받는 활성 또는 일시정지 런이 없습니다. 이 종목의 런(IB는 현재 사이클)은 분할 이후에 시작했습니다. |

`{list}` of `split-recorded-older` is `DATE NUM-for-DEN` per split joined by a comma (ko: `DATE NUM대 DEN`). Unchanged keys:
`split-recorded-head` and `split-recorded-head-replaced` (used only when prices were refreshed), the group lines, `split-recorded-none`,
`split-recorded-near-owner`, `split-recorded-not-on-calendar`. No web text changes. Log lines are English only and not listed.

## How it works per layer (summary)

- `packages/market-data`: `parseSplits` checks (161.1, 161.2).
- `packages/strategies`: `ibCloseAt` refuses a bad part (161.10).
- `packages/telegram`: the five keys, `SplitRecordedView.refreshed`, `amendedFrom`, `older`, `noneAffected`.
- `apps/server/src/db`: `priceSplitPending` schema, `repos-price-splits.ts` (`recordGroup`, `recordOwner`, the pending repo),
  `adjustHistoryBefore`, migration 0040.
- `apps/server/src/market`: the recorder (pending rows in, groups in one call, amendments, the announce rule, the quiet option), the bar
  cache's quiet gap pieces and calls on empty lists, the collector's call on empty lists.
- `apps/server/src/pipeline`: `fetchCloseOutcome` on empty lists, `split-sweep.ts`, the cron.
- `apps/server/src/wire`: `RecordedContext` through `inOrder`, the merge, the notice (cycles, `none-affected`, refreshed, render outside the
  `try`, `[splits]`), the after-split step; `makeSend`'s limit.
- `apps/server/src/main.ts`: `cycleStarts`, the new context, (D4) the step's line.

## Tests

New or changed, at least:

- `packages/market-data/test/splits.test.ts`: a `date` of 1e20 and of 1.5 is left out and nothing throws; a missing numerator is worded "it
  has no ratio".
- `packages/strategies/test/` (the replay's test): `ibCloseAt` with a denominator 0 or 1.5 throws naming the day.
- `apps/server/test/split-recorder*.test.ts` (fakes): the announce rule (a joined split on the oldest stored day is quiet, 152.2; joined old
  splits quiet, one dated in the last ten trading days or in an IB run's latest cycle announced; `cycleStarts` rejecting announces all); the
  summary `older` on the newest reported member only; `quiet: true` reports judged as joined; merge and after-split steps called for quiet
  records (`announce: false`); a failed refresh writes a pending row and counts the day once; a failed group write writes every member pending
  and records none; a call with no report retries a pending row and removes it; a pending row tried less than an hour ago does not join
  a call (no provider request) and one tried an hour or more ago does, and each try sets `last_tried_at`; the sweep tries a row tried a
  minute ago; a row first reported non-quiet and recorded by a quiet call is announced, and one first reported quiet and recorded by a
  non-quiet call is judged as joined; a pending row the covering refresh no longer lists is dropped;
  a reported split of a recorded day with another ratio, and a joined one, are amended (`amendedFrom`), with no warning line; an empty report
  with nothing pending reads once and answers `{ 0, 0 }`.
- `apps/server/test/db-price-splits.test.ts` (DB): `recordGroup` adjusts a stored day the bars leave out and overwrites the ones they carry;
  an amendment multiplies prices and candles before the day by old over new; a provider's row replacing an owner's clears `kept_apart`; the
  pending rows of the written days are deleted in the transaction; a failing member rolls back every row, price and candle of the group.
  An amendment overwrites the days the bars carry with the provider's values and adjusts only a left-out day by old over new.
  A new `apps/server/test/db-price-split-pending.test.ts`: `put` keeps `first_seen_at` and `quiet` and takes the new ratio and
  `last_tried_at`, `tried`, `tickers`, `remove`.
- `apps/server/test/db-price-splits-owner.test.ts`: `recordOwner` on an existing row answers `recorded: false` without `INSERT IGNORE` (both
  branches).
- `apps/server/test/split-notice*.test.ts`: an IB run whose latest cycle began after the split and an MR run created after it are left out;
  all dropped reads `split-recorded-none-affected`; `refreshed: false` with `replacedOwner` uses the plain head; `announce: false` sends and
  records nothing; an amendment's head and its mismatch group; on an amendment, a run with no answer on the day is named by
  `split-amended-ib` (not `split-recorded-ib`), a run whose latest cycle began after the split is not; a renderer that throws is logged as such, not as "could not be listed".
  The wiring assertion of `inOrder` in `apps/server/test/split-notice.test.ts` follows the new signature.
- A new `apps/server/test/ib-after-split-amend.test.ts` (`makeIbAfterSplit` with `ctx.amendedFrom`, the IB fixtures): an active run
  assuming the split with orders sent today whose orders change gets exactly one replacing message (a `resend` row, the replace line); one
  whose orders come out equal gets none; a paused run gets none; a run that answered the day gets none; after 16:00 New York none; the
  same step with `amendedFrom: null` sends no replacing message to a run that was not waiting.
- `apps/server/test/close-splits.test.ts`, `apps/server/test/bars-splits.test.ts`, the collector's tests: the recorder is called on an
  empty list and a pending answer still holds the close / throws / answers `split-pending`; the bar cache's gap pieces pass `quiet`.
- A new `apps/server/test/split-sweep.test.ts`: the ticker list with the pending tickers, the 92-day window ending on the last finished day,
  one failing ticker does not stop the others, a second start is skipped, the end line.
- `apps/server/test/send.test.ts`: a `sendMessage` that never answers rejects after the limit (an injected short limit); the keyboard is still
  forwarded.
- Fakes: `day-fakes.ts` and the price-split fakes gain `recordGroup` and the pending repository; every test that builds `makeSplitRecorder`
  or an `onRecorded` (listed by `grep -rn makeSplitRecorder apps/server/test scripts`) follows the new context.
- The agent docs checker (`bun test`) passes with the new `Code:` symbols.

## The smoke

- `scripts/e2e-price-bars-more.ts` step 4 (CNDB, a split dated yesterday): still recorded with a refresh and announced; the expected text is
  rendered with `refreshed: true` and `older: []`; add: no `price_split_pending` row after. `scripts/e2e-price-bars-kit.ts` builds
  `makeSplitRecorder` with the new context and `cycleStarts`.
- `scripts/e2e-price-bars-holds.ts` steps 12 and 13 (recorded alone, no message): unchanged; the provider request lists (`k.since(...)`) do
  not change, since an empty-list call asks the provider nothing.
- `scripts/e2e-ib-splits.ts` day 8 (a 2-for-1 dated that morning: recent, announced) and `scripts/e2e-ib-end.ts`: unchanged texts;
  `scripts/e2e-ib-kit.ts`'s `makeRecorded(day)` takes the new context.
- `scripts/e2e-split-calendar*.ts`: no change expected (the calendar records nothing; its "not on the split calendar" line is unchanged).
- New story `scripts/e2e-split-recorder.ts`, chained after the split calendar story: a ticker with stored history and two unrecorded old splits
  gets a reported recent split: one notice with the `split-recorded-older` line, three rows; a refresh that fails leaves a pending row and
  the next close request (reporting nothing) records it; the sweep finds a split forty trading days old that no request reported; the
  provider then reports one of them with another ratio: one amendment notice, prices before it moved by the difference. An IB step in the
  same story (or in `scripts/e2e-ib-splits.ts` after day 8, whose 2-for-1 the provider then reports as 3-for-1 while the run assumes it and
  its orders are out): one amendment notice naming the run with `split-amended-ib`, then one replacing orders message on the new basis.
  No existing assertion changes: no smoke step reports another ratio today. Documented in
  `docs/agentic_dev/testing/e2e-candles.md` (or a new testing topic if that file would pass its cap).

## Agent docs and the design record (the Same change rule)

The work is shared code (the recorder, the notice, the sweep, the pending table), so its line goes into
`docs/agentic_dev/shared/design-record.md`: "Split recorder and notices (G3): this spec, its plan, its followups file". Topic files changed in
the same commits as the behaviour:

- `docs/agentic_dev/shared/splits.md`: the recorder, writing a provider's record (`recordGroup`), what follows a record (`RecordedContext`,
  quiet records), the notice (announce rule, `older`, dropped runs, refreshed heads, amendment), the owner's rows (`recordOwner`), a new section
  for the pending table and one for the sweep (or a new `docs/agentic_dev/shared/split-sweep.md` with a row in the shared index if
  `splits.md` would pass 25 KB; it is at 13 KB), "Known splits at start" (D4), "Removed or legacy" (D5, the per-request ratio warning).
- `docs/agentic_dev/shared/prices-and-closes.md`: the bar cache's gap pieces hand their splits as quiet; requests with no split still call
  the recorder.
- `docs/agentic_dev/shared/candles-collect.md`: the collector calls the recorder on every answer.
- `docs/agentic_dev/shared/jobs.md`: the 10:45 sweep in the cron table.
- `docs/agentic_dev/shared/migrations.md`: 0040.
- `docs/agentic_dev/shared/notices.md` and `docs/agentic_dev/shared/capture-and-bot.md` (where `makeSend` is): the send limit.
- `docs/agentic_dev/strategies/ib/split-expected.md` and `docs/agentic_dev/strategies/ib/split-pairs.md`: the after-split and merge steps also
  run for a quiet record and for an amendment; after an amendment the after-split step sends the changed orders of the active runs that
  assumed the split.
- `docs/agentic_dev/strategies/ib/engine.md`: `ibCloseAt` refuses a bad ratio part.
- `docs/agentic_dev/testing/e2e-candles.md`: the new story.
- `AGENTS.md`: the shared table list in Conventions gains `price_split_pending` (a project-wide rule).
- `docs/superpowers/followups/2026-12-05-ib-splits-followups.md`: the old-markers query fixed.

## Deploy notes

- **Before the deploy, the owner runs two queries on production** and reports the rows:
  - D4, split corrections with no recorded split (the step acts only on these):
    `SELECT c.id, c.run_id, r.ticker, c.effective_on, c.ratio_num, c.ratio_den FROM ib_corrections c JOIN strategy_runs r ON r.id = c.run_id
    LEFT JOIN price_splits p ON p.ticker = UPPER(TRIM(r.ticker)) AND p.effective_on = c.effective_on WHERE c.kind = 'split' AND p.ticker IS NULL;`
    Zero rows: decision 10 is built. Any row: decision 10 is dropped and the rows are looked at by hand.
  - D5, stored `last-close` reference rows: `SELECT COUNT(*), MAX(trade_date) FROM ib_reference_prices WHERE source = 'last-close';`
    A count of zero: decision 11 is built. Otherwise it is dropped (the controller may accept rows all dated before any split the recorder can
    still record, if the owner reports the dates).
- **G2's old-markers query, corrected** (the one in the G2 followups fails with "Unknown column"):
  `SELECT c.id, c.run_id, c.effective_on FROM ib_corrections c JOIN strategy_runs r ON r.id = c.run_id JOIN price_splits s ON s.ticker = r.ticker
  AND s.effective_on = c.effective_on WHERE c.kind = 'none';`
- **Migration 0040** creates `price_split_pending`; applied at start-up.
- **The first sweep** (10:45 New York after the deploy) asks one daily request per ticker in use and records every unrecorded split of the
  last three months; one with a stored price before it is announced. A refresh it sets off may record older splits of the ticker quietly (one
  summary line). Watch the `[splits] sweep:` line and any `[splits]` pending lines that day.
- **Server only**: no web change; no `IB_ENGINE_VERSION` change.

## Left open

- **Issues the PR closes**: #152 (152.1 to 152.4), #155 (155.3 was its last open item), #157 (157.1 to 157.7, 157.6 as by design); #160 only
  if decision 10 is built.
- **Issues that stay open**: #154 (154.3 is G4's; 154.4 is built here), #161 (other groups' bullets; 161.1 to 161.4, 161.8, 161.10, 161.16,
  161.39, 161.5 to 161.7, 161.9, 161.61, 161.62 and, with decision 10, 161.32 and 161.55 are built), #228 (three hygiene items and the query
  ticked here; the rest stays), #160 if decision 10 is dropped. Korean texts: #224.
- A split that can never be recorded (a refresh that always fails) keeps the ticker's closes missing and its IB runs skipped
  `split-pending` until the pending row is deleted by hand; there is no page or message for pending splits beyond those skip messages and the
  logs.
- A split recorded alone (no stored price before it) still runs nothing after it (no merge, no notice).
- A provider that flips a ratio back and forth is amended each time, one notice each, and each time the changed orders of the runs that
  assume it are sent again.
- After an amendment, a paused run and a run whose order day has no sent orders get no message: their orders follow the new ratio at the
  next 04:30 job (or when resumed). An amendment after 16:00 New York replaces nothing that evening; the orders already at the broker for
  that day stay as sent.
- A run that answered the split day with the old ratio is named in the mismatch group and sent nothing: its answer stands until the owner
  changes it.
- **Known limit: old-basis rows already in production are not repaired.** Days a refresh before this deploy left out (157.1 as it was) stay
  on the basis before their split; the database cannot tell them from correct rows, so neither a later record nor an amendment repairs them
  (an amendment's arithmetic on such a day is wrong by the old ratio too). The `[splits] … left out N stored day(s)` log lines of past
  refreshes name the ticker and split; a repair is by hand (delete those rows and their `bar_coverage` so the bar cache fetches them again).
- A pending split is retried at most once an hour by price requests (plus the daily sweep), so it can be recorded up to an hour after the
  provider recovers.
- The sweep inherits G11's 189.4 (a first backfill after the provider adjusted and before it reports).
