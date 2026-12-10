# The MR and VR split pause (G15): followups

Spec: `docs/superpowers/specs/2026-12-10-mr-vr-split-pause-design.md` (with its "Amended in the build" lines under C4 and C6).
Plan: `docs/superpowers/plans/2026-12-10-mr-vr-split-pause.md`.
Agent docs: [the hold, the answer and the routes](../../agentic_dev/shared/run-split-holds.md), [Telegram and the jobs](../../agentic_dev/shared/run-split-holds-jobs.md), [the web](../../agentic_dev/shared/run-split-holds-web.md), [the smoke](../../agentic_dev/testing/e2e-mr-vr.md), [the migrations](../../agentic_dev/shared/migrations.md).

Issues: **#158 closes** with this work (the PR's keyword; the token cannot comment on or edit issues). The Korean texts go to the owner's review (#224).

## Deploy notes

- **Migration 0044** (`apps/server/db/migrations/0044_run_split_answers.sql`): two tables, `run_split_answers` (one row per run and split; unique on run and `effective_on`) and `run_split_asks` (the once-only question per run and day). Pinned by `apps/server/test/migration-sql-run-splits.test.ts`.
- **`splitHoldFrom`**: the first start after the deploy stores the New York day in the settings key `splitHoldFrom` when it is absent; a split dated before it holds nothing (no back-fill, C2).
- After the deploy a split of an MR or VR ticker holds its runs (from the morning of a calendar split or the moment the provider's split is recorded). The owner answers on Telegram (Confirm, No split) or on the run page (Confirm, Edit figures, No split, Take back). A run with no shares is answered by itself (C4).
- The split notice no longer says "MR and VR runs are not adjusted for splits; check their books"; it names the runs now held. `IB_ENGINE_VERSION` stays 5; IB is untouched (C7).
- Error codes (409 where a route answers them): `split-held`, `split-answered`, `split-fills-after`, `split-stale`, `split-answer-used`, `split-not-held`. New ledger kind `split`; new order cancel reason `split`.

## What was built, with the tests that prove it

- **The tables, the repository and `splitHoldFrom`** (Task 1, `6fdba28`): `apps/server/test/db-run-splits.test.ts`, `apps/server/test/run-split-fakes.test.ts`, `apps/server/test/split-hold-from.test.ts`, `apps/server/test/migration-sql-run-splits.test.ts`.
- **The derived hold, the pre-fill and closes through an answer** (decision 1, C1, C9; Task 2, `c5172d2`, `be09f67`): `apps/server/test/run-split-hold.test.ts` (calendar only, recorded only, both, answered, created after, before `splitHoldFrom`, closed, a non-trading day counts from the next trading day), `apps/server/test/run-split-prefill.test.ts`.
- **MR reads through an answer and its booking is gated** (decision 4, C3, C5, C8; Task 3, `64914be`): `apps/server/test/mr-split.test.ts` (largest remainder, cost kept, a bucket with no whole share, the `split` ledger row), `apps/server/test/mr-split-gate.test.ts`, `apps/server/test/http-mr-split-gate.test.ts`, `apps/server/test/wire-capture-split-hold.test.ts`.
- **VR books, cycle and ladder through an answer, gated booking** (decision 5; Task 4, `4f4fa71`): `packages/strategies/test/vr-books-split.test.ts`, `apps/server/test/vr-split-read.test.ts`, `apps/server/test/http-vr-split-gate.test.ts`, `apps/server/test/vr-split-pipeline.test.ts`.
- **The answer service, take-back and the routes** (decision 3 and 7; Task 5, `55ec16a`, `77a2a55`): `apps/server/test/run-split-answer.test.ts`, `apps/server/test/http-run-splits.test.ts`. A take-back needs an unchanged run and the newest answer, and cancels today's MR orders (ruling below).
- **Telegram: the question, its buttons, the notice lines, `/status` and `/orders`** (decisions 6, 8, 9; Task 6, `6c50757`): `packages/telegram/test/split-holds.test.ts`, `packages/telegram/test/bot-split-hold.test.ts`, `packages/telegram/test/i18n-split-holds.test.ts`, `apps/server/test/split-hold-ask.test.ts`, `apps/server/test/split-hold-actions.test.ts`, `apps/server/test/split-hold-status.test.ts`, `apps/server/test/split-notice-held.test.ts`, `apps/server/test/split-calendar-notice-held.test.ts`.
- **The jobs: MR plan, VR step, the recorder step, the re-send after an answer** (decisions 2, 4, 6; Task 7, `498e7e7`, `a0fcf97`): `apps/server/test/day-split-hold.test.ts`, `apps/server/test/vr-day-split-hold.test.ts`, `apps/server/test/split-hold-jobs.test.ts`, `apps/server/test/split-hold-auto-unbooked.test.ts`.
- **The web: banner, badges, client** (decision 7; Task 8, `0043112`): `apps/web/src/components/SplitHoldBanner.test.tsx`, `apps/web/src/api.runsplits.test.ts`, `apps/web/src/pages/RunDetailSplitHold.test.tsx`, `apps/web/src/pages/VrRunSplitHold.test.tsx`, `apps/web/src/pages/RunsListSplitHold.test.tsx`, `apps/web/src/pages/VrRunsSplitHold.test.tsx`, `apps/server/test/http-run-split-badge.test.ts`.
- **The smoke** (Task 9, `a0a79ae`): `scripts/e2e-split-holds.ts`, `scripts/e2e-split-holds-mr.ts` (a 1-for-10 reverse split of a three-bucket run: held at 07:30, Telegram Confirm, new-terms digest, a post-split sell), `scripts/e2e-split-holds-vr.ts` (a 4-for-1 split mid-cycle: held, web Edit figures, the ladder again in the new terms), `scripts/e2e-last-steps.ts`. 1664 to 1699 assertions.

## Rulings made in the build (each with its cost if wrong)

- **R1, one gate rule for both strategies**: `splitGateCheck` is a pure exported core in `apps/server/src/domain/split-gate.ts` (renamed from `mr-split-gate.ts`), reused by VR. Cost if wrong: a file rename in the plan.
- **A run created on the split's trading day is not held** (its positions are bought in post-split terms), although the notice's `existed` rule counts that day. Cost: a run created on a split morning before the broker applied the split is never asked.
- **A delete of a fill dated on or after a holding split's day is allowed while held** (`splitGateCheck(..., { held: false })`, MR and VR), because C8 asks the owner to delete those before answering. Cost: none beyond what C8 asks.
- **An MR take-back is allowed only while the stored state equals `applyMrSplit(parseState(stateBefore), answer)`, or that state aged once (`advanceDay`, the final review's ruling)** (no fill, pool edit or second ageing since), only for the newest answer by `effectiveOn`, and it cancels today's open orders (reason `split`); in the aged case it restores `advanceDay(stateBefore)`. Cost: a take-back after the next morning's plan is refused (`split-answer-used`); the owner fixes by hand.
- **`askSplitHold` is serialized per run and day in the process** (an in-flight guard). Cost: a duplicate question when two server processes race (there is one).
- **C4 amended: `answerAuto` returns null (the owner is asked) while a fill before the split may be unbooked** (MR: an `open` or `stale` order dated the last trading day before the split day, or a pending fill row; VR: a pending fill row or an open capture choice). Cost: a zero-share run with yesterday's order unfilled is asked (one tap).
- **The plan's "buy prices x 10" in the smoke was a plan error**; the spec's cost-kept figures (300.00, 600.00, 600.00) stand. Cost: none.

## Known limits

Most are also lines of [the hold's doc](../../agentic_dev/shared/run-split-holds.md#known-limits).

- **C9, a double conversion for a day**: a provider that adjusted its daily prices before reporting the split is read through the answer twice for a day.
- **C10, an answer keeps its calendar day**: when the provider records the split on another day, fills between the two days are on the wrong side until the owner takes the answer back and answers again.
- **A VR cycle opened between the split day and the hold** keeps the V computed from old shares and that morning's close.
- **C5, a bucket closed at 0 reads as a loss** in its tranche; the run's total is right.
- **The MR price chart reads stored closes unconverted after a calendar-only answer** (C9 covers the plan, the VR page and the dashboard).
- **After an edited VR answer the ladder's sold count (n/d) and the cycle's rungs (after/before) can differ by about one rung.**
- **The answer row and MR's state and ledger writes are not one transaction**: a failure inside the call restores the state and removes the row, but a crash between the writes leaves a difference that Recalc repairs (it books the difference as an `adjust` ledger row, not the next answer or take-back); likewise the cancel and save of `planMrAfterSplitAnswer`.
- **The question can repeat once after a crash between send and mark.**
- **A Confirm press that finds other cash is not re-asked on Telegram**: it replies with the current figures and the owner answers on the run's page (or presses Confirm on a question sent by a later job); a fresh question is not sent by the press.
- **The answer's `cashInLieuCents` on a Confirm is optional on the route** (the web and Telegram always send it); a caller that leaves it out confirms whatever the pre-fill is then.

## Korean texts for the owner's review (#224)

Telegram, `packages/telegram/src/i18n-split-holds.ts`: `confirm-err-split-held`, `confirm-err-split-answered`, `split-hold-question`, `split-hold-source-calendar`, `split-hold-source-provider`, `split-hold-source-owner`, `split-hold-btn-confirm`, `split-hold-btn-none`, `split-hold-answered`, `split-hold-answered-none`, `split-hold-already`, `split-hold-stale`, `split-hold-fills-after`, `split-hold-failed`, `split-hold-figures`, `split-hold-digest-line`, `split-hold-auto-line`, `calendar-held`, `reason-split`, `split-hold-status-line`, `split-recorded-held`, `split-recorded-answered`, `split-recorded-answer-differs`, `split-recorded-no-split`.

Web, `apps/web/src/i18n/ko.json`: `cancelReasonSplit`, `splitErr.split-answer-used`, `splitErr.split-answered`, `splitErr.split-fills-after`, `splitErr.split-held`, `splitErr.split-not-held`, `splitErr.split-stale`, `splitHold.answered.auto`, `splitHold.answered.confirmed`, `splitHold.answered.edited`, `splitHold.answered.none`, `splitHold.badge`, `splitHold.badgeTitle`, `splitHold.cashInLieu`, `splitHold.edit`, `splitHold.invalid`, `splitHold.none`, `splitHold.prefill`, `splitHold.save`, `splitHold.sharesAfter`, `splitHold.takeBack`, `splitHold.text.calendar`, `splitHold.text.owner`, `splitHold.text.provider`, `splitHold.title`.

## `README.md` lines now stale (the owner's document; not edited)

- Lines 689 to 690 (the split calendar advance message): "Mean-reversion and Value Rebalancing books are not adjusted for a split (GitHub issue #158): the message names their runs, as the split announcement does." The calendar message now says MR and VR runs on the ticker will be held on the split's day.
- Lines 883 to 884 (the recorded split): "mean-reversion and Value Rebalancing books are not adjusted." They are held until the owner answers, then read through the answer.
- No README section describes the hold, the question, the banner or `splitHoldFrom` yet.

## Review minors left

Deferred findings of the task reviews (none changes behaviour):

- Task 1: `booking-fakes.ts` and `day-fakes.ts` add `runSplitRepo` by spread (tasks 3 and 7 were to make it a plain member); no test of a non-duplicate insert error being rethrown; (the `settings.md` comma before `splitCalendarRefusal` was added in the fix wave).
- Task 2: no several-answers test for `closeThroughAnswers`; no row-after-today test; no non-1-numerator old-close pre-fill test; a double-rounding note; a future-dated row suppresses a near entry today (doc note); (the grammar slip "when whose trading day" was fixed in the fix wave).
- Task 3: `mrSplitGate` re-reads the run after its callers did; no HTTP test of recalc's 409 `split-stale`; the docs do not say which routes can surface a rebuild's `split-stale`.
- Task 4: a same-second cycle and answer `createdAt` tie reads as answer-first (comment); `checkTotal` may raise `vr-too-large` before `vr-negative-shares` in an extreme case.
- Task 5: no test of the compensation path; a VR take-back leaves the re-sent ladder message in the chat; (the take-back tests moved to `apps/server/test/run-split-takeback.test.ts`, which brought `run-split-answer.test.ts` under 300 lines).
- Task 6: `noneAffected` says "the runs on it began after the split" for runs that predate `splitHoldFrom`.
- Task 7: `holdStep` returns the stale hold when `answerAuto` loses a race; `unchanged` reads `answers.at(-1)` (comment); any open capture choice blocks every zero-share auto answer (conservative); only the single trading day before the split is checked for open or stale orders.
- Task 8: sub-cent cash input is rounded silently; the banner remount after an answer runs a redundant reload.
- Task 9: `Bun.sleep(1100)` in the VR story (whole-second timestamps); an unused `_sent` parameter; the `Main code:` header of the smoke's MR and VR doc lacks the new files.

## The final review's fix wave

What changed, with the tests that prove it (each of items 1 to 4 and 6 had its test fail before the change):

1. **MR take-back after the answer's own re-plan.** `takeBackSplit` also accepts a stored state equal to `advanceDay(applyMrSplit(stateBefore), maxAgeDays)` (a new `maxAgeDays` argument, 20 by default) and then restores `advanceDay(stateBefore, maxAgeDays)`, the day's ageing kept once. Tests: `apps/server/test/split-hold-jobs.test.ts` (held at 07:30, Confirm, re-plan, take-back allowed with the state aged once and the orders cancelled, a new answer re-plans without ageing twice), `apps/server/test/run-split-takeback.test.ts` ("the answer's own re-plan aged the buckets once", "two ageings ... are split-answer-used"), `apps/server/test/http-run-splits.test.ts`.
2. **VR take-back and a cycle opened since.** `takeBackSplit` refuses `split-answer-used` for a VR run whose latest cycle has `createdAt >= answer.createdAt` (`vrCycleRepo.latest` joined `SplitAnswerRepos`). Test: `apps/server/test/run-split-answer.test.ts` ("a cycle opened after the answer makes the take-back split-answer-used; with none since it is allowed").
3. **The split codes worded everywhere.** `errorText` falls back to `splitErr.<code>` for the six codes under any prefix; `isRefusal` counts them; `PendingTable` and `CorrectionList` check for them before their generic 409 branch. Tests: `apps/web/src/errortext.test.ts`, `apps/web/src/components/forms/PendingTable.test.tsx`, `apps/web/src/components/forms/CorrectionList.test.tsx`, `apps/web/src/components/forms/FillDialogErrors.test.tsx`, `apps/web/src/uploadlines.test.ts` (the screenshot dialog), `apps/web/src/components/vr/VrPendingPanel.test.tsx`, `apps/web/src/components/vr/VrPendingDialog.test.tsx`. The dialogs known limit is gone.
4. **Confirm binds the cash shown.** The web banner's Confirm sends the pre-fill's `cashInLieuCents`; the route accepts it on `confirmed`; `answerSplit` answers `split-stale` when it differs; the Telegram Confirm button is `sp:c:<runId>:<day>:<cents>` and the press replies `split-hold-stale` with the new text `split-hold-figures` when the cash differs. Tests: `apps/server/test/run-split-answer.test.ts` ("a confirm that sends the cash it showed ..."), `apps/server/test/http-run-splits.test.ts`, `apps/server/test/split-hold-actions.test.ts`, `apps/server/test/split-hold-ask.test.ts`, `packages/telegram/test/split-holds.test.ts`, `packages/telegram/test/i18n-split-holds.test.ts`, `apps/web/src/components/SplitHoldBanner.test.tsx`; the smoke presses a wrong-cash Confirm first.
5. **A closed run's answer cannot be taken back** (`split-answer-used`; `apps/server/test/run-split-takeback.test.ts`), and the banner hides Take back for a closed run (`SplitHoldBanner` `closed` prop; `apps/web/src/components/SplitHoldBanner.test.tsx`).
6. **The recorder step's auto answer re-plans the day** for an MR run (`HoldStep.auto`, `makeSplitHoldStart` calls `planMrAfterSplitAnswer`): `apps/server/test/split-hold-jobs.test.ts`.
7. **The queued Telegram press.** `main.ts` hands the bot `lateAfterSplitAnswer().run`, which waits until `dayDeps` is built and `afterSplitAnswer.ready(...)` is called, so the press is followed then (the ruling's "log and return" would still have lost the re-plan, so the press waits, as `lateAnswer` does for the calendar refusal): `apps/server/test/split-hold-actions.test.ts` (`lateAfterSplitAnswer`), `apps/server/test/main-boot-order.test.ts`, `apps/server/test/split-notice.test.ts`.
8. **Docs.** The transaction limit says Recalc repairs it; "when whose" and the `settings.md` comma are fixed; the hold, jobs, web and smoke topic docs follow the changes.

## Verification

Run from the repo root on 2026-12-11 after the fix wave (the agent docs checker runs inside `bun test`):

| Run | Result |
| --- | --- |
| `bun test` | 9279 pass, 464 skip, 0 fail (9743 tests across 1034 files) |
| `bun run typecheck` | clean |
| `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test` | 9678 pass, 0 fail (9678 tests across 1034 files) |
| `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` | e2e OK, 1700 assertions passed (first run; the intermittent price-bars check did not fail) |

## The PR's closing list

- **Closes #158**: MR and VR runs are held on a split of their ticker until the owner answers; the answer adjusts shares and cash through the stored state (MR) or on read (VR); nothing stored is rewritten; the day's orders or ladder are sent again.
