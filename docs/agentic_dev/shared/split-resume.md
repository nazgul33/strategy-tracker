# Shared: Resume and today's orders
Scope: what [a resume](runs-and-locks.md#the-one-way-to-resume) does to a run's splits, the hooks it uses, the answer about today's orders, what is out at the broker, the fills of the day, and the pause's line. The status routes of the three strategies ([run status](runs-and-locks.md#run-status-and-its-transitions)) and the buttons of [a pause message](run-split-holds-jobs.md#telegram-a-press) resume through it; [the split hold's jobs](run-split-holds-jobs.md) already send through `sendMrToday` and `sendVrToday`.
Read with: [split-pause.md](split-pause.md), [runs-and-locks.md](runs-and-locks.md), [run-split-holds-jobs.md](run-split-holds-jobs.md), [the IB split senders](../strategies/ib/split-after.md).
Main code: `apps/server/src/wire/run-resume.ts`, `apps/server/src/pipeline/send-today.ts`, `apps/server/src/domain/today-answer.ts`, `apps/server/src/domain/orders-out.ts`, `apps/server/src/domain/today-fills.ts`, `packages/telegram/src/split-pause.ts`

## What a resume does
`resumeRun(deps, runId)` answers `resumed` (with `today`), `active`, `not-found`, `closed`, or `refused` with the code `split-unanswered` and the split as `openSplitDto` shows it. It is refused while a split [has a question](split-pause.md#the-split-that-stops-a-run): MR and VR until an answer stands (a removed split has none), IB for a split that is not recorded, and for a record after a "no split" of its day. Every question is looked for before the first write, so a refusal changes nothing (but for [two denied records](#no-split-i-am-sure-and-count-the-split)). Otherwise every open split of the run is closed as `resumed` with what was found now (a split with no event gets one, so no later check stops the run for it), and then IB's open holds end on the order day (`orderDay`) and the run is active without a pause cause.

An open event that nothing is found for any more is closed too, never as `resumed`, which would hide a record that comes later: as `answered` where an answer with figures stands (MR and VR near its day; IB a split or manual correction on or after it), so that a removal is still found, else as `gone`, so that the split [opens again](split-pause.md#when-it-is-closed-for-a-run) when it is recorded, also over a "no split".
- Code: `apps/server/src/wire/run-resume.ts` (`resumeRun`, `ResumeAnswer`, `ResumeDeps`)
- Tests: `apps/server/test/run-resume.test.ts`, `apps/server/test/run-resume-ib.test.ts`, `apps/server/test/run-resume-fixture.ts`
- Spec: `docs/superpowers/specs/2027-01-01-platforms-pr4-p1a-split-pause-design.md` (section 4)

## No split, I am sure, and Count the split
Both are IB's, for a record after his "no split" of its day. `confirmNoSplit` is the resume that also takes that split, and stores no correction; with another question open it is refused as a resume is. Where that other question is a second record after a "no split", the confirmed one is closed and the second gets its event: the run stays paused, the refusal names the second (`split-pause-one-more`), and the next press confirms it. When the "no split" is gone (Count the split was pressed) it changes nothing and answers `refused` with the code `split-counted` and the run's shares, whose text is `split-pause-already-counted`: "The run already counts this split: N shares. Check the count and resume." (the bot adds [Resume]) It still resumes a run he paused again after he had confirmed: the newest recorded event of the run still has its "no split". On MR and VR it is a plain resume.

`countSplit` removes the "no split" (`removeIbSplitAnswer`) and answers `counted` with the run's shares; the run stays paused. It answers `refused` with `ib-cycle-closed` when a cycle has ended since, `split-not-held` when there is no "no split" to remove (a second press at once too), and `not-found`. Any other `DomainError` of the removal is thrown, for the caller to answer.
- Code: `apps/server/src/wire/run-resume.ts` (`confirmNoSplit`, `countSplit`), `apps/server/src/domain/ib/corrections.ts` (`removeIbSplitAnswer`), `packages/telegram/src/i18n-split-pause.ts` (`split-pause-already-counted`, `split-pause-one-more`)
- Tests: `apps/server/test/run-resume-ib.test.ts`, `packages/telegram/test/split-pause.test.ts`

## The hooks
`SplitHooks` is `look(ticker)`, which stores the price of now so that a split it shows is found, and `sendToday(runId)`. `resumeRun` calls `look` before the run lock and `sendToday` after it; a `look` that fails is logged and the resume goes on, a `sendToday` that throws is logged and answers `failed`, and without hooks `today` is `{ kind: 'none', why: 'off' }`. `lateSplitHooks` makes hooks whose calls wait until `ready` gives the real ones. The routes' deps come from `httpPauseDeps` (`HttpDeps.splitHooks`). The price checks behind `look` (`testJumpNow`, `lookForJumps`) do nothing yet.
- Code: `apps/server/src/wire/run-resume.ts` (`SplitHooks`, `lateSplitHooks`), `apps/server/src/http/pause-deps.ts` (`httpPauseDeps`), `apps/server/src/http/app.ts` (`splitHooks`), `apps/server/src/wire/split-jump.ts` (`testJumpNow`, `lookForJumps`)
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
`ordersOutOf(repos, run, today)` lists what the owner may have there, each an `OutOrder`. MR: the `open` rows of today, or, with none, today's rows that a split event voided, of two voidings the newer one's. VR: the rungs of the current cycle's ladder that no fill took, read through the run's answers but for `followedAnswerId`, passed only for the answer just stored by the act that calls (a later plain resume passes none), so that the list is the one he placed. IB: today's live parts, or, on a day with a cancel mark and none, the newest voided ones; a market-on-close order is `market` with no price. `scaleOrders` adds each order's figures after a split as `then`: shares times the ratio rounded down, the price divided by it to the cent; `then` is null without a ratio and when less than one share is left.
- Code: `apps/server/src/domain/orders-out.ts` (`ordersOutOf`), `apps/server/src/domain/today-answer.ts` (`OutOrder`, `scaleOrders`)
- Tests: `apps/server/test/orders-out.test.ts`, `apps/server/test/today-answer.test.ts`

## The fills of the day
`fillsOfToday` lists a run's fills dated today, the booked ones and then those that wait in Pending (`waiting`). `stopForFills` is the rule that stops a new list: `fill` with any of them; else `deleted-fills` when an event with `hadFills` was closed by an answer today (New York) and the run has an answer with figures near its day; else nothing stops.
- Code: `apps/server/src/domain/today-fills.ts` (`fillsOfToday`, `stopForFills`)
- Tests: `apps/server/test/today-fills.test.ts`
- Spec: `docs/superpowers/specs/2027-01-01-platforms-pr4-p1a-split-pause-design.md` (section 5)

## The pause's line and texts
`splitPauseLine` is "Paused: split 2 for 1, not answered" ("a split" without a ratio); with no question, "check the count and resume" in place of "not answered" (`split-pause-line`, `-check`, and their `-no-ratio` forms). `today-same` is "Nothing changed. Place again only what you cancelled." `renderTodayAnswer(answer, lang, ticker)` is what follows the reply to an answer or a Resume: nothing for a new list (`sent`), `inactive` and `off`; `today-same` for the same orders (a [Telegram press](run-split-holds-jobs.md#telegram-a-press) does not append it); `today-<why>` otherwise (`today-prices-pending` names the ticker); and `today-fill` for a fill of today: the fills (a waiting one marked), the voided orders as sent, and with a ratio their new figures, each written as an order the way the voided ones are (`splitOrderText`: "BUY limit 28 @ 30.60", "SELL market 14"; an order with less than one share left has none, and with no figures at all the "The split is" sentence is left out). `today-no-close` is the same for every strategy: "There is no last close yet, so no orders go out now. Run the morning pipeline again once there is one." `TodayAnswerView` is the server's `TodayAnswer` declared in the package.
- Code: `packages/telegram/src/split-pause.ts` (`splitPauseLine`, `renderTodayAnswer`, `TodayAnswerView`), `packages/telegram/src/i18n-split-pause.ts` (`SPLIT_PAUSE_CATALOG`)
- Tests: `packages/telegram/test/split-pause.test.ts`, `apps/server/test/today-answer.test.ts`
