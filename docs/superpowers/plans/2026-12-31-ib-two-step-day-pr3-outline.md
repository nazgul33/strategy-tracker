# The IB day in two steps on the web (PR 3 of 3): outline

**Spec:** `docs/superpowers/specs/2026-12-31-ib-two-step-day-design.md`, section 6. **Cut and planner's calls:** `docs/superpowers/plans/2026-12-31-ib-two-step-day-cut.md`.
**Needs:** PR 1 and PR 2 merged. The full plan is written from this outline then; the project's rules in the Global Constraints of `docs/superpowers/plans/2026-12-31-ib-two-step-day-pr1.md` apply.

**Goal:** The run page shows the day in two blocks, the 10:00 pause has its banner with the three options, and the log, the cycle view and the simulation page name a day's two prices and two moments.

**Not in it:** any change of what is planned, stored or sent; any new route. A field found missing on the wire is added in the task that needs it.

## What the earlier PRs give

- `GET /api/ib/runs/:id`:
  - from PR 1: `fixed: { date, parts: [{ part: 'limit'|'close', orders: IbOrderDto[] | null, price: { price: string, source: 'premarket'|'regular'|'candle'|'last-close'|'provisional-close', at: number | null, candle: { size: '30m'|'1h', startAt: number } | null } | null, fixedAt: number }], differs: ('limit'|'close')[], cancelled: { cause: 'split', splitOn: string } | { cause: 'pause' } | null } | null`; `sent`, `undelivered`, `marketClosed`; `plan.blocked` with `no-price` and `cancelled`
  - from PR 2: `day: { date, limit: 'waiting'|'fixed'|'paused'|'off', close: 'waiting'|'fixed'|'missed'|'paused'|'off', why: IbNotClear[] | null, nextTry: string | null, retryUntil: string | null }`; `run.holdReason: 'split-suspected' | 'day-not-clear' | null`; `dayPause: { since: string, causes: IbNotClear[], until: string | null } | null` (also on each row of `GET /api/ib/runs`)
- `POST /api/ib/runs/:id/day/retry` → `{ outcome: 'sent'|'waiting-candle'|'not-clear'|'over'|'resumed', fixed: ('limit'|'close')[], why: IbNotClear[] }`, 409 `ib-not-due`
- `PUT /api/ib/runs/:id/day-pause` `{ until: string | null }` → 204; 400 `invalid until`; 409 `ib-not-day-paused`
- `POST /api/ib/runs/:id/resend` → `{ logId, sent, delivered }`, 409 `ib-nothing-to-send`; `POST /api/ib/runs/:id/market-open` → `{ outcome: 'sent'|'no-orders'|'not-needed' }`; `POST /api/ib/runs/:id/splits` as built (`IbSplitDialog`)
- `GET /api/ib/runs/:id/cycles/:seq/days`: `sent: { part, at, price, source }[]`, `cancelled: boolean`; the day detail: `fixed`
- Log kinds: `morning`, `resend`, `skipped`, `paused`, `changed`, `cancelled`, `day-paused`, `no-close-orders`; a row's `parts`
- `GET /api/ib/sims/:id`: `noCandleDays: number | null`; a day's `closeRef: { price, size, startAt } | null` and flag `no-candle`
- Client from PR 1: `ibApi.openMarket`, `ordersAnswerText`, `fixedOrders`; catalog keys `ib.blocked.*`, `ib.ordersDiffer`, `ib.ordersUndelivered`, `ib.marketClosed`, `ib.marketOpen*`, `ib.logKind.*`

`IbNotClear` is the list in PR 2's outline: `split-pending`, `split-expected`, `split-merge`, `split-books`, `split-suspected`, `no-price`, `no-close`, `unsettled`, `no-funds`, `no-candle`, `candles-held`, `other-cycle`.

## Tasks

1. **Types, client, fixtures.** `day`, `dayPause`, `ibApi.retryDay(id)`, `ibApi.setDayPause(id, until)`; fixtures for each state of the day. Files: `apps/web/src/api.ib.types.ts`, `apps/web/src/api.ib.ts`, `apps/web/src/testing/ib.ts`, `apps/web/src/api.ib.test.ts`.
2. **The words of the day.** `ibDayText.ts`: `notClearText(t, why)`, `stepText(t, day, part)`, `partPriceText(t, part)` ("price of today 21.80, pre-market, 04:31"; "candle 09:30 to 10:00, close 21.62"); keys `ib.day.*`, `ib.notClear.*` in both catalogs, every member of `IbNotClear` pinned. Files: `apps/web/src/components/ib/ibDayText.ts` and its test, `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json`.
3. **The take-profit block.** Sent with its time, none today, waiting with the next try, or paused; the early-sale mark of today's panel under its row. Files: `apps/web/src/components/ib/IbDayLimit.tsx` and its test.
4. **The close orders block.** Waiting for the candle with the time of the next try; the fixed table with its candle; missed with "Retry" until `retryUntil`; paused. Files: `apps/web/src/components/ib/IbDayClose.tsx` and its test.
5. **The panel.** `IbOrdersPanel.tsx` becomes the two blocks, one mismatch line, the cancelled day, "Resend to Telegram", "The market is open", the explanation of the part shown; before a part is fixed no order of it is shown (anti-goal: no preview). A day fixed in one step (PR 1, the backfill) shows both blocks with one time. Files: `IbOrdersPanel.tsx` and its four test files.
6. **The pause banner.** Causes, since when, "Retry" with its answer in words, "Add a split" (opens `IbSplitDialog`), and the date. Beside `IbHoldBanner`, shown for `day-not-clear` only. Files: `apps/web/src/components/ib/IbDayPauseBanner.tsx` and its test, `apps/web/src/pages/IbRun.tsx`.
7. **The date.** A date field limited to trading days from today on, the last paused day in words ("active again on {date}"), change and drop. The trading days come from `@st/calendar`, as in other date fields; a day outside the calendar's years is refused with a line. Files: `apps/web/src/components/ib/IbPauseUntil.tsx` and its test.
8. **Resume, and the confirmations of a booking.** The header's "Resume" on such a run is the retry and shows its answer; a settle's confirmation offers "Retry" while the run is paused at 10:00 (C21). Files: `IbRunHeader.tsx`, `IbStatusConfirmModal.tsx`, `IbPendingPanel.tsx`, `IbPendingReview.tsx` and their tests.
9. **The runs list and the dashboard.** A mark on a run paused at 10:00 with its cause; a missed close is no mark there. Files: `apps/web/src/pages/IbRuns.tsx`, `Dashboard.tsx`, their tests.
10. **The log, the cycle view, the day detail.** The new kinds; two prices and two moments; `IbLogState.tsx` names the part a row carried; old rows read as before. Files: `IbLogEntry.tsx`, `IbLogState.tsx`, `IbRunDayDetail.tsx`, `ibCycleText.ts`, `ibEntryText.ts`, `apps/web/src/components/ib/cycles/` and their tests.
11. **The simulation page.** "{n} days had no candle, so no close orders" on the result (nothing for null); the day's candle in its detail; the flag's words. Files: `apps/web/src/pages/IbSimRun.tsx`, `apps/web/src/components/ib/sim/IbSimDayDetail.tsx`, `ibSimText.ts`, their tests.
12. **The demo seed, the look, the docs.** One seeded run for each state (`scripts/demo-seed-runs.ts`), looked at in a browser on a wide and a narrow screen; `docs/agentic_dev/strategies/ib/web.md` (near its cap: the day's blocks and the banner go into a new `web-day.md`), `web-index.md`, `docs/agentic_dev/strategies/ib/history.md`.
