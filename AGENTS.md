# strategy-tracker

## Important Directive for Agents.
- You must respond exclusively in English. Never use Chinese (Hanzi) or Russian (Cyrillic) characters under any circumstances, even for code comments or proper nouns.
- You can use English and/or Korean for UX string resources.
- You shouldDefault to subagent development with dedicated worktree unless instructed otherwise
- Never write any file or run destructive commands outside of git protected directories without asking.

## Project overview

Self-hosted stock trade strategy tracker (Bun + TypeScript monorepo). Tracks mean-reversion, Value Rebalancing (VR) and Infinite Buying (IB) strategy runs, captures mean-reversion and VR fills via screenshots, and manages sell orders. See `docs/superpowers/specs/2026-11-10-strategy-tracker-design.md` and, for VR, `docs/superpowers/specs/2026-11-25-vr-core-design.md`. VR fills are typed in or arrive by screenshot (a Telegram photo or a web upload). Screenshot fills wait on the VR run page's Pending tab until they are confirmed or rejected, and waiting fills hold the next cycle step. VR screenshot intake: `docs/superpowers/specs/2026-11-26-vr-capture-design.md`. Infinite Buying (the V4.0 method, daily orders sent at 04:30 New York, a daily log, no screenshots): the method is `docs/superpowers/specs/2026-11-28-ib-v4-method.md` (its section 11 holds the rules as decided) and the design is `docs/superpowers/specs/2026-11-28-ib-core-design.md`. The Dashboard page (`#/dashboard`, the page the app opens on) shows, per strategy (three: mean reversion, Value Rebalancing, Infinite Buying), the value of its active and paused runs at the last stored close plus cash (`GET /api/dashboard`); design: `docs/superpowers/specs/2026-11-26-runs-dashboard-design.md`. The web app's addresses start with the strategy (`#/mr`, `#/vr`, `#/ib`, then `/:id`, `/pending`, `/vision-review`, `/sim`; any address that is not a page, the old flat ones such as `#/runs` included, opens the Dashboard and replaces itself by `#/dashboard`), under a two-row menu (Dashboard, MR, VR, IB, Settings; Runs, Pending, Vision review, Sim under a strategy), and a screen a strategy does not have shows a "not available yet" page. Every screenshot is handed in for one run or one strategy (`mr` or `vr`), on the web and on Telegram, and is matched against that strategy's runs only; Telegram parks every un-pinned photo unread and asks which strategy it is for before reading it. Design: `docs/superpowers/specs/2026-11-29-strategy-menus-design.md`.

## Repo map

```
package.json  bun.lock  tsconfig.json  tsconfig.base.json  .env.example  .gitignore  .dockerignore  AGENTS.md  README.md
Dockerfile  docker-compose.yml
prod_helpers/      build_and_push.sh run_prod_container.sh
resources/trade_images/   sample broker screenshots (mpop/, mpop/stop/ = stop-order samples)
docs/superpowers/  specs/ plans/ followups/ decisions/  (design specs, implementation plans, followup lists, decision logs)
packages/          each package also has package.json tsconfig.json
  core/src/        money.ts domain.ts fills.ts index.ts      (+ core/test/*)
  calendar/src/    index.ts nyse-data.ts crosscheck.ts       (+ calendar/test/*)
  market-data/src/ yahoo.ts                                  (+ market-data/test/*, market-data/test/fixtures/)
  strategies/src/  index.ts mean-reversion.ts value-rebalancing.ts infinite-buying.ts ib/{types,math,books,replay,orders,explain}.ts (+ strategies/test/*)
  ingest/src/      extract.ts mask-key.ts prompt.ts          (+ ingest/test/*)
  telegram/src/    digest.ts bot.ts i18n.ts i18n-ib.ts vr.ts ib.ts (+ telegram/test/*)
apps/server/       drizzle.config.ts package.json tsconfig.json
  src/
    main.ts
    db/schema.ts db/client.ts db/db-type.ts db/repos.ts db/repos-mr-runs.ts db/repos-bars.ts db/repos-sim.ts db/repos-vision.ts db/schema-vr.ts db/repos-vr.ts db/schema-ib.ts db/repos-ib.ts db/repos-capture-choice.ts
    domain/booking.ts domain/confirm-pending.ts domain/capture-claim.ts domain/capture-choice.ts domain/capture-corrections.ts domain/capture-dedup.ts domain/booking-notify.ts domain/capture-image.ts domain/correction-types.ts domain/corrections.ts domain/dashboard.ts domain/notice-feed.ts domain/order-ops.ts domain/order-type.ts domain/pending-flags.ts domain/pool-edit.ts domain/ppm.ts domain/recompute.ts domain/repo-types.ts domain/require-run.ts domain/retire-legs.ts domain/run-lock.ts domain/sell-attribute.ts domain/sell-match.ts domain/vision-review.ts domain/vr/{repo-types,view,booking,runs,capture,capture-match,pending}.ts domain/ib/{repo-types,load,cycles,order-day,view,runs,booking,corrections,entry,entry-views,split-check,resend,day-log,log-check}.ts
    wire/deps.ts wire/capture.ts wire/capture-pending-message.ts wire/capture-bad-extract-message.ts wire/booking-notifier.ts wire/broadcast.ts wire/boot-sweeps.ts wire/send.ts wire/send-blocks.ts wire/capture-route.ts wire/vr-status.ts wire/capture-queue.ts wire/capture-expiry.ts wire/vr-capture-message.ts wire/ib-status.ts
    pipeline/day.ts pipeline/vr-day.ts pipeline/ib-day.ts pipeline/close.ts pipeline/close-catchup.ts pipeline/evening-closes.ts pipeline/notify.ts pipeline/wire.ts
    market/bars.ts
    sim/sim.ts sim/serialize.ts
    http/app.ts http/auth.ts http/booking-deps.ts http/params.ts http/routes/{runs,fills,pending,corrections,sim,settings,notifications,vision-review,captures,vr,vr-entries,vr-pending,dashboard,ib,ib-entries,ib-log}.ts
  db/              README.md
  db/migrations/   0000_fantastic_thunderbolts.sql … 0021_capture_choices_queue.sql (+ meta/)
  test/            *.test.ts per area (booking, booking-* [guards, capture-*, confirm-overrides, sell-legs, sell-cancel, sell-notify, future-date, order-type, buy-merge], rebooking, rebooking-* [delete, legs, delete-legs, buy-merge], retire-legs, sell-attribution, sell-attribute, sell-attribute-cases, sell-matching, order-type, pending-flags, pool-edit, sell-bucket-override, http-bucket-override, booking-notifier, broadcast, vision-review, vision-review-* [fee, reject], notice-feed, capture-bad-extract-message, capture-claim, capture-image, capture-replies, capture-route, capture-route-vr, capture-route-strategy, vision-timeout, vr-capture, vr-capture-match, vr-pending, vr-fakes, corrections, fake-corrections, recalc, run-lock-writers, ppm, bars, bars-chunking, bars-db, boot-sweeps, send, calendar-2028, day, day-notices, day-failures, day-unconfirmed, day-data-error, day-run-lock, day-close-catchup, evening-closes, pipeline-jobs, vr-day, vr-day-schedule, vr-day-hold, vr-view, ib-day, ib-day-retry, ib-day-split, ib-view, ib-cycles, ib-booking-cycles, ib-order-day, ib-log-check, ib-fakes, dashboard, wire-vr-status, wire-vr-capture-message, wire-ib-status, capture-route-ib, migration-sql, sim, sim-cut-loss, sim-run, wire, wire-capture-* [photo, routing, confirm, status, choice, blocking, expiry, queue, queue-answering, queue-failures, queue-order, queue-pinned, queue-timeout], http-* [incl. runs-fills-gaps, runs-cutloss, fill-edit-legs, fill-delete-legs, future-date, captures, vr-runs, vr-fills, vr-cash, vr-pending, dashboard, ib-runs, ib-fills, ib-corrections, ib-log], db* [incl. db-mr-split, db-run-scope, db-vr, db-vr-pending, db-pool-edit, db-ib], confirm-keep-order, refreeze-kept, main-boot-order, repo-surface-types) + fake-corrections.ts fake-sim.ts http-fakes.ts booking-fakes.ts bars-fakes.ts sell-fixture.ts sell-attribute-fixture.ts wire-capture-fakes.ts rebooking-fixture.ts vision-review-fixture.ts mr-split-fixture.ts sim-fixture.ts day-fakes.ts vr-fakes.ts vr-http-fixture.ts vr-day-fixture.ts ib-fakes.ts ib-day-fixture.ts ib-http-fixture.ts capture-choice-fakes.ts wire-capture-question-fixture.ts type-assert.ts
apps/web/          package.json tsconfig.json index.html vite.config.ts tailwind.config.ts postcss.config.js .gitignore
apps/web/src/      main.tsx App.tsx routes.ts style.css api.ts api.call.ts api.sim.ts api.notices.ts api.types.ts api.pending.types.ts api.captures.types.ts api.vr.ts api.vr.types.ts api.ib.ts api.ib.types.ts api.dashboard.ts autofee.ts defaultcost.ts errortext.ts format.ts pendingchoice.ts pendingvalues.ts viewmodels.ts cutloss.ts gaps.ts paging.ts priceHistory.ts simconfig.ts simerrors.ts simview.ts uploadlines.ts uploadpick.ts usd.ts visionreviewerrors.ts (+ colocated *.test.ts(x), incl. routes.test.ts, AppMenu.test.tsx, AppVr.test.tsx, AppIb.test.tsx, api.ib.test.ts, api.dashboard.test.ts, uploadlines.vr.test.ts, pages/Dashboard.test.tsx, pages/Settings.test.tsx, pages/VrPending.test.tsx, pages/VrPendingUpload.test.tsx, pages/VrRunPending.test.tsx, pages/VrRunUpload.test.tsx, pages/IbRun*.test.tsx)
  testing/{dom,fetchStub,fillDialog,holdFetch,offline,pendingRow,pendingTable,runDetail,scrollShim,upload,visionReview,vr,vrDialog,vrPending,ib,ibEntries}.ts   (shared test fixtures, no DOM needed at import time; fetchStub.test.ts)
  components/{Layout,ThemeLangToggle,BucketBoard,OrderTable,FillTable,SimReplay,NoticeList,Pager,SystemNotices,PriceChart,RecalcSummary,RunHeader,RunPanels,RunHistory,ScreenshotLink,VisionReviewEntry,Modal,inert,hooks,ui,forms/*,vr/*,ib/*}
  components/vr/{VrCashDialog,VrCashPanel,VrConfirmAllSummary,VrCreateForm,VrCyclesPanel,VrDeleteStep,VrFillDialog,VrFillsPanel,VrLadders,VrPanelState,VrPendingDialog,VrPendingPanel,VrSettingsModal,VrSummary,vrFillChecks,vrText}   (+ colocated tests)
  components/ib/{IbCashDialog,IbCorrectionsPanel,IbCreateForm,IbCyclesPanel,IbExplain,IbFillDialog,IbFillsPanel,IbHoldBanner,IbLogCheckResult,IbLogEntry,IbLogPanel,IbManualDialog,IbOrderTable,IbOrdersPanel,IbSettingsModal,IbSplitDialog,IbSummary,explainText,ibEntryText,ibFillChecks,ibText}   (+ colocated tests)
  components/forms/{BucketSelect,CorrectionList,CreateRunForm,DefaultFeePrompt,EditRunModal,FillDeleteStep,FillDialog,KeepImagePrompt,KeepNotices,PendingReviewDialog,PendingRow,PendingTable,SimConfigFields,SimConfigPanel,UploadDialog,UploadPicker,UploadResults,pendingHints}
  pages/{Dashboard,RunsList,RunDetail,Sim,SimRun,Settings,Login,Pending,VisionReview,NotAvailable,VrRuns,VrRun,VrPending,IbRuns,IbRun}.tsx
  i18n/catalog.ts i18n/index.tsx i18n/en.json i18n/ko.json
scripts/           e2e.ts e2e-ctx.ts e2e-cutloss.ts e2e-dashboard.ts e2e-order-type.ts e2e-sim.ts e2e-sim-drafts.ts e2e-vr.ts e2e-vr-capture.ts e2e-ib.ts e2e-ib-kit.ts e2e-ib-end.ts e2e-photo.ts e2e-vision-review.ts e2e-web-upload.ts tsconfig.json
                   — operator smoke on a scratch DB (see Test matrix); e2e.ts sets up and drives the step modules in order
                   (e2e-ctx.ts = shared ctx and the shared `ok` counter; e2e-photo.ts = the `photo` capture helper, which answers the strategy question; e2e-vision-review.ts = screenshot retention; e2e-order-type.ts = order-type attribution + future-dated fill;
                   e2e-sim.ts = deterministic sim fixtures + step; e2e-web-upload.ts = multipart uploads through POST /api/captures;
                   e2e-vr.ts = Value Rebalancing run: buy instruction, cycle 1 and its ladder, books, pause and close;
                   e2e-vr-capture.ts = VR screenshots: a pinned upload, the duplicate refusal, confirm / reject / edit, the cycle-1 hold, a second same-day screenshot matched by order price, a ticker shared by an MR and a VR run;
                   e2e-dashboard.ts = the dashboard: every row and total recomputed from the run lists and the stored closes; a paused VR run's missing close stored by the morning catch-up; the evening job stores the day's close, and `closesBehind` follows the injected clock;
                   e2e-ib.ts + e2e-ib-kit.ts + e2e-ib-end.ts = Infinite Buying on ticker IBTQ over the trading days from 2026-12-07, with its own clock on the HTTP deps: the 04:30 job, the first buy, first and second half, reverse mode and the way back, a fill typed late and the log check, a split hold answered by a correction, a resend, cycle 2, the dashboard, a pause, a refused oversell and the close)
```

## Commands

- `bun install`
- `bun test`
- `bun run typecheck` (packages + apps/server incl. test/ via `tsc -b`; apps/web + scripts directly)
- `bun run dev` is a pointer, not a server — run `bun run --cwd apps/server dev` (or `bun run --cwd apps/web dev`)
- `docker compose up` (app listens on 127.0.0.1:8080 by default)
- E2E smoke (see Test matrix for the scratch DB): `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts`
- Drizzle migrations: edit `apps/server/src/db/schema.ts`, then `bun run --cwd apps/server db:generate` (writes SQL + `meta/` snapshots into `apps/server/db/migrations/`). They are applied automatically at server startup (`applyMigrations` in `db/client.ts`, resolves from `process.cwd()` — hence all entry points run from the repo root); `db:migrate` exists for a manual apply. Hand-appended statements (the backfills in 0007 and 0010) are pinned in `apps/server/test/migration-sql.test.ts`, because regenerating a migration drops them. Migrations `0013`–`0015` (the `mr_` split) are hand-written (created with `drizzle-kit generate --custom`) and pinned in `apps/server/test/migration-sql.test.ts`; the `0015` snapshot was aligned with `schema.ts` by hand. `0016_vr_tables.sql` (the `vr_` tables, defined in `db/schema-vr.ts` and re-exported from `schema.ts`) is plain `drizzle-kit generate` output. `0017_vr_capture.sql` (`vr_pending_fills` in `db/schema-vr.ts`, `capture_choices` in `schema.ts`) is plain `drizzle-kit generate` output. `0018_vr_order_price.sql` (`order_price` on `vr_fills` and `vr_pending_fills`) is plain `drizzle-kit generate` output. `0019_ib_tables.sql` (the `ib_` tables, defined in `db/schema-ib.ts` and re-exported from `schema.ts`) is plain `drizzle-kit generate` output. `0020_capture_choices_trim.sql` (drops the question columns of `capture_choices`, with a hand-prepended `DELETE FROM`) and `0021_capture_choices_queue.sql` (adds `message_id`, `pinned_run_id`, `asked_at`) are `drizzle-kit generate` output, pinned in `apps/server/test/migration-sql.test.ts`.

## Test matrix

| What | Needs DB | Command |
| --- | --- | --- |
| Unit suites (`packages/*/test`, `apps/server/test/*` except `apps/server/test/db*.test.ts` and `bars-db.test.ts`, `apps/web`) | no | `bun test` — the DB-gated files (`apps/server/test/db*.test.ts` and `bars-db.test.ts`) each self-skip without `TEST_DATABASE_URL` (their DB tests skip) |
| DB integration | yes | `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test` |
| Operator E2E smoke | yes | `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` (run from repo root) |

`scripts/e2e.ts` never touches the `st_test` tables: it creates a fresh `st_e2e_*` scratch DB, runs migrations on it, drives the real HTTP app + capture pipeline against it (fake vision endpoint on 127.0.0.1), and always drops the scratch DB — including on failure. (The DB suite likewise creates and drops its own scratch databases: `st_janitor_*` in `apps/server/test/db-vision-janitor.test.ts`, `st_simlist_*` in `apps/server/test/db-sim-list.test.ts` and `st_mrsplit_*` in `apps/server/test/db-mr-split.test.ts`.) Bars, closes and the calendar cross-check are injected, so it works offline.

- Test DB: `docker run -d --name st-mariadb-test -e MARIADB_ROOT_PASSWORD=test -e MARIADB_DATABASE=st_test -p 127.0.0.1:3307:3306 mariadb:11`

## Calendar data maintenance

The NYSE calendar is committed static data (`NYSE_YEARS` in `packages/calendar/src/nyse-data.ts`, currently 2025–2028; add the next year as plain entries — holidays carry `en`/`ko` names, early closes carry ET times). Outside the covered years `dayInfo()` degrades to weekends-only, so every weekday looks open. There is no regen script; edit the table by hand and extend `packages/calendar/test/calendar.test.ts`. The app nudges allowed chats every Dec 1 (cron in `apps/server/src/pipeline/wire.ts`), and the morning pipeline cross-checks against `howmanytradingdays.com` (`packages/calendar/src/crosscheck.ts`) as a second line of defense.

## Conventions

- No source file > ~300 lines; split by responsibility; no flat god-modules.
- `packages/*` never import `apps/*`.
- Money via `@st/core/money` bigint myriadths — never float; cost in integer ppm.
- Strategy-specific tables carry a prefix (`mr_` mean reversion; `vr_` value rebalancing; `ib_` infinite buying). Shared tables: `strategy_runs`, `captures`, `capture_images`, `capture_choices`, `notifications`, `settings`, `price_history`, `bar_coverage`. `runRepo` joins `mr_runs`, so it returns mean-reversion runs only.
- `capture_choices` is a shared table with one row per photo parked on Telegram: asked (the question is open), queued (waiting its turn) or pinned and queued. An un-pinned photo is parked unread and the owner is asked which strategy it is for (mean reversion, VR or cancel); photos wait in a per-chat queue, one question open at a time, and a row is dropped 24 hours after it arrived (`deleteOlderThan`, called from `wire/capture-queue.ts` and `wire/boot-sweeps.ts`; `wire/capture-expiry.ts` words the line that tells the chat how many expired). While a chat has a parked photo, every other message or button press there is answered "Choose a strategy for the screenshot first." and has no other effect. A pinned photo (caption `7`, `#7`, `/capture 7`) is read at once when nothing is parked in the chat; otherwise it waits its turn in the same queue and is then read without a question. Any unexpired parked photo holds the next cycle step of every active VR run; messages the bot sends on its own are never held.
- Every vision read, on the web and on Telegram, stops after one time limit: the settings key `visionTimeoutSec` (whole seconds, 5 to 240, default 60; a stored value outside the range or not a number counts as the default), set on the web Settings page and read on every capture, so a change applies without a restart (`resolveVisionTimeoutMs` in `wire/deps.ts`). A read that runs out of time takes nothing in; Telegram answers it with its own line (`capture-vision-timeout`), not the vision-setup advice. The HTTP server's `idleTimeout` is 255 seconds (Bun's maximum), so a web upload's answer always arrives whatever the limit is.
- The bot is for the owner's private chat; group chats are not supported (blocking is per chat). An image sent to the bot as a file (a document whose `mime_type` starts with `image/`) is answered "Send the screenshot as a photo, not as a file." and nothing is read or parked; while a photo is parked the blocking reply comes instead, and other files get no reply (`message:document` handler in `packages/telegram/src/bot.ts`).
- Every screenshot names a run or a strategy (`mr` or `vr`): `POST /api/captures` takes `runId` or `strategy` and answers 400 `invalid-body` for neither, both or any other value (`ib` included), and the bot passes the strategy the owner chose. A strategy's upload only sees that strategy's active runs, so a ticker shared by an MR run and a VR run is never "several active runs" across strategies; a screenshot that holds fills for both is handed in once per strategy.
- VR books (shares, Pool) are computed from `vr_fills` and `vr_cash_moves`, never stored; the ladder is computed, never stored. Screenshot fills wait in `vr_pending_fills` and become `vr_fills` (source `capture`) only when confirmed; a screenshot that produced rows for a run is never taken in again for that run. Buy rung prices are floored to the cent, sell rung prices ceilinged; at most 30 rungs a side, with the lot sized so they cover a 30% move.
- VR screenshot fills are matched against the run's booked, waiting and rejected fills by side, shares, price, date and the order price read from the screenshot (`domain/vr/capture-match.ts`); only drops use up an entry, marks never drop; mean reversion's matcher (`domain/capture-dedup.ts`) is not used by VR.
- The dashboard (`domain/dashboard.ts`, `GET /api/dashboard`) values active and paused runs at the newest stored close of their ticker; the morning job (`pipeline/close-catchup.ts`) stores the last close for every active or paused run's ticker that is behind, and the evening job (17:00 New York) stores the day's close.
- An evening job (`pipeline/evening-closes.ts`, 17:00 New York on trading days, again at 18:00 and 19:00) stores the day's close for every active or paused run's ticker; `price_history` may hold a row dated today only from that job; the bar cache never stores past the last finished trading day.
- An IB run's position, T and mode are never stored: they are replayed from `ib_fills`, `ib_corrections`, `ib_holds` and the stored closes, morning by morning, within the cycle frozen in `ib_cycles`. A fill dated day d counts from the next trading morning. `ib_day_logs` records what was sent and is never read back as state.
- The IB job (`pipeline/ib-day.ts`) runs at 04:30 New York on trading days and again at 05:00, 06:00 and 07:00 for runs it could not serve; the pre-market reference price is stored once per ticker per day in `ib_reference_prices`. `POST /api/trigger/morning` does not run it.
- An IB cycle carries its own fee rate (`ib_cycles.cost_ppm`); a settings change writes the current cycle and the run, never an earlier cycle.
- IB runs are not candidates in screenshot routing; an upload or a Telegram answer cannot name `ib`.
- The evening and catch-up close jobs cover the tickers of active and paused runs of all three strategies.
- Setting a mean-reversion run's pool (`domain/pool-edit.ts`) moves its stored cash by the pool difference under the run lock and books one `adjust` ledger row.
- All user-facing copy via en/ko catalogs.
- Schedules in `America/New_York`.
- `fetch` always injectable for tests.
- Commit style: `feat|fix|docs|test|refactor|chore:`.
