# Shared subsystems: agent index

Scope: what every strategy uses.

## Topics

| File | Covers | Main code |
| --- | --- | --- |
| [candles-store.md](candles-store.md) | Candle storage: `price_bars`, `price_bar_tickers`, `store`, hold columns, `restart`, `remove`. | `apps/server/src/db/repos-price-bars.ts` |
| [candles-collect.md](candles-collect.md) | The collector `collectBars`: its guards in order, the calendar's factor, holds and their release, outcomes. | `apps/server/src/market/price-bars.ts` |
| [candles-backfill.md](candles-backfill.md) | The backfill: `60d` and `730d` requests, the stale mark, a split listed late, a gap or a hold asking for `60d`. | `apps/server/src/pipeline/price-bars.ts` |
| [candles-job.md](candles-job.md) | The candle job (34 runs, ticker list, takeover, the IB steps after it), a ticker's life, the removal check. | `apps/server/src/pipeline/price-bars.ts` |
| [candles-health.md](candles-health.md) | Run outcome and failure streak, `barState`, `barWhy`, the daily candle notice. | `apps/server/src/wire/price-bars-notice.ts`, `apps/server/src/pipeline/bar-ticker-list.ts` |
| [candles-ui.md](candles-ui.md) | The owner's list `barTickers`, the status and restart routes, the Settings candle table, the ready and collect routes. | `apps/server/src/http/routes/price-bars.ts` |
| [split-calendar.md](split-calendar.md) | Nasdaq.com's split list: reader, `split_calendar` table, entry states, the job (04:15, 12:15, 20:15). | `apps/server/src/pipeline/split-calendar.ts`, `packages/market-data/src/split-calendar.ts` |
| [split-calendar-notice.md](split-calendar-notice.md) | The advance notice after every read: the announcement, the held-runs line, the gone message. | `apps/server/src/wire/split-calendar-notice.ts` |
| [split-calendar-refusal.md](split-calendar-refusal.md) | The refusal of an answer that lacks most listed entries: state, question, read queue. | `apps/server/src/pipeline/split-calendar.ts` |
| [split-decisions.md](split-decisions.md) | A hold's explanation (`calendar`, `lagging`), the board's decisions, `GET /api/split-calendar`, the decision route, messages. | `apps/server/src/domain/split-decisions.ts` |
| [split-decisions-web.md](split-decisions-web.md) | The Settings page's "Needs your decision", restart dialog and split table. | `apps/web/src/components/SplitDecisions.tsx` |
| [runs-and-locks.md](runs-and-locks.md) | `strategy_runs`, run status and its transitions, `runRepo` (MR only), `withRunLock`, `withRunLocks` | `apps/server/src/domain/run-lock.ts` |
| [capture-and-bot.md](capture-and-bot.md) | The bot, the parked-photo queue, the start-up sweeps | `apps/server/src/wire/capture-queue.ts` |
| [capture-routing.md](capture-routing.md) | Routing a screenshot, the vision read, its time limit, body caps and failures, the account answer, `maskTop`, stored screenshots | `apps/server/src/wire/capture-route.ts` |
| [capture-lane.md](capture-lane.md) | The per-chat reader lane: reads off the Telegram loop, claim then queue, the typing signal, `laneIds`, `settled` | `apps/server/src/wire/capture-lane.ts` |
| [capture-masking.md](capture-masking.md) | Masking before storing: the Telegram mask call, the web read's account answer, `not-checked`, the `maskScreenshots` switch, the `mask` call record | `apps/server/src/wire/capture-mask.ts` |
| [capture-upload.md](capture-upload.md) | `POST /api/captures` and the upload popup. | `apps/server/src/http/routes/captures.ts` |
| [vision-review.md](vision-review.md) | The Vision review page and entry card of MR and IB, the list and delete routes, the entry shape, the screenshot route | `apps/web/src/pages/VisionReview.tsx` |
| [vision-samples.md](vision-samples.md) | Test samples: the popup (warning, drawing tool), marking, masking by hand, the pull's list, how a sample reaches the repository | `apps/server/src/http/routes/vision-samples.ts` |
| [vision-records.md](vision-records.md) | The `vision_calls`, `capture_reads` and `vision_reviews` tables, the capture columns they add, their repositories, what migration 0052 moved. | `apps/server/src/db/schema-vision.ts` |
| [notices.md](notices.md) | `broadcastNotice`, the `notifications` table, the global feed route, the System notices panel | `apps/server/src/wire/broadcast.ts` |
| [prices-and-closes.md](prices-and-closes.md) | `price_history`, the last-close fetch, the bar cache and `bar_coverage`, the price provider's limits | `apps/server/src/pipeline/close.ts` |
| [close-jobs.md](close-jobs.md) | The tickers the close jobs cover, the morning catch-up, the evening close job, a close that never comes. | `apps/server/src/pipeline/close-catchup.ts` |
| [splits.md](splits.md) | `price_splits`, the split recorder and its refresh, the split notice, the owner's rows at the repository level | `apps/server/src/market/splits.ts` |
| [split-notice.md](split-notice.md) | The notice for a recorded split: heads, run lines, near-owner and calendar lines. | `apps/server/src/wire/split-notice.ts` |
| [split-pending.md](split-pending.md) | `price_split_pending` (a provider's split seen, not yet recorded) and its repository. | `apps/server/src/db/repos-price-splits.ts` |
| [run-split-holds.md](run-split-holds.md) | A MR or VR run's split hold: `run_split_answers`, `run_split_asks`, `runSplitRepo`, the hold rule. | `apps/server/src/db/repos-run-splits.ts` |
| [run-split-holds-books.md](run-split-holds-books.md) | What an answer does to a MR or VR run's books: the MR state adjustment, the split gate on fills, the VR reading. | `apps/server/src/domain/split-gate.ts` |
| [run-split-holds-answer.md](run-split-holds-answer.md) | Answering a split hold: the answer and its refusals, the automatic answer, the take-back, the split routes. | `apps/server/src/domain/run-split-answer.ts` |
| [run-split-holds-web.md](run-split-holds-web.md) | The split hold on the web: the routes' client, the run-page banner, the "Split hold" badge. | `apps/web/src/components/SplitHoldBanner.tsx` |
| [run-split-holds-jobs.md](run-split-holds-jobs.md) | The split hold's Telegram question, buttons, `/status` lines and the jobs around an answer. | `apps/server/src/pipeline/split-hold-jobs.ts` |
| [pending-review.md](pending-review.md) | The review view MR, VR and IB share (groups, lines, pairing, greyed and hand-only boxes, version) and the press: body, stale check, day loop, refused lines. | `apps/server/src/domain/pending-view.ts`, `apps/server/src/domain/pending-press.ts` |
| [pending-review-web.md](pending-review-web.md) | The review view on the web: ticks and buttons, outcomes, footer, confirm step, press, asks, result, layouts. | `apps/web/src/components/pending/PendingReview.tsx` |
| [pending-web.md](pending-web.md) | What the VR and IB Pending tabs share: the list read, one action at a time, row buttons, the edit dialog, the Confirm all frame. | `apps/web/src/components/pending/usePendingActions.ts` |
| [dashboard.md](dashboard.md) | The Dashboard page and `GET /api/dashboard` | `apps/server/src/domain/dashboard.ts` |
| [jobs.md](jobs.md) | Every cron job (time, function, owning topic); start-up; the reminder, the December nudge, the calendar cross-check, the manual trigger | `apps/server/src/pipeline/wire.ts` |
| [settings.md](settings.md) | `GET` and `PUT /api/settings` (each field's check, when a value takes effect), the vision test, the default cost, the Settings form and save rule | `apps/server/src/http/routes/settings.ts` |
| [web-shell.md](web-shell.md) | Addresses, menu, sign-in, catalogs, theme, worded errors, dialogs, display time zone, ET on event times | `apps/web/src/routes.ts` |
| [timestamps.md](timestamps.md) | Stored timestamps are UTC: the UTC session, a plain stamp on the wire, who writes and reads a timestamp column. | `apps/server/src/db/client.ts` |
| [migrations.md](migrations.md) | How a migration is made and applied; each migration's notes up to 0039 (hand edits, the tests that pin them) | `apps/server/db/migrations/` |
| [migrations-2.md](migrations-2.md) | The notes of migrations 0040 and later | `apps/server/db/migrations/` |
| [design-record.md](design-record.md) | The specs, plans and followups of the shared subsystems | none |
