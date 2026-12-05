# Shared subsystems: agent index

Scope: what every strategy uses: run status and run locks, the Telegram bot and the capture queue, the capture route and vision limits, vision review, notices, prices and closes, recorded splits, intraday candles, the split calendar, the dashboard, the job schedule, the settings, the web shell and the migrations.

## Topics

| File | Covers | Main code |
| --- | --- | --- |
| [candles-store.md](candles-store.md) | Intraday candle storage: `price_bars` and `price_bar_tickers`, which candles are stored, `store`, the hold columns, `restart`, `remove`, the use dates, the split adjustment of stored candles. | `apps/server/src/db/repos-price-bars.ts` |
| [candles-collect.md](candles-collect.md) | The candle collector `collectBars`: its guards in code order, the split calendar's factor, holds and their release, outcomes, backfill. | `apps/server/src/market/price-bars.ts` |
| [candles-job.md](candles-job.md) | The candle job (34 runs, ticker list, takeover, the three IB steps after it), the daily candle notice, `barState` and `barWhy`, a ticker's life, the daily removal check. | `apps/server/src/pipeline/price-bars.ts` |
| [candles-ui.md](candles-ui.md) | The owner's list `barTickers`, the status and restart routes, the Settings candle table, the ready and collect routes for simulations. | `apps/server/src/http/routes/price-bars.ts` |
| [split-calendar.md](split-calendar.md) | Nasdaq.com's split list: the reader and ratio texts, the `split_calendar` table and repository, gone / open / recorded / answered, the entry states, the job (04:15, 12:15, 20:15), the refused mass-miss read, the advance notice | `apps/server/src/pipeline/split-calendar.ts`, `packages/market-data/src/split-calendar.ts` |
| [split-decisions.md](split-decisions.md) | A held ticker's explanation (`calendar`, `lagging`), the board's decisions (prices changed, not seen, ratios differ), `GET /api/split-calendar` and the decision route, the decision messages, the Settings page's "Needs your decision", restart dialog and "Split calendar" table | `apps/server/src/domain/split-decisions.ts`, `apps/web/src/components/SplitDecisions.tsx` |
| [runs-and-locks.md](runs-and-locks.md) | `strategy_runs`, run status and its transitions, `runRepo` (mean reversion only), `withRunLock` and `withRunLocks` | `apps/server/src/domain/run-lock.ts` |
| [capture-and-bot.md](capture-and-bot.md) | The Telegram bot, the parked-photo queue (`capture_choices`), routing a screenshot to a run or a strategy, the vision read and its failures, `POST /api/captures` and the upload popup, stored screenshots, the start-up sweeps | `apps/server/src/wire/capture-queue.ts` |
| [vision-review.md](vision-review.md) | The Vision review page and entry card MR and IB share, the entry shape, the screenshot route | `apps/web/src/pages/VisionReview.tsx` |
| [notices.md](notices.md) | `broadcastNotice`, the `notifications` table, the global feed route and the System notices panel | `apps/server/src/wire/broadcast.ts` |
| [prices-and-closes.md](prices-and-closes.md) | `price_history`, the last-close fetch, the morning catch-up and the evening close job, the bar cache and `bar_coverage`, the price provider's limits | `apps/server/src/pipeline/close.ts` |
| [splits.md](splits.md) | `price_splits`, the split recorder and its refresh, the split notice, the owner's rows at the repository level, known splits at start | `apps/server/src/market/splits.ts` |
| [dashboard.md](dashboard.md) | The Dashboard page and `GET /api/dashboard` | `apps/server/src/domain/dashboard.ts` |
| [jobs.md](jobs.md) | Every cron job with its time, function and owning topic; start-up; the reminder, the December nudge, the calendar cross-check, the manual morning trigger | `apps/server/src/pipeline/wire.ts` |
| [settings.md](settings.md) | `GET` and `PUT /api/settings` (each field's check, when a saved value takes effect), the default cost, the Settings page's form and save rule | `apps/server/src/http/routes/settings.ts` |
| [web-shell.md](web-shell.md) | Addresses, the two-row menu, "not available yet" pages, sign-in, the web and Telegram catalogs, theme, worded errors, dialogs | `apps/web/src/routes.ts` |
| [migrations.md](migrations.md) | How a migration is made and applied, and the notes of each migration that has one (hand-edited statements and the tests that pin them) | `apps/server/db/migrations/` |

## Design record

- Intraday candles (30-minute candles of every session, 34 runs a trading day, the owner's list, split adjustment, the daily notice, the Settings table): `docs/superpowers/specs/2026-12-01-intraday-candles-design.md`, `docs/superpowers/plans/2026-12-01-intraday-candles.md`, `docs/superpowers/followups/2026-12-01-intraday-candles-followups.md`
- Candle holds (when a hold starts and ends, what it remembers, "Start again", the reasons under Behind and Nothing fetched; the daily prices no longer end a hold, see the split calendar): `docs/superpowers/specs/2026-12-01-candle-holds-design.md`, `docs/superpowers/plans/2026-12-01-candle-holds.md` (no followups file)
- Candles for simulations (IB simulator stage 1: the source `sim`, the ready and collect routes, removal of unused candles): `docs/superpowers/specs/2026-12-02-ib-sim-design.md` (section "Stage 1: candles for sims"), `docs/superpowers/plans/2026-12-02-ib-sim-candles.md`, `docs/superpowers/followups/2026-12-02-ib-sim-candles-followups.md` (also the measured time of the 730d backfill)
- Split calendar (Nasdaq.com's list, read three times a day, records no split; the advance message; the calendar's factor in the candles; the owner's decisions; an IB run blocked until the split is answered): `docs/superpowers/specs/2026-12-01-split-calendar-design.md`, `docs/superpowers/plans/2026-12-01-split-calendar.md`, `docs/superpowers/followups/2026-12-01-split-calendar-followups.md`
- Pipeline notices and the System notices feed: `docs/superpowers/specs/2026-11-23-pipeline-notices-and-system-feed-design.md`, `docs/superpowers/plans/2026-11-23-pipeline-notices-and-system-feed.md` (no followups file)
- Notice and digest follow-ups: `docs/superpowers/specs/2026-11-23-notice-followups-design.md`, `docs/superpowers/plans/2026-11-23-notice-followups.md` (no followups file)
- Web errors and form accessibility: `docs/superpowers/specs/2026-11-23-web-errors-and-a11y-design.md`, `docs/superpowers/plans/2026-11-23-web-errors-and-a11y.md` (no followups file)
- Run lifecycle and bulk status (pause, close, bulk status): `docs/superpowers/specs/2026-11-11-run-lifecycle-bulk-status-design.md`, `docs/superpowers/plans/2026-11-11-run-lifecycle-bulk-status.md` (no followups file)
- Shared tables split from the `mr_` tables: `docs/superpowers/specs/2026-11-24-mr-table-split-design.md`, `docs/superpowers/plans/2026-11-24-mr-table-split.md` (no followups file)
- Capture error messages: `docs/superpowers/specs/2026-11-24-capture-error-messages-design.md`, `docs/superpowers/plans/2026-11-24-capture-error-messages.md`, `docs/superpowers/plans/2026-11-24-capture-error-messages-amendment.md`, `docs/superpowers/followups/2026-11-24-capture-error-messages-followups.md`
- Web screenshot upload: `docs/superpowers/specs/2026-11-24-web-screenshot-upload-design.md`, `docs/superpowers/plans/2026-11-24-web-screenshot-upload.md`, `docs/superpowers/followups/2026-11-24-web-screenshot-upload-followups.md`
- All-runs dashboard and the evening close job: `docs/superpowers/specs/2026-11-26-runs-dashboard-design.md`, `docs/superpowers/plans/2026-11-26-runs-dashboard.md`, `docs/superpowers/followups/2026-11-27-runs-dashboard-followups.md`
- Strategy menus and strategy-scoped screenshots: `docs/superpowers/specs/2026-11-29-strategy-menus-design.md`, `docs/superpowers/plans/2026-11-29-strategy-menus.md`, `docs/superpowers/plans/2026-11-29-strategy-menus-addendum.md`, `docs/superpowers/followups/2026-11-29-strategy-menus-followups.md`
- Pending view and the Vision review page (the shared page): `docs/superpowers/specs/2026-11-16-pending-vision-review-design.md`, `docs/superpowers/plans/2026-11-17-pending-vision-review.md`, `docs/superpowers/followups/2026-11-17-pending-vision-review-followups.md`
