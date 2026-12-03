# The IB T rework: followups

Spec: `docs/superpowers/specs/2026-12-04-ib-t-rework-design.md`.
Plan: `docs/superpowers/plans/2026-12-04-ib-t-rework.md`.
Method document: `docs/superpowers/specs/2026-11-28-ib-v4-method.md` (decision D52, and the amended §§ 3, 4, 10, 11, 13 and 14).

## Deploy notes

- One migration, `0037_ib_reverse_price.sql`: `reverse_on_price`, BOOLEAN NOT NULL DEFAULT false, on `ib_runs`, `ib_cycles` and `ib_reverse_changes`. Every existing run, cycle and change row reads false, which is right (the box did not exist when they were written). It is applied at server start. Nothing else is migrated: T is not stored.
- Every IB figure is recomputed on the first read after the deploy: T, the daily budget, the mode of each morning, the runs list, the dashboard, `/status` and the cycle view's per-day books (they come from the same walk). A run that has sold at a loss, or bought with a fee, shows another T than before: the old figure was `shares × average ÷ (pool / N)`, the new one follows the cash each fill used. A run that has only bought shows the same T and the same budget as before, fee or no fee. A cycle that was in reverse mode by the cash trigger (`cash < pool / N`) may now be in normal mode, and the other way round: the reverse mode is judged again from T, the optional price trigger and the three stay conditions.
- `IB_ENGINE_VERSION` is 5. A log row written by an older engine is not checkable: its `checkable` is false and `GET /api/ib/runs/:id/log/:logId/check` answers 409 `ib-log-not-checkable`, the answer a row of a closed cycle gets. Old rows are shown as logged (the cycle view's head-row fields, the day detail's state and explanation); the web catalog keeps every key an engine-4 row can name (`ib.explain.t`, `ib.explain.returned`, `ib.explain.reverse-exit-test`, `ib.reason.cash`, `ib.budgetSource.unit`, `ib.budgetSource.cash`, `ib.statUnit`) and reads `unitCents` of an old state where a new one has `budgetCents`.
- On the deploy day the order day's plan can differ from the `morning` row of 04:30 (the run detail's `sent` reads `differs`), because the plan is computed with the new rule and the row was sent under the old one. Nothing is sent by itself: the next settle ("Filled as assumed" or "Edit and book"), confirm of a screenshot row or "Resend" sends the new orders as a replacement ("replace" line). The owner has test runs only, so no live order is at stake.
- New routes and fields: the settings route and the check route take `reverseOnPrice` (400 `invalid reverseOnPrice`); the run detail carries `cashAdjustable`, `reverse.onPrice` and `reverse.pending.onPrice`, and the plan carries `budgetCents` and `reverseOnPrice`; two new codes, 422 `ib-cash-after-buy` and 422 `ib-manual-not-split`.
- New strings (English and Korean): `ib-why-price` (Telegram; `ib-why-cash` is removed); in the web catalog `ib.explain.t-running`, `ib.explain.reverse-stay-test`, `ib.budgetSource.budget`, `ib.budgetSource.allCash`, `ib.budgetSource.quarterCapped`, `ib.reason.price`, `ib.statBudget`, `ib.reverseOnPriceLabel`, `ib.summary.reversePrice`, `ib.summary.reversePriceOn`, `ib.summary.reversePriceOff`, `ib.sim.reversePrice`, `ibErr.ib-cash-after-buy` and `ibErr.ib-manual-not-split`; reworded: `ib.explain.cash`, `ib.cash.hint`, `ib.blocked.noFunds` and Telegram's `ib-skipped-no-funds`, which now end "Close this run and start a new one."
- The Corrections tab loses the "Fix shares and price" button; the hold banner, the split banner and the expected-split banner keep theirs. The cash dialog loses its date field. A cash or manual correction stored before the deploy keeps counting in the books as it did.
- The three Infinite Buying settings forms have a new checkbox, "Also enter reverse mode when the last close falls below average × (1 − accepted volatility range)", off by default.

## Where the build departs from the design

- `withChange` changed shape. The design says it is "reworked: it answers the rows dated on or after d, or null when nothing changes". It is `withChange(parts, cycle, day, carried)` and answers those rows (`NewIbReverseChange[] | null`); the old `withChange(parts, cycle, row)`, which answered the parts with a row in them, became `partsWith(parts, rewrite)`, and the repository takes an `IbReverseRewrite` (`{ runId, cycleId, from, rows }`). `changeToWrite` is gone. The brief of Task 4 listed the two tests of `ib-reverse-save.test.ts` this renamed; the third, `ib-reverse-load.test.ts` "a threshold change row carries the box that applies on its day", was not listed, and was rewritten to `withChange` with the same five inputs and the same expected boxes.
- The decision-5 radius was larger than the design measured. The design counted "about 15 assertions" that post a cash correction mid-cycle or a manual one on a day with no split as a convenient write; the build changed 45 tests (counted after Task 5) in `http-ib-corrections.test.ts`, `http-ib-corrections-assumed.test.ts`, `http-ib-fills-assumed-cycle.test.ts`, `http-ib-split-answers.test.ts`, `http-ib-owner-split*.test.ts`, `http-ib-expected-split.test.ts`, `ib-booking-cycles.test.ts` and `ib-booking-cycle-end.test.ts`. Most seed the correction with `seedIbCorrection` (a direct repository write, the way an old stored correction exists) where the test is not about the route's refusal.
- Four tests of `http-ib-corrections-assumed.test.ts` were deleted, not rewritten: the four that posted a cash correction next to assumed days (a deposit was a convenient write there, and the new rule refuses it). One test takes their place, "cash after a booked buy and after an assumed buy ..." in the new `http-ib-corrections-rules.test.ts`, which pins the cash rule. The checks of a write next to assumed days that those tests used to exercise stay guarded by the two tests that write "a later assumed buy" in the same file and by `http-ib-fills-assumed-cycle.test.ts`. The plan had rewritten those three with a 2-for-1 split as the write; a split adds shares and removed the condition each test guards, so the review sent them back and they use a 4-for-5 reverse split (or, in the third, a manual correction on a split hold that sets exactly the shares the run holds), each proven by a temporary mutation that makes it fail.
- The test `ib-negative-shares: a manual correction below what a later sell needs` (`http-ib-corrections.test.ts`) runs on a held run now: the new rule refuses a manual correction that answers no split, before the books check, and a split hold allows it (decision 5(b)). Same sell, body and assertions; the controller ruled on it.
- Two assertions of `scripts/e2e-ib-reverse-more.ts` (`takeBackOnDay4`, `carryOver`) gained `onPrice: false` (see "Smoke"); the plan did not list them and the controller accepted them (shape only).
- `ib-reverse-repo-cases.ts` would have passed 300 lines, so the six price-trigger cases live in a sibling shared file, `ib-reverse-repo-cases-price.ts`, called from both repository test files; the route test of the price trigger is in `http-ib-runs-price.test.ts` for the same reason. `view.ts` gave its cycle views to `view-cycles.ts` (a re-export keeps the old import path).
- The simulator's route (`POST /api/ib/sims`) validates and stores `reverseOnPrice` with the other settings (Task 8); the design named the simulator's first-cycle row and its form, and the route is what carries the box between them.
- `IbReverseChoice`'s wording rule is a small function, `reverseChoiceWording(check, body)`, rather than a nested ternary, as the design said ("moot: the wording rule changes").

## The owner's rulings

Made during the plan review (2026-12-03) and written into the design:

- A run whose cycle ended with too little cash for a new one is closed by the owner, who starts a new run. The app does not close it by itself and no cash adjustment funds it; `ib.blocked.noFunds` and `ib-skipped-no-funds` say "Close this run and start a new one."
- The cash rule does not depend on the run's status: an active, a paused and a closed run alike accept a cash correction while the latest cycle has no buy and does not wait to be settled. A cycle that waits to be settled refuses it (`ib-cash-after-buy`): the owner settles the day first.
- The correction route keeps no status check (it had none); the rule above is the only guard, so a closed run whose latest cycle has no buy still accepts a cash correction.
- The fee rate stays the cycle's one value (decision 1 of the design): a fee-rate change re-judges every morning of the current cycle (see the known limits).

## Known limits

- **#206's removal-day window.** `useForSim` is written after the sim is stored, so a sim that fails writes nothing. The one window left: a sim run on the very day a told ticker's removal comes due (the 09:45 check) could have its candles removed between `barReady` and `simBars`. A ticker passes `barReady` only when its candles are fresh, collected by the job or by the popup's collect routes, which call `useForSim` themselves.
- **`useForSim` after the insert may throw.** When it throws after the sim was stored, the route answers an error although the sim is stored (it shows in the list). A catch inside `runIbSim` that logs it would fix that; not done.
- **A moved value is not re-checked against the reopened cycle's splits** (#219, unchanged). A reopened cycle keeps a moved threshold even when it lies outside the cycle's range for its splits; the replay still compares exactly, and the log check ignores a recorded value that does not fit and reads the schedule stored now.
- **Rounding at sells.** T is rounded half up to 10⁻⁹ of a turn at every sell and cash correction (decision 1, "Keeping T's fraction small"); buys are exact. The error is far below the three decimals shown and the tenths the threshold is compared in, but a hand calculation of a long cycle with sells may differ from the app's T in the ninth decimal.
- **A fee-rate change re-judges the cycle's earlier mornings.** The cycle has one fee rate: a change applies to every morning of the current cycle (the assumed fills' fees, the order sizing on `B / (1 + fee rate)` and stay condition 2). An earlier engine-5 log row of the cycle may therefore check `same: false` after a fee change. This is today's behaviour; there is no dated fee-rate history, and the log check does not fix a recorded fee rate. `ib-replay-price.test.ts` pins a fee change that flips an earlier morning through stay condition 2.
- **A close exactly on the price line is not below it.** Entry and stay condition 1 need the close strictly below `average × (1 − accepted volatility range)`; a close exactly on the line lets reverse mode end, where the old exit test needed a close strictly above it. One comparison and its tests if the owner wants "at or below".
- The timing numbers are for one shape of run (one cycle, 730 days, one `morning` row a day, no resends) and one request at a time (see "Limits of the measurement").

## What is left open

The three items of #219 that were decided to stay:

- A moved value (a reopened cycle's change rows) is not re-checked against the reopened cycle's splits (the first known limit above).
- No message is sent when a move drops the reopened cycle's later rows (the rows dated on or after the oldest moved row's day are deleted first).
- A run with many `resend` rows a day was not measured: the routes read more log rows for such a run. `scripts/measure-ib-routes.ts` was run again after this change (below) on the same one-row-a-day shape; if a route is ever over the bar, the levers are the ones listed in `docs/superpowers/followups/2026-12-03-ib-reverse-followups-followups.md`.

The deferred minors of the reviews of this branch, not fixed:

- Task 1: no test for a cash correction to 0 or less (T becomes N) or a sell from 0 shares (T becomes 0); `ibBudgetCents` answers a negative cash as it is; the 730-day bound test of T's denominator is near-tautological (`ib-sim-scale.test.ts`, 1.8 s, is the real guard).
- Task 2: `http-ib-log.test.ts` inserts a log row with `engineVersion: 1` (a parse-only test).
- Task 3: the fake `ibCycleRepo.open` stores `reverseOnPrice: false` as a key when it is passed (no caller passes it); the fake's `applyRewrite` finds ids by a quadratic scan (tests only).
- Task 4: stale doc comments in `settings-check.ts` ("the threshold change", "the key"); the "carried and the cycle not ended with no funds" condition is written twice (`runs.ts`, `settings-check.ts`); the take-back's closed check runs after `ensureCycle` and may open a closed run's next cycle first; the second half of `ib-reverse-take-back.test.ts` asserts rows only, not the run's values.
- Task 5: no test posts a cash correction on a closed run whose latest cycle has no buy (the status-independence ruling); the title of the test at `http-ib-corrections.test.ts:34` says "from its date" though the date is no longer read; `cashLanding`'s `waiting` argument never decides in a reachable state (a waiting cycle has bought, so `cycleHasBuy` already refuses it), kept as the design says.
- Task 6: `IbSummary.tsx` chooses the label by `typeof budgetCents` and the value by `??` (`IbLogState.tsx` uses one ternary); `IbReverseChoice` types its body as `object`; no test for a closed run with a pending box change (no button, the box named).
- Task 7: the title of a test in `IbCorrectionsPanel.test.tsx` promises "the banners keep theirs" but asserts nothing about banners; the JSX of the new block in `IbRun.tsx` is laid out oddly; a new test in `IbOrdersPanel.test.tsx` repeats the edited `it.each` row.
- Task 8: `IbSimRun.test.tsx` duplicates the mount of the "stored before the setting" case; the sim HTTP case does not pin that `false` is stored (or absent) when the box is not sent.
- Task 9: the held text of `IbSimPrepare.tsx` is built with `t(...)` beside `ibSimFailure`, which already maps `ticker-held`.
- Task 10: `scripts/e2e-ib-price.ts` hard-codes 100 shares in the sell-size arithmetic (it could read them from the ledger) and its plan-side check does not assert the order's side (the message line pins it).

## Measured

Taken after Task 10, on the new rule (T a running figure of the cycle's fills, the normal budget cash divided by N − T, the optional price trigger for reverse mode), with the same script and the same price story as `docs/superpowers/followups/2026-12-03-ib-reverse-followups-followups.md`. The owner's bar is 500 ms at most per request.

```
TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/measure-ib-routes.ts
```

The script made its scratch database `st_measure_<random>` and dropped it again (`SHOW DATABASES LIKE 'st_measure_%'` is empty afterwards). One warm-up, then 5 timed calls per route (the request through `app.request`, the body read, whole milliseconds):

| Route | Min ms | Max ms | Over 500 ms | Before (min / max) |
| --- | --- | --- | --- | --- |
| `POST /api/ib/runs/:id/settings/check`, threshold 125 (flips the order day; the script picks the first threshold that flips it, so the value moved with T: it was 120 before) | 60 | 64 | no | 54 / 60 |
| `POST /api/ib/runs/:id/settings/check`, fee only | 43 | 53 | no | 40 / 53 |
| `GET /api/ib/runs/:id/cycles` | 41 | 75 | no | 51 / 69 |
| `GET /api/ib/runs/:id/cycles/1/days?offset=0&limit=10` | 97 | 118 | no | 109 / 123 |
| `GET /api/ib/runs/:id/cycles/1/days?offset=360&limit=10` | 102 | 114 | no | 104 / 134 |
| `GET /api/ib/runs/:id/cycles/1/days/2025-06-16` (the 365th day) | 41 | 57 | no | 30 / 42 |
| `GET /api/ib/runs/:id` (context) | 282 | 312 | no | 276 / 299 |
| `POST /api/ib/runs/:id/settings`, no key, no flip (context) | 43 | 61 | no | 39 / 52 |

The slowest route is the run page's own read, `GET /api/ib/runs/:id` (312 ms at most), as before; of the routes this work is about, the cycle view's day page at 118 ms. No route is over the bar, so none was optimized. The numbers moved by a few milliseconds either way, which is the noise of two runs of the script on one machine; the settings check with a flip is about 6 ms slower at its minimum (the check replays the proposal with the new rule, which carries T as a fraction), well inside the bar.

The price story is the one of the earlier measurement (731 trading days from 2024-01-02, the order day D is 2026-11-30, pool 1,000,000.00, 20 splits, take-profit 10%, fee rate 700 ppm, the default threshold), so the figures that depend on the rule moved: the plan for D is second-half, T 12.641, 197,531 shares (it was T 12.147, 317,622 shares), 118 reverse days in 2 stretches (it was 114), 731 days with fills (it was 713 of the 731), 3 open assumed days, 11,861 fills stored (the sim has 11,955; it was 11,563 and 11,657), 731 log rows, 178 candles of 30 minutes and 1,342 of 1 hour. The script's sanity check, that the run page's plan for D equals the sim's day D, passed.

Machine: Intel Core Ultra 5 250K Plus, 18 CPUs (`lscpu`), 64 GB memory; Bun 1.4.5; MariaDB 11.8.10 (the test container, same host).

Limits of the measurement are those of the earlier one: one price path, one `morning` row a day and no resends, one request at a time on a warm connection pool, in process, with no network in front of it.

## Smoke

`TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts`: `e2e OK — 1346 assertions passed` at HEAD of Task 10 (1334 before this work, 12 more from the new step `scripts/e2e-ib-price.ts`).

Four existing smoke assertions were changed by Task 10:

- `scripts/e2e-ib.ts`, day 6: the `returned === true` clause is dropped and the label is now "day 6: normal mode again (second half): the close is above the line, the cash buys a share and T is 17.500" (the returned-from-reverse flag is gone).
- `scripts/e2e-ib-reverse.ts`, day 4: the `plan.returned === true` clause is dropped and the label is now "day 4: normal mode again (second half), with the normal lines" (the flag is gone).
- `scripts/e2e-ib-reverse-more.ts`, `takeBackOnDay4`: the expected `reverse` of the run detail gains `onPrice: false` in the value and in `pending` (`{ aboveTenths: 190, isDefault: true, onPrice: false, pending: { from: R(5), aboveTenths: 180, isDefault: false, onPrice: false } }`).
- `scripts/e2e-ib-reverse-more.ts`, `carryOver`, "cycle 1 holds the moved change ...": the expected `pending` gains `onPrice: false` (`{ from: R(5), aboveTenths: 180, isDefault: false, onPrice: false }`).

The last two are shape-only (`onPrice` is the field `reverseView` gained; the values and the intent are unchanged).

## The demo seed

`bun run --cwd apps/web build`, then `bun scripts/demo-seed.ts st_demo_ib_t --at 2026-11-30T10:00:00-05:00`: `195 checks passed`, as the spec's prototype had (195 of 195), with no change to any `scripts/demo-seed*.ts` file (no check encoded the old T or budget). The scratch database was dropped afterwards (`SHOW DATABASES LIKE 'st_demo_ib_t'` is empty).
