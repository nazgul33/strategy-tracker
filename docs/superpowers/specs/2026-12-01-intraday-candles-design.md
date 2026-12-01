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
This change makes the app collect them every 30 minutes and keep them. Nothing reads them yet.

What was measured on 2026-11-30 (TQQQ, SOXL, UPRO, TECL, FNGU), and holds for this design:

- `…/v8/finance/chart/<T>?interval=30m&includePrePost=true&range=5d` answers 30 candles for a
  full day: 11 pre-market, 13 regular, 6 after-market. After-market candles stop at 19:00.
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

- Reading the candles anywhere: the 04:30 job, the assumed fills, the take-profit rule and the
  dashboard are unchanged. The simulator and #163 are later rounds.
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

### Which candles are finished

A candle is stored only when it is over: its start plus its size is at or before the moment of
the request, or a later candle of the same day is in the answer. The provider stamps the forming
candle with the current minute (a candle at 18:41 in the measured answer); such a candle fails the
first test and has no later candle, so it is left out and stored by a later run. The last candle
of a session (the short one before 09:30, the one ending at an early close) follows the same
rule against the end of its session window.

### The job

`pipeline/price-bars.ts`, wired in `pipeline/wire.ts`: at minutes 1 and 31 of every hour from
04:01 through 20:01 New York, Monday to Friday, on days the calendar says are trading days (33
runs a day; a half day runs the whole window, because the after-market follows an early close).
A run:

1. reads the tickers: the live ones (`liveTickers`: active and paused runs of all three
   strategies) plus the owner's list;
2. for each ticker, in turn: one request for 30-minute candles of the last 5 days with
   `events=splits`; hands the reported splits to the split recorder first (as every price request
   does) and, when one of them could not be recorded, stores nothing for that ticker in this run;
   otherwise upserts the finished candles;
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

The 1-hour answer is about 900 KB. The backfills of one run are limited to two tickers, so a
first start with many tickers spreads over a few runs.

### Splits

The provider's intraday candles are adjusted for every split it knows, like its daily bars, and
candles older than 60 days cannot be fetched again. So when a provider's split is recorded
(`market/splits.ts`, in the transaction that writes the record and the refreshed daily prices),
every stored candle of the ticker with `trade_date` before the split day is adjusted by
arithmetic: prices divided by the ratio (rounded to the myriadth, half up), volume multiplied.
The invariant: **a stored candle dated before a recorded provider's split is in post-split terms,
adjusted exactly once.** It holds because the collector records the splits of an answer before it
stores that answer's candles, and stores nothing for a ticker while one of its reported splits is
unrecorded. An upsert of a candle the provider already serves adjusted overwrites the arithmetic
result with the provider's own figure, which is the same up to rounding.

An owner's split changes no stored candle, as it changes no stored daily price. A split the
recorder replaces (an owner's by the provider's) adjusts the candles once, at that record. The
split's announcement to the owner is unchanged.

### The owner's list, and what the owner sees

Settings key `barTickers`: at most 20 tickers, upper case, each 1 to 10 characters of letters,
digits, `.` and `-`; set on the Settings page as one text field. A ticker removed from the list
stops being fetched; its stored candles stay.

`GET /api/price-bars/status` answers, per collected ticker: the source, the number of stored
30-minute and 1-hour candles, the oldest and newest stored 30-minute candle, and whether it is
behind (no stored candle for the last finished trading day). The Settings page shows it as a small
table under the field.

When a ticker is behind at the first run of a trading day, one system notice is written for that
day (the existing notices feed, like the stored-close notices), naming the tickers. Nothing is
sent to Telegram.

### Time limits

Every request in `packages/market-data/src/yahoo.ts` gets a time limit of 15 seconds
(`AbortSignal.timeout`, passed to the injectable `fetch`), the candles request included; a
request that runs out counts as a failed request with the error the caller already handles. This
is #132, and the timeout part of #141.

### Size and load

30 rows a ticker a trading day, about 7,600 a year; the backfill is about 1,800 rows of 30
minutes and 12,000 of 1 hour per ticker. 33 requests a ticker a trading day, each about 11 KB.
With 10 tickers: 330 small requests a day, one at a time.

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

- The provider serves no after-market candle after 19:00 and no volume outside the regular
  session.
- Whether the pre-market candles of today are served live at 04:30 was not measured when this was
  written (a check was scheduled for 04:31 on 2026-12-01; its result goes into #141).
- The arithmetic adjustment of old candles is rounded to the myriadth; the provider's own
  adjusted figure can differ in the last digit.
- A ticker added after it has traded for years has 30-minute history only from 60 days before
  its first fetch.
- A candle is stored at most 31 minutes after it ends, at the earliest about one minute after.
