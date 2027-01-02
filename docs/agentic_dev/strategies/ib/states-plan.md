# IB: States, plan blocked and reference price
Scope: the plan-blocked machine of an Infinite Buying run (its `blocked` values) and the machine of the day's reference price (no price, final, final with orders that differ), each as a diagram and a transition table.
Read with: [States](states.md), [Reference price](reference.md), [The 04:30 job](morning.md), [Writes](writes.md).
Main code: `apps/server/src/domain/ib/view-plan.ts`, `apps/server/src/domain/ib/plan-blocked.ts`, `apps/server/src/domain/ib/view-types.ts`, `apps/server/src/domain/reference-price.ts`

## Plan blocked
`IbPlanView['blocked']` is `paused`, `split-pending`, `split-expected`, `split-merge`, `split-books`, `price-old-terms`, `split-jump`, `unsettled`, `no-funds`, `no-close`, `no-price` or null. `planView` takes the first that holds, in the table's order; a blocked plan has no orders and nothing sends any. `cycle-ended` is no value: an ended morning reads `unsettled` or `no-funds`. Null is a plan with orders, on a stored reference ([reference price](#reference-price)).

```mermaid
stateDiagram-v2
  state "null (orders)" as ok
  state "split-pending" as sp
  state "split-expected" as se
  state "split-merge" as sm
  state "split-books" as sb
  state "price-old-terms" as po
  state "split-jump" as sj
  state "no-funds" as nf
  state "no-close" as nc
  state "no-price" as np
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
  ok --> po: the stored price is from before a counted split
  po --> ok: no split, entry removed, record amended
  ok --> sj: today's price moved like a split
  sj --> paused: the run is held
  ok --> unsettled: cycle ends on an assumption
  unsettled --> ok: settled
  ok --> nf: cycle ended, next pool below N cents
  ok --> nc: no last close
  nc --> ok: close stored
  ok --> np: no stored price of the order day
  np --> ok: price stored
```

| Order | `blocked` | When | Ends when | The 04:30 job |
| --- | --- | --- | --- | --- |
| 1 | `paused` | the run is not `active`, or a hold covers the morning | resume, a released hold, a `no-data` hold's end; never for a closed run | one `paused` row a day, none for a run whose day has its close part or a cancel mark ([a pass](morning.md#how-a-pass-serves-one-run)) |
| 2 | `cancelled` | the order day has a cancel mark that does not allow a second list ([a split cancels the day](day-cancel.md#a-split-cancels-the-day)) | the next trading day, or the [second list](second-list.md) of a split-voided day, which removes the mark | the cancel message again while it reached no chat, else nothing |
| 3 | `split-pending` | a row of `price_split_pending` holds the run's ticker (`readForPlan`'s `splitPending`; the plan is read with no last close, as the skip is) | the split recorded, or the row dropped ([pending](../../shared/split-pending.md#while-pending)) | when the pass's own last-close request reports the pending split, or fails while a row holds the ticker: the first pass skips the day and holds it, later passes `waiting` ([the pending check](morning.md#how-a-pass-serves-one-run)) |
| 4 | `split-expected` | `expectedSplit` set ([blocked](split-expected.md#the-plan-while-blocked)) | the split recorded, entered, covered by a correction or dismissed, or the entry gone | the first pass skips the day and holds it, later passes `waiting` ([waits](split-expected.md#the-0430-job-waits)) |
| 5 | `split-merge` | `splitBlock` `merge` ([split block](split-holds.md#the-plans-split-block)) | the pair merged or kept apart ([decide](split-pairs.md#the-owner-decides-a-pair)) | the first pass skips the day and holds it, later passes `waiting` |
| 5 | `split-books` | `splitBlock` `books` | the split answered, or the fill that breaks the books edited or deleted ([books block](split-holds.md#the-books-block-and-ib-split-answer-first)) | the first pass skips the day and holds it, later passes `waiting` |
| 5 | `price-old-terms` | `splitBlock` `price-old-terms`: the day's stored price is from before a split the run counts ([the rule](split-after.md#a-price-from-before-a-recorded-split)) | "No split", the owner's split removed, a record amended; the order day no longer that day | no skipped row and no hold: the run counts `failed` and he is told once a day |
| 5 | `split-jump` | `splitBlock` `jump` | the run held, then `paused`; a split, manual or no-split correction dated today; the order day no longer today ([jump](split-holds.md#the-pre-market-jump)) | the pass's split steps pause the run (`openSplitEvents`); a plan still blocked writes nothing and counts `failed` |
| 6 | `unsettled` | the morning is `cycle-ended` and `ensureCycle` waits; `waitingClose` is the not-counted-yet day when that day's close is all it waits for (no unanswered split, no open assumed day, no early take-profit of another day: `waitingClose` in `apps/server/src/domain/ib/cycles.ts`), else null | the days or the split before the end settled or answered, or the close stored and the day settled (or its fills booked) | the first pass skips the day with the waiting message (`ib-skipped-unsettled-close` when `waitingClose` is set, [texts](telegram-days.md#skipped-day-messages)), no hold; later passes `waiting`, until a settle, an answer or a stored close unblocks it ([skipped days](morning.md#skipped-days-waits-and-the-replan)) |
| 6 | `no-funds` | ended, no next cycle | nothing: the owner closes the run | a skipped day `no-funds`, no hold; the run is then served for the day |
| 7 | `no-close` | no last close, or one of 0 or below | a close stored | a missing last close, or a `no-close` plan under the lock, is a skipped day `no-data` with the day hold, unless on a `retry` or `final` pass neither of the two closes before today is stored while an older one is, with no answer for them: then [missing closes](split-holds.md#the-safety-net-of-the-0430-job) pause the run first (trigger `missing`, step 6 of [a pass](morning.md#how-a-pass-serves-one-run)) |
| 8 | `no-price` | no stored reference of the order day ([no price, no plan](reference.md#no-price-of-today-no-plan)) | a price stored | the first pass skips the day and holds it, later passes `waiting`; the pass that finds a price sends the orders |
- Code: `apps/server/src/domain/ib/view-plan.ts` (`planView`), `apps/server/src/domain/ib/view-types.ts` (`IbPlanView`), `apps/server/src/domain/ib/split-block.ts` (`splitBlockFor`), `apps/server/src/domain/ib/expected-split.ts` (`expectedSplitFor`), `apps/server/src/domain/ib/plan-blocked.ts` (`blockedNow`), `apps/server/src/domain/ib/runs.ts` (`readForPlan`), `apps/server/src/pipeline/ib-day-run.ts` (`planRun`), `apps/server/src/pipeline/ib-day-skip.ts` (`skippedDay`)
- Tests: `apps/server/test/ib-cycles-waiting-close.test.ts`, `apps/server/test/ib-day-waiting-close.test.ts`

## Reference price
One `ib_reference_prices` row per ticker and New York day, stored once with the source `premarket` or `regular` and never replaced (a split of the day may [remove it](split-after.md#a-price-from-before-a-recorded-split)). Without it there are no orders (`blocked: 'no-price'`, [no price, no plan](reference.md#no-price-of-today-no-plan)).

```mermaid
stateDiagram-v2
  state "no row (no orders)" as none
  state "row stored (final)" as final
  state "final, orders differ" as diff
  [*] --> none
  none --> final: price stored
  final --> diff: the books change after the orders were sent
```

| From | To | Trigger | Code |
| --- | --- | --- | --- |
| no row | row stored | the first insert of the day, first writer wins: a pass or the waiting orders' sender ([after a recorded split and other unblocking events](split-after.md#the-waiting-orders-sender)); never the last close ([who stores](reference.md#who-stores-the-reference-and-readings-that-never-store)) | `storeReference` |
| row stored | orders sent | a `morning` row (the 04:30 job, the waiting orders' sender), or a `resend` row ("Resend", the retry of an undelivered message) | `fixDayLocked`, `logStoredDay` |
| row stored | run held | the price moved like a whole-number split ([jump](split-holds.md#the-pre-market-jump)) | `testJumpNow` |
- Code: `apps/server/src/domain/reference-price.ts` (`storeReference`), `apps/server/src/wire/split-jump.ts` (`testJumpNow`), `apps/server/src/domain/ib/fix-day.ts` (`fixDayLocked`), `apps/server/src/wire/ib-stored-send.ts` (`logStoredDay`), `apps/server/src/domain/ib/view.ts` (`sentOf`), `apps/server/src/db/schema-ib.ts` (`ibReferencePrices`)

