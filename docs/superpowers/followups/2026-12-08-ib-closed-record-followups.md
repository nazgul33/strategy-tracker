# IB closed run as a record (G10): followups

Spec: `docs/superpowers/specs/2026-12-08-ib-closed-record-design.md`.
Plan: `docs/superpowers/plans/2026-12-08-ib-closed-record.md`.
Agent docs: [closed run as a record](../../agentic_dev/strategies/ib/states-more.md#a-closed-run-as-a-record), [the paused line](../../agentic_dev/strategies/ib/telegram-days.md#the-paused-line), [writes](../../agentic_dev/strategies/ib/writes.md), [splits](../../agentic_dev/strategies/ib/splits.md), [split pairs](../../agentic_dev/strategies/ib/split-pairs.md), [cycle view](../../agentic_dev/strategies/ib/cycle-view.md), [day log](../../agentic_dev/strategies/ib/day-log.md), [web](../../agentic_dev/strategies/ib/web.md), [api](../../agentic_dev/strategies/ib/api.md), [migrations](../../agentic_dev/shared/migrations.md), [the IB smoke](../../agentic_dev/testing/e2e-ib.md).

Issues: #153 and #167 close with this work (through the PR's keyword); #139, #161 and #244 stay open (the closing list below, with its evidence). #224 (the Korean texts) is referenced, not closed.

## Deploy notes

- **One migration, 0042.** The server, the web, the bot and the Telegram package change. `IB_ENGINE_VERSION` does not change.
- **Before the deploy**, run on production (the close date does not exist yet, so the queries use the backfill's estimate):
  - **Q1, books that change**: closed runs with an unanswered split dated after the estimate.

    ```sql
    SELECT s.id, s.name, s.ticker, p.effective_on, p.numerator, p.denominator, p.source,
      GREATEST(c.latest_start, COALESCE(d.last_sent, c.latest_start), COALESCE(f.last_fill, c.latest_start)) AS closed_on
    FROM strategy_runs s
    JOIN ib_runs i ON i.run_id = s.id
    JOIN (SELECT run_id, MAX(start_date) AS latest_start FROM ib_cycles GROUP BY run_id) c ON c.run_id = s.id
    LEFT JOIN (SELECT run_id, MAX(trade_date) AS last_sent FROM ib_day_logs WHERE kind IN ('morning','resend') GROUP BY run_id) d ON d.run_id = s.id
    LEFT JOIN (SELECT run_id, MAX(filled_on) AS last_fill FROM ib_fills GROUP BY run_id) f ON f.run_id = s.id
    JOIN price_splits p ON p.ticker = UPPER(TRIM(s.ticker))
    WHERE s.status = 'closed'
      AND p.effective_on > GREATEST(c.latest_start, COALESCE(d.last_sent, c.latest_start), COALESCE(f.last_fill, c.latest_start))
      AND NOT EXISTS (SELECT 1 FROM ib_corrections x WHERE x.run_id = s.id AND x.kind <> 'cash' AND x.effective_on = p.effective_on);
    ```

    Each row is a closed run whose latest-cycle books lose that split after the deploy (its shares go back to the pre-split count; with
    decision 11 every close it reads is before the split and read on the old basis; a cycle waiting on it stops waiting). Expected: test runs only. The owner looks at each before the deploy; no
    row needs a fix to deploy, since the new figures are the record the owner chose.
  - **Q2, writes that become locked**: corrections of every kind dated after the estimate, cash included (they stay counted, but cannot be
    taken back), and waiting screenshot rows dated after it (they can no longer be confirmed; they can be rejected). Cash is in the query
    because before G10 a closed run accepted cash; a withdrawal dated after the backfilled close would read on mixed bases (the replay
    stops at the estimate, the books line counts every correction).

    ```sql
    WITH est AS (
      SELECT s.id AS run_id,
        GREATEST(c.latest_start, COALESCE(d.last_sent, c.latest_start), COALESCE(f.last_fill, c.latest_start)) AS closed_on
      FROM strategy_runs s
      JOIN ib_runs i ON i.run_id = s.id
      JOIN (SELECT run_id, MAX(start_date) AS latest_start FROM ib_cycles GROUP BY run_id) c ON c.run_id = s.id
      LEFT JOIN (SELECT run_id, MAX(trade_date) AS last_sent FROM ib_day_logs WHERE kind IN ('morning','resend') GROUP BY run_id) d ON d.run_id = s.id
      LEFT JOIN (SELECT run_id, MAX(filled_on) AS last_fill FROM ib_fills GROUP BY run_id) f ON f.run_id = s.id
      WHERE s.status = 'closed'
    )
    SELECT 'correction' AS what, x.run_id, x.id, x.kind, x.effective_on AS day, e.closed_on
    FROM ib_corrections x JOIN est e ON e.run_id = x.run_id
    WHERE x.effective_on > e.closed_on
    UNION ALL
    SELECT 'waiting row', w.run_id, w.id, w.side, w.filled_on, e.closed_on
    FROM ib_pending_fills w JOIN est e ON e.run_id = w.run_id
    WHERE w.status = 'pending' AND w.filled_on > e.closed_on;
    ```

  - **Q3, displayed figures that change (D5)**: every closed run with a close stored for its ticker after the estimate. Its page, the runs
    list and the Pending page then read it as of the estimate: the value line at the newest close on or before it (Q3's `close_then`, not
    `close_now`), `lastClose`, the previous closes, T and mode of the morning after it. Expected: nearly every closed run whose ticker is still
    read; this is the change D5 asks for, and no row needs a fix. A row whose `closed_on` is clearly earlier than the day the owner really
    closed the run (orders sent and nothing booked for days after) is the one to look at: its reading stops at the estimate.

    ```sql
    WITH est AS (
      SELECT s.id AS run_id, s.name, UPPER(TRIM(s.ticker)) AS ticker,
        GREATEST(c.latest_start, COALESCE(d.last_sent, c.latest_start), COALESCE(f.last_fill, c.latest_start)) AS closed_on
      FROM strategy_runs s
      JOIN ib_runs i ON i.run_id = s.id
      JOIN (SELECT run_id, MAX(start_date) AS latest_start FROM ib_cycles GROUP BY run_id) c ON c.run_id = s.id
      LEFT JOIN (SELECT run_id, MAX(trade_date) AS last_sent FROM ib_day_logs WHERE kind IN ('morning','resend') GROUP BY run_id) d ON d.run_id = s.id
      LEFT JOIN (SELECT run_id, MAX(filled_on) AS last_fill FROM ib_fills GROUP BY run_id) f ON f.run_id = s.id
      WHERE s.status = 'closed'
    )
    SELECT e.run_id, e.name, e.ticker, e.closed_on,
      (SELECT MAX(h.trade_date) FROM price_history h WHERE h.ticker = e.ticker AND h.trade_date <= e.closed_on) AS close_then,
      (SELECT MAX(h.trade_date) FROM price_history h WHERE h.ticker = e.ticker) AS close_now
    FROM est e
    WHERE EXISTS (SELECT 1 FROM price_history h WHERE h.ticker = e.ticker AND h.trade_date > e.closed_on);
    ```

    (`price_history` holds `ticker` and `trade_date`, `apps/server/src/db/schema.ts`; it is adjusted for the provider's splits, which is why
    decision 2's denial is still needed for the closes the run keeps.)
  - The D3 change (closed runs counted by removals and merges) and R3 (no cycle opened after the close) change nothing stored and need no
    query: by the backfill, no stored cycle starts after its run's estimate.
- **After the deploy**: `SELECT s.id FROM strategy_runs s JOIN ib_runs i ON i.run_id = s.id WHERE s.status = 'closed' AND i.closed_on IS NULL;`
  must return no row.
- **A Telegram button** sent before a close and pressed after it for a later day gets the new reply.
- The Korean of every new text goes to the owner's review (#224).

- **The keys of that Korean review (#224):** `ib-paused-day`, `ib-paused-day-one`, `ib-status-paused`, `ib-status-held`, `ib-closed-after`, `ib.closedRecord`, `ib.laterSplitClosed`, `ibErr.ib-run-closed-after`, `ibErr.ib-run-closed` (reworded).
- **After the deploy**, the query above (`closed_on IS NULL` on a closed run) must return no row; the backfill is stored once, so a run closed from now on stores its own date.

## Where the build departs from the design

The ten points of the plan's "Where the spec is wrong or silent":

1. **The detail's `lastClose`**: `buildIbDetail` gives a closed run its newest close as `{ date, close: ibCloseAt(newest, sliceOf(parts, cycle).priceSplits, morning.date) }`; the raw stored close would be on the new basis after a later provider split (measured 1.50 for 3.00). Every other run reads it as before.
2. **The settings route**: `POST /api/ib/runs/:id/settings` caught only `IbBadInput`; it now answers 409 `{ error: e.kind }` for a `DomainError` (Task 6).
3. **`db-migration-0042.test.ts`** runs on a real scratch database `st_mig42_<rand>_<rand>` (created, migrated and dropped as `db-sim-list.test.ts` does), not in a rolled-back transaction on `st_test`, because the backfill is an unscoped `UPDATE`. The database is listed in `docs/agentic_dev/testing/unit-and-db.md` and the AGENTS.md test matrix.
4. **`splitStates` and `bookedSliceOf`** take `Pick<…> & { run: ClosedRun }` (`ClosedRun = Pick<IbRunRow, 'status' | 'closedOn'>`); the simulator's `cycleRecord` passes `run: { status: 'active', closedOn: null }`.
5. **`brokenBy` and `endedBy`** judge each run at `asOfDay(p.run, target)`, so a closed run is not replayed to the live order day.
6. **`logPaused`** answers `Promise<number>` (`openDays(assumption(parts, cycle))`), so the paused line reads the open days under the lock the row was written under; `pauseForSplit` ignores it.
7. **The owner-split test files** that close a run with `updateStatus(x, 'closed', null, <date>)` date it the day before the split (no assertion changes); the on-the-day cases are in `apps/server/test/http-ib-owner-split-closed.test.ts` and `apps/server/test/ib-split-merge-closed.test.ts`.
8. **Smoke step 7** (the owner's split on a live run) is a 3-for-2 dated day 3, entered at 09:00 on day 3, with the paused first run's sale typed at 09:30 (an owner's 2-for-1 near the provider's 2-for-1 of day 4 is a pair, and a typed fill settles its day).
9. **Smoke step 2**: the second, live run on IBCL gets its orders at the same pass; exactly one message names the first run, and it is `ib-paused-day-one` whole.
10. **"Storing C's close moves it once"**: at 10:00 on C the order day is C; after 16:00 it is C + 1, which also counts C's assumed fills; the frozen reading is taken with the clock past 16:00 on C (the smoke's step 4).

The Builder's calls:

- **`closed.ts` imports nothing from `split-others.ts`** (it checks `active`/`paused` itself), so `load.ts` -> `closed.ts` stays acyclic.
- **`IbClosedAfterError` lives in `write-errors.ts`**; `removeIbSplitAnswer` lets it through its `ib-cycle-closed` rewrap.
- **`setIbStatus` passes `now.today` only for `closed`**; `updateStatus` stores it with `COALESCE`, so the first close date stays.
- **`isLive` stays** (used by `wire/ib-split-fraction.ts` and `enterIbSplit`); `liveParts` became `partsOn(runs, repos, target, day)` (runs with `countsOn(r, day)`); `earliestSplitDay` keeps live runs only (a counted closed run can only lower the bound, and the bound does not change: F9).
- **The entry from another run keeps `ib-split-breaks-run`** (the spec's R1 says `ib-split-in-use`); the code is the truth, R1's substance holds.
- **The spec's "contains C"** equals the plan's "latest or lastFill >= C" (the view's `endDate` is the last fill).

The controller's rulings and authorised changes while the plan ran (`.superpowers/sdd/2026-12-08-ib-closed-record/progress.md` is the record):

- **The `st_test` repair** (Task 1): the planner's prototype had applied its draft 0042 to `st_test` (column `ib_runs.closed_on`, empty, and a `__drizzle_migrations` row id 43); the implementer deleted that row and dropped the empty column, nothing else touched. Any other checkout sharing `st_test` with its own 0042 meets the mirror-image problem.
- **Task 3's settings-save clamp** (`updateIbSettings` dates a save as of the close) and its test `apps/server/test/ib-closed-settings-save.test.ts` were changed by Task 6: the same call is refused with 409 `ib-run-closed` and nothing is stored; the `asOfDay` clamp stays (dead for a closed run, harmless).
- **Merge or apart with no pair on a closed run** answers `ib-run-closed` (was `ib-split-no-pair`): R2's refusal comes first.
- **Task 7's unanswered-assumed split** (reverted after the final review, back to the spec): Task 7's fix round had `movesPastClose` also catch a counted closed run that assumes the owner's split with no answer and would find it after its `closedOn`. The final review ruled it back to decision 6 and D3 ("checked like a live one"): such a run is checked like a live run and the merge goes through when its books still pass (`ib-split-in-use` naming it, and the automatic merge asking, only when they break); a closed run whose answer the merge would move past its close keeps being refused.
- **Task 8's smoke checks** in `scripts/e2e-ib-candles-end.ts` (day 12 and day 13) now expect exactly the paused line (whole text, with 2 and 3 waiting days) and still no orders; the count of `ok` calls is unchanged. D4 working as designed on a paused run with open days.
- **Task 9's Confirm all**: a refused row of `ib-run-closed-after` carries `closedOn` (`IbRefusedRow`, `apps/server/src/domain/ib/pending-all.ts`) and the summary passes it, so one exact text names the date everywhere.
- **Task 10's step swap**: the removal of the owner's split is attempted before "Filled as assumed" (the booking would otherwise remove the need for the split, and the removal would succeed); orders messages are matched by head and rows (the provisional reference and the ladder rows are not modelled by the single-ladder helper), the paused line and the `/status` block whole.
- **The owner's split entry on the closed run is not in the smoke** (covered by `apps/server/test/http-ib-closed-refusals.test.ts` and `apps/server/test/http-ib-owner-split-closed.test.ts`).
- **Changed existing assertions** (each authorised in its task): `apps/server/test/db-ib.test.ts` (key list gains `closedOn`), `apps/server/test/http-ib-runs.test.ts` (`closedOn: null`), seven typecheck fixtures `closedOn: null`; `ib-view.test.ts`, `ib-split-merge-ended.test.ts` (`afterClose: false`), `http-ib-log.test.ts` (a new `LATER` for the two `laterSplits` assertions; `SPLIT` stays because another assertion matches `assumedSplits`); the smoke's `Later` literals (`scripts/e2e-ib-splits.ts`, `scripts/e2e-ib-end.ts`); `http-ib-corrections-rules.test.ts` (a closed run takes no cash: 409 `ib-run-closed`, `cashAdjustable` false); `ib-split-others.test.ts` (4th argument `DAY`); `wire-ib-status.test.ts` (the paused run listed in `/status` and `/orders`); `packages/telegram/test/ib.test.ts` (`paused: null`); `apps/web/src/components/ib/IbReverseLine.test.tsx` (the reworded `ib-run-closed` text); `scripts/e2e-ib-candles-end.ts` (the paused line).
- **Test-text departures** the reports record: Task 3 (wire bigints are strings; `plan.date` not asserted; the Saturday run read at Monday 17:05; the evening compare leaves out the blanked plan fields and pins them), Task 5 (the Undo answers 200, not 204; fixtures store the closes halved after the split; `settleAsAssumed`'s changed `landing` call is unreachable with a date after C and has no test), Task 7 (a merge test closes B on 12-04, not 12-03, so the books check is reached; F9's test asserts that the live runs' bound still refuses).
- **`web.md` is at 25,586 of 25,600 bytes**; a later group that grows it splits the section "A closed run on the page" out into a topic file of its own.
- **The F-rulings of the pre-flight scan** (`.superpowers/sdd/2026-12-08-ib-closed-record/preflight.md`) are adopted as written.

## Known limits

The spec's "Left open" list:

- **A close day whose close is never stored**: a run closed alone on its ticker; the close catch-up and the bar job read live tickers only, so the close day stays not counted and the owner books it by hand (decision 11). Including a closed run's close day in the catch-up until it is stored is a later item.
- **A backfilled close date earlier than the real close**: the estimate is usually a lower bound, not always (an evening `resend` row is dated the next day, so it can be a trading day after the real close); a run whose estimate is earlier (Q3) reads as of its last orders, fill or cycle start. Only its value and closes stop earlier than the day the owner pressed Close.
- **Paused runs and the split calendar**: the calendar read (`apps/server/src/pipeline/split-calendar.ts`) and the 04:30 split ask (`askForSplits`) cover active tickers only, so a paused run alone on its ticker can miss a split.
- **Paused runs and unpinned screenshots**: unpinned intake lists active runs only (`activeCandidates`); a paused run's screenshot must be uploaded from its page.
- **A waiting row dated after the close** is listed on the Pending page with no mark; only its confirm says it is refused.
- **A pair only closed runs touch** whose automatic merge asks: nobody can decide it, since the decision is refused from a closed run. It changes nothing a live run reads; a live run on the ticker that touches it can still decide.
- **Answers and cash corrections stored after the backfilled estimate** (Q2) stay counted and locked; read as of the morning after the estimate, the replay does not apply such an answer yet, while the books line (`ibBooks` over every correction) does, so its value line can mix the two bases. Q2's rows are the ones to look at; expected none.
- **A closed run with no date** (made by tests only: `updateStatus(x, 'closed', null)`) has no cut-off: `closedOnOf` is null, so it is read, written and counted as a run that is not closed, except that it takes no cash, settings or owner's split change (`status` decides there).

What the plan, its reviews and the execution added:

- **`settleAsAssumed`'s `landing` call** is defensive: a closed run reads assumed days only up to C, so a date after C cannot reach it.
- **A close dated between two cycles** (C before the next cycle's start) is covered by `nextCycleAt` (no cycle opens after C) and by the backfill (`GREATEST` includes the latest start); the review checked it.

## Left open

- **The Korean of the new texts**: #224.
- **For the owner, `README.md` (the owner's document) is stale or silent in these places** (line numbers at 9cfad4a; the build did not edit it):
  - Line 163 (`/status` — current runs with held buckets and cash; `/orders` — today's open orders): `/status` and `/orders` now also list the owner's paused runs (a paused or held line after the run line); a closed run is still left out.
  - Lines 216 to 246 ("Infinite Buying: unbooked days run on assumed fills", "A screenshot"): silent on the paused run's one 04:30 line on a day with days to settle ("… paused, so no orders go out today. N days wait to be settled on the run page."), on a closed run being a record (nothing dated after its close day can be booked or confirmed, splits after it are only listed on the Cycles tab, it takes no cash, settings or owner's split change) and on a waiting screenshot row dated after the close (it can be rejected, not confirmed).
  - Line 390 ("A run that is paused or blocked when the price arrives is not sent later by itself either; press **Resend**."): still true for the orders; a paused run's days to settle now get the one paused line.
- **Hygiene**: the stale `apps/server/dist/src/domain/ib/split-others.d.ts` still names `liveParts` (untracked build output).

## Measured

At 9cfad4a (the head of Tasks 1 to 11), `export PATH=$HOME/.bun/bin:$PATH`:

| Run | Baseline (0fc4501 plus the prototype, the plan's "Measured") | G10 |
| --- | --- | --- |
| `bun run typecheck` | clean | clean |
| `bun test` | 8581 pass at Task 1 (437 skip) | 8663 pass, 437 skip, 0 fail (9100 tests, 942 files) |
| DB suite (`TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`) | 8953 pass, 0 fail (916 files) | 9042 pass, 0 fail (942 files) |
| Smoke (`scripts/e2e.ts`) | 1528 | 1557 (+29: IBCL; no existing assertion count changed; recorded by Task 10, not rerun by Task 12) |
| Demo seed | 195 checks | 195 checks (the controller at 9cfad4a, absent first, web build ok, dropped after) |

The blast radius, as the plan measured it with a throw-away prototype (see "Measured" in the plan): the DB suite failed only the assertions listed in the plan's table (the key list of `db-ib.test.ts`, the runs-list `toEqual`, the `afterClose` literals, the closed run's cash, the paused run in `/status` and `/orders`); the smoke changed by two literals (`afterClose`) with its count unchanged, then by the two paused-line checks of IBCN; the owner-split files passed unchanged when the closed run's date was before the split; the C3 filter changed no existing assertion; no Korean twin or call count changed elsewhere. None was skipped, loosened or weakened; the changed ones are listed above and in each task's report.

- **Final checks** (after the final review's fixes, `f640d15`): `bun run typecheck` clean; `bun test` 8667 pass / 437 skip / 0 fail; the DB suite 9046 pass / 0 fail; the smoke `e2e OK — 1557 assertions passed`; the demo seed 195 of 195 checks (scratch database `st_demo_ib_g10` dropped).

## The PR's closing list, with evidence

Every item of #153, #167, #139, #161 and #244 that G10 owns is mapped below to the work that covers it.

### #153 closes

Its three bullets are 153.1 to 153.3 (a split recorded after the close is assumed in the run; the cycle lists no later-split remark; its log rows show none):

- **153.1** (a split after the close is assumed): Task 2. `apps/server/test/ib-splits-closed.test.ts`, `apps/server/test/ib-closed-as-of.test.ts` (Task 3: the books, value, `lastClose`, T and mode do not move), the smoke's IBCL story (`scripts/e2e-ib-closed.ts`).
- **153.2** (the cycle lists no remark): Task 4. `apps/server/test/ib-view-later-splits.test.ts` (`afterClose`; a denied split and the cycle's own answer are skipped).
- **153.3** (the log rows show none): Task 4. `apps/server/test/http-ib-log-closed.test.ts`.
- The issue's questions are decided by the spec: a closed run stops assuming splits; from the stored day it closed (0042, backfilled for runs closed before: `apps/server/test/migration-sql-ib-closed.test.ts`, `apps/server/test/db-migration-0042.test.ts`); and "fills and corrections on a closed run are accepted" is #139.6.

### #167 closes

167.4 was its last open item (167.1 and 167.3 by G4; 167.2 by G6; 167.5 to 167.7 by G8):

- **167.4** (a paused run gets no morning message and `/status` lists active runs only): Task 8. `apps/server/test/ib-day-paused-line.test.ts` (the one 04:30 line), `apps/server/test/wire-ib-status.test.ts` and `apps/server/test/wire-ib-status-paused.test.ts` (`/status` and `/orders` list paused runs), `packages/telegram/test/ib-paused.test.ts`, the smoke's IBCL story and the paused-line checks of `scripts/e2e-ib-candles-end.ts`.

### #139 stays open

- **139.6** (fills and corrections on a closed run are accepted): done. Tasks 5 and 6. `apps/server/test/http-ib-closed-writes.test.ts` (a write dated after the close: 422 `ib-run-closed-after`), `apps/server/test/http-ib-closed-pending.test.ts`, `apps/server/test/http-ib-closed-refusals.test.ts` (cash, settings, owner's splits: 409 `ib-run-closed`), `apps/server/test/wire-ib-actions-closed.test.ts`, the smoke's IBCL story.
- **139.1** (a cash correction funding a cycle that could not be), **139.2** (a withdrawal dated an end morning) and **139.4** (typing fills out of order across a sell-out): no recorded resolution in `docs/superpowers` (139.3, 139.5 and 139.7 by G2 and G8, see their followups). The controller confirms before the PR; close #139 only with evidence for each.

### #161 stays open

- **161.29** (`laterSplits` includes splits the run denied): checked off. Task 4. `apps/server/test/ib-view-later-splits.test.ts` (the closed-run case with a denied split). Its other bullets belong to other groups.

### #244 stays open

- **223.4 and N4 (D4)** (removing an owner's split, and the merge, check only active and paused runs; a closed run that relied on the split can find its cycle ended on it): ticked. Task 7. `apps/server/test/http-ib-owner-split-closed.test.ts`, `apps/server/test/ib-split-merge-closed.test.ts`, the smoke's IBCL story (step 7, the removal refused with `ib-split-in-use`, `runs: [closed run]`).
- **"The Cycles tab lists the end morning M under k+1 …"**: only the `laterSplits` part is done (Task 4: `afterClose`, the cycle's own answer skipped, `apps/server/test/ib-view-later-splits.test.ts`); the item stays open with a note (the day lists still carry M under k+1).
- **The Korean review** (#224): `ib-paused-day`, `ib-paused-day-one`, `ib-status-paused`, `ib-status-held`, `ib-closed-after`, `ib.closedRecord`, `ib.laterSplitClosed`, `ibErr.ib-run-closed-after`, `ibErr.ib-run-closed`.
