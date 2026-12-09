# Shared: Scheduled jobs
Scope: every cron job (time, file, function and the topic that owns its rules), what runs at start-up, the reminder, the December nudge, the calendar the jobs read and the manual morning trigger.
Read with: [prices-and-closes.md](prices-and-closes.md), [notices.md](notices.md), [splits.md](splits.md), [capture-and-bot.md](capture-and-bot.md).
Main code: `apps/server/src/pipeline/wire.ts`, `apps/server/src/main.ts`, `apps/server/src/pipeline/day.ts`, `packages/calendar/src/index.ts`, `packages/calendar/src/crosscheck.ts`

## The cron table
`startJobs` creates every job on croner with the time zone `America/New_York`; each job's wrapper catches a throw and logs it (`[jobs] ...`), and logs the job's answer. Times are New York wall time; Mon–Fri is a cron pattern, and each job also checks the NYSE calendar itself where the table says so.

| When (New York) | Cron pattern | Job | Function, file | Rules in |
| --- | --- | --- | --- | --- |
| 04:15, 12:15, 20:15 every day, weekends too | `15 4,12,20 * * *` | Split calendar read | `runSplitCalendar`, `apps/server/src/pipeline/split-calendar.ts` | `docs/agentic_dev/shared/split-calendar.md` |
| 04:30, 05:00 and 06:00 Mon–Fri | `30 4 * * 1-5`, `0 5,6 * * 1-5` | Infinite Buying morning passes of kind `early` (`closed` on a day the market is closed) | `runIbMorning`, `apps/server/src/pipeline/ib-day.ts` | `docs/agentic_dev/strategies/ib/morning.md` |
| 07:00, 07:30 … 14:30 and 15:00 Mon–Fri | `0,30 7-14 * * 1-5`, `0 15 * * 1-5` | Infinite Buying retry passes: `retry` before the day's cutoff, `final` at the last slot up to it, `over` after it (no pass; `closed` on a closed day) | `runIbSlot`, `apps/server/src/pipeline/ib-startup.ts` | `docs/agentic_dev/strategies/ib/morning.md` |
| 04:33, 05:03, 05:33 … 20:33 and 21:03 Mon–Fri (34 runs) | `33 4 * * 1-5`, `3,33 5-19 * * 1-5`, `3,33 20 * * 1-5`, `3 21 * * 1-5` | Intraday candle collection and its three IB steps (`closed` on a closed day) | `runPriceBars`, `apps/server/src/pipeline/price-bars.ts` | `docs/agentic_dev/shared/candles-job.md` |
| 07:30 Mon–Fri | `30 7 * * 1-5` | Morning pipeline: the mean-reversion runs, the VR runs, then the close catch-up; the catch-up may send one line and, per ticker, one final line ([prices-and-closes.md](prices-and-closes.md#the-morning-catch-up)) | `runMorningPipeline`, `apps/server/src/pipeline/day.ts` | `docs/agentic_dev/strategies/mr/engine.md`, `docs/agentic_dev/strategies/vr/method.md`, [prices-and-closes.md](prices-and-closes.md#the-morning-catch-up) |
| 09:45 every day | `45 9 * * *` | Removal check of unused candles | `runBarRemoval`, `apps/server/src/pipeline/bar-removal.ts` | `docs/agentic_dev/shared/candles-job.md` |
| 10:45 every day | `45 10 * * *` | Split sweep | `sweepSplits`, `apps/server/src/pipeline/split-sweep.ts` | `docs/agentic_dev/shared/split-pending.md` |
| 16:05 Mon–Fri | `5 16 * * 1-5` | Fill-capture reminder | `runReminder`, `apps/server/src/pipeline/day.ts` | [below](#the-fill-capture-reminder) |
| 17:00, 18:00, 19:00 Mon–Fri | `0 17-19 * * 1-5` | Evening closes; the 19:00 run may send one line ([prices-and-closes.md](prices-and-closes.md#the-evening-close-job)) | `runEveningCloses`, `apps/server/src/pipeline/evening-closes.ts` | [prices-and-closes.md](prices-and-closes.md#the-evening-close-job) |
| December 1, 08:00 | `0 8 1 12 *` | Calendar-maintenance nudge | `runDecemberNudge`, `apps/server/src/pipeline/day.ts` | [below](#the-december-nudge) |

The times are spread so that the jobs do not run at once: the candle runs at minutes 3 and 33, the calendar reads at :15, the removal check and the split sweep at :45 (of 09:00 and 10:00), the others on the hour, at :30 and at 16:05. Nothing in the table runs at start-up itself; the Infinite Buying pass that does is [below](#what-runs-at-start-up).
- Code: `apps/server/src/pipeline/wire.ts` (`startJobs`)
- Tests: `apps/server/test/pipeline-jobs.test.ts`

## What runs at start-up
`main` applies the migrations, runs the start-up sweeps before the bot, the jobs and the HTTP server exist ([capture-and-bot.md](capture-and-bot.md#the-start-up-sweeps)), starts the bot when a token is set, reports the screenshots that expired while it was down, builds the one split recorder every price request uses, starts the jobs, starts the Infinite Buying start-up pass and, after it, the start-up check (neither awaited) and then serves HTTP (with [its `idleTimeout`](capture-and-bot.md#the-vision-read-and-its-time-limit); the web app built by `bun run --cwd apps/web build`, from the `dist` folder of `apps/web`, with a fallback to its `index.html` for any path outside `/api`; without a build only `/api` is served). It also reads [the settings that apply only from a start](settings.md#when-a-saved-value-takes-effect).

The start-up pass: right after `startJobs`, `main` calls `runIbStartupPass(dayDeps, log)` with `void` (HTTP is served meanwhile; the pass never rejects and logs `[jobs] ib morning (start-up): ...` for a pass it ran, `... error: ...` for a failure). It runs only on a trading day with New York time from 04:30 to before the cutoff (`retryUntilOf`: 15:00, or one hour before an early close) and only while no pass of the job runs (`ibMorningBusy`), else it answers `outside` or `busy` and does nothing. When the stored calendar read time (`SPLIT_CALENDAR_READ_AT`) is missing or older than the latest read slot passed (`calendarBehind`: 04:15 before 12:15, else 12:15), it awaits one `runSplitCalendar` first, so a server that was down at 04:15 does not plan on yesterday's list; a calendar that is not wired skips the read. Then one pass of `runIbMorning`: `early` before 07:00, else `retry`; never `final` (a start-up in the day's final slot or later runs nothing, so the final message goes once, from the cron). A cron slot that fires during the read overlaps the pass, which is safe ([the passes](../strategies/ib/morning.md#the-passes)). A start-up from 04:15 to before 04:30, which missed the 04:15 read, makes the same read when the stored one is behind, awaits it and answers `outside` (no pass: the 04:30 cron then plans on today's list); before 04:15 it does nothing. A start-up at or after the cutoff runs no pass; the day's final message is not sent.

The start-up check: `main` chains `runIbStartupResend(dayDeps, log)` after the pass (`void runIbStartupPass(...).then(() => runIbStartupResend(...))`), so it runs once the pass has returned, whatever the pass answered (including `outside` and `busy`), and never blocks HTTP. On a trading day with New York time from 04:30 to before the day's close (`sessionCloseOf`: 16:00, or 13:00 on an early-close day; the pass cutoff does not end it) it sends each active Infinite Buying run, one after the other, the orders that replace the ones sent today when the final plan now differs (`sendChangedOrders` with `onlyReplace`), so a fill or a stored price that changed while the server was down reaches the owner; it answers `outside` or `{ sent }`. It is not behind `ibMorningBusy`: the check itself takes no run lock (each run's lock is taken inside `sendChangedOrders`) and never awaits `ibMorningIdle`; a running pass's message goes first and the replacement follows it by the send turn, and a plan equal to the pass's row sends nothing. A run that throws is logged (`ib orders (start-up check) run failed:`) and the others go on. It logs `[jobs] ib orders (start-up check): N sent again` for a check it ran ([the passes](../strategies/ib/morning.md#the-passes)).
- Code: `apps/server/src/main.ts` (`main`), `apps/server/src/pipeline/ib-startup.ts` (`runIbStartupPass`, `calendarBehind`), `apps/server/src/pipeline/ib-startup-resend.ts` (`runIbStartupResend`)
- Tests: `apps/server/test/main-boot-order.test.ts`, `apps/server/test/ib-startup-resend.test.ts`, `apps/server/test/ib-startup.test.ts`, `apps/server/test/ib-startup-edges.test.ts`, `apps/server/test/ib-startup-calendar.test.ts`

## The fill-capture reminder
`runReminder` sends one global notice, `reminder` ("16:05 fill capture reminder"), through `broadcastNotice` on a day the market is open, and nothing on a closed day.
- Code: `apps/server/src/pipeline/day.ts` (`runReminder`), `packages/telegram/src/digest.ts` (`renderReminder`)

## The December nudge
`runDecemberNudge` sends one global notice, `december-nudge` ("December — time to load next year's NYSE calendar"), every December 1. The NYSE calendar is committed static data (`NYSE_YEARS`, 2024 to 2028); outside its years `dayInfo` knows only weekends, so every weekday counts as a trading day and a holiday would be missed. How to add a year is in the "Calendar data maintenance" section of `AGENTS.md`.
- Code: `apps/server/src/pipeline/day.ts` (`runDecemberNudge`), `packages/calendar/src/nyse-data.ts` (`NYSE_YEARS`), `packages/calendar/src/index.ts` (`dayInfo`)
- Tests: `apps/server/test/calendar-2028.test.ts`

## The calendar cross-check of the 07:30 morning
The morning pipeline first answers `weekend` on a Saturday or Sunday, sending nothing, and on a weekday `dayInfo` says is closed sends `closed` (or `closed-named` with the holiday's name) instead of a digest and answers `closed`: on those days no cross-check is made. On an open day, before it plans anything, it asks `howmanytradingdays.com` whether the day is a trading day (a 4-second limit). An answer that disagrees with `dayInfo` sends the global warning `warn-conflict` and the pipeline answers `conflict`, planning nothing that morning; a remote that cannot be reached, answers an error status or an answer it cannot read counts as agreeing, and the morning goes on with the local calendar.
- Code: `packages/calendar/src/crosscheck.ts` (`calendarCrossCheck`), `apps/server/src/pipeline/day.ts` (`runMorningPipeline`)
- Tests: `packages/calendar/test/calendar.test.ts`, `apps/server/test/day.test.ts`

## The manual morning trigger
`POST /api/trigger/morning` (signed in) runs the 07:30 morning pipeline, not the Infinite Buying passes and not the evening job, and answers 200 `{ result }`; when the pipeline stops before any run is planned it answers 500 `{ error: 'pipeline-error' }` (the global warning is in the notices feed). Repeating it is safe; see `docs/agentic_dev/strategies/mr/engine.md`.
- Code: `apps/server/src/http/app.ts` (`createApp`), `apps/server/src/main.ts` (`main`)
- Tests: `apps/server/test/http-orders.test.ts`
