# Infinite Buying simulator, and the cycle view it shares with a real run — Design

Date: 2026-12-02
Status: approved by the owner on 2026-12-02
Size: a project, built in three stages (one plan each, each mergeable on its own)
Depends on: `2026-12-01-intraday-candles-design.md` (the collector, `price_bars`),
`2026-12-01-ib-candles-in-use-design.md` (the take-profit judged by candles, the place of a fill),
`2026-11-29-ib-assumed-fills-design.md` (assumed fills, "Filled as assumed")

## Intent and why

The owner wants to see what the Infinite Buying method, exactly as the app runs it, would have
done on a ticker over the recent past: cycle by cycle, and inside a cycle day by day, with the same
explanation a real run gives each morning. The simulator has been "the next round" since the IB
core design; the candles and the take-profit rule it needs are built now.

Two things come with it:

- A sim needs candles of a ticker that may not be collected. The sim collects them, and the app
  gets its first rule for removing candles nobody uses.
- The result is shown as cycles that open into days. The owner wants a real run shown the same
  way, so the run page moves to the same view.

## The owner's decisions

1. A ticker that is not collected is collected first; a popup shows the progress in a simple way,
   then the sim runs.
2. That ticker joins the collected tickers. A ticker that no sim and no strategy run has used for
   60 days has its candles removed, and the owner is told before.
3. The removal rule covers tickers a sim brought in and tickers of ended runs. A ticker the owner
   typed on the Settings list stays until the owner takes it off.
4. A ticker counts as in use while any IB run on it, closed ones included, still has days to
   settle or waiting screenshot rows (those are judged from the candles on every read).
5. A sim reaches back at most 730 days.
6. Every day is explained the same way as in a real run.
7. The result is shown at cycle level; a cycle opens to its days.
8. A real run gets the same view. The differences: a real run shows the newest cycle first with
   the running cycle already open; a sim shows the oldest cycle first.
9. The sim is built as an owner who presses "Filled as assumed" every day, by itself, on the real
   run's own functions (approach 1 below).
10. The mockup of 2026-12-02 (sim result, run page, popup; kept beside this document as
    `2026-12-02-ib-sim-mockup.html`, sample numbers) is accepted, with these three points in it: days inside a cycle are oldest first in a sim and newest first in a real run; on the run
    page the cycle view replaces the "Cycles" and "Daily log" tabs and a day shows what was sent
    together with what filled; the columns and the top figures as drawn (listed below).
11. Build order: candles for sims, then the sim, then the run page.
12. The popup has the mockup's four lines, each a request of its own, so that "Daily prices" and
    "Running the simulation" fail and are retried apart.
13. (2026-12-02, after stage 1 was merged) A sim ticker is named neither on the "behind" nor on the
    "no candles" line of the daily candle message, and the removal message is one message a check
    listing the tickers (both built). A 30-minute collect that leaves the ticker with no candle at
    all stops the popup with a reason of its own: the route answers 404 `no-candles` and marks
    nothing (built in stage 2, first task). A ticker that has candles but lacks some days is not
    stopped: those days are judged on daily prices, as a real run with no candle for a day is.

Everything else in this document is the writer's call and is marked "(call)" where it decides
something the owner would notice.

## Goals

1. `#/ib/sim` runs a sim for a ticker, a date range inside the last 730 days and the settings of
   an IB run, and lists the stored sims.
2. A sim day is computed by the functions a real run uses, with every day settled as "Filled as
   assumed", and is stored in the shape of a real daily-log row plus what filled.
3. `#/ib/sim/<id>` shows the top figures, the cycles oldest first, and per cycle its days; a day
   opens to its state, its orders with what happened to each, and its explanation.
4. A sim on a ticker with no usable candles collects them first, step by step, in a popup.
5. Candles of a ticker nobody has used for 60 days are removed, with a message 7 days before.
6. An IB run page shows its cycles and days in the same view, from what the run already stores.

## Non-goals

- A sim older than 730 days, or one on daily prices alone for a longer history.
- Sims for mean reversion (it has its own) and Value Rebalancing.
- Comparing sims side by side, sweeping a setting over a range, charts.
- Simulating what the owner does during a day: no typed fills, no resends, no pauses, no partial
  fills. Every order is filled or not by the rule of assumed fills.
- Simulating stock splits as events. A sim runs on the stored prices, which are split-adjusted.
- Drafts. A sim is stored when it has run; it can be deleted and run again with changed settings.
- Changing "Save to log" or the provisional plan of a real run (a separate issue is filed for a
  "try fetching the current price" button).
- A cap on the number of sim tickers, and a button to stop collecting one by hand (call: a single
  owner, a sim ticker costs 34 small requests a trading day, and the 60-day rule trims the list).

## Anti-goals

- A sim that follows other rules than a real run: a second copy of the order rules, the fill
  rules, the take-profit judgement or the next cycle's pool.
- A stored sim whose figures change later (because candles were removed, a split was recorded or
  the engine changed).
- Candles removed while something still reads them, or candles of the owner's own list removed.
- A popup that can hang with no way out, or a sim started on half-collected candles.
- A sim that writes into a real run's tables, takes a run lock or sends a Telegram message.
- The run page's cycle view loading every day's state and explanation at once.

## Approaches

**How a sim day is computed**

1. **An owner who presses "Filled as assumed" every day, on the real run's functions** (chosen;
   the owner's decision). The plan, the judgement of what filled, the next cycle's pool and the
   stored log row are pure functions over one bundle of data (`planView`, `assumption`,
   `nextCycle`, `logRow` in `apps/server/src/domain/ib/`). The sim builds that bundle in memory
   and calls them. The explanation and the day view are then the same code on both pages. Cost:
   the sim depends on the server's data shapes, and needs a small adapter for 1-hour candles.
2. **Its own loop on the bare engine** (`ibReplay`, `ibPlan`, `ibAssumeDay`, `ibJudgeTakeProfit`).
   Lighter, but it re-implements the glue around the engine (which sent row a take-profit belongs
   to, the order of fills inside a day, the wording of what filled), which is where it would drift.
3. **A hidden real run driven with a fake clock**, as the smoke does. The truest, but it writes
   thousands of rows into the real tables, needs the run lock and the senders stubbed, and is slow.

**How candles are collected for a sim**

1. **The popup drives one short request per step** (chosen). No job state on the server and no
   polling. Each step is one or two provider requests (15 seconds each at most) and a store; the
   server's idle limit is 255 seconds. A failed step is retried from that step.
2. **A background job with a progress route.** Survives a closed browser by itself, but adds job
   state, polling and a second thing that runs the collector. Approach 1 survives a closed
   browser too: the ticker is on the collected list before the first fetch, so the scheduled job
   finishes the backfill.
3. **Wait for the scheduled job.** No new code, but it backfills only after 08:00 New York on a
   trading day, two tickers a run: the owner would wait up to days.

**Where the run page's cycle view gets its data**

1. **Built at each request from the log rows, the fills and the assumed days the run already has**
   (chosen). Nothing new is stored, and nothing can disagree with the other tabs.
2. **A stored per-day summary row written by the 04:30 job and the settles.** Faster to list, but
   a second record of a day that every write of a fill would have to keep right.

## How it works

### Stage 1: candles for sims

**A third source.** `price_bar_tickers.source` gains `sim`. The collected list (`tickerList` in
`pipeline/price-bars.ts`) is: the tickers of active and paused runs (`run`), then the owner's list
(`owner`), then the sim tickers (`sim`), each ticker once, the first source winning. A sim ticker
is a row whose `sim_used_on` is less than 60 days before New York's today. Everything that reads
the collected list (the candle job, the status route's `not-collected`, the split calendar's
tracked tickers) follows without a rule of its own. A ticker whose run ended is not collected, as
now.

**Three new columns** on `price_bar_tickers`, all nullable DATE (New York days):

- `sim_used_on`: the day a sim last used the ticker (a collect step or a sim run).
- `used_on`: the day the daily check last found the ticker in use.
- `removal_told_on`: the day the owner was told the candles will be removed.

**In use.** A ticker is in use on a day when one of these holds:

- an active or paused run of any strategy is on it;
- it is on the owner's list (`barTickers`);
- an IB run on it, of any status, has open assumed days or waiting screenshot rows (the
  `pendingCount` and `waitingCount` of the runs list).

**The daily check** (a job of its own, once a day, every day; the time is the builder's, clear of
the candle runs at minutes 3 and 33). For each row of `price_bar_tickers`:

1. In use today: `used_on` = today, `removal_told_on` = null. Done.
2. Otherwise `lastUse` is the later of `used_on` and `sim_used_on`. A row with neither gets
   `used_on` = today (so every ticker stored before this change has 60 days from the first check
   after the deploy) and is done.
3. `lastUse` is 53 days ago or more and `removal_told_on` is null: tell the owner (below), and
   write `removal_told_on` = today only when the broadcast recorded a copy.
4. `removal_told_on` is 7 days ago or more and `lastUse` is 60 days ago or more: remove the
   ticker's candles of both sizes and its `price_bar_tickers` row in one transaction (the split
   rows locked first, in the order `restart` locks), and log one line. No second message (call).

A sim on the ticker (which writes `sim_used_on`) clears `removal_told_on`. Stored daily prices
(`price_history`), recorded splits and calendar entries are not removed. The check never throws; a
ticker that goes wrong is logged and the others go on. When the run lists or the owner's list
cannot be read, nothing is told and nothing is removed that day.

**The message** (kind `price-bars-removal`, through `broadcastNotice`: the allowed chats and the
notices feed; English and Korean): "Price candles for {ticker} will be removed on {date}: no run
or simulation has used them since {lastUse}. To keep them, run a simulation on {ticker} or add it
to the list on the Settings page." `{date}` is the later of `lastUse` + 60 days and today + 7 days.

**The Settings table** names the source of a sim ticker ("Simulation") and, for a row with
`removal_told_on`, shows "Will be removed on {date}" under its state. The status route carries
`source: 'sim'` and `removeOn` (a day or null).

**Collecting on demand.** Two routes next to the status route (`http/routes/price-bars.ts`); the
ticker is upper-cased and must pass the owner list's rule (1 to 10 ASCII letters, digits, `.`,
`-`), else 400.

- `GET /api/price-bars/:ticker/ready` answers `{ bars30m, bars1h, held }`. `bars30m` is `done`
  when the ticker's 30-minute backfill is marked and either its newest 30-minute candle is dated
  the last finished trading day or later, or the mark was written on New York's today (a ticker
  with no trade on the last finished day, a halt or a thin ticker, is ready once it was fetched
  today: the sim judges a day with no candle on daily prices); else `needed`. `bars1h` is `needed`
  when the 1-hour backfill is not marked. `held` is the hold.
- `POST /api/price-bars/:ticker/collect` with `{ size: '30m' | '1h' }` makes the ticker's row when
  it has none, with the source `sim` (a new insert-if-absent: `tickers.ensure` overwrites the
  source, and the job's next run writes the source the collected list gives the ticker, as for
  every row), writes `sim_used_on` = today and clears `removal_told_on`, then runs the collector
  once (`collectBars`: `60d` for `30m`, `730d` for `1h`) and, after `stored`, writes the backfill
  mark with the present time, also over an older mark. It answers 200 `{ ok: true, count }` (the
  ticker's stored candles of that size) for `stored`; 409 `ticker-held` for `terms-changed`; 404
  `unknown-symbol` for `no-data`, removing the row again when this call made it and it has no
  candle; 409 `bars-30m-first` for a `1h` call before the 30-minute backfill is marked; and 502
  `try-again` for any other outcome (`failed`, `split-pending`, `splits-changed`).
  (Decision 13, built in stage 2: a `30m` collect that answers `stored` while the ticker then has no
  30-minute candle at all answers 404 `no-candles` instead, writes no mark, and removes the row
  again when this call made it; a `1h` collect that stores nothing is not refused, as the
  30-minute candles carry the recent days.)

The collector is used as it is: its guards, its hold and its split recording apply, and a split it
records is announced as always. A step is therefore the candle request and, at times, guard 3's
daily request and the split recorder's refresh, each under the 15-second limit. It may run while
the scheduled job serves the same ticker; `store` is safe for that (an earlier day is insert-only,
today's candles are rewritten).

**Beside the morning's order passes** (call). The scheduled job makes no backfill before 08:00 New
York so that the 04:30 job never shares the provider with a large request. The collect route is
one request of the owner's, not a batch, and is not held to 08:00 (the sim would be unusable for
a new ticker for four hours each trading morning). It does wait for a pass of the 04:30 job that
is running (`ibMorningIdle`) before it asks the provider. A pass that starts while a collect
request is under way shares the provider with it; that is accepted.

**Measured before the popup is built** (a task of the stage-1 plan): how long the `730d` step
takes against the real provider, fetch and store apart. If the store is slow enough to come near
the idle limit, the plan says so and the step is split; the design assumes a few seconds.

### Stage 2: the sim

**What a sim takes.** The ticker; `from` and `to`; the settings of an IB run (pool, splits,
accepted volatility range, take-profit % and type, acceptance range, both big numbers, ladder
cover and rows, compounding; the defaults of `defaultIbSettings`); the fee rate (the default cost
of the settings). The form is the fields of the run's create form without the name, plus the two
dates.

**The range.** `from` is not earlier than 730 calendar days before New York's today; `to` is not
later than the last finished trading day; `from` is not after `to`; the range holds at least one
trading day. A refusal is 400 with its field.

**Ready.** `POST /api/ib/sims` answers 409 `bars-not-ready` when `ready` says a step is needed and
409 `ticker-held` when the ticker is held; the web runs the popup first. It writes `sim_used_on` =
today.

**The prices a sim reads**, once, before the loop:

- daily bars through the bar cache (`fetchDailyBars`, as mean reversion's sim does), from 20
  calendar days before `from` (the lead a real run loads for the five closes of reverse mode)
  through `to`;
- the ticker's stored candles of both sizes dated `from` through `to`, with `open`, `high`,
  `close`, session and start (a new read on `priceBarRepo`; `barsOn` answers one size and no open).

No recorded split is applied (`priceSplits` is empty): daily bars and candles are both in the
provider's present terms. Share counts of a day before a split are therefore in today's shares.

**The candles of a day** (call): its 30-minute candles when it has any; else its 1-hour candles
when it has any; else none. The day's row says which (`30m`, `1h` or `none`).

**The reference price and the moment the orders exist** (call, shown to the owner on 2026-12-02):

| Day has | Reference price | Source shown | Orders exist from |
| --- | --- | --- | --- |
| 30-minute candles | close of the 04:00 candle (session `pre`, close above 0), as `referencePrice` reads it | pre-market | 04:30 New York |
| 1-hour candles | open of the 04:00 candle (session `pre`, open above 0) | pre-market, "04:00 open, 1-hour candle" | 04:00 New York |
| no candle, or no 04:00 candle | the last close, with the `ref-fallback` warning | last close | 04:30 New York |

A 1-hour candle cannot give the 04:30 price (it runs 04:00 to 05:00); its open uses no price from
after the orders exist. With the orders at 04:00 the whole 04:00 candle belongs to the day's one
sent row under the existing window rule (`sentAt < start + 30 minutes`), so `ibJudgeTakeProfit` is
used unchanged: a 1-hour candle's high is the higher of its two half hours, and with one sent row
a day no window ends inside a candle. A 30-minute day's 04:00 candle is nobody's, as in a real run.

**The loop**, for each trading day `d` from the first one on or after `from` through `to`. The sim
holds in memory what `loadIbParts` would load for a run: a run row made from the settings (status
active, `assumeFrom` = its first day), the cycles, the fills booked so far, the sent rows, the
settled days, the daily closes and highs up to the day before `d`, and the candles.

1. **The cycle.** Replay the latest cycle to `d` (`ibReplay` over `sliceOf`). When it has ended,
   open the next one with `nextCycle` (the ended cycle's cash from its booked fills, start `d`)
   and replay again; when `nextCycle` answers null (the reserve cannot fund a cycle) the sim stops
   before `d` with the reason `no-funds`.
2. **The plan.** `planView` with the day's reference price as the stored reference, no assumed
   split, no expected split and no assumed day: the plan is final, never blocked by an assumption.
   A day with no last close is `no-close` and has no orders.
3. **The sent row.** The plan's orders become the day's one sent row, at the moment of the table
   above, logged for the cycle.
4. **The close.** The day's daily close and high are added. The day is then an assumed day and is
   judged by `assumption` with the next trading day as the order day: the take-profit by the day's
   candles (`judgeDay`), every other order by the close (`ibAssumeDay`), `misfit` where the real
   run would flag it. A trading day with no daily bar is not judged (a real run would leave it
   "not counted yet" and wait; the sim does not wait): its record says "no close", nothing is
   booked and the sim goes on.
5. **"Filled as assumed".** The day's assumed fills are booked as `settleAsAssumed` books them
   (each with the order's kind, price and place, in the order the assumption counts them) and the
   day is marked settled. A flagged day and a day with no close book nothing and are marked
   settled too.
6. **The day's record**: a log row of the plan (`logRow`: state, orders, explanation, engine
   version); the day's assumed rows (order, outcome, fill price, place, where the take-profit
   price was seen) and its flag; the explanation steps of those rows (`assumedExplain`), which a
   real run shows the next morning and the sim shows on the day itself; the close; the books at
   the end of the day (shares, average, cash: the books of the next morning); which candles the
   day had.

An uncertain take-profit counts as not filled, as in a real run. The last cycle is left open at
`to`: nothing is sold at the end, and the holding is valued at the last close.

**Same rules, pinned by a test.** A test drives one price story (first half, second half, reverse
mode and back, a take-profit seen in a pre-market, a regular and an after-hours candle, a cycle
end and the next cycle with compounding off and on) twice: through a real run on the existing
test fakes, settled with "Filled as assumed" every day, and through the sim. The fills, the books
of every morning and the logged state and orders of every day must be equal.

**Figures.** Per cycle: start, end (none for the open one), trading days, pool, surplus, highest T
of its mornings, days in reverse mode, fees, result (the realized amount of an ended cycle; for
the open one, its cash plus its holding at the last close, less its pool) and result as a percent
of its pool. For the sim: the end value (the last cycle's cash and surplus plus its holding at the
last close), the result against the starting pool in money and percent, the number of cycles and
how many ended, the deepest loss (the lowest value of a day, valued at that day's close, against
the starting pool, with its date; none when no day was under the starting pool), the days in
reverse mode, the fees, and the first day judged on 30-minute candles (for the page's note).

**Storage** (prefix `ib_`; all written in one transaction after the whole sim is computed, so a
failure stores nothing):

- `ib_sim_runs`: the ticker, the range, the settings, the fee rate, the engine version, the sim's
  figures, the stop reason (null or `no-funds`) and the creation time.
- `ib_sim_cycles`: one row per cycle with its figures.
- `ib_sim_days`: one row per day: the trade date, the cycle, the light columns the day list shows
  (mode and reverse day, T, reference price and its source, close, what filled in short, shares,
  average, cash, candle size, flag) and the heavy ones a day's detail shows (state, orders,
  explanation, assumed rows; the state and the explanation MEDIUMTEXT, as `ib_day_logs` has them).

A stored sim is never recomputed: it is shown from these rows whatever becomes of the candles.

**Routes** (`http/routes/ib-sim.ts`, mounted with the IB routes):

- `POST /api/ib/sims/daily-prices` with `{ ticker, from, to }` (the popup's third step): reads the
  daily bars of the sim's range, lead included, through the bar cache, which stores what it
  fetched; 200 `{ ok: true, count }`, 400 for an invalid body (the range rules above), 502
  `market-data:*` when the provider fails. It writes nothing else;
- `POST /api/ib/sims` (200 `{ id }`; 400 for an invalid body, 409 as above, 502 `market-data:*`
  when the daily bars cannot be read, 422 `not-enough-bars` when the range has no daily bar). It
  reads the daily bars through the bar cache itself, so it does not depend on the step before it
  having run; after that step it finds them stored;
- `GET /api/ib/sims` (newest first: id, ticker, range, pool, result, creation time);
- `GET /api/ib/sims/:id` (the sim, its figures and its cycles);
- `GET /api/ib/sims/:id/cycles/:seq/days` (the light rows of a cycle's days, ascending);
- `GET /api/ib/sims/:id/days/:date` (one day's state, orders with outcomes, explanation);
- `DELETE /api/ib/sims/:id` (204).

**The web.** `#/ib/sim` is the form and the list of stored sims (each with a delete button, asked
once); `#/ib/sim/<id>` is the result page; `routes.ts` no longer answers `unavailable` for them.
The result page is the mockup's view A: the head line with the settings, the six figures, the
note "Days before {date} are judged on 1-hour candles (reference price = the 04:00 open); later
days on 30-minute candles, as a real run." (left out when every day had 30-minute candles), a
line for a sim that stopped (`no-funds`), then the cycle table. "Run again with these settings"
opens the form filled in (a new sim; call).

The cycle table's columns: Cycle, Start, End, Days, Pool, Highest T, Reverse days, Fees, Result,
%. An open cycle row is followed by a line with its surplus, splits, volatility and fee rate
(call: the columns of today's Cycles tab that the mockup's table dropped), then its day table.
The day table's columns: Day, Mode, T, Reference, Close, Filled, Shares, Average, Cash. An open
day shows "State that morning" (the fields of today's log entry), "Orders and what happened" (the
order table with an outcome per order: filled at the close with its price, not filled, not placed,
take-profit reached with its half hour and session, or not reached), "Why" (the explanation steps,
rendered by the existing `IbExplain`), and the end-of-day line.

**The popup** ("Getting {ticker} ready"), when `ready` says a candle step is needed: the four
steps of the mockup, one request each: "30-minute candles, last 60 days" and "1-hour candles,
about 3 years" (the collect route, a step that is `done` already shown as done), "Daily prices"
(the daily-prices route) and "Running the simulation" (`POST /api/ib/sims`). Each is waiting,
running, done (the candle steps with the count stored) or failed (with the reason and "Try again",
which resumes at that step), so a failure of the price provider and a failure of the sim are on
lines of their own. `ticker-held` says the ticker's candles are stopped and points to the Settings
page; `unknown-symbol` says the price provider does not know the symbol; `no-candles` says the
price provider has no intraday candles for the ticker (decision 13). Cancel and Close stop the
popup after the running request; what is stored stays. A ticker whose candles are ready shows no
popup: the last two requests run behind the button's busy state, and a failure of either is shown
on the form.

### Stage 3: the run page

The Cycles tab becomes the cycle view; the Daily log tab goes. The summary, today's orders and the
other tabs stay as they are.

**One component for both pages** (as `VisionReview` takes a `source`): it is given the cycles, a
loader for a cycle's days and a loader for a day's detail, and the page's differences as props:

| | Sim | Real run |
| --- | --- | --- |
| Cycles | oldest first, all closed | newest first, the running cycle open |
| Days in a cycle | oldest first | newest first |
| "Sent" column | no | yes: the New York time of each sent row of the day |
| "Filled" cell | what the sim filled | booked fills ("booked"), assumed fills ("assumed"), "not counted yet", or an early take-profit |
| Result of the open cycle | at the last close | none |
| A day's detail | the day's one row | the newest sent row, a link to the day's earlier rows, the check button |

**A real run's days.** A cycle's days are the trade dates in it that have a log row of any kind or
a fill. A day's head row is its newest sent row (`morning` or `resend`), else its newest row
(`skipped`, `paused`, `provisional`, worded by the existing `ib.logKind.*`). Mode, T and Reference
come from that row's logged state. Filled: the fills booked for the date in that cycle; for an
open assumed day of the latest cycle, the assumed rows as the Pending tab shows them; for the day
not counted yet, that line. Shares, Average and Cash are the books at the end of the day (the
books of the next trading morning, from the cycle's own fills and corrections; the latest cycle
counts its assumed fills, as the summary does).

**A real run's cycle figures.** What `GET /api/ib/runs/:id/cycles` answers now, plus the days, the
highest T and the days in reverse mode, read from the logged state of each day's head row. The
result and percent are those of an ended cycle; the running one shows none.

**A day's detail** is today's log entry (state, logged orders, explanation, the check button for a
row that can still be checked, the later-splits remark), with the outcome column on the orders of
an assumed day and the day's booked fills listed under the orders of a settled one, and "Settle
this day on the Pending tab" for an open assumed day.

**Routes.** The cycle list is extended; a cycle's days (`GET /api/ib/runs/:id/cycles/:seq/days`,
light rows) and a day's rows (`GET /api/ib/runs/:id/log?date=`, or a route of its own) are new.
The paged `GET /api/ib/runs/:id/log` is removed when nothing reads it any more.

## Constraints

- Money in bigint myriadths and integer cents, cost in ppm; no float.
- `packages/*` never import `apps/*`. The sim lives in `apps/server/src/sim/` (it calls the
  server's domain functions), in files under about 300 lines.
- Nothing shown for an ended cycle of a real run reads `price_history` (the existing rule). The
  Close of a day in an ended cycle comes from the run's own records (the next logged morning's
  `lastClose`) or is left empty.
- The lists are light: the cycle list ships no day, and a cycle's day list ships no state, orders
  or explanation. A real run's highest T and reverse days are read without loading each row's
  whole state (as `listSent` reads its few fields in SQL).
- The sim takes no run lock and reads no table of a real run. The daily check and the collect
  route take the locks `restart` and `store` take, in their order.
- The daily check must tell "cannot be read" from "none". The readers the candle job uses swallow
  a failure and answer an empty list (`liveTickers`, `tickerList`'s owner list, `ownerBarTickers`
  for an unusable stored value), so the check has reads of its own that surface one.
- Every provider request stays behind the 15-second limit and the injectable `fetch`.
- All copy in the English and Korean catalogs; Telegram texts in both languages.
- Migrations are plain `drizzle-kit generate` output, pinned in a migration test, one per stage
  that needs one.
- `AGENTS.md` (overview, repo map, conventions) is updated by each stage's plan.

## Left to the builder

- The names and exact columns of the new tables, and whether the settings are columns or JSON.
- Whether the sim calls `assumption` whole or `judgeDay` and `ibAssumeDay` directly, as long as
  the parity test holds.
- The time of the daily check and where its job is wired.
- How a day's "what filled in short" is stored and worded.
- Whether a real run's day detail has a route of its own or a date filter on the log route.
- The smoke: a step for the sim (on the candle story's fake provider) and one for the removal.
- The split of each stage into tasks.

## Known limits

- **Two kinds of day.** About the last 60 trading days of a newly collected ticker have 30-minute
  candles; older days have 1-hour candles, whose reference price is the 04:00 open and not the
  04:30 price. The same sim run later, on a ticker collected in between, can find 30-minute
  candles for more days and give other figures. A stored sim does not change.
- **A day with no candle** (before the oldest stored candle, or a gap) is judged as a real run
  with no candles: the last close as the reference price, the take-profit by the daily high.
- **Fills are the assumed ones.** A limit-on-close order fills in full at the official close; a
  take-profit that no stored price reached counts as not filled; nothing fills in part.
- **Split-adjusted prices.** A sim across a split runs on adjusted prices and today's share
  counts; at a low adjusted price the cent rounding weighs more than it did on the day.
- **Removed 30-minute candles cannot be fetched again** beyond the provider's 60 trading days. A
  ticker removed and collected again has 1-hour candles for the older days.
- **The 730 days are calendar days**; the 1-hour backfill reaches further (730 trading days) and
  the rest is not used.
- **A sim ticker is collected for 60 days after its last sim**, 34 requests a trading day each,
  with no cap and no way to stop one by hand.
