# Shared: Dashboard
Scope: the Dashboard page (`#/dashboard`, where the app opens) and `GET /api/dashboard`: the value of every active and paused run, per strategy, at the last stored close plus cash.
Read with: [prices-and-closes.md](prices-and-closes.md), [web-shell.md](web-shell.md), [runs-and-locks.md](runs-and-locks.md).
Main code: `apps/server/src/domain/dashboard.ts`, `apps/server/src/http/routes/dashboard.ts`, `apps/web/src/pages/Dashboard.tsx`, `apps/web/src/api.dashboard.ts`

## What is counted
Runs with status `active` or `paused` of the three strategies; closed runs are not listed or counted. Per run: `shares`, `close` and `closeDate` (the newest stored close of its ticker in `price_history`, with its day), `stockCents` (shares times close, rounded to the cent as the VR books round, `evalCents`; 0 when the run holds no shares, whether or not a close exists), `cashCents`, `valueCents` (stock value plus cash) and `waiting`. A strategy's `totalCents` is the sum of its runs' values. Fills waiting to be confirmed are not on the books and not counted; `waiting` says how many there are. No float is used.
- Code: `apps/server/src/domain/dashboard.ts` (`buildDashboard`, `firstPass`, `groupOf`), `packages/strategies/src/value-rebalancing.ts` (`evalCents`)
- Tests: `apps/server/test/dashboard.test.ts`
- Spec: `docs/superpowers/specs/2026-11-26-runs-dashboard-design.md` ("What is counted")

## Shares, cash and waiting of each strategy
- Mean reversion: the shares of every bucket that is not empty (held and force-sell buckets), the run state's `cashCents`, and the number of its waiting pending fills.
- Value Rebalancing: the shares and the Pool of the VR books (`vrBooks` through the run's split answers, the same computation as its own page), and its waiting screenshot rows.
- A mean reversion or VR run's stored close is read through the run's split answers (`closeThroughAnswers`, as of today) until the provider records the split ([the closes through an answer](run-split-holds.md#closes-through-an-answer)), as the VR run page reads it.
- Infinite Buying: the books of the latest cycle with the assumed fills that count (`sliceOf`, so an early take-profit is included, as on the run page), cash being the books' cash plus the cycle's surplus; the close is read through the recorded splits of the slice (`ibCloseAt`, as of today) so that it is in the books' share basis, as the run page reads it; `waiting` is its number of open assumed days plus its waiting screenshot rows. A run with no cycle counts 0 shares and 0 cash. The IB parts are loaded for the order day of the same instant the expected close is judged at, each live IB run read under its own run lock, one after the other, with its next cycle opened first as a write would open it (`openedParts`; [the cycle](../strategies/ib/states.md#cycle)), so a sell-out booked with no read since counts cycle 2. A ticker's closes and recorded splits are read once however many runs use it: the IB parts load is answered from what the dashboard read (`readOnce`).
- Code: `apps/server/src/domain/dashboard.ts` (`loadDashboard`, `readOnce`), `apps/server/src/domain/run-split-prefill.ts` (`closeThroughAnswers`), `apps/server/src/domain/ib/read-open.ts` (`openedParts`), `apps/server/src/domain/ib/slice.ts` (`sliceOf`), `apps/server/src/domain/ib/view.ts` (`openDays`)
- Tests: `apps/server/test/dashboard-ib.test.ts`, `apps/server/test/ib-assumption-once.test.ts`

## Missing, older and behind closes
A run that holds shares and whose ticker has no stored close shows no stock value (`closeMark` `missing`, `stockCents` null): its value is its cash alone and its strategy's total is marked `incomplete`. `closeDate` of the page is the newest close any row used (rows without shares use none); a row whose close is from an earlier day is marked `older` and its strategy's `olderClose` is set. The page's closes are `closesBehind` when that newest close is older than the close the page should have by now (`expectedCloseDate`): today's from 17:30 New York (`EVENING_SETTLED`) on a trading day, otherwise the previous trading day's. The older mark has no time-of-day logic.
- Code: `apps/server/src/domain/dashboard.ts` (`expectedCloseDate`, `EVENING_SETTLED`, `groupOf`)
- Spec: `docs/superpowers/specs/2026-11-26-runs-dashboard-design.md` ("Missing and older closes")

## `GET /api/dashboard`
Behind the sign-in ([web-shell.md](web-shell.md#sign-in-and-the-session)). It answers `{ today, closeDate, closesBehind, groups }`: three groups, always in the order mean reversion, Value Rebalancing, Infinite Buying, each `{ strategy, totalCents, incomplete, olderClose, runs }` with the runs in ascending id; amounts in cents, the close in myriadths as a string (`jsonBig`). It reads one New York instant (the injected clock when there is one) for the expected close and the IB order day, takes the run lock of each live IB run in turn (to open its next cycle, the only write), fetches no price: the closes are the ones stored by the jobs ([prices-and-closes.md](prices-and-closes.md)). One run that cannot be read fails the whole answer.
- Code: `apps/server/src/http/routes/dashboard.ts` (`dashboardRouter`), `apps/server/src/domain/ib/order-day.ts` (`nyNowOf`), `apps/server/src/domain/dashboard.ts` (`loadDashboard`)
- Tests: `apps/server/test/http-dashboard.test.ts`

## The page
`DashboardPage` shows "closes of {date}", the "These closes are behind: ..." note when `closesBehind`, Reload, and the hint that closes are stored after each trading day at 17:00 New York time (tried again at 18:00 and 19:00) and checked again by the next trading morning's jobs (04:30 and 07:30); then one card per strategy with its total, the notes "Incomplete: shares without a stored close are not counted." and "Some shares are valued at an older close." when they apply, or "No active or paused runs." with a total of $0.00. The columns are Run, Ticker, Status, Shares, Close ("close missing", or the price with "older close ({date})"), Stock value, Cash (Pool for VR), Value and Waiting. A run name links to its page (`#/mr/<id>`, `#/vr/<id>`, `#/ib/<id>`); a waiting count above 0 links to where those fills are decided: `#/mr/pending`, the VR run's Pending tab (`#/vr/<id>?tab=pending`), `#/ib/pending`. The page adds nothing up; it reads once when opened and again on Reload, with no automatic refresh. Copy is in the `dash.*` keys.
- Code: `apps/web/src/pages/Dashboard.tsx` (`DashboardPage`, `GroupCard`, `CloseCell`, `STRATEGY_VIEW`), `apps/web/src/api.dashboard.ts` (`dashboardApi`)
- Tests: `apps/web/src/pages/Dashboard.test.tsx`, `apps/web/src/pages/DashboardLoad.test.tsx`, `apps/web/src/api.dashboard.test.ts`
- Spec: `docs/superpowers/specs/2026-12-09-ib-closes-design.md` (decision 12)

## Known limits
- Reload has no guard against an older answer landing last; a sub-cent close is shown rounded; a negative Pool has no warning tone: `docs/superpowers/followups/2026-11-27-runs-dashboard-followups.md`.
