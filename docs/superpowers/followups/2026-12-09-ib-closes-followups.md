# Closes: backfilled, re-checked, reported (G9): followups

Spec: `docs/superpowers/specs/2026-12-09-ib-closes-design.md`.
Plan: `docs/superpowers/plans/2026-12-09-ib-closes.md`.
Agent docs: [prices and closes](../../agentic_dev/shared/prices-and-closes.md), [the job schedule](../../agentic_dev/shared/jobs.md), [the dashboard](../../agentic_dev/shared/dashboard.md), [runs and locks](../../agentic_dev/shared/runs-and-locks.md), [the web shell](../../agentic_dev/shared/web-shell.md), [assumed fills](../../agentic_dev/strategies/ib/assumed.md), [the engine](../../agentic_dev/strategies/ib/engine.md), [closed run as a record](../../agentic_dev/strategies/ib/closed-run.md#a-closed-run-as-a-record), [the IB api](../../agentic_dev/strategies/ib/api.md), [the smoke](../../agentic_dev/testing/e2e-mr-vr.md), [the test index](../../agentic_dev/testing/README.md).

Issues: #131 closes with this work (through the PR's keyword), and so does #141 (its one open item, 141.5, is closed as by design; the closing list below has the evidence). #133, #140, #161, #171 and #247 stay open with the items ticked below. #224 (the Korean texts) is referenced, not closed.

## Deploy notes

- **No migration.** The server, the web app and the Telegram package change. `IB_ENGINE_VERSION` stays 5.
- **The first trading morning after the deploy** fetches every paused-only ticker at 07:30 (one request each) and fills any hole within the last
  ten sessions of every ticker fetched. Before deploying on a trading day, look at the IB Pending page: an active run with a `no-close` day in
  the last ten sessions may get one replacement orders message when that day's close is filled (the same message a chart read would cause).
- **The first evening a close fails three times** sends the 19:00 line; it shows on the System notices panel too.
- **The change log**: `docker logs <container> 2>&1 | grep '\[closes\] changed'` lists every close that changed; after some weeks it answers
  131.1's question (how often the 17:00 value is not final).
- **Keep the host's clock synced** (NTP on the Docker host): the evening guard reads the host's clock (D3).
- The Korean of the five texts goes to the owner's review (#224).
- **A ticker already without closes for more than six trading days** at the deploy is never named (its run is 7 or more): look at the
  dashboard's `missing` and `older` marks once after the deploy.
- **The database's zone** (added by the plan): on production run `SELECT @@global.time_zone, @@session.time_zone, NOW(), UTC_TIMESTAMP();`. `NOW()` must equal `UTC_TIMESTAMP()`. The line `closes-gave-up-new` reads a run's `createdAt` (a `'YYYY-MM-DD HH:MM:SS'` string, `dateStrings: true`) as UTC and converts it to a New York date; in another zone (an external `MARIADB_HOST`) the date in that line, and a never-stored ticker's count, can be one day off. The test MariaDB answers `SYSTEM` and `NOW() = UTC_TIMESTAMP()`.
- **The keys of that Korean review (#224):** `closes-missing-evening`, `closes-missing-morning`, `closes-gave-up`, `closes-gave-up-new` (`packages/telegram/src/i18n-closes.ts`) and `dash.closesHint` (reworded, `apps/web/src/i18n/ko.json`).

## Where the build departs from the design

The twelve points of the plan's "Where the spec is wrong or silent":

1. **The smoke's dates** went back in time: the candle story (step 14) ends at 2027-09-21, so the spec's 2027-05-10 to 05-13 would move the clock back. The closes story runs Monday 2027-10-04 to Thursday 2027-10-07 with every date shifted (no holiday from 2027-09-20; New York is UTC−4 until 2027-11-07).
2. **Smoke steps 6 and 7**: CLPA answers at Wednesday's 17:00 run, so its ten-session answer backfills Tuesday's close then, not on Thursday morning. Step 6 asserts CLPA's Tuesday close backfilled and Wednesday's stored; step 7 asserts CLPA asked once (the re-check) and nothing changed for it.
3. **171.7 "behaviour unchanged; the existing close tests cover it"**: one assertion pinned `null` handed to `persistClose` for an absent high (`close-splits.test.ts`, "an answer without a high hands none"); it is now `undefined`. `upsertClose` keeps `row.high ?? null`, so the stored row is the same.
4. **161.30's test** uses an owner's 2-for-1 dated the order day, not a provider's split (a provider's split dated on or before the morning converts nothing: its closes are stored adjusted). Measured: `lastClose.close` `'310000'` → `'155000'`.
5. **"Idea 140.7 built"**: by the triage's numbering 140.5 to 140.7 are the ideas folded into 140.4, and 140.7 is the gap warning, which the spec leaves open. The closing list says 140.4's backfill and 07:30 line are built and the warning is Left open.
6. **The design record** is in `docs/agentic_dev/shared/design-record.md` (closes are a shared subsystem), not a row of `docs/agentic_dev/strategies/ib/history.md`; `history.md`'s pointer to the shared features gains "the closes jobs (G9)".
7. **The Telegram keys** are in a feature catalog, `packages/telegram/src/i18n-closes.ts` (`CLOSES_CATALOG`), joined into `CATALOG` in `packages/telegram/src/i18n.ts` (283 lines), as `i18n-price-bars.ts` is, not in `i18n.ts` itself.
8. **`missingRun`** is pure: `missingRun(newest, since, expected)`; the callers read `newest`. With neither a stored close nor a `since` it answers 1 (named, never silenced, no final line).
9. **"A second 19:00-or-later run that day (a restart's catch-up of a missed cron)"**: nothing replays a missed evening run (croner does not; no start-up evening run). `noticeOnce` guards a second run in the same process, which is all that can happen.
10. **`upsertBars`'s log** needs the stored rows with no hook wired (the spec says so for `upsertClose` only): both read the stored rows whether or not a hook is wired; the hook is still told only when wired.
11. **`since`'s zone**: `createdAt` is read as UTC (the deploy check above).
12. **The dashboard story "now also fetches the paused-only tickers of the earlier steps"**: measured, it does not; only its deps change (`storedCloseDates` next to `latestStoredCloseDate`).

The Builder's calls:

- **`fetchLastClose`'s `bars`** keep one bar per New York date, the last one of the answer (a provider may repeat the live bar); the newest `close` is unchanged (the last bar with a close). The newest bar is the last of the date-ascending bars (HEAD took the last array index); identical for any ascending answer, different only for an out-of-order body.
- **A ticker the evening counts behind is named unless its count reads above 5**; a count that cannot be read (the stored-date read throws) names it.
- **The spec's test files are split** across new sibling files: `apps/server/test/close-tickers-run.test.ts` (`missingRun`), `apps/server/test/close-backfill.test.ts`, `apps/server/test/evening-closes-closed.test.ts`, `apps/server/test/evening-closes-line.test.ts` (the 19:00 line and D5's evening cases), `apps/server/test/day-close-catchup-lines.test.ts` (the 07:30 line and D5's morning cases), `apps/server/test/day-close-catchup-rule.test.ts` and `apps/server/test/day-close-catchup-fixture.ts` (the catch-up's rule and its helpers), `apps/server/test/ib-after-closes-closed.test.ts`, `apps/server/test/ib-detail-last-close.test.ts`, `packages/market-data/test/last-close-bars.test.ts`, `packages/telegram/test/i18n-closes.test.ts`.
- **The smoke's story** is two files, `scripts/e2e-closes.ts` (`checkCloses`, 168 lines) and `scripts/e2e-closes-kit.ts` (the fake provider, the story's `DayDeps` built once, the seeds, the log capture); `scripts/e2e.ts` gains the import and one call line (302 lines).

The pre-flight rulings that changed the build (`.superpowers/sdd/2026-12-09-ib-closes/preflight.md`):

- **A throwing stored-date read** in the catch-up skips the ticker: it adds no line and no final line, and nothing new is logged (Ruling 2). A morning with failing database reads names nothing at 07:30; the 19:00 line (which names a ticker whose read throws) and the next morning still do. Pinned by "a failing stored-date read is logged and changes nothing else" (`apps/server/test/day-close-catchup.test.ts`, strengthened to one log line) and the two failing-read tests of `apps/server/test/day-close-catchup-lines.test.ts`.
- **Files at the ~300-line cap** (Ruling 3): `apps/server/test/http-fakes.ts` stays at 295; the catch-up tests were split into `day-close-catchup-fixture.ts` and `day-close-catchup-rule.test.ts`; `apps/server/test/evening-closes.test.ts` is 301 lines (+1 net: `storedCloseDates` wired in its `morning` helper); `scripts/e2e.ts` is 302 lines (+2).
- **Where the design record row goes** (Ruling 11, F19): the shared design record, plus one phrase in `history.md`'s pointer sentence.
- **The 07:30 list** follows the covered order (MR, VR, IB by list order), never the plan's example order; a live ticker is listed only when it has missing days and its run is 5 or less (Rulings 5, 15).
- **The 19:00 naming step** logs nothing new and reads the stored dates only at 19:00 or later, after the loop (the existing tests pin the exact error list).
- **Tests that pass at HEAD, accepted as pins** (Ruling 4): the G10 behaviours of `apps/server/test/ib-after-closes-closed.test.ts`, "an active ticker with prev stored and nothing missing is not fetched", "one request per ticker per morning", "a paused ticker that also carries a closed IB run's close day of prev is fetched once", the no-split case of `apps/server/test/ib-detail-last-close.test.ts`, the newest-bar half of `packages/market-data/test/last-close-bars.test.ts`, and the "logs none" halves of the DB log test in `apps/server/test/bars-db.test.ts`.
- **The wiring lambda** `storedCloseDates: async (t, from) => (await …listForTicker(t, from)).map((r) => r.tradeDate)` is written in `apps/server/src/main.ts`, `scripts/e2e-dashboard.ts` and `scripts/e2e-closes-kit.ts`, since the spec asks the smoke to wire as `main.ts` does (Ruling 16).

The controller's rulings and authorised changes while the plan ran (`.superpowers/sdd/2026-12-09-ib-closes/progress.md` is the record):

- **#140 stays open** (the controller's ruling): 140.4 is ticked (the backfill and the 07:30 line, built); 140.7, the gap warning, stays open (Left open).
- **The runs-dashboard followups' resolved lines are marked "changed by G9"**: the four lines of "Closes and the evening job" and "The standing note names 17:00 only" (resolved by decision 12, `dash.closesHint`). The controller first ruled to leave the standing-note line as written, then withdrew that ruling so all five resolved lines read the same.
- **Task 1 extended `HttpRepoSurface`** (`apps/server/src/http/app.ts`): its `priceHistoryRepo` gains `latestDate` and `insertMissingCloses`, because the fake `satisfies` that type. No behaviour change.
- **Task 1 changed two existing assertions** (as authorised): `packages/market-data/test/splits.test.ts` "fetchLastClose carries the splits" (the `toEqual` gains `bars`, four entries); `apps/server/test/close-splits.test.ts` "an answer without a high hands none" (first expectation `null` → `undefined`).
- **Three test files mute the `[closes] changed` log** (`apps/server/test/db-bars-changed.test.ts`, `apps/server/test/db-price-high.test.ts`, `apps/server/test/db-migration-0007.test.ts`; `console.log` spied and restored); no assertion changed. A concurrent writer that stores a date between `insertMissingCloses`'s read and its insert is reported as inserted (accepted, said in the code comment and in the topic).
- **Task 2 changed existing assertions** (as authorised): `apps/server/test/day-close-catchup.test.ts`: the `morning` helper moved to `day-close-catchup-fixture.ts` and wires `storedCloseDates`; "a ticker already stored for the previous trading day is not fetched" → "a paused-only ticker already stored for the previous trading day is fetched again" (`count(s, 'SOXL')` 0 → 1); "without latestStoredCloseDate …" → "without storedCloseDates …"; "with latestStoredCloseDate but no persistClose …" → "with storedCloseDates but no persistClose …" (a rename the brief did not list; same assertions); "… a closed IB run is never fetched" → "… a closed IB run with no close date is never fetched". `apps/server/test/evening-closes.test.ts`: "the next morning is as it would be without the evening job, and the catch-up fetches nothing for paused tickers" → "… and the catch-up re-checks the paused tickers" (`count(a, 'SOXL')` and `count(a, 'NVDA')` 0 → 1; `last(a, 'SOXL')` `[520_000n]` → `[521_000n]`).
- **Task 3 changed two existing assertions** (as authorised): "a failing fetch for a paused ticker …" and "a paused ticker whose fetched close is two trading days old …" (`apps/server/test/day-close-catchup.test.ts`): `toEqual(base.s.sent)` → `toEqual([...base.s.sent, t('closes-gave-up-new', 'en', { ticker, date: '2026-11-14' })])`. The fakes' `createdAt` `'2026-11-15 00:00:00'` is 2026-11-14 in New York; from 11-16 to `prev` 11-23 is six trading days, so such a run gets its final line at once.
- **Task 3**: the list line is sent before the final lines; both share one `try` in `catchUpCloses` because `broadcastNotice` never rejects (a throw of `notifyDay` would skip the final lines). `NAMED_RUN` (5) is a constant of `apps/server/src/pipeline/close-tickers.ts` used by both jobs.
- **Task 4 changed one existing assertion** (as authorised): `apps/web/src/pages/Dashboard.test.tsx`, const `HINT`: "Closes are stored at 17:00 New York time on trading days, and again by the next morning's job." → "Closes are stored after each trading day at 17:00 New York time (tried again at 18:00 and 19:00), and checked again by the next trading morning's jobs (04:30 and 07:30)." Task 4 also added a `- Spec:` line to `docs/agentic_dev/shared/dashboard.md` and the new test to `api.md`'s `Tests:` line.
- **The manual morning trigger shares `dayDeps` with the cron** (`apps/server/src/main.ts`, `triggerMorning`), so the once guards (`noticeOnce`) hold across a manual re-run in the same process.
- **Task 5 asserts the `notifications` row** by text, chat and null run: the table has no kind column, so "a row of kind `closes-missing`" is "exactly one row with the line's text, `chatId` `chat-1`, `runId` null". The story's `DayDeps` and repositories are built once (`noticeOnce` is keyed on the repositories object); it asserts four messages in all, in order. The story ran green first time (no RED phase for a smoke); a mutation (`NAMED_RUN` 5 → 4) made it fail at the 19:00 line, then was reverted. The controller replaced a stale phrase of `docs/agentic_dev/testing/e2e-candles.md` ("the smoke's last step") in `d31f7b6`.
- **Task 2's concern about `scripts/e2e-ib-kit.ts`** (it wires `latestStoredCloseDate` only) was a misreading: its `eveningDeps` never reach the morning pipeline.
- **The final review's rulings** (the controller): (1) the backfill keeps only trading days of the answer (`isTradingDay`), so a bar the provider dates on a holiday or a weekend is never stored (`apps/server/test/close-backfill.test.ts`); (2) **the 07:30 line was narrowed to the current gap** (D5, "no more alerts until one arrives"): it names only the days after a live ticker's newest stored close, so an older hole is still fetched inside the window but no longer named, and a halt that ended raises no more alerts (`judged` in `apps/server/src/pipeline/close-catchup.ts`). Existing assertion changed: `apps/server/test/day-close-catchup-lines.test.ts`, "one line naming a ticker whose prev stayed missing and one with a hole, …" (renamed "… an older hole is fetched but not named"): `list('TSLA 2026-11-18; SOXL 2026-11-23')` → `list('SOXL 2026-11-23')`, plus `count('TSLA')` is 1. New test: "a ticker halted for two sessions, then its close arrives: …". The spec's decision 7 ("named only for an old hole in the window") is departed from here.
- **No file changed** in `packages/strategies`, the cron table, `EVENING_FROM` or `EVENING_SETTLED`.
- **The docs the build touched** (not all in the spec's list): `docs/agentic_dev/shared/runs-and-locks.md` (its "close jobs" sentence), `docs/agentic_dev/shared/web-shell.md`, `docs/agentic_dev/shared/jobs.md`, `docs/agentic_dev/testing/e2e-candles.md`. `docs/agentic_dev/shared/prices-and-closes.md` stayed under 24,000 bytes, so the planned split into `close-alerts.md` was not needed.

## Known limits

The spec's "Left open" list:

- **133.3, the calendar's covered years** (and an unscheduled closure it does not know): G11 (C7). An unscheduled closure makes every ticker behind at 19:00 and an old hole the provider fills later is never named by the 07:30 line (it is fetched quietly while in the window).
- **A gap warning on the plan** (140.4's complete fix, idea 140.7): an old hole the provider never answers still leaves a reverse day's star price on an older close; nothing names it (the 07:30 line names only the current gap; the backfill retries the hole quietly while it is in the five-day window, at most five mornings).
- **Holes older than ten sessions** are filled only by the bar cache; the window for the line and the extra fetch is five trading days.
- **A morning that stops before the catch-up** (a calendar conflict, a pipeline error) re-checks nothing; the next morning re-checks only its own `prev`, so a paused-only ticker can keep that one evening value.
- **An active run whose morning failed before its fetch** is not re-checked by the catch-up that morning (it counts as fetched).
- **A closed run's close day after the morning after** can still be rewritten by the bar cache or a split's refresh (G10's rules), not by G9's jobs.
- **Settling on a 17:00 close during the Korean day** stays possible and is not re-assumed when the morning corrects the close (D4; "Edit and book" exists).
- **Half days at 17:00, a fast host clock** (D3): not built; a provider-time check stays an idea.
- **No owner-visible count of changed closes** (decision 5): the log only.
- **The 19:00 line needs the 19:00 run**: a server down then sends none; the 07:30 line covers the day.
- **A close that never comes** (a long halt, a delisting, a symbol change; D5): named on five evenings and five mornings, then one final line, then nothing while its quiet fetches go on (4 requests a trading day) until a close arrives or its runs are closed. The final line is lost when the catch-up does not run on its one morning (a conflict, a pipeline error, the server down at 07:30), and can be said twice after a restart followed by a manual morning re-run that same morning. A symbol change is not followed: the owner closes the run and starts one on the new symbol.

What the plan, its reviews and the execution added:

- **A hole the provider never fills** is fetched again on each of its (at most five) mornings in the window (accepted by the spec's window).
- **A manual morning re-run** may repeat the 07:30 line (decision 7).
- **The catch-up and the IB 07:30 slot can fetch the same ticker at once** (final review): two requests and two writes of the same row; safe, because the hook queues.
- **A ticker held only by closed IB runs** costs one stored-dates read every morning for good.
- **A closed run's `no-close` day before its close day**, within about ten sessions after closing, can be filled by any fetch of the ticker and then moves the closed run's figures (clause in `docs/agentic_dev/strategies/ib/states-more.md`, "A closed run as a record").
- **A morning whose database reads fail** names nothing at 07:30 (the throwing stored-date read skips the ticker); the 19:00 line and the next morning still do.
- **The fakes' creation date** (`FAKE_CREATED_AT`, 2026-11-14 in New York) makes a test run with no stored close count from November; tests that need another count seed a close or a run.
- **A concurrent insert** between `insertMissingCloses`'s read and its write is reported as inserted though the other writer's row stays.

## Left open

- **The Korean of the new texts**: #224 (the keys are in the deploy notes above).
- **For the owner, `README.md` (the owner's document) is stale in this place** (line number at d31f7b6; the build did not edit it):
  - Line 843 ("Evening close job: stores the day's closing price for every active or paused run's ticker (…; no message, except the notice for a stock split …)"): the evening job also covers the ticker of an IB run closed that day (its close day), and the 19:00 run now sends one line when a close of the day is still missing, so "no message" is no longer true.
  - Line 841 ("Morning pipeline: digest with buy/sell LOCs, forced sells, notices"): silent on the 07:30 catch-up, which now re-checks yesterday's close of every held ticker (paused-only ones and a closed IB run's close day too) and sends one line when a recent close is still missing, and one final line per ticker whose close never came for five trading days.
  - Every close request now also stores the missing finished days of its ten-session answer; the README does not say so anywhere. The dashboard's note names the 17:00, 18:00 and 19:00 runs and the morning jobs.
- **Hygiene**: `docs/superpowers/followups/2026-11-27-runs-dashboard-followups.md` marks "The standing note names 17:00 only" as "changed by G9" (resolved by decision 12; see above), like its four lines under "Closes and the evening job".

## Measured

At d31f7b6 (the head of Tasks 1 to 6), `export PATH=$HOME/.bun/bin:$PATH`:

| Run | Baseline (2137eec, the plan's "Measured") | G9 |
| --- | --- | --- |
| `bun run typecheck` | clean | clean |
| `bun test` | 8667 pass, 0 fail | 8718 pass, 441 skip, 0 fail (9159 tests, 953 files) |
| DB suite (`TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`) | 9039 pass (+437 DB tests) | 9100 pass, 0 fail (953 files) |
| Smoke (`scripts/e2e.ts`) | 1557 | 1589 (+32: the closes story; no existing assertion count changed; Task 5, not rerun by Task 7) |
| Demo seed | 195 checks (at `--at 2026-12-08T10:00:00-05:00`) | 195 of 195 (the controller at d31f7b6, `st_demo_ib_g9` absent first, web build ok, dropped after) |

The blast radius, as the plan measured it with a throw-away prototype (Tasks 1 to 3's server side and 161.30): no fake provider answers `bars` (the e2e kits, `vr-day-fixture.ts`, `http-fakes.ts`), so every existing story backfilled nothing; the smoke stayed at 1557 and the DB suite unchanged with everything in place; the smoke stories other than the new one did not move (the dashboard story's catch-up fetched the same tickers as at HEAD and sent no line; the IB kit's evenings sent no line). Measured: `insertMissingCloses(lowercase ticker, [05-03, 05-04 (stored at 10.00, answered 99.9999), 05-05])` answered `['2027-05-03', '2027-05-05']`, reported once, left 05-04 at 10.00; an `upsertClose` from 11.00 to 11.23 logged exactly `[closes] changed <T> 2027-05-05 11.0000 -> 11.2300 (close)`. The count across a restart (a paused MR run, closes stored to 2027-05-04, the provider failing): `missingRun('2027-05-04', null, '2027-05-12') = 6`, `missingRun('2027-01-04', null, '2027-05-12') = 7`, `missingRun('2027-05-07', null, '2027-05-10') = 1`; five evenings and five mornings named, the sixth morning the final line once, nothing after. None of the changed assertions was skipped, loosened or weakened; the ones that changed are listed above and in each task's report.

- **Final checks** (after the final review's fixes, `194cbde`): `bun run typecheck` clean; `bun test` 8720 pass / 441 skip / 0 fail; the DB suite 9102 pass / 0 fail; the smoke `e2e OK — 1589 assertions passed`; the demo seed 195 of 195 checks (scratch database `st_demo_ib_g9` dropped).

## The PR's closing list, with evidence

Every item of #131, #133, #140, #141, #161, #171 and #247 that G9 owns is mapped below to the work that covers it. The issue bodies were read with `gh issue view N --json body` (numbering as the triage and the spec use it).

### #131 closes

The issue's four bullets (the 17:00 figure is what the dashboard shows all day, a ticker held only by paused runs keeps it, half days, a server clock an hour or more fast), its "To do first" week and its three ideas:

- **131.1** (the 17:00 figure is not known to be final) and **131.2** (a paused-only ticker keeps it): decisions 2, 3 and 5. The 07:30 catch-up fetches `prev` for every held ticker with no active run (`apps/server/test/day-close-catchup.test.ts`, "a paused-only ticker already stored for the previous trading day is fetched again"; `apps/server/test/evening-closes.test.ts`, "… the catch-up re-checks the paused tickers"; `apps/server/test/day-close-catchup-rule.test.ts`), a changed close is logged (`apps/server/test/bars-db.test.ts`, "a changed close logs one line with both values and the writer; …"), and the smoke's step 1 (`scripts/e2e-closes.ts`: CLPA's 20.0000 → 20.1000 logged, CLHT and CLPA asked).
- **131.3** (half days), **131.4** (a fast host clock) and the idea of running the evening job relative to the session's close: closed as decided (D3, decision 8): the times stay, the next morning's re-check replaces an evening value for every held ticker within about 12 hours and logs it; the host's clock sync is in the deploy notes.
- **The "to do first" week** (compare evening and morning for a week) is dropped by D2: the change log answers it over time (deploy notes).
- **The ideas** (re-store the previous trading day's close for every live ticker; log when the morning's value differs): built (decisions 2 and 5); "mark on the dashboard" is not built (no provisional mark, D4; decision 8).

### #133 stays open

- **133.1** (no Telegram when closes are not stored): built. Decisions 6, 7 and 15. `apps/server/test/evening-closes-line.test.ts`, `apps/server/test/day-close-catchup-lines.test.ts`, `packages/telegram/test/i18n-closes.test.ts`, the smoke's steps 4, 5 and 7.
- **133.2** (a missed session's close is never stored): built. Decision 1. `apps/server/test/close-backfill.test.ts`, `apps/server/test/bars-db.test.ts` (`insertMissingCloses`), `packages/market-data/test/last-close-bars.test.ts`, the smoke's step 1.
- **133.4** (the standing note names 17:00 only): built, en/ko. Decision 12. `apps/web/src/pages/Dashboard.test.tsx` (`HINT`).
- **133.3** (outside the calendar's covered years every weekday counts as open): open, G11.

### #140 stays open

- **140.1 to 140.3** (the bar cache rewrites stored closes; the dashboard does not adjust; the fallback reference price is raw): resolved by #151, recorded in `docs/superpowers/followups/2026-11-29-ib-splits-followups.md` ("What this settles", issue #140: three points "Yes").
- **140.4** (a gap among the last five closes is silent, nothing backfills a close missing inside a cycle): ticked, as far as G9 builds it. The backfill stores the answer's missing days (`apps/server/test/close-backfill.test.ts`, `apps/server/test/bars-db.test.ts`; smoke step 1) and the 07:30 line names the current gap, not an older hole (`apps/server/test/day-close-catchup-lines.test.ts`; smoke steps 1 and 5; see the final-review ruling above).
- **Idea 140.7**, the warning when the five closes before a reverse-mode day are not the five previous trading days: not built (Left open), so #140 stays open with this one item.

### #141 closes

- **141.5** (reverse mode with no stored close plans nothing, not even the day-1 market-on-close sell): closed as by design (decision 10): the server never reaches the engine's empty reverse day, because `planView` blocks every mode with `no-close` ([the engine's topic](../../agentic_dev/strategies/ib/engine.md#a-reverse-days-orders)). The backfill and the 07:30 line make that morning rarer and visible.
- The rest of the issue is recorded resolved: the live check of the pre-market bars (141.0) in `docs/superpowers/specs/2026-12-01-ib-candles-in-use-design.md` ("measured": the provider serves today's pre-market bars live at 04:31 and 04:33); the hold answered after 07:00 (141.1) in `docs/superpowers/followups/2026-12-01-ib-candles-in-use-followups.md` (the candle is the reference from 07:30) with the remaining cases accepted as 141.1c in `docs/superpowers/followups/2026-12-05-ib-reference-price-followups.md`; the timeout (141.2) in `docs/superpowers/followups/2026-12-01-intraday-candles-followups.md` ("#141: the timeout part is done", 15 seconds); 141.3 (the engine refuses a non-positive reference) and 141.4 (the EDT test) built by G1, same followups file ("#141 stays open (141.3 and 141.4 are built; 141.1c … is accepted by the design; 141.5 is left, group G9)").
- The mapping of the issue's first items to those records is by content (the issue's bullets are not numbered in the body): confirmed by the controller: the triage puts 141.3 and 141.4 in G1, whose followups leave only 141.5; 141.0-141.2 are resolved by the live probe, #198 and #188.

### #161 stays open

- **161.30** (`IbRunDetail.lastClose` is the close as stored while the valuation next to it is converted): ticked. Decision 9. `apps/server/test/ib-detail-last-close.test.ts` ("a live run with an owner's 2-for-1 dated the order day: lastClose is half the stored close and matches books' stock value"); the G10 closed-run cases stay (`apps/server/test/ib-closed-as-of.test.ts`). Its other bullets belong to other groups.

### #171 stays open

- **171.7** (`priceHistoryRepo.upsertMany` has no production caller left; the high is normalised to null twice): ticked. Decision 11. `fetchCloseOutcome` no longer normalises the high (`apps/server/test/close-splits.test.ts`, "an answer without a high hands none": `undefined`, then `null` stored by `upsertClose`), and `upsertMany` is documented as the seeding writer (`docs/agentic_dev/shared/prices-and-closes.md`). Its other bullets belong to other groups.

### #247 stays open

- **A close day whose close is never stored** (first item): ticked. Decisions 2 and 4. `apps/server/test/evening-closes-closed.test.ts` (a run closed today alone on its ticker is fetched at 17:00 and not after its close is stored; a run closed yesterday is not), `apps/server/test/day-close-catchup-rule.test.ts` and `apps/server/test/day-close-catchup-lines.test.ts` (a closed-only ticker is fetched the morning after its close day and while its close day is missing in the window, and never once it is stored), `apps/server/test/ib-after-closes-closed.test.ts` (a changed close of the close day withdraws nothing, sends nothing, and the detail moves once), the smoke's steps 3 to 7. The other items of #247 are left.

### #224

The four new Telegram keys and `dash.closesHint` go to the Korean review (the deploy notes list them).
