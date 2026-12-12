# The reverse-threshold follow-ups: followups

Spec: `docs/superpowers/specs/2026-12-03-ib-reverse-followups-design.md`.
Plan: `docs/superpowers/plans/2026-12-03-ib-reverse-followups.md`.

## Deploy notes

- No migration. Carry-over changes `cycle_id` of existing `ib_reverse_changes` rows; take-back deletes a row and writes `ib_runs.reverse_above_tenths`. No schema file and no file under `apps/server/db/migrations/` changed.
- One more route: `DELETE /api/ib/runs/:id/reverse-changes/:date` (404 `not found`, 409 `ib-run-closed`, 409 `ib-cycle-closed`, 404 `not found`, 409 `ib-reverse-change-applies`, 204). The run detail gains `reverse`, and the web ignores a server that has none (no line).
- A reopen now moves existing change rows: from the deploy on, taking back the fill a cycle ended on moves that cycle's rows to the reopened cycle, which drops its own rows dated on or after the oldest moved row's day. Reopens made before the deploy deleted the rows and nothing brings them back.
- New strings: `ib.summary.reverse`, `ib.summary.reverseDefault`, `ib.summary.reverseFrom`, `ib.summary.reverseTakeBack`, `ib.summary.reverseGone`, `ibErr.ib-reverse-change-applies`, `ibErr.ib-run-closed`, `ib.reverseChoice.entersSettings`, `ib.reverseChoice.leavesSettings`, `ib.invalidReverseAboveSplits` (English and Korean).

## Where the build departs from the design

- `updateIbSettings` now judges the owner's choice itself, so its answer changed from `boolean` to `{ honoured, changeOn } | null`. Six assertions of `apps/server/test/ib-reverse-save.test.ts` (lines 66, 109, 149, 164, 184, 204) read the old answer and were rewritten to the exact new one; `setup()` there stores the closes of 2026-12-07 and 2026-12-08 so that its plan is not blocked, and `ib-reverse-carry.test.ts` (written in Task 1) was made stricter for the same reason. The shared case "deleting a cycle deletes its change rows and no other" was rewritten into the move rule. No other existing test changed.
- `reverseChoiceApplies` and `blockedNow` live in `domain/ib/plan-blocked.ts` and take the plan's read, not the run: `reverseChoiceApplies(run, deps)` called `readForPlan` from `runs.ts`, and `runs.ts` importing the module that holds it would be a cycle. The callers read the plan themselves.
- #214 has no server part (the design's revision drops `cause`): the modal words the flip by the check's `deferrable`, with no new field and no extra replay.
- `repos-ib.ts` and `ib-fakes.ts` are near 300 lines, so the move of the change rows (`moveReverseChangesOnDelete`) and the take-back write are in `db/repos-ib-reverse.ts`, and the fake's move and take-back are in `ib-fakes-reverse-repo.ts`; two lines of `ib-fakes.ts` change: the fake's construction (it is given the runs) and the call in `deleteById` (the move, before the splice).
- The notify helper is `httpNotify(deps)` in `http/routes/ib-entries.ts` and returns `BroadcastDeps<number>`, which `sendChangedOrders` and `sendIbOrders` both take; the settings, reference, entries and log routes use it.
- The smoke's helpers (`saveBody`, `check`, `save`, `changes` with an optional cycle seq, `mark`, the story's days) moved unchanged into `scripts/e2e-ib-reverse-kit.ts`, imported by `e2e-ib-reverse.ts` and `e2e-ib-reverse-more.ts`, so that the two files do not import each other. No assertion of the smoke changed.
- Task 8, the speed-ups, did not run: every timed route is under 500 ms (see "Measured"). No lever was applied, so there is no `listLight(runId, from?)`, no `cycleDayPage` and no skipped second replay in the check, and AGENTS.md does not describe any. Issues #215 and #209 need no change at this size.

## Known limits

- **Different splits in the two cycles.** A moved value keeps its number even when the reopened cycle has other splits (a change of splits applies from the next cycle). It may then lie outside the reopened cycle's range: for N 20 to 40, 30.0 moved into a 20-split cycle never triggers on T. The run's value has the same mismatch, and the next save with the key is checked against the reopened cycle, as before. The replay still compares exactly, and the log check ignores a recorded value that does not fit (`reverseFits`).
- **The cycle's opening value is not moved.** A reopened cycle keeps its own opening value. The deleted cycle opened with the run's value, which in every path but one equals what the reopened cycle's schedule gives on that day. The exception is a "next" row a waiting cycle got, dated after the next cycle's start, which the move's rule then deletes.
- **One pending row.** The summary line shows one pending change, because the rules allow at most one. A database edited by hand with two would show the first.
- The timing numbers are for one shape of run (one cycle, 730 days, one `morning` row a day, no resends) and one request at a time (see "Limits of the measurement").

## What is left open

Minor findings of the reviews of this branch that were deferred and are not fixed:

- Task 1: the `landing` test's change rows are dated 2027 while its cycles are in December 2026 (it works because the rule compares dates only).
- Task 2: `reverse-view.ts` repeats the fallback `(splits - 1) * 10` three times (a `resolveTenths` helper would name it); the take-back reads the run twice under the lock (`ibRunRepo.get` and `readLocked`).
- Task 3: `let saved` in `ib-settings.ts` has no type annotation; no domain test pins `honoured: true` for an `'order-day'` choice (only the `'next-day'` ones are pinned in `ib-reverse-save.test.ts`; the smoke's save with `reverseFrom: 'now'` drives it).
- Task 4: no page-level test that the "no longer pending" note survives the re-read after a 404; the Take back button's size is set inline.
- Task 5: the splits message compares the untrimmed text of the threshold field with `reverseInputText(stored)`; the wording choice in `IbReverseChoice` is a nested ternary.
- A reopened cycle's moved value is not re-checked against its splits (see the first known limit); a message to the owner when the move drops rows of the reopened cycle is not sent.
- Routes were measured on one price story; a run with many `resend` rows a day reads more log rows per route. It was measured (#221): with 10 `resend` rows more on every day (8041 log rows) the slowest route, `GET cycles/1/days?offset=360&limit=10`, took 409 to 433 ms and `GET cycles` 358 to 397 ms (from 85 and 57 ms with one row a day), under the bar; the settings check took 135 to 154 ms. A run with many more resends a day would pass the bar on the cycle routes first. If a route is ever over the bar, the levers the design lists are a cycle's days built once per request, the check's second replay skipped when the proposal writes no change row, and then profiling of the replay itself; caching results between requests or storing computed days needs the owner's consent first.


## Measured

Issues #215 (the settings check) and #209 (the cycle view routes) on a run whose one cycle has 730 trading days, before any change. The owner's bar is 500 ms at most per request. `scripts/measure-ib-routes.ts` (with `scripts/measure-ib-routes-seed.ts`; not part of the smoke) makes a scratch database `st_measure_<random>`, stores the simulator's own 731-day result through the real repositories, calls the routes through the real app in the same process and drops the database again:

```
TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/measure-ib-routes.ts
```

The story keeps the shape of `ib-sim-scale.test.ts` but oscillates: 731 trading days from 2024-01-02 (the order day D is 2026-11-30), a daily wave of a period of ten days (up to 4% a day) on a drift that is -0.15% a day for 150 days, -0.9% for 120 (T goes into reverse mode), +0.25% for 160, -0.15% for 150 and -0.25% for the last 151, so that orders fill on most days through the last one and no price reaches the take-profit; 1-hour candles on the older days and 30-minute candles on the last 60; pool 1,000,000.00, 20 splits, take-profit 10%, fee rate 700 ppm, the default threshold. The sim gives one cycle, no stop and 731 days, of which 713 have fills, and 114 reverse days in 2 stretches. The fills and days before D minus three trading days are stored as settled, each day has a `morning` row, the three days before D (2026-11-24, -25 and -27) are neither settled nor booked and are 3 open assumed days (`pendingCount` 3), D has its sent row and its 04:00 candle only, and the clock is D at 10:00 New York. The run page's plan for D equals the sim's day D (second-half, T 12.147, 317622 shares).

One warm-up, then 5 timed calls per route (the request through `app.request`, the body read, whole milliseconds; two runs of the script gave the same picture, the second is shown):

| Route | Min ms | Max ms | Over 500 ms |
| --- | --- | --- | --- |
| `POST /api/ib/runs/:id/settings/check`, threshold 120 (flips the order day, `deferrable`) | 54 | 60 | no |
| `POST /api/ib/runs/:id/settings/check`, fee only | 40 | 53 | no |
| `GET /api/ib/runs/:id/cycles` | 51 | 69 | no |
| `GET /api/ib/runs/:id/cycles/1/days?offset=0&limit=10` | 109 | 123 | no |
| `GET /api/ib/runs/:id/cycles/1/days?offset=360&limit=10` | 104 | 134 | no |
| `GET /api/ib/runs/:id/cycles/1/days/2025-06-16` (the 365th day) | 30 | 42 | no |
| `GET /api/ib/runs/:id` (context) | 276 | 299 | no |
| `POST /api/ib/runs/:id/settings`, no key, no flip (context) | 39 | 52 | no |

No route is over the bar, so none is optimized (#215 and #209 need no change at this size).

Sizes: 731 days, 11,657 fills in the sim (11,563 stored: the settled ones; the other 94 are 63 assumed on the three open days and 31 the sim books on D itself, the order day the real run does not judge), 731 log rows, 178 candles of 30 minutes and 1,342 of 1 hour. Machine: Intel Core Ultra 5 250K Plus; Bun 1.4.5; MariaDB 11.8.10 (the test container, same host).

Limits of the measurement: the first shape has no `resend` rows (one `morning` row a day; `scripts/measure-ib-routes.ts` now times a second shape with 10 `resend` rows a day, see the open points), one price path and one reverse threshold; a run with many resends a day would read more log rows per route. The numbers are for one request at a time on a warm connection pool, in process, with no network in front of it.

## The smoke

`TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts`: 1318 assertions before this change, 1334 after (16 more, all in `e2e-ib-reverse-more.ts`: `takeBackOnDay4` 8, `carryOver` 7, `closedRefusal` 1). Every earlier step passes unchanged. The carry-over part ran as planned (no write was refused), so it stays in the smoke.
