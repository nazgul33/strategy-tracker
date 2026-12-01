# Intraday candles — deploy notes, where the build departs from the design, known limits and deferred follow-ups

Date: 2026-12-01
Branch: `feat/intraday-candles` (stacked on `feat/ib-vision-review` at `6b238d2`, which holds migration `0026`)
Spec: `docs/superpowers/specs/2026-12-01-intraday-candles-design.md`
Plan: `docs/superpowers/plans/2026-12-01-intraday-candles.md` (the readers of the candles are the design of the next change, `docs/superpowers/specs/2026-12-01-ib-candles-in-use-design.md`)

This file was corrected after the whole-branch review (the persisted hold, the `gap` outcome, the six states, the take-over of a stuck run: see "Where the build departs from the design", 11 to 14); the sentences those changes made false are rewritten, not appended to.

## What the branch does

- **A 15-second limit on every request to the price provider** (`REQUEST_TIMEOUT_MS`, `request` in
  `packages/market-data/src/provider.ts`; #132 and the timeout part of #141). The shared pieces of
  `yahoo.ts` (`MarketDataError`, `SplitEvent`, the split parser, `epochToEtDate`, `toMyriadths`) moved
  into `provider.ts`; `yahoo.ts` re-exports what it exported before.
- **Intraday candles from the provider** (`packages/market-data/src/intraday.ts`): `fetchIntradayBars`
  (30-minute or 1-hour candles with `includePrePost=true` and `events=splits`), `parseIntradayBars`
  (the grid and the session of each row from the answer's own windows) and `finishedBars` (over by the
  clock).
- **Two shared tables**, `price_bars` and `price_bar_tickers` (migration `0027_price_bars.sql`,
  `db/schema-price-bars.ts`), and `priceBarRepo` (`db/repos-price-bars.ts`): `store` with its two write
  rules and its `splits-changed` answer, `closesOn`, `newestStart`, `providerSplitsKey`, `status` and
  the ticker marks.
- **A recorded provider's split adjusts the stored candles** (`db/price-bar-adjust.ts`, called inside
  `priceSplitRepo.record`), in the same transaction as the record and the refreshed daily prices.
- **The collector** (`market/price-bars.ts`, `collectBars`) behind the four guards, and **the job**
  (`pipeline/price-bars.ts`, `runPriceBars`): 34 runs a trading day (the four crons in
  `pipeline/wire.ts`), the backfill rule, one run at a time (a run older than 30 minutes is taken
  over), `lastPriceBarsResult`. A ticker whose terms changed is held in the database (`held_at`,
  migration `0028_price_bar_holds.sql`) and a 5-day answer is never appended beside stored candles it
  cannot be compared with (`gap`).
- **The once-a-day notice** (`wire/price-bars-notice.ts`, `packages/telegram/src/i18n-price-bars.ts`)
  for a ticker that is behind, whose candles are not being stored (held) or that has no candle at all.
- **The owner's list and the status**: the setting `barTickers` (`domain/bar-tickers.ts`, the
  settings routes), `GET /api/price-bars/status` (`http/routes/price-bars.ts`), and on the Settings
  page the field (a textarea) and the table (`PriceBarsStatus.tsx`, `api.pricebars.ts`, `nyDateTime`)
  with its six states.
- **The operator smoke** has a last step, `scripts/e2e-price-bars.ts` (with `-kit`, `-more` and
  `-end`): a fake provider behind the real collector, repositories, split recorder and
  `broadcastNotice`, with its own clock; 878 assertions in all (856 before the review fixes, 790
  before the branch). `AGENTS.md` and `README.md` describe the feature
  ("Price candles").

## Deploy notes

- **Migrations `0027_price_bars.sql` and `0028_price_bar_holds.sql` are applied at start-up.** The first
  creates `price_bars` and `price_bar_tickers` and changes nothing that exists; the second adds the
  nullable column `held_at` to `price_bar_tickers`. Take the usual database backup before the first
  start.
- **Nothing runs at start-up: the first run is the next :03 or :33 after the start**, and the table on
  the Settings page is empty until then (a ticker appears after its first run).
- **The first runs backfill.** Every ticker of an active or paused run, and every ticker the owner
  lists, is backfilled once: 60 trading days of 30-minute candles (about three months, about 1,900
  rows) and 730 trading days of 1-hour candles (about three years, about 12,000 rows, an answer of
  about 900 KB). No backfill starts before 08:00 New York and
  at most two tickers are backfilled per run, so with N tickers the history fills in over about N/2
  runs from the 08:03 run of the first trading day; until then the ticker is "Filling in history" on
  the Settings page and the runs before 08:00 fetch 5 days only.
- **A split up to about three years old can be recorded and announced by the 1-hour backfill**
  (`730d`, 730 trading days; TQQQ's of 2025-11-20 for an owner of TQQQ): its answer lists the splits of
  those years, and the split recorder records each one not recorded yet
  and, only when a daily price from before it is stored, refreshes the stored prices and tells the owner
  (one message per split). A split with no stored daily price before it is recorded without a message.
  The 04:33 run, often the first price request of the day, can also record and announce a split, for a
  paused run and for a ticker only the owner listed (announced only when a daily price from before it
  is stored, which a ticker only the owner listed usually has not).
- **This branch is stacked on `feat/ib-vision-review`** (migration `0026`); rebase it onto `main` once
  that branch is merged.
- **History starts when collecting starts**: 30-minute candles older than 60 trading days can never
  be fetched later (the README says so).
- **The 15-second limit applies to every request to the provider**, the morning, evening, catch-up and
  04:30 jobs included: a request that used to wait without end now fails after 15 seconds (the 04:30
  pre-market price falls back to the last close).
- **No new environment variable.** The new settings keys are `barTickers` (the owner's list) and
  `barNoticeDay` (the day of the last notice, kept by the job).
- **Browser tabs open on the old version must be reloaded** to get the Settings field and table.
- **Nobody has looked at the Settings field and the table in a browser**, and **the job has not been
  run against the real provider for a full trading day**. The unit and DB suites, the web component
  tests (hand-written fixtures) and the operator smoke (a fake provider that answers recorded-shape
  chart answers) cover the code. Before relying on it: start the server on a trading day, open
  Settings after the 04:33 and the 08:03 runs, and read the `price bars:` lines of the log (one per
  run, and the take-over line) and any `[price-bars]` error line.

## Where the build departs from the design

The behaviour is the design's. These are the places where the build chose, refined a rule or found the
design silent:

1. **The time limit also covers the body read.** The design puts `AbortSignal.timeout` on the request.
   The build reads the body under the same limit (`readJson`): a request that stalls after its
   headers, and a 200 body that is not JSON (an HTML error page), are `MarketDataError('http')`.
   Without it a stalled body would hang the collector. This is so for the three fetches that throw
   (`fetchDailyBarsAndSplits`, `fetchLastClose`, `fetchIntradayBars`); `fetchPreMarketPrice` reads its
   body itself and answers null on any failure, as it always did. The limit sits in `provider.ts`,
   shared by `yahoo.ts` and `intraday.ts`, not in `yahoo.ts` alone.
2. **`store` takes a locking read (`FOR UPDATE`) of the ticker's split rows, and the guard relies on
   gap locks, so on REPEATABLE READ.** The design says the splits are "read again inside the
   transaction". A plain read does not stop a split from being recorded between the read and the
   commit; the locking read does (a split being recorded either committed before, and the read sees it,
   or waits for this commit, and its adjustment covers the rows written here). With no split row the
   lock is a gap lock, which READ COMMITTED does not take. A deadlock between the two is retried (five
   attempts).
3. **The collector reads its clock just before the fetch**, and `rangeStart` for `5d` is five trading
   days back from a trading day and six from any other day. The design says "the moment of the
   request"; reading it after a slow answer would count as over a candle that ended while the request
   was out. Measured: the provider's `5d` at night is the five previous trading days, so the fifth
   trading day back is where its answer can begin (needed, not a margin); the sixth day from a day
   that is not a trading day is the margin that is left. Its `60d` and `730d` are trading days (60
   and 730 session windows) and are taken as calendar days, which only makes guard 3 ask more often.
4. **The backfill budget of two per run counts a ticker only when a backfill answered `stored`, and a
   ticker whose 30-minute fetch did not store gets no 1-hour backfill that run.** The design does not
   say what counts. A failing ticker would otherwise use the budget up and starve the others, and its
   1-hour request, made only after the same run's 30-minute request stored, would go out with no
   30-minute base stored.
5. **A stale ticker whose backfill mark is old is unmarked before its fetch.** The design fetches
   `60d` "whenever its newest stored candle is more than 5 days old". A ticker that waits for a place
   (before 08:00, or behind two others) gets `5d` fetches that make its newest candle fresh, so the
   rule would never fire again and the hole would stay. A mark more than 5 days old with a newest
   candle more than 5 days old means a `60d` is due, so the mark is cleared. A ticker whose `60d`
   stored but left it stale (suspended) keeps its recent mark and is retried once in 5 days instead
   of at every run. A 30-minute answer of `gap` or `terms-changed` clears the mark at once (see 11).
6. **The daily notice judges only the tickers of the run's outcomes, and marks the day only when the
   broadcast recorded something.** The design says "after the first run that has finished its
   fetches, when a ticker is behind or terms-changed". A ticker that is no longer collected (its run
   closed, removed from the list) keeps its row and would be `behind` for ever; a message that reached
   nobody should be tried again by the next run; and when the settings cannot be read nothing is sent,
   so that the provider failing for a day never gives 34 messages.
7. **The ticker list takes ASCII tickers only** (checked before upper-casing, which turns "ß" into
   "SS"), and **the two candle time columns of the Settings table are headed "(New York)" and shown in New
   York time** (`nyDateTime`). The design
   says "letters, digits, `.` and `-`" and is silent on the zone.
8. **`terms-changed` is stored** (see 11): the status route reads it from the database. The first
   build took it from the newest run's outcomes in memory and lost it at a restart.
9. **The two tables are defined in `db/schema-price-bars.ts` and re-exported from `schema.ts`.** The
   design defines them in `schema.ts`; the 300-line limit decided.
10. **Choices the design left to the builder:** `start_at` is epoch seconds in a BIGINT;
   `price_bar_tickers` is a table; there is no pause between two tickers' requests (one at a time); the
   Korean of the Settings texts and of the notice is in the two catalogs.

After the whole-branch review:

11. **The hold is persisted, and a 5-day answer is never appended beside candles it cannot be compared
   with.** The design had `terms-changed` in memory (one run's outcome) and let any answer be stored
   when no stored candle overlapped it, so the day after a change of terms a `5d` answer that no longer
   overlapped was stored in the new terms beside the old ones, and the `60d` that overlapped then
   answered `terms-changed` for about 60 trading days, after which the mixed terms stayed. Now
   `price_bar_tickers.held_at` (migration `0028`, `priceBarRepo.tickers.hold` / `release`) holds the
   ticker until an answer that overlaps what is stored agrees with it (the provider reported the split
   and the record adjusted the stored candles, or its figures came back); a held ticker's answer with no
   overlap is `terms-changed`; and a sixth outcome, `gap`, is a `5d` answer (not held) with finished
   candles, none of them stored, beside stored candles of that size. The job clears the 30-minute mark
   on `gap` and `terms-changed`, so that the ticker asks `60d` at every run from 08:00 until it stores;
   a held ticker gets no 1-hour request.
12. **The state has six values** (`barState`, in this order): `not-collected`, `terms-changed` (the
   hold), `no-candles`, `behind` (whatever the backfill mark: a ticker whose fetches fail for more than 5
   days had lost its mark, read `backfilling` and was never reported), `backfilling`, `ok`. The notice
   names `behind`, `terms-changed` and `no-candles` (a ticker that never gets a first candle, a typo in
   the list, was `backfilling` for ever and never reported); `not-collected` (no live run, not on the
   list) is worked out by the status route at each request with the job's own ticker list.
13. **A run that never finished is taken over after 30 minutes.** The design says "a run that is due
   while another is going is skipped"; database calls have no time limit, so one that never returns
   would have made every later run `busy` for good. The flag now carries its start and a token; the old
   run, if it resumes, stops before its next ticker and before the notice.
14. **The owner's list is a textarea of two rows**, so that the line breaks of a paste are kept (a
   one-line input drops them and glues two tickers into one valid-looking symbol).

## Known limits

From the design:

- **A hold can become permanent, and one corrected candle is enough to start it.** A ticker is held
  when any one stored candle of an earlier day comes back with a close 1.4 times or more away from
  the stored one: a split the provider does not report, but equally a single bad print the provider
  corrects after the app stored it. While held nothing is stored for the ticker and the message goes
  out every trading day. The hold ends by itself only when an answer that overlaps stored candles
  agrees with all of them, which is possible only while a stored candle is still inside the
  provider's 60 trading days: the split is recorded (by any price request) or the provider's figures
  come back within that time. For a single corrected candle that does not happen (the `60d` answer
  holds that candle for 60 trading days and disagrees every time), and after about 60 trading days
  no answer can overlap anything stored, so the hold never ends: not when the provider's figures
  come back, and not when it reports the split late (the split is recorded, the stored candles are
  adjusted, and the ticker stays held). Every 30-minute candle from the day of the hold on is lost
  as it leaves the provider's window. The hold outlives collecting: a held ticker whose run closed
  reads `not-collected` and is held again when it is collected again. The message's "Collecting goes
  on by itself once the provider reports the split" is true only inside those 60 trading days. No
  action in the app ends a hold, entering a split by hand does not, and no log line names the candle
  that differed. By hand, in the database: to give the ticker's candles up and start again, delete
  its rows of `price_bars` and set `held_at`, `backfilled_30m_at` and `backfilled_1h_at` of its row
  in `price_bar_tickers` to null (it is then fetched as a new ticker, and its 30-minute candles
  older than 60 trading days are gone); clearing `held_at` alone works only once no stored candle is
  inside the 60 trading days (the `5d` answer is then a `gap` and the `60d` answer is stored) and
  leaves the older candles as they are. Reproduced on the fakes: one candle revised from 100 to 60
  gave 70 trading days held, 70 messages and nothing stored; a split reported after the stored
  candles left the window was recorded and the ticker stayed held. Clearing `held_at` alone after
  the window was run on the fakes; the delete-everything steps are worked out from `collectBars` and
  `serveTicker`, not run.
- **After a gap of more than five trading days a ticker stores nothing until its `60d` gets a
  place**: its `5d` is a `gap`, so nothing is stored before 08:00, and from 08:00 two tickers a run
  are healed. Nothing inside the provider's window is lost by the wait, except that a restart late
  in the evening leaves the tickers still waiting without that evening's 19:00 and 19:30 candles.
- **A run that never finished is taken over at the next run or the one after**, depending on
  milliseconds: the crons are exactly 30 minutes apart and the test is "more than 30 minutes".
- The provider serves almost no volume outside the regular session (see the measured facts below).
- In winter the provider cuts a past day at 00:00 UTC, which is 19:00 New York. Measured at 01:30 New
  York, it still served the previous evening's 19:00 and 19:30 candles; only older days were cut. So a
  winter day's 19:00 and 19:30 candles are served that evening and for some hours after, and are gone
  once the day is no longer the newest. The 19:00 candle is stored from the 19:33 run on, the 19:30
  candle from the 20:03 run on, and the 20:33 and 21:03 runs read them again for a late print or a
  failed earlier run. Whether the 04:33 run of the next morning still sees them was not measured. When
  every run of an evening from 19:33 on fails for a ticker (or the server is down that evening), its
  19:00 and 19:30 candles of that day are lost, unless a run of the next morning still finds them
  (not measured); a day that is backfilled later has 30 candles where a day collected live has 32.
- The newest stored candle can still change until the next run; the last candle of a day is final after
  the 21:03 run at the earliest.
- Whether the pre-market candles of today are served live at 04:30 was not measured when the design was
  written; a check was scheduled for 04:31 on 2026-12-01 and its result goes into #141.
- The arithmetic adjustment of old candles is rounded to the myriadth; the provider's own adjusted
  figure can differ in the last digit.
- A ticker added after it has traded for years has 30-minute history only from 60 trading days before
  its first fetch.
- A candle is stored about 3 minutes after it ends when the run works, and by a later run otherwise.

Found by the build:

- **On a half day the provider sends the last 1-hour candle of the regular session empty** (12:30 New
  York, no close; `intraday-1h-halfday.json`), so it is not stored; the 30-minute candles of the same
  half hour are.
- **Guard 4 cannot see an unreported change of terms when no stored past candle overlaps the answer**:
  a `5d` answer is then a `gap` and a held ticker stays held, but a `60d` or `730d` answer with no
  overlap (a ticker back after more than 60 trading days, a first backfill) is stored, with only the
  splits the provider reports for the gap (guard 3) to go by.
- **A first backfill made after the provider adjusted its prices and before it reports the event stores
  candles that the later record adjusts a second time** (suspected, not provoked; the 30-minute ones
  then trip guard 4 and hold the ticker, the 1-hour ones stay wrong).
- **A split of a factor under 1.4 that the provider never reports passes every guard** (a 5-for-4, for
  one): the line of guard 4 is 1.4 either way, and its candles stay in mixed terms.
- **A ticker the provider has no data for is requested on every run** (`no-data` is `failed`, no mark
  is written, so a backfill of it is tried again at every run after 08:00; it does not use the budget).
  It is reported: with no candle at all it is `no-candles` and named in the daily message (the line is
  worded for a typo; a first fetch held by a pending split reads the same). A valid new ticker on a
  day the provider refuses reads the same ("Nothing fetched: check the symbol"), and so does a first
  fetch with a pending split: the statement is true, the advice is beside the point.
- **A suspended ticker is retried with `60d` once every 5 days** (see 5 above).
- **The regular-session high of the 30-minute candles can be a cent or two below the daily bar's
  high.** This is a measurement, not a property of the code: it is recorded in
  `docs/superpowers/specs/2026-12-01-ib-candles-in-use-design.md` ("measured below the daily bar's
  high on many days, usually by a cent or two"), where the reader of the candles has to allow for it.
- **The guard in `store` relies on REPEATABLE READ** (see 2 above); a change of the isolation level of
  the app's connection pool would silently remove it.
- **`no-candles` follows the newest run's outcome in memory**: after a restart a ticker with no candle
  reads `backfilling` until a run has seen it. `terms-changed` and `not-collected` do not (the hold is
  in the database, the list is read at each request).
- **A held ticker flaps when its 1-hour request is the one whose terms changed**: the hold is the
  ticker's, the next 30-minute answer that agrees releases it, and the 1-hour request, made again at
  the following run, holds it again. The state reads `terms-changed` at the end of every other run,
  and collecting of 30-minute candles goes on. It needs 1-hour candles stored with the 1-hour mark
  missing, which only a failed mark write produces (`unmark` clears the 30-minute mark only), and it
  costs requests and a message, never mixed terms.
- **A symbol the provider answers without the three US session windows reads "Up to date" with no
  candle and is never reported.** Measured: `BTC-USD`, `VOD.L`, `EURUSD=X`, `005930.KS` and `VTSAX`
  answer 200 with rows and a flat or missing `tradingPeriods`, so no candle can be placed; every
  fetch is `stored` with nothing written, the backfills are marked (the first takes one of a run's
  two places) and the state is `ok`. Fix: a ticker with no 30-minute candle after a run served it is
  `no-candles`, whatever the outcome (one condition in `barState`).
- **A run that was taken over and resumes finishes its current ticker** (its 1-hour request and its
  mark) before it stops; the token is checked before each ticker and before the notice only.
- **A failing run list drops a strategy's tickers from a run quietly** (`liveTickers` logs and counts the
  list as empty), and the status route then reads their tickers as `not-collected` for that request.
- **A ticker whose runs fail all day reads "Up to date" until the next trading day**: the state is the
  newest candle's day against the last finished trading day.
- **`store`'s deadlock retry (five attempts) has no test.**
- **The table on the Settings page does not reload by itself**: it is read when the page opens and
  after a save, and a saved ticker appears after its first run.
- **Measured about the provider's answers:** a regular session can hold rows with null prices
  (left out); past days can have holes (a missing candle is filled in by a later run only while the
  provider serves it); a few after-market candles carry volume above 0 (stored as given); the live
  row stamped with the current second can linger after the session has ended (it is not on the grid, so
  it is left out); a `5d` answer asked before 04:00 holds no row of today.
- **Nothing was looked at in a browser** (the Settings field and the table), and **the job was not run
  against the real provider for a full day** (see the deploy notes).

## Deferred follow-ups

Code:

- An owner's action that ends a hold (discard the ticker's candles and start again, from the Settings
  table; adjusting them by the observed factor or entering the split are the other ways to say that
  the provider's new prices are right), instead of a daily message; and then reword
  `bars-terms-changed` (true only while a `60d` answer overlaps) and write "보고하면" for "알리면"
  in its Korean, the Telegram catalog's word for "reports".
- When a hold is made, log the candle that differed (its start, the stored close, the fetched
  close): without it a split (every candle off by one factor) cannot be told from one corrected
  candle.
- A marked ticker with no candle at all is `no-candles` whatever its outcome, so that a symbol with
  no session windows is reported.
- A "recovered" message when a held ticker is released; the Settings table reloading by itself; "last
  run failed" as a state; `liveTickers` reporting a failed list; the provider's symbol spellings (a
  symbol with a class suffix).
- Nothing reads the candles yet: the 04:30 job and the take-profit rule are the design of the next
  change (`docs/superpowers/specs/2026-12-01-ib-candles-in-use-design.md`). Note for it: its "a past day
  that moves" step needs to know that a run inserted a past day's candle, which `store` and
  `collectBars` do not report today. Also: after an outage of about five trading days or more, every
  ticker's `5d` answer is a `gap` until its `60d` from 08:03, so the 04:00 candle is not stored at
  04:30 that morning and the 1-minute request is the reference price.
- `nyDateTime` (`apps/web/src/format.ts`) reads a string with no zone (no `Z`, no offset) in the
  browser's zone; the status route always answers an instant with `Z`.

Tests:

- The limit-pin test in `packages/market-data/test/timeout.test.ts` leaves 15-second timers behind (the
  test run ends before they fire).
- The fake candle store (`apps/server/test/price-bar-fakes.ts`) keeps whole candles, `endAt` included;
  the real table has no such column.
- A test name in `apps/server/test/db-price-bars-split.test.ts` says more than the test checks.
- The test of the busy log line waits on a real timer.
- The Korean catalog test of the notice (`packages/telegram/test/i18n-price-bars.test.ts`) pins that a
  ticker is present in the text only, not the wording.
- The smoke covers guards 1 and 4 and the split adjustment through the real recorder; guards 2 and 3
  are covered by `price-bars-guards.test.ts` and the DB suites only. Its fake provider is a model of
  the answers (recorded-shape JSON built in the step), not a recording.
- The smoke never sends the `bars-behind` line (`k.notice('behind', …)` is unused); it is covered by
  `price-bars-notice.test.ts`.

Documents:

- The task bodies of the plan are as first written; its head and Global Constraints are current.

## For the controller to post

- **#132:** every request to the price provider (`fetchDailyBarsAndSplits`, `fetchLastClose` and
  `fetchPreMarketPrice` in `yahoo.ts`, `fetchIntradayBars` in `intraday.ts`) now has a 15-second limit,
  the reading of the body included (`provider.ts`, `request` and `readJson`). In the three fetches that
  throw, a request that runs out, one that stalls after its headers and a 200 body that is not JSON are
  `MarketDataError('http')`; `fetchPreMarketPrice` answers null on any failure, as it always did.
  Done in `feat/intraday-candles`.
- **#141:** the timeout part is done (the pre-market price of the 04:30 job falls back to the last close
  after 15 seconds, like any failed request). The live check that pre-market data is served at 04:31
  was scheduled separately and its result is not part of this branch.
