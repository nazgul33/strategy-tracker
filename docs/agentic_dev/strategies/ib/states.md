# IB: States
Scope: every state machine of an Infinite Buying run (run status, cycle, mode, day), each as a diagram and a transition table, and why no cycle opens on an assumption; plan blocked and the day's reference price are in [states-plan.md](states-plan.md); the split, pair, hold, waiting-row and settle-record machines are in [states-more.md](states-more.md).
Read with: [states-plan.md](states-plan.md), [states-more.md](states-more.md), [Engine](engine.md), [Assumed fills](assumed.md), [Writes](writes.md), [The 04:30 job](morning.md), [Reference price](reference.md).
Main code: `apps/server/src/db/schema-ib.ts`, `packages/strategies/src/ib/types.ts`, `packages/strategies/src/ib/replay.ts`, `apps/server/src/domain/ib/cycles.ts`, `apps/server/src/domain/ib/entry.ts`, `apps/server/src/domain/ib/assumed.ts`

No state here is a rule of its own: each table row sums a transition up and links the section that owns the rule. What is stored: the run status and the pause's cause, the cycle rows, the holds, the answers (corrections), the recorded splits with `kept_apart`, the day marks, the stored day plans and cancel marks, the logged rows, the reference prices, the waiting rows and the settle records. What is worked out on every read from them: a cycle's state, the mode, a day's state, the plan's block and a waiting row's label.

## Run status
`strategy_runs.status` (`active`, `paused`, `closed`; `RunStatus`) moves along the shared `RUN_TRANSITIONS` ([run status](../../shared/runs-and-locks.md#run-status-and-its-transitions)); `PATCH /api/ib/runs/:id` moves it under the run lock ([the route](api.md#runs)). `strategy_runs.pause_cause` (`split` or null, [the pause cause](../../shared/split-pause.md#the-pause-cause)) marks a run the app paused for a split.

```mermaid
stateDiagram-v2
  state "paused, pause_cause split" as held
  [*] --> active: POST /api/ib/runs
  active --> paused: owner pauses
  paused --> active: owner resumes
  active --> held: split hold raised
  held --> active: covering answer, or resume
  active --> closed: close
  paused --> closed: close
  held --> closed: close
```

| From | To | Trigger | Code |
| --- | --- | --- | --- |
| (none) | `active` | `POST /api/ib/runs`: the run, its `ib_runs` row and cycle 1 in one transaction | `ibRunRepo.create` |
| `active` | `paused` | the owner's pause, which opens an `owner` hold ([hold](states-more.md#hold)) and [cancels the day](day-cancel.md#the-owners-pause-cancels-the-day) whose orders are still open | `setIbStatus` |
| `paused` | `active` | the owner's [resume](../../shared/split-resume.md#what-a-resume-does), which closes the open hold; refused 409 `split-unanswered` while a split has a question | `resumeRun` |
| `active` | held | a [split hold](split-holds.md#a-split-hold-and-what-raised-it) (`closes`, `missing` or `premarket`) | `openSplitEvents`, `openRunEvent` |
| held | `active` | an answer that [covers](split-holds.md#which-answer-covers-a-hold) the event, or his resume; [a record resumes nobody](split-holds.md#a-recorded-split-resumes-no-run) | `closeAnsweredEvent`, `resumeRun` |
| any but `closed` | `closed` | close, which closes the open hold, clears the pause's cause and [stores the day](closed-run.md#a-closed-run-as-a-record) | `setIbStatus` |
| `closed` | (none) | final: 409 `invalid transition` | `RUN_TRANSITIONS` |

A paused or held run's plan is blocked `paused` ([plan blocked](states-plan.md#plan-blocked)); every status keeps a day whose orders went out assumed ([the day itself](assumed.md#the-day-itself-early-take-profits)).
- Code: `apps/server/src/domain/ib/runs.ts` (`setIbStatus`), `apps/server/src/db/repos-ib.ts` (`create`, `updateStatus`), `apps/server/src/wire/split-events.ts` (`openSplitEvents`, `openRunEvent`), `apps/server/src/domain/ib/corrections.ts` (`closeAnsweredEvent`), `apps/server/src/wire/run-resume.ts` (`resumeRun`), `apps/server/src/domain/run-transitions.ts` (`RUN_TRANSITIONS`), `apps/server/src/db/schema.ts` (`pauseCause`)

## Cycle
An `ib_cycles` row is frozen when it opens (pool, surplus, N, volatility, the opening reverse values), but for its fee rate, which a settings save rewrites while it is the latest and has not ended ([fee rate](engine.md#each-cycle-carries-its-own-fee-rate)). Its state is worked out: the replay of the latest cycle to the order day (`ensureCycle`) and the cycle's newest `ib_settles` record (`beginWrite`'s `ended`). Only the latest cycle takes writes, and nothing of an ended one changes ([the lock](writes.md#the-lock-beginwrite-and-landing)).

```mermaid
stateDiagram-v2
  state "open (latest)" as open
  state "looks ended, waiting" as waiting
  state "ended by an accepted write" as locked
  state "ended, no funds" as nofunds
  state "ended, next opened" as ended
  [*] --> open: run created, or next cycle opened
  open --> waiting: replay ends it on an assumption
  waiting --> open: a settle, answer or stored close takes the end away
  open --> locked: write accepted with acceptCycleEnd
  waiting --> locked: settle or answer accepted
  locked --> ended: order day reaches the end morning
  locked --> nofunds: next pool below N cents
  ended --> [*]
  nofunds --> [*]: owner closes the run
```

| From | To | Trigger | Code |
| --- | --- | --- | --- |
| (none) | open | the run's create (cycle 1, the run's pool), or `ensureCycle` opening the next on the reserve ([replayed](engine.md#position-t-and-mode-are-replayed-never-stored)) | `ibRunRepo.create`, `nextCycle` |
| open | looks ended, waiting | the replay ends it on a morning M, but the end rests on an assumption ([no cycle opens on an assumption](#no-cycle-opens-on-an-assumption)); plan `unsettled` | `endsOnAssumption`, `nextCycleAt` |
| waiting | open | the days settled, the split answered or the close stored, so that the replay no longer ends it | `ensureCycle` |
| open or waiting | ended by an accepted write | a write that ends it, 409 `ib-cycle-ends` then `acceptCycleEnd: <its token>`: a record with `ended_cycle` ([a write that ends the cycle](writes-ends.md#a-write-that-ends-the-cycle), [IbClosing](writes-ends.md#ibclosing-an-accepted-end-in-the-writes-transaction)); 422 `ib-cycle-end-blocked` while a day before M blocks it | `guardCycleEnd`, `closingOf` |
| ended by an accepted write | ended, next opened | the first read once the order day reaches M, the reserve funding a cycle | `ensureCycle` |
| ended by an accepted write | ended, no funds | the next cycle's pool, in cents, is below the run's N (`poolCents < run.splits`); plan `no-funds`; no cash correction funds it ([cash corrections](writes.md#cash-corrections)) | `nextCycle` |
| ended, no funds | (none) | the owner closes the run; the app does not | `setIbStatus` |

Data written before the settle records ends as `ensureCycle` always did: open straight to ended, next opened. A write to an ended cycle is 422 `ib-cycle-closed`, but for a "no split" correction that names no recorded split: it is a marker, not a books event, and takes no lock ([the lock](writes.md#the-lock-beginwrite-and-landing)).

Every IB read of a run whose answer the owner sees opens the next cycle first, as a write would (`openedParts`; except one starting after a closed run's close date, [a closed run as a record](closed-run.md#a-closed-run-as-a-record)): the run lock is taken, the run is read again under it and `ensureCycle` runs. The closed-cycle check of the waiting rows (`inEndedCycleOf`) reads the pure `nextCycleAt` view and writes nothing. The reads are the cycle view's three routes, the log check, `GET /api/ib/runs/:id/pending/view`, Telegram `/status` and the early line of `/orders` and the dashboard (through `openedParts`), and the runs list, the run page, the settings check (`checkIbSettings`) and `GET /api/ib/runs/:id/corrections` (through `readLocked`); the daily candle removal check opens them too, through the runs list's `loadIbSummaries`. Each run is read under its own lock. Opening is a deterministic freeze of the stored entries (the replay finds the latest cycle ended on booked entries, not on an assumption), so whichever reader comes first writes the row a write would have written, and a fill booked later lands in the new cycle either way. A failed open in an `openedParts` read is logged (`ib read could not open the next cycle:` with the run id) and the read answers the unopened parts; the next read tries again. The runs list, the run page, the settings check and the corrections read catch nothing there: the failure fails the request. The simulator and the candle job's pre-checks open nothing (the demo seed's checks read through the routes above, so they open as any reader does).
- Code: `apps/server/src/domain/ib/cycles.ts` (`ensureCycle`, `nextCycleAt`, `endsOnAssumption`, `waitingClose`, `nextCycle`), `apps/server/src/domain/ib/read-open.ts` (`openedParts`), `apps/server/src/domain/ib/entry.ts` (`beginWrite`, `landing`, `latestEnded`), `apps/server/src/domain/ib/cycle-end.ts` (`guardCycleEnd`, `closingOf`), `apps/server/src/db/repos-ib.ts` (`create`, `open`)

The Cycles tab reads the same states from the replay, not from "the latest cycle is open" ([the cycle view](cycle-view.md#get-apiibrunsidcycles)): a cycle with a next one has ended; the latest has ended when the replay to the order day finds it ended on a morning that does not rest on an assumption (so an ended-no-funds cycle and a closed run's sold-out cycle are ended, and a cycle that waits on an unanswered split is not). A cycle that an accepted write ended before its end morning (the order day has not reached M, so the replay sees no end) is ended too, read from its newest settle record (`cycleList`'s `lockedLatest`, dated its last fill).

A settings save never writes onto an ended cycle: when the latest cycle has ended (`endedNow`: the replay finds it ended with no funds for the next, or its newest settle record says an accepted write ended it) the save changes the run's values only, so the cycle keeps its fee rate and its reverse rows ([fee rate](engine.md#each-cycle-carries-its-own-fee-rate)). [The take-back](reverse.md#taking-back-a-pending-change), [the run detail's `reverse`](reverse.md#the-run-details-reverse-and-the-summary-line) and [the settings check](reverse-settings.md#the-settings-check) use the same rule.
- Code: `apps/server/src/domain/ib/view-cycles.ts` (`cycleViewOf`), `apps/server/src/domain/ib/entry.ts` (`endedNow`), `apps/server/src/domain/ib/runs.ts` (`updateIbSettings`), `apps/server/src/db/repos-ib.ts` (`updateSettings`), `apps/server/src/http/routes/ib-cycles.ts` (`ibCyclesRouter`)
- Tests: `apps/server/test/ib-cycle-view-ended.test.ts`, `apps/server/test/http-ib-settings-ended-cycle.test.ts`

## The two not-enough-cash thresholds
Two different shortages carry similar words and are not the same rule:
- `no-funds` (the cycle level): the next cycle's pool, in cents, is below the run's N (`nextCycle`: `poolCents < run.splits`, the pool being the reserve, or the run's pool when that is smaller and the run does not compound). The cycle does not open, the plan is blocked `no-funds` ([plan blocked](states-plan.md#plan-blocked)), and the owner is told once ([the 04:30 job](morning.md#no-funds-is-told-once)). The reserve is under N cents (N is at most 40), so no deposit, cash correction or pool setting funds it, and a cycle opened on so little could never buy a share. The only way out is to close the run and start a new one. A settings save that changes N while the run is in this state is therefore refused: 409 `ib-run-no-funds` (en/ko `ibErr.ib-run-no-funds`), nothing is written, the other fields of the body included; a body that carries the stored N, or leaves it out, saves as usual (`updateIbSettings`, `endedNoFunds`). A cycle ended by an accepted write whose end morning is not reached yet is not a no-funds run, so N may change then.
- `no-cash` (the day level, a warning of an open cycle): the cash of the morning's books does not cover one share at the buy price with its fee (`normalDay`), so the day carries no buy order and the warning `ib-warn-no-cash`. The cycle stays open.

The first is about whether a cycle exists; the second about whether one day can buy.
- Code: `apps/server/src/domain/ib/cycles.ts` (`nextCycle`), `apps/server/src/domain/ib/entry.ts` (`endedNoFunds`), `apps/server/src/domain/ib/runs.ts` (`updateIbSettings`), `packages/strategies/src/ib/orders.ts` (`normalDay`)
- Tests: `apps/server/test/ib-cycles.test.ts`, `apps/server/test/http-ib-settings-ended-cycle.test.ts`, `apps/web/src/errortext.test.ts`

## No cycle opens on an assumption
When the latest cycle looks ended but that end rests on an unanswered split (one dated before the end morning, or one dated on it that takes the last shares), the run waits (`blocked: 'unsettled'`, `ensureCycle`'s `waiting`) and the first pass that would plan its orders logs a skipped day. The run also waits while, before the end morning, the latest cycle has an open assumed day, the day that is not counted yet, or an early take-profit's fill (the last clause cannot change the answer for a real caller: an early day is the day not counted yet, the order day or a `no-close` day, which is an open day). The next cycle's pool comes from booked fills only (`endsOnAssumption`; the ended cycle's books count the `split` or `manual` answer dated on the end morning when it held shares before it: [splits.md](splits.md#a-correction-dated-the-end-morning)).

No cycle is ever reopened: taking back the answer a cycle ended on is refused with `ib-cycle-closed`, whether the next cycle is empty or not. A cycle opens only on the read after a write that ended the previous one, or, for data written before the deploy, as `ensureCycle` always did. An accepted end whose end morning the order day has not reached yet (a sell-out typed during its own day) locks the cycle by its `ib_settles` record until the order day reaches it. An accepted end books the cycle's open assumed days before the end morning with it ([IbClosing](writes-ends.md#ibclosing-an-accepted-end-in-the-writes-transaction)), or is [refused while one of them cannot be booked](writes-ends.md#an-end-that-a-day-blocks).

On the read side, an assumed sell-out no write caused, and an end that rests on an unanswered split, wait (`unsettled`): a morning's skipped day sends the "cycle looks finished" message for them, and the press of that message's "Filled as assumed" button leads to the warning and its Confirm (or to the blocked reply); the texts are in [telegram-days.md](telegram-days.md#skipped-day-messages). With orders already out for the day, the wait is told by [the plain notice](day-plan.md#the-plain-notice), with its `ended` line.
- Code: `apps/server/src/domain/ib/cycles.ts` (`endsOnAssumption`, `nextCycleAt`, `ensureCycle`, `endBooks`), `apps/server/src/domain/ib/entry.ts` (`beginWrite`), `apps/server/src/wire/ib-after-write.ts` (`noticeBooksChanged`)
- Tests: `apps/server/test/ib-cycles-assumed.test.ts`, `apps/server/test/ib-cycles-early.test.ts`, `apps/server/test/ib-cycles.test.ts`
- Spec: `docs/superpowers/specs/2026-11-29-ib-assumed-fills-design.md` (Part 1, "A cycle never ends on an assumption")

## Mode
The morning's kind (`IbDayKind`: `first-buy`, `first-half`, `second-half`, `reverse`, `held`, `cycle-ended`) and mode (`IbMode`: `normal`, `reverse`) are replayed morning by morning, never stored ([the morning the replay answers](engine.md#the-morning-the-replay-answers)). An entry or an exit takes effect with the next day's orders.

```mermaid
stateDiagram-v2
  state "first-buy" as fb
  state "cycle-ended" as ce
  state normal {
    state "first-half" as fh
    state "second-half" as sh
    fh --> sh: T reaches N / 2
    sh --> fh: a sell takes T below N / 2
  }
  [*] --> fb: cycle opens with no share
  fb --> normal: shares held
  fb --> reverse: shares held, entry test fires
  normal --> reverse: T above threshold, or close below line
  reverse --> reverse: a stay condition holds, day + 1
  reverse --> normal: no stay condition holds
  fb --> ce: no share after a sale
  normal --> ce: no share after a sale
  reverse --> ce: no share after a sale
  held --> ce: no share after a sale
  fb --> held: a hold covers the morning
  normal --> held: a hold covers the morning
  reverse --> held: a hold covers the morning
  held --> fb: hold over, no share
  held --> normal: hold over, mode test resumes
  held --> reverse: hold over, mode test resumes
  ce --> [*]
```

| From | To | When | Code |
| --- | --- | --- | --- |
| (cycle opens) | `first-buy` | no share is held | `ibReplay` |
| `first-buy` | normal or `reverse` | shares held: the same morning's mode test (the next rows) decides; `first-half` while T is below N / 2 ([T](engine.md#t-is-a-running-figure-of-the-cycles-fills)) | `ibReplay` |
| `first-half` | `second-half` | T reaches N / 2; a sell can take it back | `ibReplay` |
| normal | `reverse` (day 1, `reverseReason` `t` or `price`) | shares held and T above the morning's threshold, or the price trigger applies and the last close is below the line ([entry](engine.md#reverse-mode-entry-stay-and-exit), [threshold](reverse.md#the-cycles-schedule)) | `cmpTenths`, `reverseExitAbove` |
| `reverse` | `reverse` (day + 1) | one of the three stay conditions holds, or there is no last close | `ibReplay` |
| `reverse` | `first-half` or `second-half` | no stay condition holds | `ibReplay` |
| (cycle opens), `held` | `first-buy` | before the first buy only: no share has been bought yet, so the mode is normal | `ibReplay` |
| any | `held` | a hold covers the morning: the mode test is skipped and the mode kept ([hold](states-more.md#hold)) | `ibReplay` |
| any | `cycle-ended` | no share after a sale (a sell fill, or a `split` or `manual` correction that takes the last shares: [the books walk](engine.md#the-books-walk-and-the-order-of-a-days-events)): the walk stops ([cycle](#cycle)) | `ibReplay` |
- Code: `packages/strategies/src/ib/replay.ts` (`ibReplay`), `packages/strategies/src/ib/types.ts` (`IbDayKind`, `IbMode`), `packages/strategies/src/ib/math.ts` (`cmpTenths`, `reverseExitAbove`), `packages/strategies/src/ib/reverse.ts` (`reverseAboveOn`, `reverseOnPriceOn`)

## Day
A trading day of the latest cycle with a stored plan (a [cancelled day](day-cancel.md#a-cancelled-day-has-no-orders-for-any-reader) has none), as a read for the order day sees it: worked out from the stored plan, the stored close, the candles, the booked fills and the marks (`ib_settled_days.how`: `assumed` or `manual`). A day before the run's `assume_from` (or with it null) reads settled. `pendingCount` counts the open days: an assumed day with a counted fill, or a flagged day.

```mermaid
stateDiagram-v2
  state "order day, orders out" as od
  state "not counted yet" as ncy
  state "assumed" as asm
  state "flagged" as flag
  state "settled" as set
  [*] --> od: morning or resend row
  od --> od: candle reaches take-profit (early)
  ncy --> ncy: candle reaches take-profit (early)
  flag --> flag: no-close day, candle reaches it (early)
  od --> ncy: the day's close passes, close not stored
  ncy --> asm: close stored
  ncy --> flag: newer day finishes first (no-close)
  asm --> flag: bad-log, old-cycle, misfit
  flag --> asm: close stored, or fits again
  asm --> set: settle, fill, accepted cycle end
  flag --> set: Edit and book, a fill
  od --> set: a fill
  ncy --> set: Edit and book, a fill
  set --> asm: Undo, or its settling fill removed
```

| From | To | Trigger | Code |
| --- | --- | --- | --- |
| (none) | order day | a `morning` or `resend` row ([`SENT_KINDS`](day-log.md#row-kinds-and-sent_kinds)) | `SENT_KINDS` |
| order day | not counted yet | the day's close (`sessionCloseOf`: 16:00, 13:00 early): the next trading day is the order day and the close is not stored ([an assumed day](assumed.md#an-assumed-day)) | `orderDay` |
| not counted yet | assumed | the close is stored: by the evening job (from 17:00), the next 04:30 job or any other daily price request | `assumption` |
| not counted yet | flagged `no-close` | a newer day finishes while its close is still missing ([flags](assumed.md#a-day-the-app-cannot-judge-is-flagged)) | `assumption` |
| assumed | flagged | `bad-log` (a part of its plan unreadable), `old-cycle` (its orders were fixed for a cycle that has since ended), `misfit` (the fit drops it) | `assumption`, `daysThatGiveWay` |
| flagged | assumed | its close stored (`no-close`), or the books fit with it again (`misfit`) | `assumption`, `daysThatGiveWay` |
| order day, not counted yet, flagged `no-close` | same, take-profit assumed | a stored candle shows the take-profit reached, `why` `assumed` ([the day itself](assumed.md#the-day-itself-early-take-profits)) | `earlyDaysOf` |
| assumed | settled | "Filled as assumed", unflagged days only, mark `assumed` ([settles](settles.md#filled-as-assumed)) | `settleAsAssumed` |
| assumed, flagged or not counted yet | settled | "Edit and book", or an assumed day ticked in "Confirm checked", mark `manual`; the close stored later changes nothing ([edit](settles.md#edit-and-book)) | `settleByHand` |
| assumed | settled | an accepted cycle end books every assumed day before M, mark `assumed`; a flagged one blocks it ([blocks](writes-ends.md#an-end-that-a-day-blocks)) | `closingOf` |
| any | settled | a booked fill of the day that is not a take-profit fill, typed or confirmed: no mark ([no mark](writes.md#a-typed-fill-writes-no-mark)) | `isSettled` |
| settled | assumed | the Undo of its settle ([Undo](settles.md#undo-the-latest-settle)), or the delete, move or kind change of the last fill that settled it | `undoIbSettle` |
- Code: `apps/server/src/domain/ib/assumed.ts` (`assumption`, `isSettled`), `apps/server/src/domain/ib/assumed-fit.ts` (`daysThatGiveWay`), `apps/server/src/domain/ib/assumed-early.ts` (`earlyDaysOf`), `apps/server/src/domain/ib/settle.ts` (`settleAsAssumed`, `settleByHand`), `apps/server/src/domain/ib/settle-undo.ts` (`undoIbSettle`), `apps/server/src/domain/ib/cycle-end.ts` (`closingOf`), `apps/server/src/domain/ib/order-day.ts` (`orderDay`), `apps/server/src/domain/ib/sent-orders.ts` (`SENT_KINDS`)
