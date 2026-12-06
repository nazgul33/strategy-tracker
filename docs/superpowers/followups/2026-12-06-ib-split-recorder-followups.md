# The split recorder and its notices (G3): followups

Spec: `docs/superpowers/specs/2026-12-06-ib-split-recorder-design.md`.
Plan: `docs/superpowers/plans/2026-12-06-ib-split-recorder.md`.

Issues: the PR closes #152, #155 and #157 (the closing list below, with its evidence). #160 is closed (Task 15 is built). #154, #161, #228 stay open and #224 is referenced (see the closing list). Tasks 15 (remove `apps/server/src/market/known-splits.ts`, decision 10) and 16 (remove the `last-close` reference rewrite, decision 11) of the plan are conditional on the owner's production queries D4 and D5; the owner answered D4 with zero rows, so Task 15 is built; the owner answered D5 with zero, so Task 16 is built (`recordGroup` and `record` take no reference prices; `record(split, bars)` has lost `lastCloseRef`).

## Deploy notes

The spec's deploy notes, verbatim:

- **Before the deploy, the owner runs two queries on production** and reports the rows:
  - D4, split corrections with no recorded split (the step acts only on these): `SELECT c.id, c.run_id, r.ticker, c.effective_on, c.ratio_num, c.ratio_den FROM ib_corrections c JOIN strategy_runs r ON r.id = c.run_id LEFT JOIN price_splits p ON p.ticker = UPPER(TRIM(r.ticker)) AND p.effective_on = c.effective_on WHERE c.kind = 'split' AND p.ticker IS NULL;` Zero rows: decision 10 is built (Task 15). Any row: decision 10 is dropped and the rows are looked at by hand. **D4 answered zero rows; Task 15 is built.**
  - D5, stored `last-close` reference rows: `SELECT COUNT(*), MAX(trade_date) FROM ib_reference_prices WHERE source = 'last-close';` A count of zero: decision 11 is built (Task 16). Otherwise it is dropped (the controller may accept rows all dated before any split the recorder can still record, if the owner reports the dates). **D5 answered zero; Task 16 built: the recorder no longer rewrites a `last-close` reference row.**
- **G2's old-markers query, corrected** (the one in G2's followups failed with "Unknown column"): `SELECT c.id, c.run_id, c.effective_on FROM ib_corrections c JOIN strategy_runs r ON r.id = c.run_id JOIN price_splits s ON s.ticker = r.ticker AND s.effective_on = c.effective_on WHERE c.kind = 'none';`
- **Migration `0040`** creates `price_split_pending`; applied at start-up. It is pinned whole in `apps/server/test/migration-sql-price-split-pending.test.ts`; its journal `when` is the generator's own.
- **The first sweep** (10:45 New York after the deploy) asks one daily request per ticker in use and records every unrecorded split of the last three months; one with a stored price before it is announced. A refresh it sets off may record older splits of the ticker quietly (one summary line). Watch the `[splits] sweep:` line and any `[splits]` pending lines that day.
- **Server only**: no web change; no `IB_ENGINE_VERSION` change.

## Where the build departs from the design

The ten points the plan lists ("Where the spec cannot be built as written"):

1. `record` stays as the single-row write of tests and fixtures (no adjustment of the stored prices, `exists` for any provider's row; it gains only the `kept_apart` reset); `recordGroup` is new and is the recorder's only write (a `record` that adjusted the closes failed 15 tests whose fixtures seed closes already on the new basis).
2. Migration `0040` is pinned whole in a new `migration-sql` test, which the spec's decision 12 said it did not need (the controller asked for it).
3. An MR or VR run's `createdAt` is a `TIMESTAMP` read in the database session's zone, so the notice drops a run when `createdAt.slice(0, 10) > effectiveOn` (a missing `createdAt` keeps the run); a run created on the split day after 19:00 or 20:00 New York may be dropped with a UTC session, and it assumes nothing anyway.
4. grammY types `signal` as the `abort-controller` shim's `AbortSignal`, which `AbortSignal.timeout` is not assignable to: `MessageApi.sendMessage(chatId, text, other?, signal?: unknown)`, and `makeSend` passes `AbortSignal.timeout(timeoutMs)`.
5. Two recorder tests whose subject the spec removes are replaced: 'a failed read of the stored days counts as pending' by 'the recorder never reads the stored rows' (157.4, Task 4), and 'a reported split whose recorded ratio differs is left alone, with one warning' by the amendment tests (Task 7).
6. The sweep "always tries every pending row": `RecordSplitsOptions = { quiet?: boolean; retryAll?: boolean }`, the sweep passes `retryAll: true`.
7. An amendment's ratio (old over new, in lowest terms) can reach parts of 10^12 while `adjustBarsBefore`'s whole-number SQL is sized for parts of at most `MAX_SPLIT_PART` (10^6): `amendmentRatio` throws for a larger reduced part, the group rolls back and stays pending, logged.
8. A refresh asks up to the last finished day, so a pending split dated today is never in its answer: a pending row is dropped only when `refreshFrom < day && day <= lastFinished`, the answer does not list the day and this call's request did not report it.
9. `last_tried_at` is read by the repository as `unix_timestamp(last_tried_at) * 1000` (`lastTriedAtMs`) and compared with the recorder's own clock (`SplitRecorderDeps.now?`); in the smoke's 2027 story clock every stored row reads as old enough, and the hour rule is pinned on the fake.
10. A joined split that fails is stored pending with `quiet: true`, so it stays judged as a joined one when it is retried.

The builder's calls an operator could notice:

- `SplitRecordedView.refreshed` is optional (absent reads as true; the 55 existing `renderSplitRecorded` calls stay), as are `amendedFrom`, `older` and `noneAffected` (the notice always sets them); `cycleStarts` is a required dependency of `makeSplitRecorder`, and `SplitNoticeDeps.repos.ibCycleRepo` is required.
- The pending table and the sweep have a new topic file, `docs/agentic_dev/shared/split-pending.md` (so `docs/agentic_dev/shared/splits.md` keeps room); the new Telegram texts live in `packages/telegram/src/i18n-splits.ts` (`SPLITS_CATALOG`).

The execution record (calls and rulings made while building):

- A pending row not due for a retry (tried less than an hour ago) makes no provider request, but its day still counts as pending (the pre-flight scan's F3: the spec's "the ticker answers pending meanwhile"). Cost if wrong: a ticker's closes stay missing up to an hour longer after a failure.
- Task 5 fix round: a pending row whose day is already recorded with the same ratio is forgotten and never counted (one `listForTicker` read whenever pending rows exist); a failed try of a stored member reported with a new ratio stores the new ratio; a failed stored-splits check still writes the reported due splits as pending.
- Task 9: a run whose corrections or latest cycle cannot be read is named by the notice but left out of the amendment resend (logged); such a run waits for 04:30 or the manual "Resend".
- Task 11: a duplicate owner's split ends the write with nothing written (the failed statement alone rolls back) rather than a whole-transaction rollback.
- Task 12: IBSA's day-2 pre-market price in the smoke is 5.02 (a provisional plan is never resent, by the owner's rule).
- The Korean amendment heads read `기록되어 있던 비율: {oldNum}대 {oldDen}.` (the spec's copula form was wrong after a consonant; the spec's Texts table was updated).
- Authorised changes to existing or earlier-task assertions: Task 5's interim "another ratio tried and counted" test was replaced in Task 7 by "amended and removed" (plus a "no longer reported, dropped" test); `apps/server/test/pipeline-jobs.test.ts` 13 → 14 jobs with `'45 10 * * *'` (the plan missed the job-count pin); `scripts/e2e-price-bars-more.ts` step 4's expected view gains `refreshed: true, older: []` (the same rendered text, compared with `===`).
- The pre-flight scan (`preflight.md`, 25 findings F1 to F25, no lock problem): every proposed ruling was adopted as written. Cost if wrong: a review round.

## Known limits

The spec's "Left open" list:

- A split that can never be recorded (a refresh that always fails) keeps the ticker's closes missing and its IB runs skipped `split-pending` until the pending row is deleted by hand; there is no page or message for pending splits beyond those skip messages and the logs.
- A split recorded alone (no stored price before it) still runs nothing after it (no merge, no notice).
- A provider that flips a ratio back and forth is amended each time, one notice each, and each time the changed orders of the runs that assume it are sent again.
- After an amendment, a paused run and a run whose order day has no sent orders get no message: their orders follow the new ratio at the next 04:30 job (or when resumed). An amendment after 16:00 New York replaces nothing that evening; the orders already at the broker for that day stay as sent.
- A run that answered the split day with the old ratio is named in the mismatch group and sent nothing: its answer stands until the owner changes it.
- **Old-basis rows already in production are not repaired.** Days a refresh before this deploy left out (157.1 as it was) stay on the basis before their split; the database cannot tell them from correct rows, so neither a later record nor an amendment repairs them (an amendment's arithmetic on such a day is wrong by the old ratio too). The `[splits] … left out N stored day(s)` log lines of past refreshes name the ticker and split; a repair is by hand (delete those rows and their `bar_coverage` so the bar cache fetches them again).
- A pending split is retried at most once an hour by price requests (plus the daily sweep), so it can be recorded up to an hour after the provider recovers.
- The sweep inherits G11's 189.4 (a first backfill after the provider adjusted and before it reports).

Found by the build and its reviews:

- `record` stays as the tests' single-row write (no stored-price adjustment).
- (Moot, Task 15 removed `recordKnownSplits`: the step's owner row for a split the provider had pending, replaced by the later pending retry with the "replaces the split entered by hand" text.)
- `priceSplitRepo.record` stays in the production interface as the tests' single-row write; a production caller would bring 157.1 back (no `price_history` row is adjusted, so a stored day the answer leaves out stays on the old basis).
- The announce rule in `apps/server/src/market/split-group.ts` (`announced`: a split on or after a cycle's start) is the same rule as `cycleAssumes` in `apps/server/src/wire/split-cycles.ts`, kept on plain dates because `apps/server/src/market/` does not import the wire layer.
- An amendment whose reduced parts exceed `MAX_SPLIT_PART` stays pending. A correction that can never be made (parts over `MAX_SPLIT_PART`) is retried, with a full-history refresh and one error line, on every price request that reports the split, not hourly.
- The sweep retries a pending row of a ticker whose daily request keeps failing only when the request answers.
- `last_tried_at` is the database's clock, compared with the recorder's own clock (the hour rule can be off by the skew between the two).
- The left-out count (157.1's warning line) under-counts when the answer carries a day that is not stored (F13).
- The sweep's run, owner and sim list failures are logged under the candle job's labels (`tickerList`).
- The amendment step has no provisional-day case of its own (covered by `apps/server/test/ib-resend-changed.test.ts`).
- When the runs cannot be listed the notice falls back to the head alone, and the 'Also recorded N older splits' line is lost with it.
- The notice's `older` line (`split-recorded-older`) sums up quiet joined splits per group, so a refresh that sets off several groups logs and sends one summary each (Task 6 minor, accepted).

## Measured

The plan's blast radius (a throw-away prototype on `d13cfb5`, `main` bdf4782 plus the spec): baseline typecheck clean, `bun test` 7952 pass / 394 skip / 0 fail, DB suite 8299 pass / 0 fail, smoke 1417 assertions, demo seed 195 checks. Under the prototype: `bun test` 7921 pass / 31 fail (4 prototype artifacts), 2 recorder tests left failing after the plan's setup patches (both subjects the spec removes); DB suite 8275 pass / 24 fail with no DB-only failure; smoke 1417 (no existing assertion changes); demo seed 195. The plan's tables list every existing assertion that changed and the task that changes it.

At the end of this branch (HEAD of Task 13, `29bb232`, and this task's documents): `bun run typecheck` clean; `bun test` 8068 pass / 414 skip / 0 fail (baseline 7952 / 394 / 0; the 20 more skips are the DB-gated tests this work added, which self-skip without `TEST_DATABASE_URL`); the DB suite (`TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`) 8431 pass / 0 fail (baseline 8299).

- The smoke: `e2e OK — 1450 assertions passed` (from 1417: the recorder story `scripts/e2e-split-recorder.ts` and the amendment story `scripts/e2e-ib-split-amend.ts`, counted by the shared `ok` counter; recorded by Task 12, not run again by Task 14).
- The demo seed (`bun scripts/demo-seed.ts`, Task 13): 195 of 195 checks at `29bb232`, the scratch database dropped afterwards.
- Final checks at the end of the branch (after the final review's fixes and Tasks 15 and 16, `032f570`): `bun run typecheck` clean; `bun test` 8060 pass / 414 skip / 0 fail; the DB suite 8423 pass / 0 fail; the smoke `e2e OK — 1450 assertions passed`; the demo seed 195 of 195 checks (scratch database `st_demo_ib_g3` dropped). The counts fall from Task 14's because Tasks 15 and 16 deleted the tests of the removed step and rewrite.

## PR closing list

The pull request closes:

- **#152** (the burst of notices and what they say): 152.1 (a first refresh announces every past split) Task 6, `apps/server/test/split-recorder-announce.test.ts`; 152.2 (a joined split with no stored price before it) Task 6, 'a joined split on the oldest stored day runs nothing after it (152.2)'; 152.3 (a run whose latest cycle started after the split day is listed as assuming it; also 161.16) Task 8, `apps/server/test/split-notice-affected.test.ts`; 152.4 (the notice always says the prices were refreshed) Task 8, 'refreshed false with replacedOwner uses the plain head' in `apps/server/test/split-notice-affected.test.ts`.
- **#155** (155.3, its last open item: a provider's record is never amended): Task 7 `apps/server/test/split-recorder-amend.test.ts`, Task 1 the amendment DB test ('an amendment multiplies prices and candles before the day by old over new and keeps the provider’s values of the days the bars carry' in `apps/server/test/price-split-group-cases.ts`, run by `apps/server/test/db-price-splits-group.test.ts`), Task 9 `apps/server/test/ib-after-split-amend.test.ts`.
- **#157**: 157.1 (a refresh that leaves out a stored day) Task 4 and the left-out DB test ('a group of two writes both rows, adjusts a stored day the bars leave out and overwrites the ones they carry'); 157.2 (a split lost after a partial write) Tasks 4 and 5 and the rollback DB test ('a member that cannot be written rolls back every row, price, candle and pending row of the group'); 157.3 (a recorded ratio compared only for the splits the request reports) Task 7, the joined amendment ('a joined split of the refresh answer with another ratio than its row is amended too (157.3)'); 157.4 (the refresh loads every stored row) Task 4, 'the recorder never reads the stored rows: a throwing priceHistoryRepo.listForTicker changes nothing'; 157.5 (the notice awaited with no limit) Task 3, `apps/server/test/send.test.ts`; 157.6 (the bar cache asks after the last finished day first) closed as by design (D6: `docs/agentic_dev/shared/prices-and-closes.md` explains the order); 157.7 (the recorder learns only the splits inside the windows it requests) Task 10, `apps/server/test/split-sweep.test.ts` and the smoke's sweep step (`scripts/e2e-split-recorder.ts`).
- **#160** (D4 answered with zero rows; Task 15 is built and removes `apps/server/src/market/known-splits.ts`, its test and its `main.ts` line); 161.32 and 161.55 are built by it (see #161 below).

These stay open:

- **#154**: 154.4 is built (Tasks 5 and 10: a reported split whose refresh fails stays in the pending table and is retried and swept, so it is no longer lost after ten trading days); 154.3 is G4's.
- **#161**: built here are 161.1, 161.2 and 161.10 (Task 2), 161.3 (Task 11), 161.4 (Task 1), 161.5 (Task 4), 161.6 and 161.61 (Tasks 4 and 5), 161.7 and 161.62 (Task 7), 161.8 (Tasks 4, 8 and 10), 161.9 (Task 3), 161.16 and 161.39 (Task 8), and 161.32 and 161.55 (Task 15); every other bullet is left.
- **#228**: built are the third `sameRatio` copy (Task 4), `kept_apart` on a replacing provider's row (Task 1), the split types and repository moved out of `apps/server/src/domain/repo-types.ts` into `apps/server/src/domain/repo-types-splits.ts` (Task 1) and the old-markers query (this task); the rest is left.
- **#224** (the owner's review of the Korean texts): add G3's six Telegram keys (`split-recorded-head-replaced-plain`, `split-amended-head`, `split-amended-head-plain`, `split-amended-ib`, `split-recorded-older`, `split-recorded-none-affected`, in `packages/telegram/src/i18n-splits.ts`).
