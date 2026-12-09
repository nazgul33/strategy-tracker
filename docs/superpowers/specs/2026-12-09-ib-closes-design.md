# Closes: backfilled, re-checked, reported (G9) — Design

Owner's decisions, 2026-12-09; fix group G9 ("closes") of the IB issue triage (`main` at 403c92f, which holds G1 to G8 and G10). Items: 131.1
to 131.4 and 131.6 (#131), 133.1, 133.2, 133.4 (#133; 133.3 goes to G11), 140.4 and idea 140.7 (#140), 141.5 (#141), 161.30 (#161), 171.7
(#171) and the leftover of #247 (a closed run alone on its ticker never gets its close day's close). The recon is `/tmp/opencode/g9-recon.md`
(not committed); the findings this spec relies on were checked again at 403c92f and are restated where used.
Earlier documents this one changes: G10's spec (`docs/superpowers/specs/2026-12-08-ib-closed-record-design.md`, Left open "A close day whose close
is never stored") and the dashboard's followups (`docs/superpowers/followups/2026-11-27-runs-dashboard-followups.md`, "Closes and the evening job"
and "The standing note").

## Intent and why

`price_history` is where every strategy reads its closes from, and today three things go wrong with it silently:
- **A missed session is lost.** A day whose three evening runs and every next-morning fetch fail is never stored afterwards: every job asks for
  one date only (`expected`), and from the day after next that date has moved on. Yet the one request every job sends (`fetchLastClose`,
  `range=10d&interval=1d`) already carries the last ten sessions, and all but the newest are thrown away.
- **A paused-only ticker keeps the 17:00 value.** Active tickers are fetched again the next morning (IB at 04:30, MR and VR at 07:30) and a
  changed close is already reported to the IB hook, which re-judges the days that are not settled and replaces the orders sent. A ticker held
  only by paused runs is skipped by the 07:30 catch-up when its newest close is fresh, and a closed run's close day is read by no job at all.
- **Nobody is told.** The evening job and the catch-up only log. A failed evening, a paused-only ticker, a closed run's close day and a hole
  reach Telegram through no path.

After G9:
- every close request also stores the finished days of its answer that are missing, and never overwrites an older stored day;
- every trading morning, yesterday's close of every ticker the owner holds (active, paused, and a closed IB run's close day) is fetched again,
  and a close that changed is logged;
- the owner gets one Telegram line after the 19:00 evening run when a close of today is still missing, and one after the 07:30 catch-up when a
  recent close is still missing; a ticker whose close never comes is named for five trading days, then once more in a final line, then left
  out of the lines (still fetched quietly) until a close arrives;
- the dashboard's note names the real times.

## The owner's decisions (binding)

1. **D1 (133.1)**: Telegram: one line after the 19:00 evening run if any ticker is still missing its close, and one after the 07:30 catch-up if
   yesterday's (or a recent) close is still missing.
2. **D2 (131.1, 131.2)**: build without the evidence week: every morning re-check yesterday's close for every ticker the owner holds (paused-only
   and closed-only tickers too, not only active ones), and log each close that changed, so how often it happens shows up over time.
3. **D3 (131.3, 131.4, 131.6)**: keep 17:00, 18:00 and 19:00; rely on the morning re-check (D2) and the host's clock sync. No session-close
   scheduling, no clock-skew guard.
4. **D4**: no "provisional" mark on evening closes (no migration).
5. **D5 (after the builder check)**: a ticker whose close never arrives (a long halt, a delisting, a symbol change) is named by the 19:00 and
   07:30 lines for up to five trading days; then ONE final line ("no close since {date}; no more alerts until one arrives"), then silence for
   that ticker. The app keeps asking quietly (the fetches go on), so a close that comes back is stored and the alerts start fresh for any
   later gap (decision 15).

## The controller's rulings (binding)

- **C1, the free backfill.** Store the missing finished days from the answer already fetched (no extra provider request); insert only missing
  days, never overwrite older stored days, so no wave of order resends. It covers 140.4 (a gap among the last five closes), 133.2 (a missed
  session) and #247's leftover (a closed run alone on its ticker). This spec defines which tickers each job reads (decision 2).
- **C2, G10.** A closed run is read as of its close date; its close day's close may be stored or re-confirmed the morning after; after that the
  record is final. A changed close for a closed run's close day re-judges nothing and sends nothing, but moves its frozen value once (decision 4).
- **C3 (161.30).** A live run's `IbRunDetail.lastClose` is read through `ibCloseAt` like the valuation next to it (decision 9).
- **C4 (141.5).** No code change; a one-line doc note, closing the item (decision 10).
- **C5 (171.7).** `upsertMany` stays seeding-only and is documented; the double normalisation of the high goes (decision 11).
- **C6 (133.4).** The dashboard note names the evening runs and the morning re-check, en/ko (decision 12).
- **C7 (133.3).** The calendar's covered years move to G11 (Left open).
- **C8.** The "close changed" log line (English, server log; an owner-visible count is my call), and the D1 lines' texts, their once-per-run
  guard and whether they record delivery (decisions 5 to 7).

Each ruling is marked "the controller's call" where it is applied, with its cost if wrong; the calls made here are marked "my call", each with
its cost if wrong.

## Goals

- `fetchLastClose` answers every finished day of its ten-session answer; `fetchCloseOutcome` inserts those dated before `expected` that are not
  stored, with one report to the hook, and never overwrites one.
- The 07:30 catch-up fetches every held ticker with no active run, the close day of a closed IB run on the morning after it (and while it is
  missing), and any ticker with a hole in its last five trading days.
- The evening job also covers a closed IB run closed today.
- `[closes] changed TICKER DATE old -> new` is logged whenever a stored close changes.
- Two short Telegram lines, `closes-missing-evening` and `closes-missing-morning`, at most once per run of their job; a ticker in a run of
  missing closes is named in them for five trading days, then gets one `closes-gave-up` (or `closes-gave-up-new`) line, then none.
- `IbRunDetail.lastClose` is always on the valuation's basis; the dashboard note is right; 141.5 and `upsertMany` are documented.

## Non-goals

- A plan warning for a gap among the five previous closes (140.4's "complete fix"; Left open: after the backfill, an old hole the provider never
  answers is named by the 07:30 line until it slides out of the five-day window, at most five mornings).
- Any change to the cron table, a session-close schedule, a clock check against the provider (D3), a "provisional" mark (D4).
- The calendar's years (133.3, G11), the candle job's ticker list (G11).
- Any change to `packages/strategies`; `IB_ENGINE_VERSION` stays 5 (no order a stored day log carries is computed differently).

## Constraints

- **No migration.** `price_history` keeps its columns; the new writer and reader are queries on it.
- **No extra provider request for the backfill.** The jobs' added requests are counted in "Request cost" below.
- **No source file over ~300 lines.** The ticker list and the missing-day rule go to a new `apps/server/src/pipeline/close-tickers.ts`;
  `close-catchup.ts` (53 lines), `close.ts` (89) and `evening-closes.ts` (62) stay small.
- **The e2e kits' fake providers keep working**: every new `DayDeps` field and the new answer field are optional.

## Items mapped

| Item | Decision | Result |
| --- | --- | --- |
| 133.2, 140.4 (the backfill), idea 140.7 | 1 (C1) | Built: the ten-session answer's missing days are inserted |
| 131.1, 131.2 | 2, 3, 5 (D2) | Built: the morning re-check of every held ticker; the change log |
| #247 leftover | 2, 4 (C1, C2) | Built: a closed IB run's close day is covered until stored and re-checked once |
| 133.1 | 6, 7 (D1, C8) | Built: the 19:00 and 07:30 lines |
| D5 (the builder check) | 15 | Built: five trading days of lines, one final line, then quiet fetches |
| 131.3, 131.4, 131.6 | 8 (D3) | Closed as decided: times kept, the morning re-check bounds a wrong evening value |
| D4 | 8 | Not built: no provisional mark |
| 161.30 | 9 (C3) | Built |
| 141.5 | 10 (C4) | Closed as by design, one doc line |
| 171.7 | 11 (C5) | Documented; one line of code |
| 133.4 | 12 (C6) | Built (en/ko) |
| 133.3 | Left open (C7) | Moved to G11 |

## Decisions

### 1. The answer's finished days are stored when missing (C1; 133.2, 140.4, 140.7)

**What the answer carries (checked at 403c92f and against the live provider on 2026-12-08).** `fetchLastClose`
(`packages/market-data/src/yahoo.ts`) asks `range=10d&interval=1d&events=splits`. The answer is the last ten sessions (holidays skipped; a live
read on 2026-12-08 19:15 New York gave 2026-11-24 to 2026-12-08 without 11-26), today's included once a session has begun. The function keeps
the newest bar with a close and drops the rest.

**The change.**
- `fetchLastClose` also answers `bars`: every bar of the answer with a timestamp and a close, ascending by New York date (`epochToEtDate`), each
  `{ date, close, high }` (`high` null when the answer has none), parsed as the newest one is today (`toMyriadths`). Its result type gains
  `bars: { date: ISODate; close: bigint; high: bigint | null }[]`; `DayDeps.fetchLastClose`'s gains `bars?` (optional, so the fakes of the e2e
  kits and the unit tests that answer `{ date, close }` keep working and simply backfill nothing).
- `fetchCloseOutcome` (`apps/server/src/pipeline/close.ts`), right after `splitsRecorded` passes and **before** the `closeDate !== expected` test,
  hands the bars dated **before** `expected` to a new optional `DayDeps.persistMissingCloses(ticker, rows)`. Bars dated `expected` keep today's
  path (the newest close, dated `expected`, is overwritten through `persistClose`); bars dated after `expected` are ignored (a live bar of today
  in a morning answer, or a wrong clock).
  - The backfill runs even when the newest close is not dated `expected` (a provider that has not published the session yet): the older
    missing days are finished sessions all the same. My call; cost if wrong: none found, since a day before `expected` is never a session
    still open.
  - It does not run on a failed fetch or while a reported split is pending (`splitsPending`): the bars are on a basis the stored prices are not
    on yet. After a split recorded from this same answer the stored prices were refreshed first, so the bars and the store agree.
  - A failure of the backfill is logged (`close backfill failed:`) and the close is handled as today; it never makes the close missing.
- **The writer**: `priceHistoryRepo.insertMissingCloses(ticker, rows)` (`apps/server/src/db/repos-bars.ts`): one read of the stored dates among
  `rows` (`storedOf`), one insert of the rows not stored (close and high; open and low null, as `upsertClose` writes a day), with
  `ON DUPLICATE KEY UPDATE` setting nothing that changes (a row a concurrent write stored first wins), then **one** report to the hook with the
  inserted dates (`report`), and the dates answered. It never updates a stored row. My call: close and high only, like the newest day's write;
  cost if wrong: a chart still fetches those days in full through the bar cache (`bar_coverage` is not marked), as today.
- `main.ts` wires `persistMissingCloses: (ticker, rows) => repos.priceHistoryRepo.insertMissingCloses(...)`; the fake repo of
  `apps/server/test/http-fakes.ts` gains it.

**Why insert-only (the controller's call).** A stored older day is never rewritten, so rounding or a provider's late restatement of an older
session cannot report a run of dates to the hook and replace orders day after day. Only a real hole reports, once. Cost if wrong: a provider
correction of a day older than `expected` is not taken (the bar cache still takes it when a chart reads that range); the morning re-check of
decision 2 already takes the correction of the one day that matters, yesterday.

**What the owner sees.**
- A missed session reappears in `price_history` the next time any job asks for that ticker within ten sessions: the chart, the dashboard's value
  and every IB replay read it.
- An active IB run with a `no-close` day (an older day with no close, settled by hand today) gets that day judged: the hook re-judges it, its
  assumed fills count, and if the order day's orders change they are sent again with the "replace" wording (`resendAfterCandles`, `daily`).
  That is at most one replacement per real hole, and the same thing a chart read that fills the hole does today.
- The five previous closes of a reverse day are again the five previous trading days whenever the provider has them (140.4).
- A new ticker's first fetch stores about ten sessions instead of one.

- Code: `packages/market-data/src/yahoo.ts` (`fetchLastClose`), `apps/server/src/pipeline/close.ts` (`fetchCloseOutcome`),
  `apps/server/src/pipeline/day.ts` (`DayDeps`), `apps/server/src/db/repos-bars.ts` (`insertMissingCloses`), `apps/server/src/main.ts`.
- Tests: `packages/market-data/test` (a ten-bar fixture with a bar whose close is null: `bars` skips it, ascending, the newest unchanged);
  `apps/server/test/close-backfill.test.ts` (new): missing days before `expected` inserted, a stored older day kept at its value even when the
  answer differs, the `expected` day overwritten as today, a bar after `expected` ignored, a newest close not dated `expected` still backfills,
  nothing on a failed fetch or a pending split, a throwing writer leaves the close answered, the hook told the inserted dates once;
  `apps/server/test/bars-db.test.ts` (DB): `insertMissingCloses` inserts the missing rows only, reports them once, never changes a stored row.

### 2. Which tickers each job reads (C1; 131.2)

The close jobs read a new helper, `coveredTickers(deps, label)` (`apps/server/src/pipeline/close-tickers.ts`), which reads the three run lists
once and answers, per distinct ticker (normalised, mean reversion's first, then VR's, then IB's, as today):
- `active`: some run of any strategy on it is active;
- `live`: some run on it is active or paused;
- `closeDays`: the close days of the closed IB runs on it that have a `closedOn`. The close day of `closedOn` is `closeDayOf(closedOn)`:
  `closedOn` when it is a trading day, else the trading day before it (`isTradingDay`, `prevTradingDay`), the day G10's `asOfDay` reads the
  run's last close from;
- `since`: the New York date of the earliest `createdAt` among its live runs (all three list rows carry `createdAt`; the builder checks how it
  is stored and converts it with `todayEt`), used only for a ticker with no stored close at all (decision 15).

A failing list is logged under `label` and counts as empty, as today. `LiveRepos`'s `Listed` gains `closedOn?: ISODate | null` and
`createdAt?: string` (IB rows carry `IbRunRow.closedOn`; MR and VR rows do not, so their closed runs have no close day).

**`liveTickers` stays.** The candle job's list (`apps/server/src/pipeline/price-bars.ts`, `tickerList`'s run tickers) also reads it, and that
list is a non-goal (G11). It keeps its name, signature, order and answer (the active or paused tickers, closed runs left out), now written as
the `live` entries of `coveredTickers`; the evening job and the catch-up stop calling it. `apps/server/test/price-bars*.test.ts` must pass
unchanged.

What each job reads after G9:

| When (New York) | Job | Tickers | Asks for | Change |
| --- | --- | --- | --- | --- |
| 04:30, 05:00, 06:00, the slots to 15:00 | IB passes (`askForSplits`, `planRun`) | active IB runs | `prev`, plus the backfill | backfill only |
| 07:30 | MR and VR mornings | their active runs | `prev`, plus the backfill | backfill only |
| 07:30, after them | `catchUpCloses` | the rule below | `prev`, plus the backfill | new rule |
| 17:00, 18:00, 19:00 | `runEveningCloses` | `live`, plus a closed IB run's close day when it is today | today, plus the backfill | closed close day; the 19:00 line |
| on demand | the bar cache | the chart's or simulator's range | full bars | none |

**The catch-up's rule** (`prev` is `prevTradingDay(today)`; the **window** is the five trading days ending at `prev`; the **reach** starts nine
trading days before `prev`, the ten sessions an answer carries). For each covered ticker it reads the stored dates from the reach's start
(`DayDeps.storedCloseDates(ticker, from)`, wired in `main.ts` as `listForTicker(ticker, from)`'s dates: a lean read instead of the whole
history). A day is **missing** for the ticker when:
- it is live: a window day with no stored close that is `prev` or is later than the oldest stored date read (so a ticker that is new, or new to
  the provider, has no hole before its first close);
- it is not live (closed-only): its close day, when that day is in the window and has no stored close.

It fetches `prev` (`fetchClose(deps, ticker, today)`) for the ticker when:
1. **it is not active** and is live (paused-only), or one of its close days is `prev` (the morning after a closed run's close day): the re-check
   of D2, every trading morning, whatever is stored;
2. **or a day is missing**, active or not.

An active ticker with nothing missing is not fetched: its own morning (IB 04:30, MR or VR 07:30) fetched `prev` already. A closed-only ticker
whose close day is stored and is not `prev`, or is outside the window, is not fetched: its record is final (decision 4).

**MR and VR (shared).** They get what IB gets: the backfill on every fetch of their mornings, the 07:30 re-check of a ticker held only by their
paused runs, the change log and the two lines naming their tickers. Their closed runs are not covered, as today: a closed MR or VR run reads
no close afterwards (the dashboard leaves closed runs out). My call (the controller's ruling names IB only for closed runs); cost if wrong: a
closed VR run's page values its last shares at the newest close stored before it closed.

- Code: `apps/server/src/pipeline/close-tickers.ts` (`coveredTickers`, `closeDayOf`, `missingDays`), `apps/server/src/pipeline/close-catchup.ts`
  (`catchUpCloses`, `liveTickers`), `apps/server/src/pipeline/price-bars.ts` (`tickerList`, unchanged), `apps/server/src/pipeline/evening-closes.ts` (`runEveningCloses`), `apps/server/src/pipeline/day.ts` (`DayDeps`),
  `apps/server/src/main.ts`.
- Tests: `apps/server/test/close-tickers.test.ts` (new): the three lists merged with `active`, `live` and `closeDays`; a closed run with no date
  and a closed MR or VR run give no close day; a weekend `closedOn` gives the Friday; a failing list. `apps/server/test/day-close-catchup.test.ts`
  (rewritten): a paused-only ticker with `prev` stored is fetched; an active one with `prev` stored is not; an active one with a hole in the
  window is; a hole older than the window is not looked for; a new ticker (first close inside the window) has no hole before it; a closed-only
  ticker is fetched the morning after its close day and while its close day is missing in the window, and never once it is stored and not
  `prev`; one request per ticker per morning.

### 3. The morning re-check and the change log in practice (D2; 131.1, 131.2)

- **When it runs.** In the 07:30 pipeline, after the MR and VR runs, on the mornings the pipeline gets that far (a trading day, no calendar
  conflict, no early stop), as today.
- **What a changed close does.** `upsertClose` stores it and reports it to the hook (`makeDailyChangedHook`, `ib-after-closes.ts`): for a
  paused-only ticker the step withdraws told take-profits the stored prices no longer show reached (`withdrawTakeProfits` serves active and
  paused runs) and resends nothing (`resendAfterCandles` serves active runs only). The paused run's figures move on its next read. For an
  active ticker this already happens every morning (verified: `askForSplits` asks every active IB ticker on every early pass; the MR and VR
  mornings fetch every active run's ticker).
- **A settled day stays settled.** A day the owner settled during the Korean day on a 17:00 close is not re-assumed when the morning changes it
  (the settle is the frozen concept); "Edit and book" corrects it. Left open, as decided (D4).

### 4. A closed run's close day (C1, C2; #247)

**Stored.** A closed IB run's close day C is covered:
- by the evening job on C itself, when the run was closed before it (the run is not live any more): `runEveningCloses` covers a ticker one of
  whose close days is today, under the same skip as every ticker (`have >= today`);
- by the catch-up while C has no stored close and lies in the window (rule 2 of decision 2), so at most five mornings; the backfill of any
  fetch of the ticker also inserts it.

**Re-confirmed once.** On the morning after C (`prev` is C) the catch-up fetches the ticker (rule 1), whatever is stored. A live run's morning on
the same ticker does the same. A close that changed is logged (decision 5), stored and reported to the hook.

**Then final (the controller's call).** After that morning no G9 job writes C again: the backfill never overwrites a stored day, the catch-up's
`expected` is later than C, and the closed-only ticker is no longer covered. Cost if wrong: a provider correction of C after the morning
after is not taken. Two writers outside G9 can still rewrite C, as before G9: the bar cache (a chart read of a range not in `bar_coverage`
overwrites full bars) and a recorded split's refresh of the stored prices (G10's later-split rules read it).

**What it moves.** The hook's step serves active and paused runs only, so a closed run is not re-judged, gets no withdrawal and no message (a
closed run gets no orders). Its reading, which G10 freezes as of `closedOn` (`asOfDay`, the cut of closes in `loadIbParts`), includes C's close,
so a stored or changed C moves its value line, `lastClose`, T and mode **once**, as G10 already allows for a close dated on `closedOn`. C + 1 and
later closes move nothing (G10).

**A close day never stored** (the provider had no bar for it during the five mornings): the ticker drops out, the 07:30 line has named it on
each of those mornings (decision 7), and the day stays not counted; the owner books it with "Edit and book", as G10 says. It gets no final
line of decision 15 (my call: a closed run's close day is one day, the fetches for it stop with the window, so "no more alerts until one
arrives" would not be true; cost if wrong: the owner learns the end only from the lines stopping after five mornings).

- Code: `apps/server/src/pipeline/close-tickers.ts` (`closeDayOf`), `apps/server/src/pipeline/close-catchup.ts`, `apps/server/src/pipeline/evening-closes.ts`.
- Tests: `apps/server/test/evening-closes.test.ts`: a run closed today alone on its ticker is fetched at 17:00 and not after it is stored; a run
  closed yesterday is not. `apps/server/test/ib-after-closes-closed.test.ts` (new): a changed close of a closed-only ticker's close day
  withdraws nothing, sends nothing, and the closed run's detail moves once (`books.valueCents`, `lastClose`); a change dated C + 1 moves nothing.

### 5. The "close changed" log line (D2, C8)

**Where.** `upsertClose` and `upsertBars` (`apps/server/src/db/repos-bars.ts`), which already read the stored row before writing (`storedOf`):
when a stored close differs from the one written, one line per date:

```
[closes] changed QQQ 2027-05-07 512.3400 -> 512.5600 (close)
```

The ticker, the date, the old and the new close in four decimals (the stored myriadths written out whole; `formatUsd` rounds to cents and
would hide a sub-cent revision), and the writer:
`close` for `upsertClose` (the jobs), `bars` for `upsertBars` (the bar cache). A new row, a changed high alone and the split refresh (which
writes through `upsertBarRows` directly, a change of basis, not of price) log nothing; `insertMissingCloses` never changes a row.
- `upsertClose` reads the stored row whether or not a hook is wired (today it reads it only with one), so the log does not depend on the
  wiring. My call; cost if wrong: one more indexed read per close written in tests and kits.

**No owner-visible count (my call).** A count needs a store (a settings row or a column) and a place on the page for a figure that only tells
how often the provider revises its evening close. The log answers that: `docker logs <container> 2>&1 | grep -c '\[closes\] changed'`. Cost if
wrong: the owner asks for the figure in the app later; a small item on top of the same line.

- Code: `apps/server/src/db/repos-bars.ts` (`upsertClose`, `upsertBars`).
- Tests: `apps/server/test/bars-db.test.ts` (DB): a changed close logs one line with both values and the writer; an equal close, a new row, a
  high-only change and `insertMissingCloses` log none (console spied).

### 6. The 19:00 line (D1, C8)

**When.** In `runEveningCloses`, after its loop, when at least one ticker is behind (no close dated today stored after the fetch) **and** the
run's New York time (`nyNow`) is 19:00 or later **and** `noticeOnce(deps.repos, 'closes-evening|' + today)` is true (the in-memory guard of
`apps/server/src/pipeline/ib-morning-state.ts`, here keyed by the day). So the 17:00 and 18:00 runs never send it, the 19:00 run sends it at
most once, and a second 19:00-or-later run that day (a restart's catch-up of a missed cron) does not repeat it. A `closed` or `too-early` answer
sends nothing.

**What.** `closes-missing-evening` with `{date}` (today) and `{tickers}` (the behind tickers in the job's order, joined by ", "), through
`notifyDay(deps, null, text, 'closes-missing')`. A behind ticker whose run of missing closes is longer than five trading days counted to today
(`missingRun` of decision 15 above 5) is fetched as every behind ticker but left out of `{tickers}`; with only such tickers behind, no line.
The evening never sends the final line (decision 15). `EveningResult` keeps `{ stored, behind }`; the job's log line is unchanged.

- Code: `apps/server/src/pipeline/evening-closes.ts` (`runEveningCloses`), `packages/telegram/src/i18n.ts`.
- Tests: `apps/server/test/evening-closes.test.ts`: a ticker failing at 17:00, 18:00 and 19:00 gives one line, at 19:00, naming it and today;
  a second 19:30 run sends nothing; nothing behind, a closed day or too early: no line; a ticker failing for good (newest stored close fixed,
  the clock moved one trading day at a time) is named on the evenings of the first five trading days of its run and on none after, while it is
  still fetched at 17:00, 18:00 and 19:00 every evening; a close that then arrives, and a later failing evening, name it again.

### 7. The 07:30 line (D1, C8)

**When.** At the end of `catchUpCloses`, once per run of it: after the fetches, every covered ticker's missing days (decision 2's rule,
re-read for the tickers it fetched) are collected; with any, one line. The pipeline runs the catch-up once per morning; the owner's manual
morning trigger runs it again and so may say it again (my call: the owner asked; cost if wrong: one repeated line on a manual run).

**What.** `closes-missing-morning` with `{list}`: one entry per ticker in the covered order, the ticker and its missing dates ascending,
`CLPA 2027-05-11; CLGA 2027-05-05, 2027-05-06`. It names active tickers too, even when their run's own morning message already said the close
was missing (MR `warn-data-error`, VR `vr-warn-data-error`, IB's `no-data` skip): my call, so one line lists everything the store lacks; cost
if wrong: one extra line on such a morning. A ticker whose run of missing closes counted to `prev` is longer than five trading days
(`missingRun` above 5) is still fetched (rule 2 of decision 2) but left out of `{list}`; on the one morning that count is exactly 6 it gets the
final line instead (decision 15). A ticker with an old hole and `prev` stored (`missingRun` 0) is named while the hole is in the window, as
above.

**Delivery: recorded as a notice, not tracked (C8, my call).** All these lines go through `notifyDay` (`broadcastNotice`): one `notifications` row
per allowed chat (or the `web` row), so the System notices panel shows them, exactly like the December nudge and the morning warnings. They do
not track delivery or resend: the `delivery` column of `ib_day_logs` belongs to rows that carry orders, and a lost line needs no resend because
the next job run says it again while the close is missing. Cost if wrong: a line lost to a Telegram outage is seen on the notices panel only.

- Code: `apps/server/src/pipeline/close-catchup.ts` (`catchUpCloses`), `apps/server/src/pipeline/close-tickers.ts` (`missingDays`),
  `packages/telegram/src/i18n.ts`.
- Tests: `apps/server/test/day-close-catchup.test.ts`: one line naming a ticker whose `prev` stayed missing and one with a hole, dates
  ascending; none when every fetch filled what was missing; a closed-only ticker's close day named while it is in the window and not after,
  with no final line; the D5 cases of decision 15; `packages/telegram/test`: the four keys in en and ko with the same placeholders.

### 8. Evening times, the clock and the provisional value (D3, D4; 131.1, 131.3, 131.4, 131.6)

No change to `0 17-19 * * 1-5`, `EVENING_FROM` or `EVENING_SETTLED`. A half day's close is stored at 17:00 (night in Korea either way). A host
clock an hour or more fast can store a close too early; the next morning's re-check (decision 2) now replaces it for every held ticker, not
only active ones, within about 12 hours, and logs it. The host's clock sync is an operations matter (deploy notes). No provisional mark (D4):
`price_history` keeps no flag. Closed as decided.

### 9. `IbRunDetail.lastClose` on the valuation's basis (C3; 161.30)

`buildIbDetail` (`apps/server/src/domain/ib/view.ts`) reads `lastClose` through `ibCloseAt(last, sliceOf(parts, cycle).priceSplits,
i.morning.date)` for every run, dropping the `closedOn !== null` condition. A live run with a recorded split dated after its newest close and
on or before the order day then shows "value at {close} on {date}" with the close and the value on the same basis (`booksView` already
converts). The dashboard already converts (`ibCloseAt` in `apps/server/src/domain/dashboard.ts`).
- Tests: `apps/server/test/ib-detail-last-close.test.ts` (new): a live run with a 2-for-1 split dated the order day and its newest close dated
  the day before: `lastClose.close` is half the stored close and `lastClose.close × shares` matches `books`' stock value; with no split it is the
  stored close; the G10 closed-run cases stay as they are.

### 10. Reverse mode with no previous close (C4; 141.5)

No code change. One sentence in `docs/agentic_dev/strategies/ib/engine.md` ("A reverse day's orders"): the server never reaches the engine's
empty reverse day, because with the previous trading day's close missing `planView` blocks every mode with `no-close`: that day is "not
counted yet", so its assumed fills are not in the books and T, the mode and whether today is reverse day 1 are not known; a day-1
market-on-close sell planned on them could have the wrong quantity. The backfill and the 07:30 line make that morning rarer and visible.
Closed as by design.

### 11. `upsertMany` and the high (C5; 171.7)

- `priceHistoryRepo.upsertMany` has no production caller; it is the seeding writer of the server tests (`apps/server/test/http-fakes.ts`
  implements it) and of six e2e scripts, and `storingCloses` in `scripts/e2e-vr.ts` uses it as a close writer. It overwrites the close,
  reports to no hook and logs no change. Kept; one sentence in `docs/agentic_dev/shared/prices-and-closes.md` ("`price_history`") with
  `upsertMany` on its `Code:` line.
- `fetchCloseOutcome` stops normalising the high (`res.high ?? null` becomes `res.high`, typed `bigint | null | undefined`); `upsertClose`
  keeps its `row.high ?? null`, the one that decides whether the stored high is kept. Behaviour unchanged; the existing close tests cover it.

### 12. The dashboard note (C6; 133.4)

`dash.closesHint` (`apps/web/src/i18n/en.json`, `ko.json`) is reworded (Texts). `ib.cycleEnd.why.saleBeforeClose` and `ib.cycleEnd.why.waitClose`
("after about 17:00", "from 17:00") stay right, since the times stay. The doc line of `docs/agentic_dev/shared/dashboard.md` ("The page") follows
and its Known limits line loses "the standing note names 17:00 only".

### 13. Holidays, half days, weekends, a new ticker

- **A holiday the calendar knows**: the evening job answers `closed` (no fetch, no line); neither morning runs. The next trading morning's
  `prev` is the trading day before the holiday, which is re-checked then; the window and the reach count trading days only, so a holiday is
  never a hole.
- **A half day**: stored at 17:00 like any day; re-checked the next morning.
- **A weekend**: no job; Monday's 07:30 re-checks Friday.
- **An unscheduled closure the calendar does not know**: the evening's fetches answer the day before, so every ticker is behind and the 19:00
  line names them; from the next morning that day is an old hole the provider never fills, named by the 07:30 line until it slides out of
  the window (at most five mornings). Rare (2025-01-09 is in the data); Left open with 133.3.
- **The first day of a new ticker**: the first fetch, at whatever job reaches it, inserts the ten sessions; no hole is counted before the
  first stored close; the hook's dates before the run's cycle start are dropped (`datesFrom`), so nothing is resent for them.
- **A morning that stops before the catch-up** (a calendar conflict, a pipeline error): no re-check and no line that morning; the next
  morning re-checks its own `prev` only (Left open).

### 14. Old stored data, the sim and the demo seed

- **No migration.** Stored rows are not touched by the deploy.
- **Existing holes** within the last ten sessions are filled by the first fetch of their ticker after the deploy; one older is left to the bar
  cache. An active IB run whose `no-close` day is filled may get one replacement orders message that morning (Deploy notes).
- **The simulators** read the bar cache, not these jobs: unchanged.
- **The demo seed**: its kit replaces `fetchLastClose` and runs neither the catch-up nor the evening job, and its stories have no split dated
  after a newest close; its 195 checks stay, no new check (my call; cost if wrong: none, the builder runs it).

### 15. A close that never comes: five trading days, then one final line (D5)

**Why.** The builder check: decision 2's rule names a ticker whose `prev` close never comes (a long halt, a delisting, a symbol change) every
evening and every morning until its run is closed, because each day brings a new missing `prev`. The window only bounds an old hole sliding
out of it.

**The count, from stored data only.** `missingRun(ticker, expected)` (`apps/server/src/pipeline/close-tickers.ts`) is the number of trading
days, counted up to and including `expected`, since the ticker's newest stored close:
- `N` is the newest stored close dated on or before `expected`. The evening has it (`latestStoredCloseDate`); the catch-up takes the newest of
  the dates it read from the reach's start, and only when it read none asks `latestStoredCloseDate` (one `LIMIT 1` query, decision "Request
  cost").
- With `N`: the trading days after `N` up to `expected`. Without any stored close: the trading days from the ticker's `since` (decision 2; its
  first trading day on or after it) up to `expected`, so a new ticker the provider does not know is counted from its run's creation.
- The count stops at 7 (only 1 to 5, 6 and more matter), so a year-long halt costs at most seven calendar steps (`nextTradingDay`).
- `expected` is today in the evening job and `prev` in the catch-up. Each value 1 to 6 therefore falls on exactly one evening (the one whose
  today is that day of the run) and exactly one trading morning (the one whose `prev` is). No in-memory state decides who is named, so a
  restart neither re-alerts nor forgets.

**What each line does with it.**

| `missingRun` | 19:00 line | 07:30 line |
| --- | --- | --- |
| 0 (`expected` stored) | not behind | named only for an old hole in the window (decision 7) |
| 1 to 5 | named | named |
| 6 | left out | left out; the final line instead (below) |
| 7 or more | left out | left out |

**The final line, once.** On the catch-up whose `missingRun` for the ticker is exactly 6 (the morning after the sixth trading day without a
close), one message per such ticker: `closes-gave-up` with `{ticker}` and `{date}` = `N`, or `closes-gave-up-new` with `{date}` = `since` when
no close was ever stored, through `notifyDay(deps, null, text, 'closes-gave-up')`, recorded as a notice like the other lines (decision 7). Once
across restarts by construction: only one trading morning has that `prev`. A manual re-run of the morning in the same process is stopped by
`noticeOnce(deps.repos, 'closes-gave-up|' + ticker + '|' + (N ?? since))`; a restart followed by a manual re-run on that same morning could
say it twice (accepted, Left open). If the catch-up does not run on that morning (a calendar conflict, a pipeline error, the server down at
07:30), the final line of that run is not sent (Left open); the owner was named the ticker on five evenings and five mornings.

**Quiet fetches go on.** Nothing about the count changes what is fetched: the evening still asks a behind ticker at 17:00, 18:00 and 19:00, the
catch-up still asks it every morning (`prev` is missing, rule 2), and an active IB run's passes still ask as today. A close that arrives is
stored (with the backfill of any older days the answer carries), `N` moves, the count starts again from 0, and a later gap is named afresh for
five trading days. A backfill that fills only part of a long gap moves `N` too, so a ticker silenced at 7 or more can be named again (and get
a final line again) when the remaining run is 5 or less: the alerts follow the store.

**Who it applies to.** Every covered ticker that is live. A closed-only ticker's close day keeps decision 4 (named five mornings, no final
line, its fetches stop with the window).

**Timeline** (a ticker whose newest stored close is Monday D0; no close comes after it):

| Day | 19:00 (count to today) | 07:30 next morning (count to `prev`) |
| --- | --- | --- |
| D1 Tue | named (1) | Wed: named (1) |
| D2 to D5 | named (2 to 5) | named (2 to 5) |
| D6 | left out (6) | final line (6) |
| D7 on | left out | left out; fetched quietly |

- Code: `apps/server/src/pipeline/close-tickers.ts` (`missingRun`), `apps/server/src/pipeline/close-catchup.ts` (`catchUpCloses`),
  `apps/server/src/pipeline/evening-closes.ts` (`runEveningCloses`), `packages/telegram/src/i18n.ts`.
- Tests: `apps/server/test/close-tickers.test.ts`: `missingRun` with a stored `N` across a weekend and a holiday, with no stored close (counted
  from `since`), capped at 7, 0 when `expected` is stored. `apps/server/test/day-close-catchup.test.ts`: a ticker failing for good, the clock
  moved one trading morning at a time, is named in the 07:30 line on five mornings, gets `closes-gave-up` with `N` once on the sixth, and nothing
  after while it is still fetched every morning; a second catch-up on the sixth morning sends no second final line; a fresh fake repos object
  (a restart) on the seventh morning sends nothing; a ticker with no stored close gets `closes-gave-up-new` with its run's creation date; a close
  that arrives on the eighth morning, then a new failure, starts the count again (named the next morning). `apps/server/test/evening-closes.test.ts`:
  decision 6's D5 case.

## Texts (en / ko)

Korean goes to the owner's review (#224). No particle that depends on the last syllable follows a placeholder. Log lines are English only.

Telegram (`packages/telegram/src/i18n.ts`, next to `december-nudge`):

| Key | en | ko |
| --- | --- | --- |
| `closes-missing-evening` (new) | ⚠️ Closes of {date} not stored after the 19:00 New York try: {tickers}. The next trading morning's jobs try again. | ⚠️ 뉴욕 시간 19:00 시도 후에도 {date} 종가를 저장하지 못했습니다: {tickers}. 다음 거래일 아침 작업에서 다시 시도합니다. |
| `closes-missing-morning` (new) | ⚠️ Closes still missing after the 07:30 New York check: {list}. The next jobs try again. | ⚠️ 뉴욕 시간 07:30 확인 후에도 종가가 없습니다: {list}. 다음 작업에서 다시 시도합니다. |
| `closes-gave-up` (new) | ⚠️ {ticker}: no close since {date}; no more alerts until one arrives. The app keeps asking. | ⚠️ {ticker}: {date} 이후 종가가 없습니다. 종가가 들어올 때까지 더 알리지 않으며, 조회는 계속합니다. |
| `closes-gave-up-new` (new) | ⚠️ {ticker}: no close stored since its run was created on {date}; no more alerts until one arrives. The app keeps asking. | ⚠️ {ticker}: 런을 만든 {date} 이후 저장된 종가가 없습니다. 종가가 들어올 때까지 더 알리지 않으며, 조회는 계속합니다. |

Web (`apps/web/src/i18n/en.json`, `ko.json`):

| Key | en | ko |
| --- | --- | --- |
| `dash.closesHint` (reworded) | Closes are stored after each trading day at 17:00 New York time (tried again at 18:00 and 19:00), and checked again by the next trading morning's jobs (04:30 and 07:30). | 종가는 거래일마다 뉴욕 시간 17:00에 저장되고(18:00, 19:00에 다시 시도), 다음 거래일 아침 작업(04:30, 07:30)에서 다시 확인됩니다. |

## Request cost

The provider has no rate limiter; every request is one `range=10d` call with a 15-second limit. Per trading day, against today:

| Source | Added requests |
| --- | --- |
| The backfill (decision 1) | 0: it reads the answer already fetched |
| The 07:30 re-check of paused-only tickers | +1 per ticker held only by paused runs (today such a ticker is fetched only when its newest close is stale, which a working evening prevents) |
| A closed IB run's close day | ≤ 3 on its close day (only when closed alone on its ticker before 17:00 and the evening fails) + 1 the morning after + ≤ 4 more mornings while still missing |
| An active ticker with a hole the provider does not fill | +1 per morning while the hole is in the window (≤ 5 mornings) |
| A live ticker whose close never comes (D5), fetched quietly after its alerts stop | 0 added: 1 at 07:30 and 3 in the evening per trading day, as long as it lasts, plus its active IB run's passes; today's catch-up (newest close older than `prev`) and evening (behind) already spend exactly these |
| The IB passes, MR and VR mornings, the evening for live tickers | unchanged |

So a normal day costs exactly one more request per paused-only ticker at 07:30 and nothing else; the rest is bounded and only on bad days,
except the quiet fetches of a ticker that never gets a close, which cost what they cost today (4 a trading day) until its runs are closed.
Reads added by D5: one `LIMIT 1` query at 07:30 per ticker with no stored close in its last ten sessions.
Reads go down: the evening job's newest-date read becomes a `LIMIT 1` query (`priceHistoryRepo.latestDate`, wired as
`latestStoredCloseDate` in `main.ts`), and the catch-up reads ten sessions per ticker instead of the whole history.

## The smoke

**A new story, `scripts/e2e-closes.ts`** (`checkCloses`), run by `scripts/e2e.ts` right after `checkPriceBars` (step 15 of the operator
smoke). My call over the candle story's clock: the candle story's kit is about candles and its provider answers bars by range, while this story
needs the evening job, the catch-up and a closed IB run through the HTTP app; and over a sixteenth IB step: three of its four tickers are not IB.
It keeps its own clock (Monday 2027-05-10 to Thursday 2027-05-13, the week after IBCL's 2027-05-03 to 05-07; New York is UTC−4 then), its own
tickers, its own fake `fetchLastClose` (a per-ticker table of ten-session answers with `bars`, a per-ticker "fail" switch and a request log),
the real repositories with the smoke's hook (`e2eDaily`, spied with `spiedHook`), `persistClose`, `persistMissingCloses`, `storedCloseDates`
and `latestStoredCloseDate` wired as `main.ts` wires them, and its `DayDeps` run lists narrowed to its own tickers (`only` of
`scripts/e2e-price-bars-kit.ts`), so the other stories' runs are left alone. It calls `catchUpCloses` and `runEveningCloses` directly, as the
pipeline and the cron do.

Seeds (`upsertMany`): CLGA, CLPA and CLCL closes for 2027-04-26 to 2027-05-07, without CLGA's 2027-05-05; CLPA's 05-07 is 20.00; CLHT closes
for 2027-04-26 to 2027-05-04 only (its provider fails all story: the close that never comes). Runs, in this id order: an active mean-reversion
run on CLGA, a paused mean-reversion run on CLHT, a paused VR run on CLPA, an active IB run on CLCL (all through the routes), so the covered
order is CLGA, CLHT, CLPA, CLCL.
1. **Mon 07:30, the gap, the paused-only re-check, a run of missing closes.** The fake answers CLGA's ten sessions with 05-05 and other prices
   for the stored days, and CLPA's 05-07 at 20.10. After `catchUpCloses`: CLGA 05-05 is stored at the answer's close, its older stored days keep
   their seeded values, 05-07 is the answer's; the hook was told `CLGA 2027-05-05` once (plus 05-07 if it changed); CLPA 05-07 is 20.10 and one
   line `[closes] changed CLPA 2027-05-07 20.0000 -> 20.1000 (close)` was logged (console spied); requests: CLGA 1, CLHT 1, CLPA 1, CLCL 0;
   exactly one Telegram line, `closes-missing-morning` with `CLHT 2027-05-05, 2027-05-06, 2027-05-07` (its run is 3).
2. **Mon 17:00.** Every ticker but CLHT answers: 05-10 stored for the three; no line (17:00).
3. **Tue 10:00.** The owner closes the CLCL run (`PATCH /api/ib/runs/:id`): `closedOn` 2027-05-11; the detail's `lastClose` is 05-10's.
4. **Tue 17:00, 18:00, 19:00, 19:30.** CLHT, CLPA and CLCL fail, CLGA answers. CLCL is asked at 17:00, 18:00 and 19:00 although closed (its
   close day is today). No line after 17:00 and 18:00; after 19:00 exactly one message, `closes-missing-evening` whole with `2027-05-11` and
   `CLHT, CLPA, CLCL` (CLHT's run is 5); the 19:30 run sends nothing. One `notifications` row per allowed chat for it.
5. **Wed 07:30.** CLCL answers (05-11 at 9.70), CLHT and CLPA still fail. CLCL 05-11 is stored; the closed run's detail has `lastClose` 05-11
   at 9.70 and its value at it; no orders message and no day-log row for CLCL; exactly one `closes-missing-morning` line,
   `CLHT 2027-05-05, 2027-05-06, 2027-05-07, 2027-05-10, 2027-05-11; CLPA 2027-05-11` (CLHT's run is 5).
6. **Wed 17:00, 18:00, 19:00.** Only CLHT fails (run 6): it is asked at each run, and no line is sent.
7. **Thu 07:30.** CLPA answers: 05-11 (backfilled) and 05-12 stored; CLHT is asked and still fails (run 6). Exactly one message,
   `closes-gave-up` whole with `CLHT` and `2027-05-04`, and no `closes-missing-morning` line; a second `catchUpCloses` that morning asks CLHT
   again and sends nothing. No CLCL request (its record is final); the closed run's detail deep-equals step 5's.

The reset after a close comes back (a later gap named afresh) and the silence from the seventh day on are unit-covered (decision 15); the story
keeps to its four days.

- **Stories that move**: `scripts/e2e-dashboard.ts` (its catch-up now also fetches the paused-only tickers of the earlier steps; it recomputes
  every row from the stored closes, and its catch-up deps gain `storedCloseDates`); the IB kit's `eveningDeps` (`scripts/e2e-ib-kit.ts`) keeps its
  `latestStoredCloseDate` stub (other tickers count as stored) and gets no `bars`, so its stories are unchanged; the builder runs the whole smoke.
- Documented in `docs/agentic_dev/testing/e2e-mr-vr.md` (a section after "The dashboard", the closes story) and a row 15 in the operator smoke
  table of `docs/agentic_dev/testing/README.md`, whose `e2e-mr-vr.md` row adds "the closes story".

## Agent docs and the design record (the Same change rule)

- **`docs/agentic_dev/shared/prices-and-closes.md`** (13,316 bytes): "The last close of a ticker" (the answer's `bars`, the backfill, insert
  only), "Which tickers the close jobs cover" (`coveredTickers`, the close day), "The morning catch-up" (the rule, the window, the line), "The
  evening close job" (the closed close day, the 19:00 line), a new "A close that never comes" (`missingRun`, five trading days, the final line),
  `liveTickers` kept for the candle job, a new "A changed close is logged", `upsertMany` in "`price_history`", Known limits
  rewritten (Left open's lines).
- **`docs/agentic_dev/shared/dashboard.md`**: the note's wording; Known limits loses the 17:00 note.
- **`docs/agentic_dev/shared/jobs.md`**: the evening and 07:30 rows say they may send one line (one clause each, linking prices-and-closes).
- **`docs/agentic_dev/strategies/ib/states-more.md`** (24,749, near its cap): in "A closed run as a record", "A close day whose close is never
  stored stays not counted" becomes "A close day is stored and re-checked by the close jobs ([the catch-up](../../shared/prices-and-closes.md#the-morning-catch-up)); one never stored stays not counted";
  `lastClose` through `ibCloseAt` is no longer a closed-run rule there; net size about equal.
- **`docs/agentic_dev/strategies/ib/assumed.md`**: one clause in the flags section: a `no-close` day is judged again when its close is
  backfilled (the hook).
- **`docs/agentic_dev/strategies/ib/engine.md`**: decision 10's sentence.
- **`IbRunDetail.lastClose`**: its line in `docs/agentic_dev/strategies/ib/api.md` (where the detail's fields are listed; `web.md` is at its cap
  and is not touched).
- **`docs/agentic_dev/testing/e2e-mr-vr.md`**, **`docs/agentic_dev/testing/README.md`**: the smoke.
- **Design record**: one row in `docs/agentic_dev/strategies/ib/history.md`, "G9: closes (131.1–131.4, 131.6, 133.1, 133.2, 133.4, 140.4,
  141.5, 161.30, 171.7, #247)", pointing to this spec, `docs/superpowers/plans/2026-12-09-ib-closes.md` and
  `docs/superpowers/followups/2026-12-09-ib-closes-followups.md`. The topics in `docs/agentic_dev/shared/` link this spec on their `- Spec:` lines.
- **`docs/superpowers/followups/2026-11-27-runs-dashboard-followups.md`**: under "Closes and the evening job" the lines on the 17:00 figure,
  the missed session, whole-history reads, no Telegram signal, and "The standing note" are marked "changed by G9", linking the new followups.

## Deploy notes

- **No migration.** The server, the web app and the Telegram package change. `IB_ENGINE_VERSION` stays 5.
- **The first trading morning after the deploy** fetches every paused-only ticker at 07:30 (one request each) and fills any hole within the last
  ten sessions of every ticker fetched. Before deploying on a trading day, look at the IB Pending page: an active run with a `no-close` day in
  the last ten sessions may get one replacement orders message when that day's close is filled (the same message a chart read would cause).
- **The first evening a close fails three times** sends the 19:00 line; it shows on the System notices panel too.
- **The change log**: `docker logs <container> 2>&1 | grep '\[closes\] changed'` lists every close that changed; after some weeks it answers
  131.1's question (how often the 17:00 value is not final).
- **Keep the host's clock synced** (NTP on the Docker host): the evening guard reads the host's clock (D3).
- The Korean of the five texts goes to the owner's review (#224).
- **A ticker already without closes for more than six trading days** at the deploy is never named (its run is 7 or more): look at the
  dashboard's `missing` and `older` marks once after the deploy.

## Size

About 5 tasks (subagent-sized), one group, in this order:
1. The answer's `bars`, `insertMissingCloses`, the backfill in `fetchCloseOutcome`, the high's normalisation, the change log in `upsertClose` and
   `upsertBars`, `latestDate`; unit and DB tests.
2. `coveredTickers`, `closeDayOf`, `missingDays`; the catch-up's rule; the evening's closed close day; `storedCloseDates` and the lean wiring in
   `main.ts`; the kits' deps; tests.
3. The two lines (`noticeOnce`, `notifyDay`), `missingRun` and the final line (D5), the four catalog keys; tests.
4. 161.30 in `buildIbDetail`, the dashboard note (en/ko), the 141.5 and `upsertMany` doc lines; tests.
5. The smoke story, the moved stories, the agent docs, the followups, the design record.

## Left open

- **133.3, the calendar's covered years** (and an unscheduled closure it does not know): G11 (C7).
- **A gap warning on the plan** (140.4's complete fix): an old hole the provider never answers still leaves a reverse day's star price on an
  older close; the 07:30 line names it until it slides out of the five-day window (at most five mornings), then nothing does.
- **Holes older than ten sessions** are filled only by the bar cache; the window for the line and the extra fetch is five trading days.
- **A morning that stops before the catch-up** (a calendar conflict, a pipeline error) re-checks nothing; the next morning re-checks only its own
  `prev`, so a paused-only ticker can keep that one evening value.
- **An active run whose morning failed before its fetch** is not re-checked by the catch-up that morning (it counts as fetched).
- **A closed run's close day after the morning after** can still be rewritten by the bar cache or a split's refresh (G10's rules), not by G9's
  jobs.
- **Settling on a 17:00 close during the Korean day** stays possible and is not re-assumed when the morning corrects the close (D4; "Edit and
  book" exists).
- **Half days at 17:00, a fast host clock** (D3): not built; a provider-time check stays an idea.
- **No owner-visible count of changed closes** (decision 5): the log only.
- **The 19:00 line needs the 19:00 run**: a server down then sends none; the 07:30 line covers the day.
- **A close that never comes** (a long halt, a delisting, a symbol change; D5): named on five evenings and five mornings, then one final line,
  then nothing while its quiet fetches go on (4 requests a trading day) until a close arrives or its runs are closed. The final line is lost
  when the catch-up does not run on its one morning (a conflict, a pipeline error, the server down at 07:30), and can be said twice after a
  restart followed by a manual morning re-run that same morning. A symbol change is not followed: the owner closes the run and starts one on
  the new symbol.
- **Closing list:**
  - **#131**: 131.1, 131.2 (decisions 2, 3, 5), 131.3, 131.4, 131.6 (closed as decided, decision 8).
  - **#133**: 133.1 (decisions 6, 7), 133.2 (decision 1), 133.4 (decision 12); 133.3 open (G11).
  - **#140**: 140.4 by the backfill and the 07:30 line (decision 1); idea 140.7 built; the plan warning stays an idea.
  - **#141**: 141.5 closed as by design (decision 10).
  - **#161**: 161.30 (decision 9).
  - **#171**: 171.7 (decision 11).
  - **#247**: the close-day leftover (decision 4).
  - **D5** (no issue item; the builder check): decision 15.
