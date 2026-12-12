# IB: States
Scope: every state machine of an Infinite Buying run (run status, cycle, mode, day, plan blocked, the day's reference price), each as a diagram and a transition table, and why no cycle opens on an assumption; the split, pair, hold, waiting-row and settle-record machines are in [states-more.md](states-more.md).
Read with: [states-more.md](states-more.md), [Engine](engine.md), [Assumed fills](assumed.md), [Writes](writes.md), [The 04:30 job](morning.md), [Reference price](reference.md).
Main code: `apps/server/src/db/schema-ib.ts`, `packages/strategies/src/ib/types.ts`, `packages/strategies/src/ib/replay.ts`, `apps/server/src/domain/ib/view.ts`, `apps/server/src/domain/ib/cycles.ts`, `apps/server/src/domain/ib/entry.ts`, `apps/server/src/domain/ib/assumed.ts`

No state here is a rule of its own: each table row sums a transition up and links the section that owns the rule. What is stored: the run status and `hold_reason`, the cycle rows, the holds, the answers (corrections), the recorded splits with `kept_apart`, the day marks, the sent and logged rows, the reference prices, the waiting rows and the settle records. What is worked out on every read from them: a cycle's state, the mode, a day's state, the plan's block and a waiting row's label.

## Run status
`strategy_runs.status` (`active`, `paused`, `closed`; `RunStatus`) moves along the shared `RUN_TRANSITIONS` ([run status](../../shared/runs-and-locks.md#run-status-and-its-transitions)); `PATCH /api/ib/runs/:id` moves it under the run lock ([the route](api.md#runs)). `ib_runs.hold_reason` (null or `split-suspected`) marks a paused run held for a split.

```mermaid
stateDiagram-v2
  state "paused, hold_reason split-suspected" as held
  [*] --> active: POST /api/ib/runs
  active --> paused: owner pauses
  paused --> active: owner resumes
  active --> held: split hold raised
  held --> active: covering answer, or explaining split
  active --> closed: close
  paused --> closed: close
  held --> closed: close
```

| From | To | Trigger | Code |
| --- | --- | --- | --- |
| (none) | `active` | `POST /api/ib/runs`: the run, its `ib_runs` row and cycle 1 in one transaction | `ibRunRepo.create` |
| `active` | `paused` | the owner's pause, which opens an `owner` hold ([hold](states-more.md#hold)) | `setIbStatus` |
| `paused` | `active` | the owner's resume, which closes the open hold; refused 409 `ib-split-hold` while held | `setIbStatus` |
| `active` | held | a [split hold](split-holds.md#a-split-hold-and-what-raised-it) (`closes`, `missing` or `premarket`) | `pauseForSplit` |
| held | `active` | an answer that [covers](split-holds.md#which-answer-covers-a-hold) the hold, or a recorded split that [explains](split-holds.md#a-recorded-split-releases-the-holds-it-explains) it | `releaseSplitHold`, `releaseExplainedHold` |
| any but `closed` | `closed` | close, which closes the open hold, clears `hold_reason` and [stores the day](states-more.md#a-closed-run-as-a-record) | `setIbStatus` |
| `closed` | (none) | final: 409 `invalid transition` | `RUN_TRANSITIONS` |

A paused or held run's plan is blocked `paused` ([plan blocked](#plan-blocked)); every status keeps a day whose orders went out assumed ([the day itself](assumed.md#the-day-itself-early-take-profits)).
- Code: `apps/server/src/domain/ib/runs.ts` (`setIbStatus`), `apps/server/src/db/repos-ib.ts` (`create`, `updateStatus`), `apps/server/src/domain/ib/split-hold.ts` (`pauseForSplit`, `releaseExplainedHold`), `apps/server/src/domain/ib/corrections.ts` (`releaseSplitHold`), `apps/server/src/domain/run-transitions.ts` (`RUN_TRANSITIONS`), `apps/server/src/db/schema-ib.ts` (`holdReason`)

## Cycle
An `ib_cycles` row is frozen when it opens (pool, surplus, N, volatility, the opening reverse values), but for its fee rate, which a settings save rewrites while it is the latest ([fee rate](engine.md#each-cycle-carries-its-own-fee-rate)). Its state is worked out: the replay of the latest cycle to the order day (`ensureCycle`) and the cycle's newest `ib_settles` record (`beginWrite`'s `ended`). Only the latest cycle takes writes, and nothing of an ended one changes ([the lock](writes.md#the-lock-beginwrite-and-landing)).

```mermaid
stateDiagram-v2
  state "open (latest)" as open
  state "looks ended, waiting" as waiting
  state "ended by an accepted write" as locked
  state "ended, no funds" as nofunds
  state "ended, next opened" as ended
  [*] --> open: run created, or next cycle opened
  open --> waiting: replay ends it on an assumption
  waiting --> open: a settle or answer takes the end away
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
| waiting | open | the days settled or the split answered so that the replay no longer ends it | `ensureCycle` |
| open or waiting | ended by an accepted write | a write that ends it, 409 `ib-cycle-ends` then `acceptCycleEnd: <its token>`: a record with `ended_cycle` ([a write that ends the cycle](writes.md#a-write-that-ends-the-cycle), [IbClosing](writes.md#ibclosing-an-accepted-end-in-the-writes-transaction)); 422 `ib-cycle-end-blocked` while a day before M blocks it | `guardCycleEnd`, `closingOf` |
| ended by an accepted write | ended, next opened | the first read once the order day reaches M, the reserve funding a cycle | `ensureCycle` |
| ended by an accepted write | ended, no funds | the next cycle's pool, in cents, is below the run's N (`poolCents < run.splits`); plan `no-funds`; no cash correction funds it ([cash corrections](writes.md#cash-corrections)) | `nextCycle` |
| ended, no funds | (none) | the owner closes the run; the app does not | `setIbStatus` |

Data written before the settle records ends as `ensureCycle` always did: open straight to ended, next opened. A write to an ended cycle is 422 `ib-cycle-closed`.

Every IB read of a run whose answer the owner sees opens the next cycle first, as a write would (`openedParts`; except one starting after a closed run's close date, [a closed run as a record](states-more.md#a-closed-run-as-a-record)): the run lock is taken, the run is read again under it and `ensureCycle` runs. The pending list's closed-cycle check reads the pure `nextCycleAt` view and writes nothing. The reads are the cycle view's three routes, the log check, `GET /api/ib/runs/:id/pending`, Telegram `/status` and the early line of `/orders` and the dashboard; each run is read under its own lock, one after the other. Opening is a deterministic freeze of the stored entries (the replay finds the latest cycle ended on booked entries, not on an assumption), so whichever reader comes first writes the row a write would have written, and a fill booked later lands in the new cycle either way. A failed open is logged (`ib read could not open the next cycle:` with the run id) and the read answers the unopened parts; the next read tries again. The simulator and the candle job's pre-checks open nothing (the demo seed's checks read through the routes above, so they open as any reader does).
- Code: `apps/server/src/domain/ib/cycles.ts` (`ensureCycle`, `nextCycleAt`, `endsOnAssumption`, `waitingClose`, `nextCycle`), `apps/server/src/domain/ib/read-open.ts` (`openedParts`), `apps/server/src/domain/ib/entry.ts` (`beginWrite`, `landing`, `latestEnded`), `apps/server/src/domain/ib/cycle-end.ts` (`guardCycleEnd`, `closingOf`), `apps/server/src/db/repos-ib.ts` (`create`, `open`)

## No cycle opens on an assumption
When the latest cycle looks ended but that end rests on an unanswered split (one dated before the end morning, or one dated on it that takes the last shares), the run waits (`blocked: 'unsettled'`, `ensureCycle`'s `waiting`) and the first pass that finds it logs a skipped day. The run also waits while, before the end morning, the latest cycle has an open assumed day, the day that is not counted yet, or an early take-profit's fill (the last clause cannot change the answer for a real caller: an early day is the day not counted yet, the order day or a `no-close` day, which is an open day). The next cycle's pool comes from booked fills only (`endsOnAssumption`; the ended cycle's books count the `split` or `manual` answer dated on the end morning when it held shares before it: [splits.md](splits.md#a-correction-dated-the-end-morning)).

No cycle is ever reopened: taking back the answer a cycle ended on is refused with `ib-cycle-closed`, whether the next cycle is empty or not. A cycle opens only on the read after a write that ended the previous one, or, for data written before the deploy, as `ensureCycle` always did. An accepted end whose end morning the order day has not reached yet (a sell-out typed during its own day) locks the cycle by its `ib_settles` record until the order day reaches it. An accepted end books the cycle's open assumed days before the end morning with it ([IbClosing](writes.md#ibclosing-an-accepted-end-in-the-writes-transaction)), or is [refused while one of them cannot be booked](writes.md#an-end-that-a-day-blocks).

On the read side, an assumed sell-out no write caused, and an end that rests on an unanswered split, wait (`unsettled`): the first-block "cycle looks finished" message and `ib-waiting-after-candles` are sent for them, and the press of their "Filled as assumed" button leads to the warning and its Confirm (or to the blocked reply); the texts are in [telegram-days.md](telegram-days.md#skipped-day-messages).
- Code: `apps/server/src/domain/ib/cycles.ts` (`endsOnAssumption`, `nextCycleAt`, `ensureCycle`, `endBooks`), `apps/server/src/domain/ib/entry.ts` (`beginWrite`)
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
  normal --> fb: no share and no sell yet
  reverse --> fb: no share and no sell yet
  normal --> ce: no share after a sell
  reverse --> ce: no share after a sell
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
| any | `first-buy` | no share and no sell yet (a split took the last share): mode back to normal | `ibReplay` |
| any | `held` | a hold covers the morning: the mode test is skipped and the mode kept ([hold](states-more.md#hold)) | `ibReplay` |
| any | `cycle-ended` | no share after a sell: the walk stops ([cycle](#cycle)) | `ibReplay` |
- Code: `packages/strategies/src/ib/replay.ts` (`ibReplay`), `packages/strategies/src/ib/types.ts` (`IbDayKind`, `IbMode`), `packages/strategies/src/ib/math.ts` (`cmpTenths`, `reverseExitAbove`), `packages/strategies/src/ib/reverse.ts` (`reverseAboveOn`, `reverseOnPriceOn`)

## Day
A trading day of the latest cycle with sent orders, as a read for the order day sees it: worked out from the sent rows, the stored close, the candles, the booked fills and the marks (`ib_settled_days.how`: `assumed` or `manual`). A day before the run's `assume_from` (or with it null) reads settled. `pendingCount` counts the open days: an assumed day with a counted fill, or a flagged day.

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
| not counted yet | assumed | the evening job (from 17:00) or the next 04:30 job stores the close | `assumption` |
| not counted yet | flagged `no-close` | a newer day finishes while its close is still missing ([flags](assumed.md#a-day-the-app-cannot-judge-is-flagged)) | `assumption` |
| assumed | flagged | `bad-log` (its newest sent row unreadable), `old-cycle` (its orders were sent for a cycle that has since ended), `misfit` (the fit drops it) | `assumption`, `daysThatGiveWay` |
| flagged | assumed | its close stored (`no-close`), or the books fit with it again (`misfit`) | `assumption`, `daysThatGiveWay` |
| order day, not counted yet | same, take-profit assumed | a stored candle shows the take-profit reached, `why` `assumed` ([the day itself](assumed.md#the-day-itself-early-take-profits)) | `earlyDaysOf` |
| assumed | settled | "Filled as assumed", unflagged days only, mark `assumed` ([settles](settles.md#filled-as-assumed)) | `settleAsAssumed` |
| assumed, flagged or not counted yet | settled | "Edit and book", mark `manual`; the close stored later changes nothing ([edit](settles.md#edit-and-book)) | `settleByHand` |
| assumed or flagged | settled | an accepted cycle end books the open days before M, mark `assumed`; a flagged one blocks it ([blocks](writes.md#an-end-that-a-day-blocks)) | `closingOf` |
| any | settled | a booked fill of the day that is not a take-profit fill, typed or confirmed: no mark ([no mark](writes.md#a-typed-fill-writes-no-mark)) | `isSettled` |
| settled | assumed | the Undo of its settle ([Undo](settles.md#undo-the-latest-settle)), or the delete, move or kind change of the last fill that settled it | `undoIbSettle` |
- Code: `apps/server/src/domain/ib/assumed.ts` (`assumption`, `isSettled`), `apps/server/src/domain/ib/assumed-fit.ts` (`daysThatGiveWay`), `apps/server/src/domain/ib/assumed-early.ts` (`earlyDaysOf`), `apps/server/src/domain/ib/settle.ts` (`settleAsAssumed`, `settleByHand`), `apps/server/src/domain/ib/settle-undo.ts` (`undoIbSettle`), `apps/server/src/domain/ib/cycle-end.ts` (`closingOf`), `apps/server/src/domain/ib/order-day.ts` (`orderDay`), `apps/server/src/domain/ib/sent-orders.ts` (`SENT_KINDS`)

## Plan blocked
`IbPlanView['blocked']` is `paused`, `split-pending`, `split-expected`, `split-merge`, `split-books`, `split-jump`, `unsettled`, `no-funds`, `no-close` or null. `planView` takes the first that holds, in the table's order; a blocked plan has no orders and nothing sends any. `cycle-ended` is no value: an ended morning reads `unsettled` or `no-funds`. Null is a plan with orders, provisional while no reference is stored ([reference price](#reference-price)).

```mermaid
stateDiagram-v2
  state "null (orders)" as ok
  state "split-pending" as sp
  state "split-expected" as se
  state "split-merge" as sm
  state "split-books" as sb
  state "split-jump" as sj
  state "no-funds" as nf
  state "no-close" as nc
  [*] --> ok
  ok --> paused: pause, a held morning
  paused --> ok: resume, hold ended
  ok --> sp: provider split reported, not recorded
  sp --> ok: split recorded or dropped
  ok --> se: calendar split nothing answered
  se --> ok: recorded, entered, covered, dismissed, gone
  ok --> sm: a pair touches the run
  sm --> ok: merged or kept apart
  ok --> sb: an assumed split breaks the books
  sb --> ok: split answered, fill fixed
  ok --> sj: pre-market price moved like a split
  sj --> paused: the run is held
  ok --> unsettled: cycle ends on an assumption
  unsettled --> ok: settled
  ok --> nf: cycle ended, next pool below N cents
  ok --> nc: no last close
  nc --> ok: close stored
```

| Order | `blocked` | When | Ends when | The 04:30 job |
| --- | --- | --- | --- | --- |
| 1 | `paused` | the run is not `active`, or a hold covers the morning | resume, a released hold, a `no-data` hold's end | one `paused` row a day ([a pass](morning.md#how-a-pass-serves-one-run)) |
| 2 | `split-pending` | a row of `price_split_pending` holds the run's ticker (`readForPlan`'s `splitPending`; the plan is read with no last close, as the skip is) | the split recorded, or the row dropped ([pending](../../shared/split-pending.md#while-pending)) | the first pass skips the day and holds it, later passes `waiting` ([the pending check](morning.md#how-a-pass-serves-one-run)) |
| 3 | `split-expected` | `expectedSplit` set ([blocked](split-expected.md#the-plan-while-blocked)) | the split recorded, entered, covered by a correction or dismissed, or the entry gone | the first pass skips the day and holds it, later passes `waiting` ([waits](split-expected.md#the-0430-job-waits)) |
| 4 | `split-merge` | `splitBlock` `merge` ([split block](split-holds.md#the-plans-split-block)) | the pair merged or kept apart ([decide](split-pairs.md#the-owner-decides-a-pair)) | the first pass skips the day and holds it, later passes `waiting` |
| 4 | `split-books` | `splitBlock` `books` | the split answered, or the fill that breaks the books edited or deleted ([books block](split-holds.md#the-books-block-and-ib-split-answer-first)) | the first pass skips the day and holds it, later passes `waiting` |
| 4 | `split-jump` | `splitBlock` `jump` | the run held, then `paused`; a split, manual or no-split correction dated today ([jump](split-holds.md#the-pre-market-jump)) | `holdForJump` |
| 5 | `unsettled` | the morning is `cycle-ended` and `ensureCycle` waits; `waitingClose` is the not-counted-yet day when that day's close is all it waits for (no unanswered split, no open assumed day: `waitingClose` in `cycles.ts`), else null | the days or the split before the end settled or answered, or the close stored and the day settled (or its fills booked) | the first pass skips the day with the waiting message (`ib-skipped-unsettled-close` when `waitingClose` is set, [texts](telegram-days.md#skipped-day-messages)), no hold; later passes `waiting`, until a settle unblocks it ([skipped days](morning.md#skipped-days-waits-and-the-replan)) |
| 5 | `no-funds` | ended, no next cycle | nothing: the owner closes the run | a skipped day `no-funds`, no hold; the run is then served for the day |
| 6 | `no-close` | no last close, or one of 0 or below | a close stored | a missing last close, or a `no-close` plan under the lock, is a skipped day `no-data` with the day hold ([a pass](morning.md#how-a-pass-serves-one-run)) |
- Code: `apps/server/src/domain/ib/view-plan.ts` (`planView`), `apps/server/src/domain/ib/view-types.ts` (`IbPlanView`), `apps/server/src/domain/ib/split-block.ts` (`splitBlockFor`), `apps/server/src/domain/ib/expected-split.ts` (`expectedSplitFor`), `apps/server/src/domain/ib/plan-blocked.ts` (`blockedNow`), `apps/server/src/domain/ib/runs.ts` (`readForPlan`), `apps/server/src/pipeline/ib-day-run.ts` (`planRun`), `apps/server/src/pipeline/ib-day-paused.ts` (`holdForJump`), `apps/server/src/pipeline/ib-day-skip.ts` (`skippedDay`)
- Tests: `apps/server/test/ib-cycles-waiting-close.test.ts`, `apps/server/test/ib-day-waiting-close.test.ts`

## Reference price
One `ib_reference_prices` row per ticker and New York day, stored once with the source `premarket` and never replaced (the `source` column holds no other value: [migration 0046](../../shared/migrations.md#0046-the-reference-source-narrows-to-premarket)). Without it the plan is provisional on the replay's last close (`ref.source` `provisional-close`, [a provisional plan](reference.md#a-provisional-plan)).

```mermaid
stateDiagram-v2
  state "no row (provisional)" as prov
  state "provisional orders sent" as psent
  state "row stored (final)" as final
  state "final, orders differ" as diff
  [*] --> prov
  prov --> prov: Resend before 04:30 (provisional row)
  prov --> psent: 04:30 row, Resend, send after a split
  prov --> final: price stored before any orders
  psent --> final: stored, replaced before 09:30
  psent --> final: the button's own run, any hour
  psent --> diff: stored after 09:30, every run but the button's own
  diff --> final: Resend
```

| From | To | Trigger | Code |
| --- | --- | --- | --- |
| no row | row stored | the first insert of the day, first writer wins: a pass, the candle job's reference step, "Try fetching the current price" or the send after a recorded split; never the last close ([who stores](reference.md#who-stores-the-reference-and-readings-that-never-store)) | `storeReference` |
| no row | (unchanged) | "Resend" before 04:30 of the order day (or for a later order day): a `provisional` row, not in `SENT_KINDS`, so nothing replaces it and the 04:30 pass plans the run ([outside a pass](day-log.md#a-plan-sent-outside-a-pass)) | `logPlan` |
| no row | provisional orders sent | the 04:30 `morning` row, or from 04:30 of the order day a `resend` row ("Resend", the send after a recorded split) | `logPlan` |
| provisional orders sent | final, replaced | a pass's or the candle step's own insert, or the button's for the other active runs on the ticker, before 09:30 on the order day: one message with the replace and reason lines ([replacement](reference.md#replaceprovisional-the-replacement-before-0930)) | `replaceProvisional` |
| provisional orders sent | final, replaced | "Try fetching the current price" for its own run: `stored` sends the replacing orders at any hour, no 09:30 limit ([the button](reference.md#try-fetching-the-current-price)) | `sendChangedOrders` |
| provisional orders sent | final, `sent: 'differs'` | stored after 09:30 (a `retry` pass serves only the runs not served, so it leaves a ticker whose runs were sent alone): by the candle step, after which every run on the ticker stays `differs`, or by the button, after which only the pressing run is replaced; or the run was paused or blocked when the price was stored. "Resend" sends ([Resend](morning.md#resend)) | `sentAgainst` |
| row stored | run held | the price moved like a whole-number split on a run that holds shares: no replacement ([jump](split-holds.md#the-pre-market-jump)) | `holdSplitJumps` |
- Code: `apps/server/src/domain/ib/reference-price.ts` (`storeReference`, `referencePrice`), `apps/server/src/wire/ib-premarket.ts` (`finalizePass`, `finalizeReference`, `replaceProvisional`), `apps/server/src/http/routes/ib-reference.ts` (`ibReferenceRouter`), `apps/server/src/wire/ib-orders.ts` (`sendChangedOrders`), `apps/server/src/domain/ib/resend.ts` (`logPlan`), `apps/server/src/domain/ib/view.ts` (`sentAgainst`), `apps/server/src/wire/ib-split-jump.ts` (`holdSplitJumps`), `apps/server/src/db/schema-ib.ts` (`ibReferencePrices`)
