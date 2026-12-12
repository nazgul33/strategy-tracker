# Shared subsystems: agent index

Scope: what every strategy uses: run status and run locks, the Telegram bot and the capture queue, the capture route and the web upload, vision limits, vision review, notices, prices and closes, recorded splits, intraday candles, the split calendar, the dashboard, the job schedule, the settings, the web shell, stored timestamps and the migrations.

## Topics

| File | Covers | Main code |
| --- | --- | --- |
| [candles-store.md](candles-store.md) | Intraday candle storage: `price_bars` and `price_bar_tickers`, which candles are stored, `store`, the hold columns, `restart`, `remove`, the use dates, the split adjustment of stored candles. | `apps/server/src/db/repos-price-bars.ts` |
| [candles-collect.md](candles-collect.md) | The candle collector `collectBars`: its guards in code order, the split calendar's factor, holds and their release, outcomes. | `apps/server/src/market/price-bars.ts` |
| [candles-backfill.md](candles-backfill.md) | The job's backfill: `60d` and `730d` requests, the stale mark, a split listed late, a gap or a hold asking for `60d`. | `apps/server/src/pipeline/price-bars.ts` |
| [candles-job.md](candles-job.md) | The candle job (34 runs, ticker list, takeover, the three IB steps after it), a ticker's life, the daily removal check. | `apps/server/src/pipeline/price-bars.ts` |
| [candles-health.md](candles-health.md) | What the job stores of each run (the outcome and the streak of failed runs), `barState` (with `failing`) and `barWhy`, a failing run list and the ticker list's labels, the daily candle notice. | `apps/server/src/wire/price-bars-notice.ts`, `apps/server/src/pipeline/bar-ticker-list.ts` |
| [candles-ui.md](candles-ui.md) | The owner's list `barTickers`, the status and restart routes, the Settings candle table, the ready and collect routes for simulations. | `apps/server/src/http/routes/price-bars.ts` |
| [split-calendar.md](split-calendar.md) | Nasdaq.com's split list: the reader and ratio texts, the `split_calendar` table and repository, gone / open / recorded / answered, the entry states, the job (04:15, 12:15, 20:15) | `apps/server/src/pipeline/split-calendar.ts`, `packages/market-data/src/split-calendar.ts` |
| [split-calendar-notice.md](split-calendar-notice.md) | The advance notice after every read: the announcement, the held-runs line, the gone message. | `apps/server/src/wire/split-calendar-notice.ts` |
| [split-calendar-refusal.md](split-calendar-refusal.md) | The job's refusal of an answer that lacks most of the listed entries: the stored state, the judgement of a read, the question, the read queue and the daily lines. | `apps/server/src/pipeline/split-calendar.ts` |
| [split-decisions.md](split-decisions.md) | A held ticker's explanation (`calendar`, `lagging`), the board's decisions (prices changed, not seen, ratios differ), `GET /api/split-calendar`, the decision route, the decision messages | `apps/server/src/domain/split-decisions.ts` |
| [split-decisions-web.md](split-decisions-web.md) | The Settings page's "Needs your decision", restart dialog and "Split calendar" table. | `apps/web/src/components/SplitDecisions.tsx` |
| [runs-and-locks.md](runs-and-locks.md) | `strategy_runs`, run status and its transitions, `runRepo` (mean reversion only), `withRunLock` and `withRunLocks` | `apps/server/src/domain/run-lock.ts` |
| [capture-and-bot.md](capture-and-bot.md) | The Telegram bot, the parked-photo queue (`capture_choices`), routing a screenshot to a run or a strategy, the vision read and its failures, stored screenshots, the start-up sweeps | `apps/server/src/wire/capture-queue.ts` |
| [capture-upload.md](capture-upload.md) | `POST /api/captures` and the upload popup. | `apps/server/src/http/routes/captures.ts` |
| [vision-review.md](vision-review.md) | The Vision review page and entry card MR and IB share, the entry shape, the screenshot route | `apps/web/src/pages/VisionReview.tsx` |
| [notices.md](notices.md) | `broadcastNotice`, the `notifications` table, the global feed route and the System notices panel | `apps/server/src/wire/broadcast.ts` |
| [prices-and-closes.md](prices-and-closes.md) | `price_history`, the last-close fetch, the bar cache and `bar_coverage`, the price provider's limits | `apps/server/src/pipeline/close.ts` |
| [close-jobs.md](close-jobs.md) | The tickers the close jobs cover, the morning catch-up, the evening close job, a close that never comes. | `apps/server/src/pipeline/close-catchup.ts` |
| [splits.md](splits.md) | `price_splits`, the split recorder and its refresh, the split notice, the owner's rows at the repository level | `apps/server/src/market/splits.ts` |
| [split-notice.md](split-notice.md) | The system notice for a recorded split: the heads (with and without a refresh), the run lines and their hint, the runs-unknown line, the near-owner and calendar lines, how an assumed split reaches the owner. | `apps/server/src/wire/split-notice.ts` |
| [split-pending.md](split-pending.md) | `price_split_pending`: a provider's split seen and not yet recorded, and its repository. | `apps/server/src/db/repos-price-splits.ts` |
| [run-split-holds.md](run-split-holds.md) | The split hold of a mean reversion or VR run: the `run_split_answers` and `run_split_asks` tables and `runSplitRepo`, the `splitHoldFrom` key, the hold rule, the pre-fill, closes read through an answer. | `apps/server/src/db/repos-run-splits.ts` |
| [run-split-holds-books.md](run-split-holds-books.md) | What an answer does to the books of a MR or VR run: the MR state adjustment, the split gate on fill writes, the VR reading. | `apps/server/src/domain/split-gate.ts` |
| [run-split-holds-answer.md](run-split-holds-answer.md) | Answering a split hold: the answer and its refusals, the automatic answer, the take-back, the split routes. | `apps/server/src/domain/run-split-answer.ts` |
| [run-split-holds-web.md](run-split-holds-web.md) | The split hold on the web: the client of the split routes, the banner on the MR and VR run pages, the "Split hold" badge on the run lists and the `splitHold` field of their rows. | `apps/web/src/components/SplitHoldBanner.tsx` |
| [run-split-holds-jobs.md](run-split-holds-jobs.md) | The split hold's Telegram question, buttons, press and `/status` lines, and the jobs that ask, plan and send again around an answer. | `apps/server/src/pipeline/split-hold-jobs.ts` |
| [dashboard.md](dashboard.md) | The Dashboard page and `GET /api/dashboard` | `apps/server/src/domain/dashboard.ts` |
| [jobs.md](jobs.md) | Every cron job with its time, function and owning topic; start-up; the reminder, the December nudge, the calendar cross-check, the manual morning trigger | `apps/server/src/pipeline/wire.ts` |
| [settings.md](settings.md) | `GET` and `PUT /api/settings` (each field's check, when a saved value takes effect), the default cost, the Settings page's form and save rule | `apps/server/src/http/routes/settings.ts` |
| [web-shell.md](web-shell.md) | Addresses, the two-row menu, "not available yet" pages, sign-in, the web and Telegram catalogs, theme, worded errors, dialogs, the display time zone and its selector, ET on event times | `apps/web/src/routes.ts` |
| [timestamps.md](timestamps.md) | Stored timestamps are UTC: the UTC session on every pooled connection, a plain stamp on the wire, who writes and reads a timestamp column. | `apps/server/src/db/client.ts` |
| [migrations.md](migrations.md) | How a migration is made and applied, and the notes of each migration that has one (hand-edited statements and the tests that pin them) | `apps/server/db/migrations/` |
| [design-record.md](design-record.md) | The specs, plans and followups behind the shared subsystems | none |

## Design record
The specs, plans and followups: [design-record.md](design-record.md).
