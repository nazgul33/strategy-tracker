# Intraday candles — deploy notes, where the build departs from the design, known limits and deferred follow-ups

Date: 2026-12-01
Branch: `feat/intraday-candles` (stacked on `feat/ib-vision-review` at `6b238d2`, which holds migration `0026`)
Spec: `docs/superpowers/specs/2026-12-01-intraday-candles-design.md`
Plan: `docs/superpowers/plans/2026-12-01-intraday-candles.md` (the readers of the candles are the design of the next change, `docs/superpowers/specs/2026-12-01-ib-candles-in-use-design.md`)

This file was corrected after the whole-branch review (the persisted hold, the `gap` outcome, the six states, the take-over of a stuck run: see "Where the build departs from the design", 11 to 14) and again for the candle-holds change (`docs/superpowers/specs/2026-12-01-candle-holds-design.md`, plan `docs/superpowers/plans/2026-12-01-candle-holds.md`: a hold that ends by itself, what it remembers, the reasons in the table, "Start again"; see 15 to 24 and the first known limit); and again after the review of the whole addition (spec section "Amendments after the review of the whole addition": the scoped majority, `held_through`, no judgement by a `5d` answer, `restarted_on`, the no-rows answer; see 27 to 32); the sentences those changes made false are rewritten, not appended to.

**The split calendar change (`docs/superpowers/specs/2026-12-01-split-calendar-design.md`) removed the judgement of a hold by the provider's daily prices** (`judgeByDaily`, `market/price-bar-daily.ts`, `priceBarRepo.lastRegularCloses`), made a hold end only on agreement of the candles of the held days, moved the "Start again" button from the table row to the list "Needs your decision" (the row has no hint any more) and refuses "Start again" while a hold has an explanation. What it changes in this file is marked in place below, each with "[Split calendar: ...]"; the new file `docs/superpowers/followups/2026-12-01-split-calendar-followups.md` has what is new, with the known limits and the list for issue #189. The text of the marked items is left as it was written.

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
  migration `0028_price_bar_holds.sql`; the figures of what was seen, `0029_price_bar_hold_evidence.sql`)
  and a 5-day answer is never appended beside stored candles it cannot be compared with (`gap`).
  The candle-holds change: one corrected candle no longer holds a ticker; a hold ends by itself on an
  answer that overlaps and agrees or, with nothing overlapping, on the provider's daily prices
  (`market/price-bar-daily.ts`, `market/price-bar-terms.ts`) [Split calendar: the daily prices no longer end a hold; see 15]; the status route and the Settings table
  say why a ticker is stopped, behind or has nothing fetched (`why`, `hold`); a stopped ticker can be
  started again (`POST /api/price-bars/:ticker/restart`, the "Start again" button).
- **The once-a-day notice** (`wire/price-bars-notice.ts`, `packages/telegram/src/i18n-price-bars.ts`)
  for a ticker that is behind, whose candles are not being stored (held) or that has no candle at all.
- **The owner's list and the status**: the setting `barTickers` (`domain/bar-tickers.ts`, the
  settings routes), `GET /api/price-bars/status` (`http/routes/price-bars.ts`), and on the Settings
  page the field (a textarea) and the table (`PriceBarsStatus.tsx`, `api.pricebars.ts`, `nyDateTime`)
  with its six states.
- **The operator smoke** has a last step, `scripts/e2e-price-bars.ts` (with `-kit`, `-more` and
  `-end`): a fake provider behind the real collector, repositories, split recorder and
  `broadcastNotice`, with its own clock; 928 assertions in all (878 before the candle-holds change, 856
  before the review fixes, 790 before the branch). Its last file, `-holds`, drives the candle holds
  (see 24). `AGENTS.md` and `README.md` describe the feature ("Price candles").

## Deploy notes

- **Migrations `0027_price_bars.sql`, `0028_price_bar_holds.sql` and `0029_price_bar_hold_evidence.sql`
  are applied at start-up.** The first creates `price_bars` and `price_bar_tickers` and changes nothing
  that exists; the second adds the nullable column `held_at` to `price_bar_tickers`; the third adds
  its three nullable evidence columns (`held_compared`, `held_differed`, `held_factor_ppm`). Take the
  usual database backup before the first start.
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
   ticker until the stored candles and the provider's prices are in the same terms again: an answer
   that overlaps what is stored agrees with it (the provider reported the split and the record
   adjusted the stored candles, or its figures came back), or, with no overlap, the provider's daily
   prices say so (15; only a `60d` or `730d` answer judges, 28); and a sixth outcome, `gap`, is a `5d` answer (not held) with finished
   candles, none of them stored, beside stored candles of that size. The job clears the 30-minute mark
   on `gap` and `terms-changed`, so that the ticker asks `60d` at every run from 08:00 until it stores;
   a held ticker gets no 1-hour request.
12. **The state has six values** (`barState`, in this order): `not-collected`, `terms-changed` (the
   hold), `no-candles` (no 30-minute candle at all and the newest run had any outcome for the ticker; with
   none known, `backfilling`), `behind` (whatever the backfill mark: a ticker whose fetches fail for more than 5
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

After the candle-holds change (`price-bar-daily.ts`, `price-bar-terms.ts`, the status route, the Settings table):

15. [Split calendar: gone. The daily comparison, its three checks and `price-bar-daily.ts` were removed; a hold ends only on agreement (more than half of the compared candles of the held days within 2% of the stored close, and the 1.4 comparison over those days not moved); see `docs/superpowers/followups/2026-12-01-split-calendar-followups.md`.] **The daily comparison has three checks, run in this order, and the third was added during the build.**
   `judgeByDaily` (`market/price-bar-daily.ts`) releases a held ticker whose answer overlaps nothing
   stored only when (a) the closes of the last regular candle of the newest five stored trade dates
   agree with the provider's daily closes of those dates (the newest five on or before the day the hold kept, 27), (c) the daily closes of the request, from the
   oldest of those dates on, are one series (no two consecutive ones differ by a factor of 1.4 or
   more) and (b) the answer's own last regular closes of its earlier days agree with the daily closes
   of those days. The design had (a) and (b). They tie the stored candles to the daily closes of old
   days and the answer to those of recent days, and say nothing of the days between: with the
   intraday prices adjusted and the daily prices not yet adjusted for a split the provider does not
   report, both would pass and a `60d` answer would be stored beside the old terms. (c) closes that
   gap. Its cost: a real one-day move of 40% or more inside a hold keeps the ticker held too, and
   "Start again" is the way out. A recorded split leaves no such step, because the provider's daily
   closes are adjusted for it.
16. [Split calendar: still true, now for the candles alone: when nothing of the held days is compared the hold is kept, at any range, and no daily price is read.] **Nothing compared is no evidence.** A held ticker whose answer has no regular candle of an earlier
   day that has a daily bar (check (b) compares nothing), or none of whose stored dates has a daily
   close (check (a)), stays held (`terms-changed`) and waits for an answer that has one, usually the
   next run or the next day; the same holds for an overlap in which every stored close is 0
   (`compareTerms` does not compare a stored close of 0 or less, and `compared === 0` goes to the
   daily prices). A held ticker with no stored candle of either size is the one exception: it is
   released at once, because there is nothing to mix with.
17. **A revised candle of an earlier day is logged and not overwritten.** When some candles of the
   overlap differ by 1.4 or more and not more than half of the ones up to the newest that differs (27), one line (`[price-bars] revised candles, stored
   as they are:` with the counts, the factor and the first candle) names them and the stored candles
   stay as they were; an earlier day is insert-only, so the stored candle stays the provider's old
   figure for good. A hold made on one of one compared candle (an answer whose only overlap is one
   candle) is the design's "one of one" and is ended by the `60d` answer that compares many.
18. **The figures of a hold are those of the newest answer that held it; `since` is the first hold's.**
   Every `terms-changed` made from an overlap replaces `held_compared`, `held_differed` and
   `held_factor_ppm` (`tickers.hold` with evidence) and keeps `held_at` (`coalesce`). A hold kept by the
   daily prices (a `hold kept, ...` line, no figures) leaves them as they were. `since` is the
   database's clock (`now()`), not the app's, and the table shows its New York date in `YYYY-MM-DD`.
   `tickers.hold` without evidence is not called by the code.
19. **`why` is the newest run's outcome, in memory.** It is null after a restart of the server until a run
   has served the ticker, and for a state that is not `behind` or `no-candles` (a held ticker has `hold`
   instead). A ticker that is not held and whose `5d` answer is a `gap` (it cannot be stored until the `60d` of
   08:00) reads `behind` with the reason "catching up" and is named in that day's message. A held
   ticker's `5d` answer is never a `gap`: it is `terms-changed` (28), so the row reads `terms-changed`
   until the `60d` ends the hold.
20. **The check of a wide answer that overlaps nothing stored, for a ticker that is not held, against the
   daily prices is not built** (the design's non-goal): a `60d` or `730d` answer with no overlap is stored
   with only the splits the provider reports for the gap to go by (see the known limits).
21. [Split calendar: changed. No answer is judged by daily prices any more; a held ticker's answer of any size and range that compares nothing of the held days keeps the hold, and one that overlaps candles of the held days and agrees releases it.] **A held ticker's 1-hour answer that overlaps nothing never releases it**: `judgeByDaily` judges the
   30-minute size only (`price-bar-daily.ts:56`, which now logs `hold kept`), so a 1-hour answer with no
   overlap stays `terms-changed`. A 1-hour answer that overlaps the stored candles of the held days and
   agrees releases the hold, whatever the size (`price-bars.ts:111-130`).
22. [Split calendar: `price-bars-hold-daily.test.ts` was removed with the daily judgement; the restart sequences are tested in `price-bars-hold-restart.test.ts` and `price-bars-hold-sequence.test.ts`.] **"Start again" and a run that is in the middle of that ticker.** `restart` takes the split rows and
   the ticker's row with a lock and deletes in one transaction. A collector call that read `held` before
   it answers `terms-changed` with nothing stored and does not hold the ticker again (no stored candle is
   left to compare); a hold written anyway, by a call between its comparison and its `hold`, is released
   by the next call (a held ticker with no candle of either size). Both are covered by
   `price-bars-hold-daily.test.ts`; the smoke does not provoke them.
23. **The Telegram line `bars-terms-changed` is reworded** (done: "Collecting goes on by itself once the
   provider reports the split. If it never does, use "Start again" on the Settings page."; the Korean
   says 보고).
24. [Split calendar: the fake provider has 130 trading days from 2027-01-19 now, for the split calendar story that follows the holds step.] **The smoke's fake provider grew for the holds step** (`scripts/e2e-price-bars-kit.ts`, 207 lines):
   80 trading days from 2027-01-19 instead of 20 (so that a clock can move to 2027-05-03, the 73rd day,
   where no `60d` answer holds a stored day of CNDC), a `60d` answer that is the last 60 of them,
   New York's own offset (EST until 2027-03-13, EDT from 2027-03-14), and `announced` splits (the
   provider reports a split with no effect on its prices, as when every price already answers in the new
   terms). The earlier steps run on the same days as before. The step closes the run of CNDA and narrows
   the owner's list to CNDC before the clock moves.
25. **`collectBars` has seven outcomes, not six**: `no-data` (the provider says it does not know the
   symbol, `MarketDataError('no-data')` of the intraday request, `price-bars.ts:79-83`) is its own
   outcome; the job counts it with `failed` (`pipeline/price-bars.ts:182`) and `barWhy` reads it as
   `unknown-symbol`. With `gap` (11) as the sixth, `no-data` makes the seventh.
26. **Not built, and not goals of the candle-holds change**: knowing why a ticker does not trade (a
   halt, an SEC suspension, a delisting: the provider does not say, and the table says only that the
   provider answers and has nothing new); overwriting a stored candle of an earlier day with the
   provider's corrected figures (earlier days stay insert-only); candles of markets outside the US
   (GitHub issue #182).

After the review of the whole addition (the amendments of the candle-holds design):

27. [Split calendar: the part about `judgeByDaily` reading the newest five stored dates is gone with it.] **The majority is counted up to the newest candle that differs, and a hold remembers that day.** The
   design counted every compared candle. A change of terms moves every candle before one day and the
   candles from that day on agree trivially, so a real change could pass as "revisions" (exactly half of
   a `5d` overlap) and a hold could be released by the candles stored since the change. `compareTerms`
   now takes the day of each entry and answers `through`, the day of the newest one that differs; when
   something differs `compared` counts only the entries on or before it. A hold writes the day
   (`price_bar_tickers.held_through`, migration `0030`; a later hold keeps the later day, `release` and
   `restart` clear it), and a held ticker is judged by the candles dated on or before it: an overlapping
   answer releases it only when candles of those days are compared and not more than half of them
   differ, and `judgeByDaily` reads the newest five stored dates on or before it. A hold from before
   `0030` has no day and is judged on every candle, as before. The figures a hold keeps (`held_compared`)
   count the same scope: 300, not 315, for the smoke's CNDC.
28. [Split calendar: a `60d` or `730d` answer that compares nothing of the held days keeps the hold too (no daily comparison follows); a held ticker's `5d` still asks no daily price, and guard 3's daily request, for its splits only, is still made for its `60d` and `730d` calls.] **A `5d` answer never ends a hold it cannot compare, and a held ticker's `5d` asks no daily price.**
   When no candle of the held days is in the answer, the `5d` answer is `terms-changed` with a `hold
   kept` line; only a `60d` or `730d` answer goes on to the daily comparison, which judges and stores
   in one call. Before, the 04:33 `5d` released the hold through the daily prices and answered `gap`, and
   the `60d` hours later was stored with no comparison of its own; and a `5d` that overlapped only
   candles dated after the change released the hold and stored its candles, which the `60d` hours later
   held again, every day (the review's sequence (b)). Guard 3's daily request is skipped for a held
   ticker's `5d` (its answer is never stored and overlaps nothing when the guard fires); the `60d` call
   asks it, from the oldest of the five dates, and records the split the answer lists.
29. **"Start again" keeps its day, and a split dated on or before it adjusts none of the ticker's
   candles** (`restarted_on`, `priceBarRepo.restart(ticker, today)`, `adjustBarsBefore`). The candles
   fetched after the restart are in the provider's terms of that moment, which already had the split in
   them; recording the split later halved them a second time and no check saw it (the ticker was not
   held). The skip is inside the split recorder's transaction, after the split row and the ticker's row
   and before any candle, and logs one line; the split row, the refreshed daily prices and the
   announcement are as always. A split dated after the restart adjusts as always.
30. **A symbol the provider knows but has no candle for is not an unknown symbol.** `fetchIntradayBars`
   answers `{ bars: [], splits }` for a 200 whose result has no `timestamp` (measured: FRCB, SBNY,
   GTII; fixture `intraday-30m-no-rows`) and keeps `no-data` for a 404, a `chart.error` and a 200 with
   no result; the collector stores it as `stored` with nothing written, so the table reads `no-candles`
   or `behind` with "nothing new" / "nothing usable" and not "does not know this symbol".
31. **"Start again" on a row that is no longer stopped** (409 `not-held`) says so in the dialog, offers
   only Close and reads the table again; the dialog's body says what happens when the provider reports
   the split later (`settings.bars.restartGone`, `settings.bars.restartBody`).
32. [Split calendar: the smoke has 1066 assertions now; the two silent returns of `judgeByDaily` and `DailyVerdict` are gone with it.] **Housekeeping of this change:** the two silent returns of `judgeByDaily` log `hold kept`; the
   `newestTradeDate30m !== null` part of `barState` is gone; `DailyVerdict` is no longer exported; the
   sequences of the review are tests through the real job on the fakes (`price-bars-hold-sequence`,
   `price-bars-hold-restart`, `price-bars-seq-fixture.ts`); `price-bars-hold-through` pins the day a hold
   keeps; the smoke has 939 assertions (928 before): CNDC's step follows 28, CNDE's has the restart story
   of 29.

## Known limits

From the design:

- **A provider that changed its prices and never reports the split keeps the ticker held until the
  owner presses "Start again".** [Changed by G11c: the hold's line is 1.1 and counts a majority up to a day with three candles at least; a hold whose days left every answer ends when a recorded split adjusted them (196.15); a provider that never reports stays a known limit; see [the G11c followups](2026-12-10-collector-guards-followups.md).] [Split calendar: the daily prices no longer end a hold, so only agreement of the candles of the held days does; a hold nothing explains is an item of the list "Needs your decision" on the Settings page, where "Start again" is; the button is no longer on the table row.] A ticker is held when more than half of the candles that can be compared
  with the stored ones, counted up to the newest one that differs, come back 1.4 times or more away (one
  corrected candle no longer holds it: 17; the candles after the change are no evidence: 27). A hold ends
  by itself, whatever its age, only on evidence about the days it kept: an answer that overlaps the stored
  candles of those days agrees with them, or, when none overlaps, a `60d` or `730d` answer whose provider
  daily prices agree with the stored candles up to that day and with the answer and run on without a
  step of 1.4 or more (15, 28). What remains: the provider adjusted its prices and never reports the
  split (the daily closes keep disagreeing, every `5d` run logs `hold kept`, and so does the `60d`
  once nothing of the held days overlaps it, while it logs `terms changed, ticker held` as long as
  they overlap; the message goes out every trading day, nothing is stored and every 30-minute candle
  from the day of the hold on is lost as it leaves the provider's window); a real one-day move of 40%
  or more inside a hold; and a hold on which
  the figures cannot be judged (16). The way out of all of them is the button on the Settings table,
  which deletes the ticker's candles of both sizes and fetches again what the provider still serves
  (about 60 trading days of 30-minute candles and about three years of 1-hour candles; older 30-minute
  candles are lost). The hold outlives collecting: a held ticker whose run closed reads `not-collected`
  and is held again when it is collected again. The message's "Collecting goes on by itself once the
  provider reports the split" is true whatever the age of the hold. Entering a split by hand restarts
  nothing.
- **The reverse lag keeps the ticker held until the provider's prices follow.** [Split calendar: while a provider's split is recorded one to five trading days after the day the hold kept and its factor fits, the hold is explained ("waiting for the provider's candles to follow a recorded split", through the tenth trading day after the split's day) and "Start again" is refused; after that it is a decision.] When the split is
  recorded first (the provider reports it, or the 04:33 `5d` lists it) and the provider's intraday
  prices are adjusted only days later, the comparison sees the adjusted stored candles against
  unadjusted answers and holds the ticker, with nothing stored meanwhile, until the provider's prices
  follow; candles of that time are lost as they leave its window.
- **[Split calendar: gone with the daily comparison.] Check (c) of the daily comparison can miss a 3-for-2 step**: when the split day itself moved about
  7% the right way and the daily prices are unadjusted while the intraday ones are adjusted, the
  step in the daily closes is under 1.4 and the three checks pass.
- **A skipped adjustment that should have been applied is caught by the next comparison only while
  an answer still contains a candle dated before the split's day**: when a ticker was started again
  and the refetched candles did not include the split the provider reports later, the record leaves
  them as they are (29); an answer that overlaps them then differs and the ticker is held again
  ("Start again" is the way out again). A `5d` answer holds such a candle for about four trading
  days, and no `60d` is asked for a ticker that is up to date, so later than that nothing compares
  them and they stay in the provider's earlier terms.
- **[Split calendar: closed while the hold is explained: the route refuses (409 `explained`), the row has no button and no hint. What remains: an explanation lasts ten trading days after the split's day; a "Start again" after that, or when no explanation fits, still stores the provider's unadjusted candles beside the recorded split, and when the provider's candles follow later than about five trading days after it nothing compares them. See the new file.] "Start again" during a reverse lag stores candles in two sets of terms.** When a split is
  already recorded and the provider's intraday prices are not yet adjusted for it, the ticker is
  held; if the owner presses "Start again" then, the refetched candles of the days before the split
  are unadjusted beside the recorded split. When the provider's prices follow while a `5d` answer
  still holds a day before the split (about four trading days), the comparison holds the ticker
  again; later than that, nothing compares them and the row reads "Up to date" (run on the fakes by
  the reviewer: 741 30-minute and 1,064 1-hour candles left unadjusted). Without the press the
  reverse lag ends by itself: held, then released by the `60d` once the provider's prices follow.
  The row invites the press: it shows the button, and its hint reads the factor the wrong way round
  ("Looks like a 1-for-2 reverse split" for a recorded 2-for-1). Until this is closed: do not press
  "Start again" for a stop that began right after a split of that ticker was announced; wait.
- **A corrected candle dated after a real, unreported change widens the count.** [Changed by G11c: built (189.2): a day carries a change of terms by a majority of the candles up to it, at least three of them, so a later revision no longer outvotes it; see [the G11c followups](2026-12-10-collector-guards-followups.md).] [Split calendar: the release part is closed (a hold ends only on agreement of the candles dated on or before the day it kept, and nothing compared keeps it), the first detection passing as "revised candles" remains.] The majority is
  counted up to the newest candle that differs, and a hold keeps the later day. A candle corrected
  by 1.4 or more among the candles stored since the change moves both past the change: a first
  detection can pass as "revised candles", and a held ticker is released when the days before the
  change leave the `60d` window (about 58 trading days). It needs both anomalies at once.
- **[Changed by G11c: built (189.9): fewer than three differing candles carry nothing, so a lone corrected candle is a revision and holds nothing; see [the G11c followups](2026-12-10-collector-guards-followups.md).] A corrected candle that is the only compared candle of the oldest compared day holds the ticker
  for that day:** the `5d` holds it, the `60d` from 08:00 releases and stores, the next `5d` holds it
  again, until the day leaves the `5d` window (reasoned, not run).
- **[Split calendar: gone with the daily prices; a hold whose answer compares nothing of the held days stays until "Start again" whatever the cause.] A hold whose stored candles on or before its kept day have no regular-session candle cannot be
  judged by the daily prices** and stays until "Start again".
- **A hold from before migration `0030` has no kept day and is judged on every candle**, so the
  daily release-and-hold of a ticker with candles stored since the change remains for such a row;
  none exists in production, because nothing of this was deployed before `0030`.
- **After a gap of more than five trading days a ticker stores nothing until its `60d` gets a
  place**: its `5d` is a `gap`, so nothing is stored before 08:00, and from 08:00 two tickers a run
  are healed. Nothing inside the provider's window is lost by the wait, except that a restart late
  in the evening leaves the tickers still waiting without that evening's 19:00 and 19:30 candles.
- **A run that never finished is taken over at the next run or the one after**, depending on
  milliseconds: the crons are exactly 30 minutes apart and the test is "more than 30 minutes".
- The provider serves almost no volume outside the regular session (see the measured facts below).
- [Changed by G11b: closed with a note and a measuring query, no code; see [the G11b followups](2026-12-10-candle-health-followups.md).] In winter the provider cuts a past day at 00:00 UTC, which is 19:00 New York. Measured at 01:30 New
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
- **Guard 4 cannot see an unreported change of terms when no stored past candle overlaps the answer of a
  ticker that is not held**: a `5d` answer is then a `gap`, but a `60d` or `730d` answer with no
  overlap (a ticker back after more than 60 trading days, a first backfill) is stored, with only the
  splits the provider reports for the gap (guard 3) to go by (20). A held ticker is judged by the
  provider's daily prices instead (15). [Split calendar: no longer; a held ticker's answer is judged by its candles alone, and one that compares nothing of the held days keeps the hold.]
- **A first backfill made after the provider adjusted its prices and before it reports the event stores
  candles that the later record adjusts a second time** (suspected, not provoked; `restarted_on` covers
  only the candles of a "Start again", not a first backfill). What detects it now is the comparison: an
  answer that still holds candles from before the split day differs from the twice-adjusted stored
  ones and holds the 30-minute size of the ticker (the 1-hour candles, which no later answer compares,
  stay wrong); when the split is recorded more than five trading days after the backfill, no `5d`
  answer holds such a candle and nothing compares them until a `60d` does.
- **[Changed by G11c: the line is now 1.1, the collector's own (189.3, 196.9, the 1.4 line); a split under 1.1 that is neither listed nor reported remains a known limit; see [the G11c followups](2026-12-10-collector-guards-followups.md).] [Split calendar: closed for a split the calendar lists (the collector looks for its factor, down to 3% from 1); it remains for one that is not listed.] A split of a factor under 1.4 that the provider never reports passes every guard** (a 5-for-4, for
  one): the line of guard 4 is 1.4 either way, and its candles stay in mixed terms.
- **[Changed by G11b: the wording is neutral now (191.5: "Nothing fetched yet", the Settings page shows why); the request on every run is won't fix (191.6); see [the G11b followups](2026-12-10-candle-health-followups.md).] A ticker the provider has no data for is requested on every run** (`no-data` is its own outcome, counted
  under `failed` in the job's counts; no mark is written, so a backfill of it is tried again at every run after 08:00; it does not use the budget).
  It is reported: with no candle at all it is `no-candles`, its row says why ("The provider does not
  know this symbol.", from the `no-data` outcome) and it is named in the daily message (the line is
  worded for a typo; a first fetch held by a pending split reads the same). A valid new ticker on a
  day the provider refuses reads the same ("Nothing fetched: check the symbol"), and so does a first
  fetch with a pending split: the statement is true, the advice is beside the point.
- **A suspended ticker is retried with `60d` once every 5 days** (see 5 above).
- **The regular-session high of the 30-minute candles can be a cent or two below the daily bar's
  high.** This is a measurement, not a property of the code: it is recorded in
  `docs/superpowers/specs/2026-12-01-ib-candles-in-use-design.md` ("measured below the daily bar's
  high on many days, usually by a cent or two"), where the reader of the candles has to allow for it.
- **[Changed by G11c: `store` asks for REPEATABLE READ itself and a test fails without it; see [the G11c followups](2026-12-10-collector-guards-followups.md).] The guard in `store` relies on REPEATABLE READ** (see 2 above); a change of the isolation level of
  the app's connection pool would silently remove it.
- **[Changed by G11b: the outcome is stored per ticker (migration 0043, 191.3), so the reason survives a restart; see [the G11b followups](2026-12-10-candle-health-followups.md).] `no-candles` and `why` follow the newest run's outcome in memory**: after a restart a ticker with no
  candle reads `backfilling` until a run has seen it, and no ticker has a reason. `terms-changed` and
  `not-collected` do not (the hold is in the database, the list is read at each request).
- **A held ticker flaps when its 1-hour request is the one whose terms changed**: the hold is the
  ticker's, the next 30-minute answer that agrees releases it, and the 1-hour request, made again at
  the following run, holds it again. The state reads `terms-changed` at the end of every other run,
  and collecting of 30-minute candles goes on. It needs 1-hour candles stored with the 1-hour mark
  missing, which only a failed mark write produces (`unmark` clears the 30-minute mark only), and it
  costs requests and a message, never mixed terms.
- **[Changed by G11b: the label and the daily line are neutral (191.5); see [the G11b followups](2026-12-10-candle-health-followups.md).] A symbol the provider answers without the three US session windows reads "Nothing fetched" with
  the reason "The provider answers but has no candles the app can store. Markets outside the US are not
  supported yet."** Measured: `BTC-USD`, `VOD.L`, `EURUSD=X`, `005930.KS` and `VTSAX` answer 200 with
  rows and a flat or missing `tradingPeriods`, so no candle can be placed; every fetch is `stored`
  with nothing written and the backfills are marked (the first takes one of a run's two places). Since
  the candle-holds change a ticker with no 30-minute candle after a run served it is `no-candles`
  whatever the outcome, so it is reported in the daily message (worded for a typo) and its row says
  why. Support for other markets (the Korean market first) is GitHub issue #182, not built.
- **A run that was taken over and resumes finishes its current ticker** (its 1-hour request and its
  mark) before it stops; the token is checked before each ticker and before the notice only.
- **[Changed by G11b: a failing run list keeps the stored run tickers and each caller logs under its own label (191.2, #236); see [the G11b followups](2026-12-10-candle-health-followups.md).] A failing run list drops a strategy's tickers from a run quietly** (`liveTickers` logs and counts the
  list as empty), and the status route then reads their tickers as `not-collected` for that request.
- **[Changed by G11b: a ticker whose fetches fail four runs in a row reads `failing` and is named in the daily message (191.1); see [the G11b followups](2026-12-10-candle-health-followups.md).] A ticker whose runs fail all day reads "Up to date" until the next trading day**: the state is the
  newest candle's day against the last finished trading day.
- **[Changed by G11c: `retryDeadlocks` is tested; see [the G11c followups](2026-12-10-collector-guards-followups.md).] `store`'s deadlock retry (five attempts) has no test.**
- **[Changed by G11b: the Settings lists reload when the page regains focus, at most once per 30 seconds; see [the G11b followups](2026-12-10-candle-health-followups.md).] The table on the Settings page does not reload by itself**: it is read when the page opens, after
  a save and after a "Start again" is made, and a saved ticker appears after its first run.
- **Measured about the provider's answers:** a regular session can hold rows with null prices
  (left out); past days can have holes (a missing candle is filled in by a later run only while the
  provider serves it); a few after-market candles carry volume above 0 (stored as given); the live
  row stamped with the current second can linger after the session has ended (it is not on the grid, so
  it is left out); a `5d` answer asked before 04:00 holds no row of today.
- **Nothing was looked at in a browser** (the Settings field and the table), and **the job was not run
  against the real provider for a full day** (see the deploy notes).

## Deferred follow-ups

Code:

- [Split calendar: done for a hold that is explained (the route refuses, the row has no button and no hint); the rest is in the new file.] "Start again" while a provider's split of the ticker is recorded on or after the hold's kept day:
  warn in the dialog or refuse in the route (wording such as "A split of {ticker} dated {day} is
  recorded. The provider's candles may not be adjusted for it yet; the stop ends by itself when they
  are."), and do not show the split hint on such a row.
- One `60d` comparison some days after a "Start again" (or after any recorded split: clear the
  ticker's 30-minute backfill mark at the record), which closes the window of the reverse-lag limit
  above.
- [Changed by G11b: the "recovered" message (`bars-released`), the reload on focus, `failing`, and `tickerList` reporting a failed run list are built; the symbol spellings stay; see [the G11b followups](2026-12-10-candle-health-followups.md).] A "recovered" message when a held ticker is released; the Settings table reloading by itself; "last
  run failed" as a state; `liveTickers` reporting a failed list; the provider's symbol spellings (a
  symbol with a class suffix).
- Nothing reads the candles yet: the 04:30 job and the take-profit rule are the design of the next
  change (`docs/superpowers/specs/2026-12-01-ib-candles-in-use-design.md`). Note for it: its "a past day
  that moves" step needs to know that a run inserted a past day's candle, which `store` and
  `collectBars` do not report today. Also: after an outage of about five trading days or more, every
  ticker's `5d` answer is a `gap` until its `60d` from 08:03, so the 04:00 candle is not stored at
  04:30 that morning and the 1-minute request is the reference price.
- [Changed by G11b: `nyDateTime` reads a zone-less string as UTC (191.7); see [the G11b followups](2026-12-10-candle-health-followups.md).] `nyDateTime` (`apps/web/src/format.ts`) reads a string with no zone (no `Z`, no offset) in the
  browser's zone; the status route always answers an instant with `Z`.

- A check of a wide answer that overlaps nothing stored, for a ticker that is not held, against the daily
  prices (20); clearing a ticker's backfill mark at every recorded split, so that a `60d` comparison
  follows it; the smoke kit's 207 lines (it grew for the holds step).

Tests:

- The smoke does not provoke "Start again" in the middle of a run. [Split calendar: the daily comparison's third check, with its unit tests `price-bars-hold-series.test.ts` and `price-bars-hold-daily.test.ts`, is gone with the judgement by daily prices. Not gone: guard 3 still makes the daily request for a held ticker's `60d` or `730d` call, which can fail (`failed`) or report a split that is pending (`split-pending`); the smoke still does not provoke either.] Its hold figures use the database's `now()` for `since`, which it only checks to be a date.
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
