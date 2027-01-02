# IB: Split holds, the plan's split block and the pre-market jump
Scope: an IB run held for a suspected split (its three triggers, the answers that cover it, what a recorded split does to it, its view), the plan's split block (merge, books, jump), the pre-market jump hold and the fractional notice.
Read with: [Splits and answers](splits.md), [Runs blocked by an expected split](split-expected.md), [The 04:30 job](morning.md), [Reference price](reference.md), [Split pairs](split-pairs.md), [States](states-more.md#hold), [the split pause](../../shared/split-pause.md), [resume](../../shared/split-resume.md).
Main code: `apps/server/src/domain/run-pause.ts`, `apps/server/src/domain/split-jump.ts`, `apps/server/src/domain/ib/split-hold.ts`, `apps/server/src/domain/ib/split-hold-rule.ts`, `apps/server/src/domain/ib/split-check.ts`, `apps/server/src/domain/ib/split-block.ts`, `apps/server/src/domain/ib/corrections.ts`, `apps/server/src/wire/ib-after-split.ts`, `apps/server/src/wire/split-jump.ts`, `apps/server/src/wire/split-events.ts`, `apps/server/src/wire/ib-split-fraction.ts`, `packages/strategies/src/ib/math.ts`

The texts of the hold, jump and fraction messages are in [telegram.md](telegram.md#split-hold-fraction-and-merge-messages).

## A split hold and what raised it
A split hold is a run paused by a split (`pause_cause` `split`) with an open [split event](../../shared/split-pause.md#what-is-stored) and an open `ib_holds` row: `split-suspected` for a jump or missing closes, else the owner's ([pausing](../../shared/split-pause.md#pausing)). A `split-suspected` row says what raised it: `split_trigger` (ENUM `closes`, `missing`, `premarket`) and `price_before` and `price_after` (the two prices compared, in myriadths, as compared; null for a close that is missing), from migration `0039`. The [split pause](../../shared/split-pause.md#pausing) writes the event, the status and cause, the hold and the [cancel](day-cancel.md#a-split-cancels-the-day) of the orders fixed for today in [one write](day-cancel.md#one-write-for-mark-row-and-hold): `missing` for missing closes, else the two prices the jump compared, `premarket` when the event is dated the first day with no orders and `closes` otherwise. A run he paused himself gets the `split-suspected` hold beside his. The event writes no log row: a pass that finds the run paused writes the day's `paused` row (`logPaused`: the plan of today read with no stored reference), except for a day whose orders were fixed. Three findings raise a suspicion:
- `closes`: a jump between the two stored closes ([the jump](#the-pre-market-jump)).
- `premarket`: a jump between the last close and today's stored price ([the jump](#the-pre-market-jump)).
- `missing`: from the 07:00 pass (a `retry` or `final` pass), neither close is stored while an older one is ([below](#the-safety-net-of-the-0430-job)).

A held run goes on only by the owner: [an answer that covers its event](#which-answer-covers-a-hold), or a [resume](../../shared/split-resume.md#what-a-resume-does) (`PATCH /api/ib/runs/:id` to `active`), which is refused 409 `split-unanswered` while the split has a question. Closing the run ends it too.
- Code: `apps/server/src/domain/run-pause.ts` (`pauseForSplitLocked`, `ibHoldOf`), `apps/server/src/domain/ib/split-hold.ts` (`logPaused`), `apps/server/src/domain/ib/repo-types-day.ts` (`IbHoldEvidence`), `apps/server/src/http/routes/ib.ts` (`resumeReply`)
- Tests: `apps/server/test/ib-split-hold-evidence.test.ts`, `apps/server/test/db-ib-holds-evidence.test.ts`, `apps/server/test/http-ib-split-resume.test.ts`, `apps/server/test/ib-split-day-rows.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-splits-design.md` (decision 7), `docs/superpowers/specs/2027-01-01-platforms-pr4-p1a-split-pause-design.md` (section 4)

## The safety net of the 04:30 job
Only IB looks for missing closes. On each pass, after the pending-split and expected-split checks and before the last-close check, the 04:30 job runs `closesMissing` for an active run on the closes of the two trading days before today, `prev2` and `prev` (a missing close of `prev` is fetched once per ticker in the pass, [step 5 of the pass](morning.md#how-a-pass-serves-one-run), first). They are missing when neither is stored while an older one is, on a `retry` or `final` pass only, from 07:00 (154.5, kept as decided: an `early` pass skips the day `no-data` instead, and a close that arrives at 05:00 or 06:00 should not have held the run; the skipped run is not served, so the 07:00 pass reaches the check). A split, manual or no-split correction dated `prev` or later covers them. The pass then opens the event itself (`openRunEvent`, `missing`, dated `prev`: [a split only the caller can see](../../shared/split-pause.md#a-split-only-the-caller-can-see)), so a stronger finding of a split near that day speaks for it and a split closed for the run is left alone. A run it pauses gets its `paused` row and is counted `paused`; else the day is skipped `no-data`.
- Code: `apps/server/src/domain/ib/split-check.ts` (`closesMissing`, `closeOn`), `apps/server/src/pipeline/ib-day-run.ts` (`planRun`), `apps/server/src/wire/split-events.ts` (`openRunEvent`)
- Tests: `apps/server/test/ib-day-split.test.ts`, `apps/server/test/ib-day-steps.test.ts`, `apps/server/test/ib-split-hold-evidence.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-splits-design.md` (decision 14)

## Which answer covers a hold
A hold is answered by entering the split by hand, by "fix shares and price" or by "no split" (an answer to a recorded split is one too). `addIbCorrection` asks whether the answer covers an open split event (`coversEvent`): a "no split" one within three trading days of its day (`near`), and for a `recorded` event only one of exactly its day; typed books dated on the event's day or later; a split answer dated so, or near it. A cash correction answers none.

With an event open, refused before anything is written:
- a `manual` that covers none and answers no split: 422 `ib-manual-not-split` (one that answers a recorded or an expected split stays allowed; see [writes.md](writes.md#fix-shares-and-price-only-answers-a-split));
- a dated "no split" that covers none and answers no recorded split of the latest cycle: 422 `ib-none-not-hold`.

A dateless "no split" is dated the oldest open event's day; with no open event it is 422 `ib-no-split-hold`.

An active run that [a jump](#the-pre-market-jump) blocks (`openJumpOf`, read with the day's stored price) takes a "no split" within three trading days of the jump's day, with or without an event; a dateless one with no event is dated the jump's day. So a run a jump blocks and nothing pauses (its pause not written, a split closed as `resumed` for it, a jump dated before [the first start](../../shared/split-pause.md#the-first-start), or no first start yet) is answered that way or by entering the split, and the next pass plans it.

`closeAnsweredEvent(repos, run, kind, day, now)` then closes, as `answered`, the run's open events that the answer covers (`coversEvent`; a split he enters counts as `split`), and no other (an event near a recorded split of the day takes `recorded` and its ratio). It rewrites who closed a row of the day that was closed already, and of a removed split entered again. A run with no row of a recorded split of that day gets a closed one, so that a later removal of the split is found.

A run paused by a split wakes only when the call leaves no open event and `openSplitFor`, asked with the events as they will be, finds no other split (a later one has no event yet). Then the write that closes the last one also ends the run's open holds on the order day and makes it active again, and the call answers true. Else the run stays paused and the route, or the Telegram press, calls `openSplitEvents`, which opens the next split's event and tells him. A run he paused himself stays paused.

A "no split" on the day of an older cycle's recorded split stores no correction: it closes what it covers as `resumed`, which keeps it closed against the record that stands.
- Code: `apps/server/src/domain/ib/corrections.ts` (`addIbCorrection`, `coversEvent`, `closeAnsweredEvent`), `apps/server/src/domain/split-open.ts` (`openSplitFor`), `apps/server/src/domain/ib/split-hold-rule.ts` (`openSplitHold`, `holdSplitOn`)
- Tests: `apps/server/test/ib-split-rows.test.ts`, `apps/server/test/ib-split-rows-wake.test.ts`, `apps/server/test/http-ib-corrections-hold-cover.test.ts`, `apps/server/test/http-ib-owner-split.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-splits-design.md` (decision 8), `docs/superpowers/specs/2027-01-01-platforms-pr4-p1a-split-pause-design.md` (section 4)

## A recorded split resumes no run
Neither a recorded split, of either source, nor the merge of two resumes a held run: it stays paused until the owner answers or resumes. What a record does to the days sent and the runs a morning skipped: [after a split is recorded](split-after.md#after-a-split-is-recorded). Which split stops a run and when its event changes: [the split pause](../../shared/split-pause.md#the-split-that-stops-a-run).
- Code: `apps/server/src/wire/ib-after-split.ts` (`makeIbAfterSplit`)
- Tests: `apps/server/test/ib-split-rows.test.ts`, `apps/server/test/ib-day-cancelled.test.ts`

## The hold's view
The run detail and the runs list carry `splitHold`, the [split that stops the run](../../shared/split-pause.md#the-split-that-stops-a-run) or would (`openSplitDto`: `effectiveOn`, `found`, the ratio, `seen` for a jump, `question`), also for a run he paused himself, and `pauseCause` (`split`, or null). A jump's two prices are those its event stored, not the closes stored now.
- Code: `apps/server/src/domain/ib/runs.ts` (`openSplitOf`, `loadIbDetail`, `loadIbSummaries`), `apps/server/src/domain/ib/view-types.ts` (`IbRunDetail`, `IbRunSummary`)
- Tests: `apps/server/test/ib-split-hold-evidence.test.ts`, `apps/server/test/http-ib-split-resume.test.ts`

## The plan's split block
`planView` takes `splitBlock: IbSplitBlock | null` as a required argument beside `expectedSplit`, and `splitMismatches` (both required; a caller that has none passes null on purpose). The simulator passes null and none. `checkLog` passes the block its logged row's state holds when the state's `blocked` is `split-merge`, `split-books` or `split-jump` (`loggedSplitBlock`, so that a row checks as it was). `logPaused` and `skippedDay` work the block out with `splitBlockFor(parts, null, ...)`, with no stored reference, so a jump block there is of the two stored closes alone.

`splitBlockFor(parts, storedRef, date, today)` answers the first that holds:
1. `merge`: a pair that touches the run ([pairs](split-pairs.md#pairs-the-same-split-twice)).
2. `books`: `splitBooksFault` ([below](#the-books-block-and-ib-split-answer-first)).
3. `jump`: `openJumpOf`, for the plan of `today` only ([the pre-market jump](#the-pre-market-jump)).

The plan is then `blocked` `split-merge`, `split-books` or `split-jump` with no orders; their place among the blocked values is in [the order `planView` checks them](states-plan.md#plan-blocked). `IbPlanView.splitBlock` keeps the block on a blocked plan and the logged state carries it (`IbSplitBlockDto`: a jump's two prices are decimal strings); the run detail has it, and `blockedNow` passes the computed block. `readForPlan` reads the day's stored reference and works the block out under the run lock, so `orderDayPlan` (the check after a write, a gained day or a split), `loadIbDetail` and the senders of a day's first orders read it, and a blocked plan sends nothing without a check of its own; the 04:30 loop works it out with the reference it read. How the 04:30 job treats each block: [waiting](split-expected.md#merge-and-books-blocks-wait-a-jump-holds). The run page words each blocked state (`ib.blocked.splitMerge`, `splitBooks`, `splitJump` in `apps/web/src/components/ib/ibText.ts`).
- Code: `apps/server/src/domain/ib/split-block.ts` (`splitBlockFor`, `IbSplitBlock`, `IbSplitBlockDto`), `apps/server/src/domain/ib/view-plan.ts` (`planView`), `apps/server/src/domain/ib/log-check.ts` (`loggedSplitBlock`), `apps/server/src/domain/ib/plan-blocked.ts` (`blockedNow`), `apps/server/src/domain/ib/runs.ts` (`readForPlan`)
- Tests: `apps/server/test/ib-split-block.test.ts`, `apps/server/test/ib-plan-split-block.test.ts`, `apps/server/test/ib-log-check-split.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-splits-design.md` (decision 3)

## The web answers a jump
`IbJumpBanner` (on the run page) shows while the plan is `split-jump` and the run has no `splitHold` (with one, the [hold's banner](#the-holds-view) offers the answers): `ib.jump.text`, the words of the daily message `ib-no-orders-jump` with both prices; "No split" (one press, a `none` correction dated the block's `effectiveOn`) and "Enter split ratio" (`IbSplitDialog` filled in with that day and the block's ratio). A refused press reads the run again and keeps the refusal's sentence on the page. The jump block carries `effectiveOn` for this; one read back from an older log row has none.
- Code: `apps/web/src/components/ib/IbJumpBanner.tsx` (`IbJumpBanner`), `apps/server/src/domain/ib/split-block.ts` (`splitBlockFor`), `apps/server/src/domain/ib/log-check.ts` (`loggedSplitBlock`)
- Tests: `apps/web/src/components/ib/IbJumpBanner.test.tsx`, `apps/web/src/pages/IbRunSplitJump.test.tsx`, `scripts/split-pause-texts.test.ts`

## The books block and ib-split-answer-first
`splitBooksFault` holds when the latest cycle's booked entries fail the books check with the assumed split corrections counted while the same entries with only the stored corrections pass it; it names the oldest unanswered split and the fault. It is null for an earlier cycle (nothing is assumed there) and when the books fail without the assumed splits too (that failure is the entries' own).

When `checkWrite`'s books or cycle-end check refuses a write and the run as stored fails the books check only because of an assumed split (`splitBooksFault` of the run as stored), the refusal is 422 `ib-split-answer-first` instead of that check's code or `ib-settle-first`, so that every write but the ones that fix the books (an answer to the split, an edit or a delete of the fill that breaks them) says what to do.

On the web `IbSplitBanner` shows `ib.splitAssumed.breaks` above the split a `books` block names and hides its "Split as assumed" button (the answer would be refused `ib-split-answer-first`). Telegram never offers the button for a `books` split, since a blocked plan sends no orders message, and `ibOrderButtons` (which `ibOrdersNotice` calls) gives a button only to an assumed split dated on or before the plan's day (161.36). Each split's buttons in `IbSplitBanner` carry its date in their accessible name (`aria-label` from the template `ib.splitAssumed.named`, "Split as assumed 2026-12-03"), and the refusal of "Split as assumed" shows under its own split's block, not under the banner title (a question's refusal stays in its dialog).
- Code: `apps/server/src/domain/ib/split-block.ts` (`splitBooksFault`), `apps/server/src/domain/ib/entry.ts` (`checkWrite`), `apps/server/src/wire/ib-orders.ts` (`ibOrderButtons`, `ibOrdersNotice`), `apps/web/src/components/ib/IbSplitBanner.tsx`
- Tests: `apps/server/test/ib-split-books.test.ts`, `apps/server/test/ib-split-block.test.ts`, `apps/server/test/wire-ib-actions-split-ratio.test.ts`, `apps/web/src/components/ib/IbSplitBannerBreaks.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-05-ib-splits-design.md` (decision 10)

## The pre-market jump
`jumpOn` finds a move that fits a split: the close of the trading day before the last one against the last close, else the last close against today's stored reference, of either source (`premarket` or `regular`). The closes are read through the recorded splits, so a recorded split is not found again. The bands are whole-number ratios only (2-for-1 to 100-for-1 and the reverse): for k from 2 to 100, the first that fits wins; a later price within 85% to 115% of k times the earlier is a 1-for-k reverse split, and k times the later price within 85% to 115% of the earlier is a k-for-1 split; a price of 0 or below is no band.

A jump [pauses](../../shared/split-pause.md#pausing) every run of the ticker created before its day, with or without shares, unless a split or manual correction dated that day or later, or a "no split" near it, closes it. A recorded or pending split or a due calendar entry near it speaks for it. The plan's block (`openJumpOf`) is the same finding for the plan of today, so nothing is fixed for a run the pause has not reached. A calendar entry that blocks the plan, a `merge` block and a `books` block come before it.

It is looked for by `lookForJumps`, which every pass runs before it plans ([the pass](morning.md#what-a-pass-does-before-it-plans-any-run)): per ticker with an active or paused run it fetches a missing last close and calls `testJumpNow`, which stores the price of now and runs `openSplitEvents`. The waiting orders' sender and a pass's [owed cancels](day-cancel.md#a-pass-finds-the-cancels-still-owed) call `testJumpNow` for one ticker, and do nothing of it while a split of the ticker is pending. A [resume](../../shared/split-resume.md#what-a-resume-does) looks for the jump itself and is refused while it has no answer. The one [pause message](../../shared/split-pause.md#the-pause-message) lists the orders out, and then stands for the day's [cancel message](day-cancel.md#a-pause-message-with-orders-out). A price that arrives after orders went out that day pauses the run, cancels the day and says to cancel them.

Settles, presses and gained days read the plan only. The answers are the hold's three; a dateless "no split" to a `premarket` hold is dated the event's day, today, so the plan is final at once on the stored price: with no orders sent today the next pass sends it; with orders out the day stays cancelled, whatever ends the hold.
- Code: `apps/server/src/domain/split-jump.ts` (`jumpOn`), `apps/server/src/domain/ib/split-block.ts` (`openJumpOf`), `apps/server/src/wire/split-jump.ts` (`lookForJumps`, `testJumpNow`), `apps/server/src/wire/split-events.ts` (`openSplitEvents`), `packages/strategies/src/split-prices.ts` (`splitBand`)
- Tests: `apps/server/test/ib-split-block.test.ts`, `apps/server/test/ib-split-unpaused.test.ts`, `apps/server/test/ib-day-split-jump.test.ts`, `apps/server/test/ib-day-split-jump-flat.test.ts`, `apps/server/test/ib-day-split-blocks.test.ts`, `apps/server/test/ib-split-lock.test.ts`, `apps/server/test/ib-two-runs-pass.test.ts`, `apps/server/test/ib-two-runs-sender.test.ts`, `packages/strategies/test/split-prices.test.ts`, `packages/strategies/test/ib-math.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-splits-design.md` (decision 5), `docs/superpowers/specs/2027-01-01-platforms-pr4-p1a-split-pause-design.md` (sections 2 and 4)

## The fractional notice
`splitFraction(prev, last)` (read only when `splitBand` finds nothing) tells 3-for-2, 2-for-3, 5-for-4, 4-for-5, 5-for-2 and 2-for-5, tried in that order (`last × n × 100` within `prev × d × [98, 102]`, bigint, a tolerance of 2%; null for a price of 0 or below). `tellSplitFraction` sends one notice for a ticker and split day to the runs it names, each run once, `ib-split-fraction` (kind `ib-split-fraction` through `broadcastNotice` with no run id), and holds nothing: the orders still go out. It is called from two comparisons:
- `noticeSplitFractions`: once per pass for each distinct ticker of the active and paused runs it lists, after `askForSplits`, on the stored closes of the two trading days before today, the later one being the split day. A ticker with a pending split or a missing close is left alone.
- `noticePremarketFraction`: the stored close of the previous trading day against the stored reference of either source, the split day being today, called by `testJumpNow` after its pause messages, when its own call stored the price.

A recorded split of the ticker, of either source, dated after the earlier price's day up to the split day, and an open calendar entry `near` the split day suppress it. It names the active and paused runs on the ticker that have no non-cash correction dated on or after the split day, whose books (`sliceOf` of the latest cycle) hold shares on the morning of the split day and that have no `ib_day_notices` mark `split-fraction` for that day; each is judged under its own lock. With none to name nothing is sent. A mark per named run is written only when the broadcast recorded a copy, so that the next morning's comparison of the same split says nothing and a notice that recorded no copy is tried again.
- Code: `packages/strategies/src/ib/math.ts` (`splitFraction`), `apps/server/src/wire/ib-split-fraction.ts` (`tellSplitFraction`, `noticeSplitFractions`, `noticePremarketFraction`), `apps/server/src/pipeline/ib-day.ts` (`noticeSplitFractions`)
- Tests: `apps/server/test/ib-split-fraction.test.ts`, `packages/strategies/test/ib-math.test.ts`, `apps/server/test/db-ib-holds-evidence.test.ts`
- Spec: `docs/superpowers/specs/2026-12-05-ib-splits-design.md` (decision 6)

## Removed or legacy
- A hold stored before migration `0039` (`split_trigger` null) is read as a `closes` hold (`holdSplitOn`).
- A log row sent before migration `0039` holds no `splitBlock` and checks as unblocked.
- A record and an owner's split on a sibling no longer release a hold: `releaseExplainedHold`, `releaseExplainedHolds`, `releaseExplainedSiblings`, `releaseSplitHold`, `explainsHold`, `coversHold` and `ib-after-split-release.test.ts` are gone.
- The server's hold view (`splitHoldView`, with `suggested`, `trigger` and `splitOn`), the run's `holdReason` on the wire and the refusal 409 `ib-split-hold` are gone.

## Known limits
See `docs/superpowers/followups/2026-12-05-ib-splits-followups.md` ("Known limits"):
- The jump test is per run, the fractional notice per ticker.
- An answer is stored before its event is closed, in separate writes: when the close fails, the run stays paused with the event open, which a resume (after a "no split" to a recorded split: "No split, I am sure") closes.
- A "no split" on the day of an older cycle's recorded split is kept as a `resumed` close, which matches any record within three trading days at the same ratio: when the provider later moves the record's date into the current cycle, the run stays active and nobody is told, although this cycle counts a split of that day.
- A run can be paused once more than needed after a removed record on one day, when a standing calendar entry on another day was answered with a `manual` correction and later goes away; there is nothing to answer, and one resume clears it.
- The web IB pages still read `holdReason` and the old hold view, which the server does not send: until the web follows, they take every run for a held one (the "Split check" badge, no Resume button, the hold banner with the wrong fields).
- A run blocked `split-jump` but not paused has no "fix shares and price" (422 `ib-manual-not-split`): it is answered by "no split" or by entering the split.
- A "no split" on a run no pass skipped today sends no orders itself: the next pass does, so one given after the day's last pass leaves them on the run page only.
