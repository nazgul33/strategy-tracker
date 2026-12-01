# Intraday candles: collect and store pre-market, regular and after-market prices — Design

Date: 2026-12-01
Status: draft for the owner's approval
Size: a project (a new table, a new job, a change to the split recorder)

## Intent and why

The app knows one price per ticker per day (the close, with the day's high) and one pre-market
price per morning. That is too little for three things the owner wants next: an Infinite Buying
simulator that plans each past morning from the price that morning really had; knowing whether a
take-profit limit was reached outside the regular session (#163); and anything that acts during
the day.

Yahoo's chart endpoint serves 30-minute candles for the pre-market (04:00 to 09:30 New York), the
regular session and the after-market, but only for the last 60 days. Older ones cannot be
fetched later. So the history a simulator can use starts on the day the app begins to keep them.
This change makes the app collect them every 30 minutes and keep them. Their first readers
come with the next change.

What was measured on 2026-11-30 (TQQQ, SOXL, UPRO, TECL, FNGU), and holds for this design:

- `…/v8/finance/chart/<T>?interval=30m&includePrePost=true&range=5d` answers, for a full day,
  11 pre-market candles, 13 regular ones and up to 8 after-market ones (16:00 to 19:30).
- The provider cuts past days at 00:00 UTC. In summer time that is 20:00 New York and nothing is
  lost; in winter time it is 19:00, so the candles of 19:00 and 19:30 are served only on the
  evening itself and never again.
- The newest rows of an answer are not final. While a candle is forming the answer usually holds
  it on the 30-minute grid and, after it, one more row stamped with the current second (all four
  prices equal to the last trade). A candle was also seen to change several minutes after its
  window had ended (a late print).
- 30-minute candles reach back 60 days, 1-hour candles 730 days, 1-minute candles 30 days.
- `meta.tradingPeriods` lists each day's three session windows, half days included.
- Volume is 0 on every candle outside the regular session.
- Intraday candles are split-adjusted, like the daily ones.
- The close of the 04:00 candle equals the last 1-minute close of 04:00 to 04:29, which is the
  price the 04:30 job reads.
- The last regular candle's close is a few cents off the official close of the daily bar.

## The owner's decisions

- Collect now, before the simulator, so that history accumulates.
- 30-minute candles for the pre-market, the regular session and the after-market.
- Fetch every 30 minutes during all market hours, for use during the day.
- Tickers: every ticker with an active or paused run, plus tickers the owner lists.

## Goals

1. One shared table of candles: per ticker and candle size, the candle's start, its session,
   open, high, low, close and volume.
2. A job that, on every trading day from 04:00 to 20:00 New York, fetches the 30-minute candles of
   every collected ticker every 30 minutes and stores the finished ones.
3. Gaps heal by themselves: a run that failed, or a server that was down for days, is made up by
   a later run, as long as the gap is inside what the provider still serves.
4. A ticker seen for the first time is backfilled: 60 days of 30-minute candles and 730 days of
   1-hour candles.
5. Stored candles stay in the same share terms as the stored daily prices: when a provider's
   split is recorded, the ticker's stored candles from before it are adjusted with it.
6. The owner can list extra tickers to collect and can see, per ticker, how much is stored and how
   fresh it is; a ticker that has fallen a trading day behind is reported.
7. Every request to the price provider has a time limit (#132).

## Non-goals

- Reading the candles: this change only collects and stores them. The 04:30 job and the
  take-profit rule start reading them in the next change
  (`2026-12-01-ib-candles-in-use-design.md`); the simulator is a later round.
- 1-minute candles (thirteen times the rows, 8 days per request) and any other candle size kept up
  to date. The 1-hour candles are a one-time backfill.
- Another price provider.
- A chart of the candles.
- Deleting old candles: a ticker stores about 30 rows a trading day.

## Anti-goals

- History lost without a word: a collector that fails quietly for more than 60 days.
- Candles of one ticker in mixed share terms (some adjusted for a split, some not, or some twice).
- A candle that is still forming stored as if it were finished.
- A hanging request that stalls the collector, or the collector stalling the 04:30 job, the
  morning job or the evening job.
- More requests than needed: one request per ticker per run in the steady state.

## Approaches

1. **One table, one job every 30 minutes, each run fetching the last 5 days** (chosen). A run
   upserts every finished candle the answer holds, so yesterday's failure and a weekend outage
   repair themselves, and the answer is small (11 KB a ticker).
2. **One fetch after the session.** A third of the requests, but nothing is known during the day,
   which the owner asked for.
3. **Fetch only the newest candle each run** (`range=1d`). Smallest answers, but a missed run
   leaves a hole until a separate repair job fills it. Approach 1 is that repair for free.
4. **Store nothing, fetch when a reader needs it.** Cannot work: the provider forgets 30-minute
   candles after 60 days.

## How it works

### The table

`price_bars` (shared, no strategy prefix), defined in `schema.ts`:

| Column | Meaning |
| --- | --- |
| `ticker` | as in `price_history` |
| `bar_size` | `30m` or `1h` |
| `start_at` | the candle's start, a UTC instant |
| `trade_date` | the New York date of the session the candle belongs to |
| `session` | `pre`, `regular` or `post`, from the answer's `tradingPeriods` for that day |
| `open`, `high`, `low`, `close` | bigint myriadths |
| `volume` | bigint; 0 outside the regular session, as the provider gives it |
| `fetched_at` | when the row was last written |

Primary key (`ticker`, `bar_size`, `start_at`); an index on (`ticker`, `bar_size`,
`trade_date`). A candle with no close in the answer (the provider sends nulls for an empty
window) is not stored. A candle whose start is in no listed session window is not stored.

### Which candles are stored

A row of the answer is stored only when both hold:

- **it is on the grid**: its start is its session window's start plus a whole number of candle
  sizes (the live row stamped with the current second is not);
- **it is over by the clock**: its start plus its size, or the end of its session window when
  that comes first, is at or before the moment of the request.

Nothing else decides it; whether a later row is in the answer does not matter.

A stored candle of today can still change: a late print reaches the provider minutes after the
window ended. Every run writes today's candles of the answer again, so a candle is corrected by
the runs that follow it the same day, the last time at 21:03. A reader treats the newest candle
as provisional until the next run. (My call: the owner wants the candles during the day, so they
are stored as soon as they are over and corrected, not held back.)

A candle of a day before today is written only when it is missing. So once a day is over its
stored candles do not change, except by a split's adjustment; what a reader worked out from a
past day changes only when a hole in it is filled.

### The job

`pipeline/price-bars.ts`, wired in `pipeline/wire.ts`: at minutes 3 and 33 of every hour from
04:33 through 20:03 New York, then at 20:33 and 21:03, Monday to Friday, on days the calendar
says are trading days (34 runs a day; a half day runs the whole window, because the after-market
follows an early close). Minutes 3 and 33 keep it clear of the existing jobs, which start on the
hour, at :30 and at 16:05. The two runs after 20:03 exist for the winter rule above: they read
the candles of 19:00 and 19:30 again while the provider still serves them, so that a late print
is not lost for good. A run:

1. reads the tickers: the live ones (`liveTickers`: active and paused runs of all three
   strategies) plus the owner's list;
2. for each ticker, in turn: one request for 30-minute candles of the last 5 days with
   `events=splits`, guarded and stored as "Splits" below says;
3. never throws: a ticker that fails is logged and counted, the others go on.

A run that is still going when the next one is due makes the next one skip (one run at a time).
The job takes no run lock, sends no message and changes no run or order.

### Backfill

A ticker has a row in a small table `price_bar_tickers` once the collector has seen it:
`ticker`, `source` (`run` or `owner`), `backfilled_30m_at`, `backfilled_1h_at`. Before its first
regular fetch, and again whenever its newest stored 30-minute candle is more than 5 days old, the
run fetches `range=60d` instead of `range=5d` for it. Once per ticker it fetches the 1-hour
candles of `range=730d` and stores them with `bar_size` `1h`; 1-hour candles are not kept up to
date after that (newer hours can be built from the 30-minute ones).

Both backfill requests carry `events=splits` and go through the same guards as the regular
one. The 1-hour answer is about 900 KB. The backfills of one run are limited to two tickers, and
no backfill is made in a run before 08:00 New York, so that the mornings' order jobs never share
the provider with a large request. A first start with many tickers spreads over a few runs.

### Splits

The provider's intraday candles are adjusted for every split it knows, like its daily bars, and
candles older than 60 days cannot be fetched again. So when a provider's split is recorded
(`priceSplitRepo.record` in `db/repos-bars.ts`, the transaction that writes the record and the
refreshed daily prices), every stored candle of the ticker with `trade_date` before the split day
is adjusted by arithmetic in that same transaction: prices divided by the ratio (rounded to the
myriadth, half up), volume multiplied.

The invariant: **a stored candle dated before a recorded provider's split is in post-split
terms, adjusted exactly once.** Four guards hold it, for the regular request and for both
backfills:

1. **Splits first.** The splits an answer reports go to the split recorder before any of its
   candles is stored. While one of them could not be recorded, nothing is stored for that ticker.
2. **No split in between.** The ticker's recorded provider's splits are read before the request
   and again inside the transaction that stores the candles; when they differ (another price
   request recorded a split meanwhile), nothing is stored and the next run fetches again.
3. **No gap the answer cannot see.** An answer lists only the splits dated inside its range. When
   the ticker's newest stored candle is older than the range about to be fetched (a ticker that
   comes back after months), one daily request with `events=splits` from that candle's date is
   made first and its splits go to the recorder.
4. **No silent change of terms.** Every run fetches candles the app already holds. When a
   candle on or before the previous trading day comes back with a close that differs from the
   stored one by a factor of 1.4 or more either way, the provider has changed the share terms
   without the app having recorded a split for it (an event that comes late, or never). Nothing
   is stored for that ticker in that run, and the ticker is reported (below) as "prices changed
   like a split". When the event arrives, guard 1 adjusts the stored candles and the runs go on.

A past day's candle is not written again, so the arithmetic result stays (the provider's own
adjusted figure is the same up to rounding). An owner's split changes no stored
candle, as it changes no stored daily price; a provider's split that replaces an owner's adjusts
the candles once, at that record. The split's announcement to the owner is unchanged.

Known and accepted: the collector's first run of a day (04:33) is now often the first price
request of the day, so a split is recorded and announced then, also for paused runs and for the
owner's listed tickers. The 730-day backfill reports splits up to two years old; one with no
stored daily price before it is recorded without a message, as today.

### The owner's list, and what the owner sees

Settings key `barTickers`: at most 20 tickers, upper case, each 1 to 10 characters of letters,
digits, `.` and `-`; set on the Settings page as one text field. A ticker removed from the list
stops being fetched; its stored candles stay.

`GET /api/price-bars/status` answers, per collected ticker: the source, the number of stored
30-minute and 1-hour candles, the oldest and newest stored 30-minute candle, and its state: `ok`,
`backfilling`, `behind` (no stored candle for the last finished trading day) or `terms-changed`
(guard 4). The Settings page shows it as a small table under the field.

Once per trading day, after the first run that has finished its fetches, when a ticker is
`behind` or `terms-changed` (tickers still `backfilling` do not count), one message goes to the
allowed chats and into the notices feed through the existing broadcast (`broadcastNotice`),
naming the tickers and which of the two it is. The day it was last sent is kept in `settings`, so
a restart does not send it twice. (My call: the feed alone is shown only at the bottom of the
mean-reversion runs list, and a collector that fails quietly loses history for good after 60
days. One line a day while it lasts is the price.)

### Time limits

Every request in `packages/market-data/src/yahoo.ts` gets a time limit of 15 seconds
(`AbortSignal.timeout`, passed to the injectable `fetch`), the candles request included; a
request that runs out counts as a failed request with the error the caller already handles. This
is #132, and the timeout part of #141. For the 04:30 pre-market price it means that a request
that hangs falls back to the last close after 15 seconds (today it would stall the pass).

### Size and load

Up to 32 rows a ticker a trading day, about 8,000 a year; the backfill is about 1,800 rows of
30 minutes and 12,000 of 1 hour per ticker. 34 requests a ticker a trading day, each about 11 KB.
With 10 tickers: 340 small requests a day, one at a time.

## Constraints

- Prices are bigint myriadths; the provider's floats are converted where the daily bars are
  (`toMyriadths`).
- `fetch` is injectable; the clock is injectable (the job is tested with a fake clock and
  recorded answers kept as fixtures under `packages/market-data/test/fixtures/`).
- Schedules in `America/New_York`.
- No source file over ~300 lines; `yahoo.ts` is at 243, so the candle fetch and its parser go in a
  file of their own.
- The price provider is an unofficial endpoint with no key; the app already depends on it.

## Left to the builder

- The exact form of `start_at` in MariaDB (a `DATETIME` in UTC or epoch seconds as `BIGINT`),
  whichever the existing tables' conventions and the drizzle types make simpler.
- Whether `price_bar_tickers` is a table or the backfill state lives in `settings`.
- The pause between two tickers' requests in one run.
- The Korean of the Settings texts and of the notice.
- The operator smoke's step (a fake provider answering candles, two runs with a moved clock, a
  forming candle left out, a recorded split adjusting the stored candles, the status route).
- `AGENTS.md`, `README.md` and the followups file.

## Known limits

- The provider serves no volume outside the regular session.
- In winter time the candles of 19:00 and 19:30 exist only when a run collected them that
  evening: a day that is backfilled, or whose evening runs failed, has 30 candles where a day
  collected live has 32.
- The newest stored candle can still change until the next run; the last candle of a day is
  final after the 21:03 run at the earliest.
- Guard 4 has no way out when the provider adjusts its prices for a split it never reports: the
  ticker stays `terms-changed` and is reported daily until someone looks at it.
- Whether the pre-market candles of today are served live at 04:30 was not measured when this was
  written (a check was scheduled for 04:31 on 2026-12-01; its result goes into #141).
- The arithmetic adjustment of old candles is rounded to the myriadth; the provider's own
  adjusted figure can differ in the last digit.
- A ticker added after it has traded for years has 30-minute history only from 60 days before
  its first fetch.
- A candle is stored about 3 minutes after it ends when the run works, and by a later run
  otherwise.
