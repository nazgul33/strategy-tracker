# Infinite Buying core — deploy notes, known limits and deferred follow-ups

Date: 2026-11-28
Branch: `worktree-ib-v4-method` (`52dc353..5b34958`, plus this note)
Spec: `docs/superpowers/specs/2026-11-28-ib-core-design.md`, rule book `docs/superpowers/specs/2026-11-28-ib-v4-method.md` §11
Plan: `docs/superpowers/plans/2026-11-28-ib-core.md`

The branch adds Infinite Buying V4.0 as a third strategy: a pure engine, seven `ib_` tables,
the 04:30 New York job with its Telegram messages, HTTP routes under `/api/ib`, the IB
screens with a daily log, and a third dashboard group. Every task passed a task review; the
whole-branch review found one Critical bug (a cycle found ended while later fills were
booked) and three Important issues. The Critical one and two of the Important ones were
fixed on the branch and re-reviewed; the third is the first known limit below.

## Deploy notes

- **Migration `0019_ib_tables.sql`** creates seven tables and touches no existing table. It
  is applied at server startup.
- **Deploy the web build and the server together.** `GET /api/dashboard` now answers three
  groups; an old cached web bundle shows the dashboard's error card against it.
- **New jobs:** 04:30, 05:00, 06:00 and 07:00 New York on weekdays. `POST
  /api/trigger/morning` does not run them.
- **First live mornings:** check that the orders message says the reference price is the
  pre-market price. If it always names the last close, Yahoo is not returning pre-market
  bars at 04:30 and the fetch needs another look.

## Known limits

1. **A split is looked for only on the last two closes, and only for active runs.** A run
   paused across a split, or a morning the job did not run, is not caught on resume: the
   owner enters the split correction himself. (Whole-branch review, Important; not fixed.)
2. **A fill change that would end a cycle while a later fill is booked in it is refused**
   (`ib-fill-after-cycle-end`). Typing fills out of order across a sell-out means deleting
   the later fill, making the change and adding the fill again.
3. **The fill date defaults to the last trading day whose close has passed.** A take-profit
   fill typed on the day it filled, before 16:00 New York, needs its date changed by hand.
4. **After a split hold is answered later than 07:00**, no pre-market price is stored for
   that day; the plan stays provisional on the last close for the rest of the day.
5. **Fallback reference price.** With no pre-market price the stored reference price is the
   raw last close; with a split correction dated the same day it is in the pre-split basis.
6. **The dashboard values post-split shares at a pre-split close** from a split correction
   until the evening close stores the new one. The run page adjusts; the dashboard does not.
7. **A cycle that ends with too little to fund another** stays "cycle ended". A cash
   correction dated on or after the end morning does not reopen it; one dated before does.
   Such a cycle shows `ended: false` in the cycle list, and a settings change still writes
   the fee rate onto it.
8. **A withdrawal dated on a cycle's end morning** is booked against the new cycle's cash
   only and can leave it negative; a cycle cannot draw on its surplus.
9. **A reverse split that floors a position to 0** ends the cycle with no cash in lieu.
10. **`price_history` can be overwritten by the bar cache** (simulator, price chart). A
    refetch after a split would store split-adjusted history, which the replay would adjust
    again. Outside this branch's code.
11. **Fills and corrections on a closed run are accepted.**
12. **Early-close days** use the same 16:00 order-day boundary (decision D6: no handling).

## Deferred follow-ups

Engine
- `replay.ts`: a non-trading-day target throws, except when the cycle ended earlier; state
  the rule or check up front. The exit test hardcodes the 1e6 scale of `reverseExitAbove`.
- The engine does not refuse a non-positive reference price (the fetch and the job do).
- A gap among the last five closes is silent (`short-closes` fires only below five in all).
- Reverse mode with no stored close plans nothing, not even the day-1 market-on-close sell.
- `IbTrace` is exported but is internal plumbing. No boundary test for rows priced exactly
  at the acceptance range. Several splits adjust a close in one combined rounding.

Market data and repositories
- No daylight-saving (EDT) test for `fetchPreMarketPrice`; two formatters built per bar.
- `insertIfAbsent` uses `INSERT IGNORE`, which also hides truncation. `isDuplicateKey` is
  copied from `repos-vr.ts`. One fake test ("two inserts started together") cannot fail.

Server
- `GET /runs/:id/cycles` does not freeze an ended cycle, so it can lag the run detail.
- `domain/ib/runs.ts` imports `RUN_TRANSITIONS` from `http/routes/runs`; IB imports
  `isInt32` from `domain/vr/runs`. Move both to shared modules.
- `entry-views.ts` DTO types say `bigint` where the wire is a string. The reopen step is
  written twice (`booking.ts`, `corrections.ts`).
- `checkCycleEnd` swallows every `RangeError`, including a books overflow.
- `log-check.ts` and `day-log.ts` parse the log's JSON columns unguarded; `log-check` falls
  back to the first cycle for a row dated before it (untested).
- `wire/ib-status.ts`: the IB run list call is outside the per-run guard.
- The 04:30 job fetches a missing close once per run, not per ticker, and stores the
  reference price before it knows the plan is blocked. A funds-blocked run gets a "not
  enough cash" message every trading day.
- `split-check.ts` tests `kind !== 'cash'` instead of naming the three kinds.

Tests
- No job-level test for the no-funds branch or step 7's blocked `no-close` branch; the
  notification kinds are not asserted; the lock probe in `ib-day.test.ts` uses a 100 ms timer.
- No test that a fee-less fill landing in a reopened earlier cycle uses that cycle's rate.
- No `/status` test with two active IB runs; no dashboard "closes read once" test with an IB
  run sharing a ticker; the 401 test covers `GET /runs` only.
- `IbOrdersPanel.test.tsx` cannot tell `ib.colQty` from `ib.colShares` (both read "Shares").
- The e2e IB step asserts `failed === 0` on day 1 only; day 10 has no close in its fake
  market; helpers are duplicated across `e2e-ib.ts` and `e2e-ib-end.ts`.

Web
- `Dashboard.tsx` throws on an unknown strategy; check it in `isDashboard`.
- The fill dialog's default date can precede a new run's start (answers `ib-before-start`).
- The cash dialog rounds sub-cent amounts silently and accepts a space after the sign.
- The log pager disappears while loading or on error; logged orders appear twice on a check
  with changed orders; the fill dialog can be dismissed mid-save.
- A `reverse-entered` step with an empty date or reason renders blanks.
- `parseIbSettingsText` lives in `ibText.ts`; IB reuses VR-named pieces (`VrDeleteStep`,
  `VrPanelState`, the `vrDialog` test helpers).
- The split message names the run page but has no link (the app has no public-URL setting).
- Take-profit type "normal" is shown as "Limit order" without saying it is valid from
  pre-market through after-hours.

## Not in the design, noted by the review

- No reminder when yesterday's fills are not typed before 04:30.
- The ticker is not normalized server-side on create (the web client uppercases it).
- No timeout on Yahoo fetches (existing pattern).
