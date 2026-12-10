# Shared: Split calendar
Scope: Nasdaq.com's stock splits list: the reader, the `split_calendar` table and its repository, the rules every user of an entry shares (gone, open, recorded, answered, near, the last read), the entry states, the calendar job and its advance notice.
Read with: [Split decisions](split-decisions.md).
Main code: `packages/market-data/src/split-calendar.ts`, `apps/server/src/db/schema-split-calendar.ts`, `apps/server/src/db/repos-split-calendar.ts`, `apps/server/src/domain/split-calendar-types.ts`, `apps/server/src/domain/split-calendar.ts`, `apps/server/src/domain/split-calendar-read.ts`, `apps/server/src/pipeline/split-calendar.ts`, `apps/server/src/wire/split-calendar-notice.ts`

## The calendar never records a split
The split calendar is Nasdaq.com's stock splits list (`https://api.nasdaq.com/api/calendar/splits?date=YYYY-MM-DD`, an unofficial address: open JSON that needs browser-like headers). It answers every split with an effective date on or after the asked day, about six months back at most and ahead to what is announced: stocks and ETFs of every US exchange, forward and reverse. The app reads it three times a day ([the calendar job](#the-calendar-job)) and never records a split from it: only the provider's report or an owner's entry writes a `price_splits` row (`docs/agentic_dev/shared/splits.md`). An entry only says that a split is expected, and what the owner and the app did about it. Who reads the entries: [Who reads the entries](#who-reads-the-entries).
- Code: `packages/market-data/src/split-calendar.ts` (`fetchSplitCalendar`), `apps/server/src/db/schema-split-calendar.ts` (`splitCalendar`)
- Spec: `docs/superpowers/specs/2026-12-01-split-calendar-design.md` (Intent and why, The calendar)

## Reading the list
`fetchSplitCalendar(from, fetchImpl)` asks for the list from `from` on through the provider's `request` (the 15-second limit of every provider request; `fetch` injectable), with browser-like headers, and answers `CalendarSplit[]`, one per usable row of `data.rows` (whose fields are `symbol`, `ratio` and `executionDate`):
- `symbol`: trimmed and upper-cased; a row whose symbol is longer than 16 characters is left out, not cut.
- `effectiveOn`: from `M/D/YYYY` (leading zeros optional), a real calendar day.
- `numerator` and `denominator`: new shares for old, in lowest terms ([ratio texts](#ratio-texts)).
- `ratioText`: the text as given, cut to 32 characters.

A row is left out when its `symbol`, `ratio` or `executionDate` is not a string, when its symbol is empty, when its date is not a real day and when its ratio is no split ([ratio texts](#ratio-texts)). A `ratio` that is an empty string is kept, with a null ratio. [A complete answer](#a-complete-answer) also counts the rows it cannot use.
- Code: `packages/market-data/src/split-calendar.ts` (`fetchSplitCalendar`, `parseSplitCalendar`, `CalendarSplit`, `MAX_SYMBOL`, `MAX_RATIO_TEXT`), `packages/market-data/src/provider.ts` (`request`, `REQUEST_TIMEOUT_MS`)
- Tests: `packages/market-data/test/split-calendar.test.ts` (on the recorded answer `packages/market-data/test/fixtures/split-calendar-nasdaq.json`)
- Spec: `docs/superpowers/specs/2026-12-01-split-calendar-design.md` (The calendar)

## Ratio texts
`a : b` and `a:b` take decimals, scaled to whole numbers and then reduced (`1 : 7.99` is 100 for 799). A comma between digits followed by exactly three digits is a thousands separator and is removed first (`/(\d),(?=\d{3}(?!\d))/g` in `scaled`): `1 : 1,000` is 1 for 1000, `1,000 : 1` is 1000 for 1 and `1 : 10,000.5` is 2 for 20001; any other comma (`1,5`) leaves the text unreadable. `p%` is a stock dividend, 100 + p new shares for 100 (`5%` is 105 for 100, so 21 for 20). Any other text, and a ratio with a part outside 1 to 1,000,000 (in lowest terms; `MAX_SPLIT_PART`), is a row with null `numerator` and `denominator`. A ratio that reduces to 1 for 1 (equal parts, and `0%`) is no split, and the row is left out.
- Code: `packages/market-data/src/split-calendar.ts` (`parseSplitRatio`, `parseSplitCalendar`, `scaled`), `packages/market-data/src/provider.ts` (`MAX_SPLIT_PART`)
- Tests: `packages/market-data/test/split-calendar.test.ts`, `packages/market-data/test/split-calendar-format.test.ts`
- Spec: `docs/superpowers/specs/2026-12-10-candle-health-design.md` (decision 16)

## A complete answer
An answer is complete only when its status is a 2xx (`res.ok`) and its body has `status.rCode` 200 and `data.rows` as an array with at least one usable row (`parseSplitCalendar` answers null otherwise), and at least one row is dated on or after the asked day (a server that ignores `date` would answer rows from before it). The rows dated before the asked day are dropped from the answer. Anything else (a status outside 2xx, a body that is not JSON or not the list, a request that runs out of time) throws `MarketDataError('http')` and changes nothing. With `FORMAT_CHECK_FROM` (10) rows or more in `data.rows`, an answer in which more than half of the rows are unusable (`bad * 2 > rows`: a field that is not a string, an empty symbol, a date that is not a real day, a ratio `parseSplitRatio` cannot read; a 1-for-1 row and an over-long symbol are left out but are not unusable) is not the list: `parseSplitCalendar` answers null and the read is `failed`. With fewer rows, or half or fewer unusable, the answer is read as it is, and the rows left out gain a miss ([applying an answer](#applying-an-answer)).
- Code: `packages/market-data/src/split-calendar.ts` (`fetchSplitCalendar`, `parseSplitCalendar`, `FORMAT_CHECK_FROM`), `packages/market-data/src/provider.ts` (`readJson`, `MarketDataError`)
- Tests: `packages/market-data/test/split-calendar.test.ts`, `packages/market-data/test/split-calendar-format.test.ts`
- Spec: `docs/superpowers/specs/2026-12-10-candle-health-design.md` (decision 16)

## The table `split_calendar`
`split_calendar` (migration `0031`) holds the entries, one row per source, ticker and effective day (unique `split_calendar_source_ticker_day_idx` on `source`, `ticker` and `effective_on`; an index by ticker): `id`, `ticker` (at most 16 characters, upper-case), `effective_on` (DATE), `numerator` and `denominator` (INT, null when the text could not be read), `ratio_text` (at most 32), `source` (`nasdaq`), `first_seen_at`, `last_seen_at`, `missed` (how many complete answers in a row lacked the row), the owner's decisions `dismissed_at`, `ask_after` (DATE) and `acknowledged_at`, and what the owner was told `announced_at`, `gone_told_at` and `asked_at`. Every row of an answer is stored, tracked ticker or not, so that a ticker tracked later has its recent entries. The migration's note is in `docs/agentic_dev/shared/migrations.md`.
- Code: `apps/server/src/db/schema-split-calendar.ts` (`splitCalendar`), `apps/server/src/domain/split-calendar-types.ts` (`SplitCalendarRow`)
- Tests: `apps/server/test/migration-sql-split-calendar.test.ts`, `apps/server/test/db-split-calendar.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-split-calendar-design.md` (The calendar)

## Applying an answer
`splitCalendarRepo.applyAnswer(source, from, rows)` (`apps/server/src/db/repos-split-calendar.ts`; the types are in `apps/server/src/domain/split-calendar-types.ts`) does, in one transaction:
1. It locks the stored rows of the source dated on or after `from` (`FOR UPDATE`).
2. A locked row that was gone (`missed` 2 or more) and is in the answer first loses `announced_at`, `gone_told_at` and `asked_at`, in a statement of its own before the upsert sets `missed` to 0 (Drizzle writes an upsert's assignments in the table's column order, so one upsert could not read the old `missed`): an entry back from gone is a new announcement, announced again when dated today or later and told gone again when it goes again, and a reopened `not-seen` or `ratios-differ` item is messaged again.
3. It inserts or updates each row of the answer, 500 to a statement: ratio, text, `last_seen_at` (now) and `missed` = 0. No decision column is touched, and no told column but those of step 2.
4. It adds 1 to `missed` of every locked row that the answer lacks (matched by upper-cased ticker and day).

An empty answer changes nothing. A read asks back to 14 days before the last complete read ([the calendar job](#the-calendar-job)), so a row whose day lies before that look-back cannot gain a miss any more.
- Code: `apps/server/src/db/repos-split-calendar.ts` (`applyAnswer`, `CHUNK`), `apps/server/src/domain/split-calendar-types.ts` (`SplitCalendarRepo`)
- Tests: `apps/server/test/db-split-calendar.test.ts`, `apps/server/test/split-calendar-notice-gone.test.ts` (an entry back from gone)

## The repository's reads and marks
`splitCalendarRepo` reads every instant as epoch milliseconds by the database (`unix_timestamp(...) * 1000`), so the connection's time zone does not matter.
- `listedKeys(source, from)`: the ticker and day of the rows of the source dated on or after `from` with `missed` 0 (the rows the last answers listed).
- `isEmpty`: the table has no row. `get(id)`: one row, or null.
- `listForTicker(ticker)`: ascending day, then id. `listForTickers(tickers, from)`: the rows of those tickers dated on or after `from`, ascending day, then id.
- `dismiss` (`dismissed_at` = now), `restore` (`dismissed_at` = null and `asked_at` = null: a restored entry's item is messaged again), `watch(id, askAfter)` (`ask_after` = the day and `asked_at` = null in one statement; [what follows](split-decisions.md#when-an-item-is-told-again)), `acknowledge` (`acknowledged_at` = now).
- `mark(id, 'announced' | 'goneTold' | 'asked')`: stamps `announced_at`, `gone_told_at` or `asked_at` with the database's now.
- Code: `apps/server/src/db/repos-split-calendar.ts` (`getSplitCalendarRepos`, `listedKeys`, `isEmpty`, `listForTicker`, `listForTickers`, `dismiss`, `restore`, `watch`, `acknowledge`, `mark`), `apps/server/src/domain/split-calendar-types.ts` (`SplitCalendarRepo`)
- Tests: `apps/server/test/db-split-calendar.test.ts`, `apps/server/test/split-calendar-fakes.test.ts` (the fake behaves as the real repository)

## Gone and open
An entry is gone when `missed` is 2 or more (`isGone`): two complete answers in a row whose range reaches its day did not list it (postponed or cancelled). An entry that comes back is not gone any more. An entry is open when it is neither gone nor dismissed (`isOpen`). Every rule that judges an entry (the explanations, the decisions, the collector's factor, the Infinite Buying block) ignores an entry that is not open, with one exception: the split announcement's "This split is not on the split calendar." line counts a gone or dismissed entry as an entry (`docs/agentic_dev/shared/splits.md`).
- Code: `apps/server/src/domain/split-calendar.ts` (`isGone`, `isOpen`)
- Tests: `apps/server/test/split-calendar-rules.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-split-calendar-design.md` (The calendar)

## Recorded, answered and near
An entry is recorded when a `price_splits` row of the ticker with source `provider` lies within three trading days of its day, either way and whatever its ratio (`recordedBy`: the nearest such row, the earlier on a tie), and answered when a row of either source does (`answeredBy`, the same nearest rule). `near` is within three trading days, either way: a day that is not a trading day counts as the next trading day, and days more than ten calendar days apart (`MAX_CALENDAR_GAP`) are not walked and are never near. `tradingDaysBetween` counts trading days (0 for the same day, negative when the second day is before the first) and `addTradingDays` steps a number of trading days either way. `sameRatio(a, b, ppm)` says two ratios differ by at most `ppm` millionths of the larger, by cross-multiplication in bigint.
- Code: `apps/server/src/domain/split-calendar.ts` (`recordedBy`, `answeredBy`, `near`, `tradingDaysBetween`, `addTradingDays`, `sameRatio`, `MAX_CALENDAR_GAP`)
- Tests: `apps/server/test/split-calendar-rules.test.ts`, `apps/server/test/split-calendar-constants.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-split-calendar-design.md` (The calendar)

## The last read and stale
The settings key `splitCalendarReadAt` holds the ISO instant of the last complete read (the job writes it). `calendarStale` is true when it is more than two days old, is later than now (clock skew or a wrong stored value) or there was none (a value that is not a time counts as none), and `calendarRead` answers `{ readAt, stale }`, `readAt` an ISO instant or null. The split calendar route, the daily candle notice (`docs/agentic_dev/shared/candles-health.md`) and the split announcement (`docs/agentic_dev/shared/splits.md`) read it.
- Code: `apps/server/src/domain/split-calendar-read.ts` (`SPLIT_CALENDAR_READ_AT`, `calendarStale`, `calendarRead`)
- Tests: `apps/server/test/split-calendar-job.test.ts`, `apps/server/test/split-calendar-job-reach.test.ts` (a future read time)
- Spec: `docs/superpowers/specs/2026-12-10-candle-health-design.md` (decision 20)

## Entry states
The board ([Split decisions](split-decisions.md#the-board)) gives each entry it lists a state, the first that holds:

| State | When |
| --- | --- |
| `gone` | `missed` is 2 or more |
| `dismissed` | `dismissed_at` is set |
| `decision` | an open `not-seen` or `ratios-differ` item ([Split decisions](split-decisions.md#not-seen)) |
| `recorded` | a provider's split near it (`recordedBy`) |
| `owner` | answered by an owner's split only |
| `run` | answered on an Infinite Buying run: an `active` or `paused` run on the ticker has a `split` or `manual` correction on the entry's day or up to three trading days after it ([Split decisions](split-decisions.md#not-seen)) |
| `waiting` | its day is today or past |
| `upcoming` | its day is after today |

It lists the entries of the tracked tickers dated from 30 calendar days back (`ENTRIES_BACK_DAYS`) plus every entry that has an open entry item, whatever its age, ascending day, then id.

```mermaid
stateDiagram-v2
    [*] --> upcoming: first listed, its day after today
    [*] --> waiting: first listed, its day today or past
    [*] --> recorded: first listed after a provider's split near it was recorded
    upcoming --> waiting: its day arrives
    upcoming --> recorded: provider's split recorded near it
    waiting --> recorded: provider's split recorded near it
    upcoming --> decision: provider's split of another ratio recorded near it (ratios-differ)
    waiting --> decision: provider's split of another ratio recorded near it (ratios-differ)
    upcoming --> owner: owner's split entered near it
    waiting --> owner: owner's split entered near it
    owner --> recorded: provider's split recorded near it
    waiting --> decision: not-seen item opens
    decision --> waiting: watch (until ask_after), or the ticker is held
    decision --> owner: owner's split entered near it
    recorded --> decision: ratios-differ item opens
    decision --> recorded: ack, or a provider's split of the same ratio
    upcoming --> dismissed: dismiss
    waiting --> dismissed: dismiss
    owner --> dismissed: dismiss
    decision --> dismissed: dismiss (not-seen item only)
    dismissed --> waiting: restore (the state its other fields give)
    waiting --> gone: missed reaches 2 (from any state)
    gone --> waiting: listed again, missed 0 (the state its other fields give)
```

The diagram shows the usual moves; the precedence table above is authoritative (an entry takes the first state that holds, whatever state it had). A gone entry that comes back takes the state its other fields give (`dismissed` when it was dismissed). A `recorded` entry is never dismissed ([the decision route](split-decisions.md#post-apisplit-calendariddecision) refuses it).
- Code: `apps/server/src/domain/split-decisions.ts` (`entryState`, `EntryState`, `loadSplitBoard`, `ENTRIES_BACK_DAYS`)
- Tests: `apps/server/test/split-decisions-board.test.ts`, `apps/server/test/split-decisions.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-split-calendar-design.md` (Decisions)

## The calendar job
`runSplitCalendar` (`DayDeps.splitCalendar` is `SplitCalendarDeps`: `fetch(from)`, `repo`, `settings` and `ownerTickers`, wired in `apps/server/src/main.ts` with `fetchSplitCalendar`) runs every day, weekends included, at 04:15, 12:15 and 20:15 New York (`15 4,12,20 * * *` in `apps/server/src/pipeline/wire.ts`: before the 04:30 job, clear of the candle runs). The IB start-up pass reads it once first, when the stored read time is behind the latest slot passed ([what runs at start-up](jobs.md#what-runs-at-start-up)); no other start-up step does, so a start outside that pass's window waits for the next of those times. In order:
1. Without the dependency it answers `off` (it is optional, like `DayDeps.priceBars`).
2. It asks for the splits from `fromOf(today, readAt, empty)`: the earlier of 14 days before today and 14 days before the New York day of the stored read time (`LOOK_BACK_DAYS`), so that the first complete read after an outage covers the hole, never before 180 days back (`FIRST_LOOK_BACK_DAYS`); 180 days back while the table is empty (`isEmpty`) or when the read time is missing or not a time; a read time later than now asks 14 days back. One request, with a longer answer.
3. A read that is not complete throws in the fetch and is `failed` (logged): nothing changes, the read time stays and the stored entries keep counting. A failed read, a refused one included, still calls `notifySplitCalendar` (step 8, stored rows only, no request), so an entry a failed broadcast left untold is told by it.
4. [The mass-miss check](split-calendar-refusal.md#a-read-that-lacks-most-of-the-listed-entries-is-refused) may refuse the answer.
5. It applies the complete answer (`applyAnswer`).
6. It stores the read time (`splitCalendarReadAt`, the job's instant); a failure to store it is logged and the read stands.
7. It sends the orders the gone entries held back: for every ticker of an active IB run (read before step 5) with an entry that this read turned gone (gone after the answer, not before), it calls `sendWaitingOrders` (label `a calendar read`, [the sender](../strategies/ib/split-expected.md#the-waiting-orders-sender)) before the notices, so the orders message comes first. The runs it sent, by ticker, go to the notice. A failure here is logged (`[split-calendar] sending the orders of the entries gone failed:`) and the read goes on. The sender stops at the day's real close, so the 20:15 read sends nothing, and a second read finds nothing waiting. The sender takes each run's lock itself and the read holds none.
8. It tells the owner: [the advance notice](#the-advance-notice) (`notifySplitCalendar`), then the decision messages (`notifySplitDecisions`, [Split decisions](split-decisions.md#the-decision-messages)).

It answers `{ rows, announced }` (the rows of the answer and the entries told; the cron logs `split calendar: N rows, N told`). It takes no run lock itself and changes no run or price (the sender of step 7 logs the sent orders and lifts the run's day hold) and never throws: anything that throws is logged and answers `failed`. The job table is in `docs/agentic_dev/shared/jobs.md`.
- Code: `apps/server/src/pipeline/split-calendar.ts` (`runSplitCalendar`, `SplitCalendarDeps`, `LOOK_BACK_DAYS`, `FIRST_LOOK_BACK_DAYS`, `fromOf`, `failedRead`, `goneBefore`, `sendForGone`), `apps/server/src/pipeline/wire.ts` (`runSplitCalendar`), `apps/server/src/main.ts` (`fetchSplitCalendar`), `apps/server/src/pipeline/day.ts` (`DayDeps`)
- Tests: `apps/server/test/split-calendar-job.test.ts`, `apps/server/test/split-calendar-job-send.test.ts`, `apps/server/test/split-calendar-job-reach.test.ts`, `apps/server/test/split-calendar-notice-after-fail.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-split-calendar-design.md` (The calendar), `docs/superpowers/specs/2026-12-06-ib-split-mornings-design.md`, `docs/superpowers/specs/2026-12-10-candle-health-design.md` (decisions 17, 18)

## The advance notice
`notifySplitCalendar` runs after every read, a failed one included (stored rows only, no request). It looks at the entries of the tracked tickers (the candle job's list, `tickerList` in `apps/server/src/pipeline/bar-ticker-list.ts`, label `split-calendar notice`: the tickers of the active and paused runs, the owner's list and, when the candle job is wired, the sim tickers) and sends, through `broadcastNotice` with kind `split-calendar` (`docs/agentic_dev/shared/notices.md`):
- one message for each entry that is open, dated today or later and not announced: `calendar-split` ("Split calendar: {ticker} {numerator}-for-{denominator} on {date}. {runs}"), or `calendar-split-unread` when the ratio could not be read ("Split calendar: {ticker} lists a split on {date} whose ratio could not be read ("{text}"). {runs}", the text quoted). `{runs}` is `calendar-runs` ("Runs on this ticker: {list}.", each run as `#id name`) or `calendar-no-run` ("No run is on this ticker."), from the active and paused runs of the three strategies (mean reversion, then VR, then IB), and nothing when the run lists cannot be read;
- then one `calendar-split-gone` ("Split calendar: the split of {ticker} listed for {date} is no longer on the list.") for each entry that is gone, was announced, was not dismissed and has not been told gone, whatever its day, ending with `calendar-gone-sent` ("The orders of {list} that waited for it today were sent.", the runs as `#id name`) when the read's sender sent runs on the ticker (`notifySplitCalendar(deps, today, sent)`, `sent` by ticker), and with no line otherwise. An entry that turns gone on a morning it blocked a run unblocks the run, and the read sends its orders before this message ([the calendar job](#the-calendar-job), step 7).

`announced_at` and `gone_told_at` are written only when the broadcast recorded a copy, so a message that reached nobody is tried again by the next read. An entry first stored on a day the notice failed is told at the next read, never once its day has passed; an entry of a ticker no longer tracked is not told gone. It returns the number of entries told and marked and never throws; an entry that goes wrong is logged and the others go on. The texts are in `packages/telegram/src/i18n-split-calendar.ts`.
- Code: `apps/server/src/wire/split-calendar-notice.ts` (`notifySplitCalendar`, `runsByTicker`, `upcomingText`, `goneText`, `SentByTicker`), `apps/server/src/pipeline/bar-ticker-list.ts` (`tickerList`)
- Tests: `apps/server/test/split-calendar-notice.test.ts`, `apps/server/test/split-calendar-notice-gone.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-split-calendar-design.md` (What the owner is told (Telegram))

## Who reads the entries
- The collector looks for an open entry's factor in the candles and holds the ticker on it: `docs/agentic_dev/shared/candles-collect.md` (`calendarFactorsOf`).
- A hold's explanation, the owner's decisions, the routes and the Settings lists: [Split decisions](split-decisions.md).
- An Infinite Buying run blocked by an expected split: [split-expected.md](../strategies/ib/split-expected.md#when-a-run-is-blocked-by-an-expected-split) (`expectedSplitOf`).
- The split announcement's "not on the split calendar" line: `docs/agentic_dev/shared/splits.md`.
- The daily candle notice's decision and stale lines: `docs/agentic_dev/shared/candles-health.md`.
- Code: `apps/server/src/wire/price-bars.ts` (`calendarFactorsOf`), `apps/server/src/domain/ib/expected-split.ts` (`expectedSplitOf`), `apps/server/src/wire/split-notice.ts` (`calendarStale`), `apps/server/src/wire/price-bars-notice.ts` (`calendarRead`)

## Known limits
Each is in `docs/superpowers/followups/2026-12-01-split-calendar-followups.md`. The plan, `docs/superpowers/plans/2026-12-01-split-calendar.md`, was written before the build's rulings: where they differ, the code and the followups file are right.
- Nasdaq.com's list is not an exchange notice and its address is unofficial ([Known limits](../../superpowers/followups/2026-12-01-split-calendar-followups.md#known-limits)).
- A forward ETF split may not be on the list ahead of its day ([Known limits](../../superpowers/followups/2026-12-01-split-calendar-followups.md#known-limits)).
- The list reaches back about six months, and a symbol it spells differently from the provider (a class suffix) is never matched ([Known limits](../../superpowers/followups/2026-12-01-split-calendar-followups.md#known-limits)).
- A list with no row from the asked day on (a quiet fortnight) counts as unreadable, and after two days as stale (196.5, kept, `docs/superpowers/specs/2026-12-10-candle-health-design.md` decision 16; ruling 15, [Where the build departs from the design](../../superpowers/followups/2026-12-01-split-calendar-followups.md#where-the-build-departs-from-the-design)).
- An entry more than 14 days past gains no more misses, so it never turns gone; nothing an owner acts on looks at it (196.7, `docs/superpowers/specs/2026-12-10-candle-health-design.md` decision 17).
- An entry whose day passed before any notice reached a chat is never told; the run's block or the decision board shows it (196.10, `docs/superpowers/specs/2026-12-10-candle-health-design.md` decision 18).

## Removed or legacy
- `calendar-gone-orders` ("If a run's orders waited for this split today, send them again from the run's page.") is gone: the gone message carried it for any active IB run, whatever its day or read; `calendar-gone-sent` replaces it, only when the read sent orders.
