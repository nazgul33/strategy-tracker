# Shared: Resume and today's orders
Scope: what [a resume](runs-and-locks.md#the-one-way-to-resume) does to a run's splits, the hooks it uses, the answer about today's orders, what is out at the broker, the fills of the day, and the pause's line. No route or button resumes through it yet (the status routes work as [run status](runs-and-locks.md#run-status-and-its-transitions) says); [the split hold's jobs](run-split-holds-jobs.md) already send through `sendMrToday` and `sendVrToday`.
Read with: [split-pause.md](split-pause.md), [runs-and-locks.md](runs-and-locks.md), [run-split-holds-jobs.md](run-split-holds-jobs.md), [the IB split senders](../strategies/ib/split-after.md).
Main code: `apps/server/src/wire/run-resume.ts`, `apps/server/src/pipeline/send-today.ts`, `apps/server/src/domain/today-answer.ts`, `apps/server/src/domain/orders-out.ts`, `apps/server/src/domain/today-fills.ts`, `packages/telegram/src/split-pause.ts`

## What a resume does
`resumeRun(deps, runId)` answers `resumed` (with `today`), `active`, `not-found`, `closed`, or `refused` with the code `split-unanswered` and the split as `openSplitDto` shows it. It is refused while a split [has a question](split-pause.md#the-split-that-stops-a-run): MR and VR until an answer stands (a removed split has none), IB for a split that is not recorded, and for a record after a "no split" of its day. Otherwise every open split of the run is closed as `resumed` with what was found now (a split with no event gets one, so no later check stops the run for it), any other open event of the run is closed too, IB's open holds end on the order day (`orderDay`), and the run is active without a pause cause.

`confirmNoSplit` ("No split, I am sure") is the same resume, which also takes an IB run's recorded split after a "no split"; it stores no correction. `countSplit` ("Count the split") removes that "no split" (`removeIbSplitAnswer`) and answers `counted` with the run's shares; the run stays paused. It answers `refused` with `ib-cycle-closed` when a cycle has ended since, `split-not-held` when there is no "no split" to remove, and `not-found`.
- Code: `apps/server/src/wire/run-resume.ts` (`resumeRun`, `confirmNoSplit`, `countSplit`, `ResumeAnswer`, `ResumeDeps`), `apps/server/src/domain/ib/corrections.ts` (`removeIbSplitAnswer`)
- Tests: `apps/server/test/run-resume.test.ts`, `apps/server/test/run-resume-ib.test.ts`, `apps/server/test/run-resume-fixture.ts`
- Spec: `docs/superpowers/specs/2027-01-01-platforms-pr4-p1a-split-pause-design.md` (section 4)

## The hooks
`SplitHooks` is `look(ticker)`, which stores the price of now so that a split it shows is found, and `sendToday(runId)`. `resumeRun` calls `look` before the run lock and `sendToday` after it; a `look` that fails is logged and the resume goes on, a `sendToday` that throws is logged and answers `failed`, and without hooks `today` is `{ kind: 'none', why: 'off' }`. `lateSplitHooks` makes hooks whose calls wait until `ready` gives the real ones. The routes' deps come from `httpPauseDeps` (`HttpDeps.splitHooks`). The price checks behind `look` (`testJumpNow`, `lookForJumps`) and the daily line of a paused run (`sendPauseLines`) do nothing yet.
- Code: `apps/server/src/wire/run-resume.ts` (`SplitHooks`, `lateSplitHooks`), `apps/server/src/http/pause-deps.ts` (`httpPauseDeps`), `apps/server/src/http/app.ts` (`splitHooks`), `apps/server/src/wire/split-jump.ts` (`testJumpNow`, `lookForJumps`), `apps/server/src/pipeline/split-hold-step.ts` (`sendPauseLines`)
- Tests: `apps/server/test/run-resume.test.ts`

## Today's orders again
`sendToday(deps, runId)` sends the orders of one run by its strategy and answers a `TodayAnswer`: `sent` (`same`: the orders are the ones he had), `none` with why (`NoOrdersWhy`), or `fill` (the fills of the day, the voided orders and the ratio). An unknown run is `inactive` and a throw is `failed`.
- MR, `sendMrToday`: [the re-plan after an answer](run-split-holds-jobs.md#after-an-answer); planned is `sent`, a held or inactive run `inactive`, unchanged orders `already-out`, and the other reasons keep their name.
- VR, `sendVrToday`: the ladder again; not sent is `nothing-due`.
- IB, `sendIbToday`: `sendWaitingOrders` for this run only, so only a run with a skipped row today gets its orders; else `nothing-due`.
- Code: `apps/server/src/pipeline/send-today.ts` (`sendToday`), `apps/server/src/pipeline/mr-send-today.ts` (`sendMrToday`), `apps/server/src/pipeline/vr-send-today.ts` (`sendVrToday`), `apps/server/src/wire/ib-send-today.ts` (`sendIbToday`), `apps/server/src/domain/today-answer.ts` (`TodayAnswer`, `NoOrdersWhy`)
- Tests: `apps/server/test/send-today.test.ts`, `apps/server/test/mr-send-today.test.ts`, `apps/server/test/vr-send-today.test.ts`
- Spec: `docs/superpowers/specs/2027-01-01-platforms-pr4-p1a-split-pause-design.md` (section 5)

## What is out at the broker
`ordersOutOf(repos, run, today)` lists what the owner may have there, each an `OutOrder`. MR: the `open` rows of today, or, with none, today's rows that a split event voided. VR: the rungs of the current cycle's ladder that no fill took, read through all the run's answers. IB: today's live parts, or, on a day with a cancel mark and none, the newest voided ones; a market-on-close order is `market` with no price. `scaleOrders` adds each order's figures after a split as `then`: shares times the ratio rounded down, the price divided by it to the cent; `then` is null without a ratio and when less than one share is left.
- Code: `apps/server/src/domain/orders-out.ts` (`ordersOutOf`), `apps/server/src/domain/today-answer.ts` (`OutOrder`, `scaleOrders`)
- Tests: `apps/server/test/orders-out.test.ts`, `apps/server/test/today-answer.test.ts`

## The fills of the day
`fillsOfToday` lists a run's fills dated today, the booked ones and then those that wait in Pending (`waiting`). `stopForFills` is the rule that stops a new list: `fill` with any of them; else `deleted-fills` when an event with `hadFills` was closed by an answer today (New York) and the run has an answer with figures near its day; else nothing stops.
- Code: `apps/server/src/domain/today-fills.ts` (`fillsOfToday`, `stopForFills`)
- Tests: `apps/server/test/today-fills.test.ts`
- Spec: `docs/superpowers/specs/2027-01-01-platforms-pr4-p1a-split-pause-design.md` (section 5)

## The pause's line and texts
`splitPauseLine` is "Paused: split 2 for 1, not answered" ("a split" without a ratio); with no question, "check the count and resume" in place of "not answered" (`split-pause-line`, `-check`, and their `-no-ratio` forms). `today-same` is "Nothing changed. Place again only what you cancelled." `renderTodayAnswer` is a placeholder: one English line with the answer's kind. `TodayAnswerView` is the server's `TodayAnswer` declared in the package.
- Code: `packages/telegram/src/split-pause.ts` (`splitPauseLine`, `renderTodayAnswer`, `TodayAnswerView`), `packages/telegram/src/i18n-split-pause.ts` (`SPLIT_PAUSE_CATALOG`)
- Tests: `packages/telegram/test/split-pause.test.ts`, `apps/server/test/today-answer.test.ts`
