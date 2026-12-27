# IB: States, plan blocked and reference price
Scope: the plan-blocked machine of an Infinite Buying run (its `blocked` values) and the machine of the day's reference price (provisional, final, replaced before 09:30 or by the button at any hour), each as a diagram and a transition table.
Read with: [States](states.md), [Reference price](reference.md), [The 04:30 job](morning.md), [Writes](writes.md).
Main code: `apps/server/src/domain/ib/view-plan.ts`, `apps/server/src/domain/ib/plan-blocked.ts`, `apps/server/src/domain/ib/view-types.ts`, `apps/server/src/domain/ib/reference-price.ts`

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
| 1 | `paused` | the run is not `active`, or a hold covers the morning | resume, a released hold, a `no-data` hold's end; never for a closed run | one `paused` row a day, none for a run whose orders went out that day ([a pass](morning.md#how-a-pass-serves-one-run)) |
| 2 | `split-pending` | a row of `price_split_pending` holds the run's ticker (`readForPlan`'s `splitPending`; the plan is read with no last close, as the skip is) | the split recorded, or the row dropped ([pending](../../shared/split-pending.md#while-pending)) | when the pass's own last-close request reports the pending split (an unreachable provider reports none): the first pass skips the day and holds it, later passes `waiting` ([the pending check](morning.md#how-a-pass-serves-one-run)) |
| 3 | `split-expected` | `expectedSplit` set ([blocked](split-expected.md#the-plan-while-blocked)) | the split recorded, entered, covered by a correction or dismissed, or the entry gone | the first pass skips the day and holds it, later passes `waiting` ([waits](split-expected.md#the-0430-job-waits)) |
| 4 | `split-merge` | `splitBlock` `merge` ([split block](split-holds.md#the-plans-split-block)) | the pair merged or kept apart ([decide](split-pairs.md#the-owner-decides-a-pair)) | the first pass skips the day and holds it, later passes `waiting` |
| 4 | `split-books` | `splitBlock` `books` | the split answered, or the fill that breaks the books edited or deleted ([books block](split-holds.md#the-books-block-and-ib-split-answer-first)) | the first pass skips the day and holds it, later passes `waiting` |
| 4 | `split-jump` | `splitBlock` `jump` | the run held, then `paused`; a split, manual or no-split correction dated today; the order day no longer today ([jump](split-holds.md#the-pre-market-jump)) | the run is held: by the step before the loop (`holdSplitJumps`) or in the loop (`holdForJump`) |
| 5 | `unsettled` | the morning is `cycle-ended` and `ensureCycle` waits; `waitingClose` is the not-counted-yet day when that day's close is all it waits for (no unanswered split, no open assumed day, no early take-profit of another day: `waitingClose` in `apps/server/src/domain/ib/cycles.ts`), else null | the days or the split before the end settled or answered, or the close stored and the day settled (or its fills booked) | the first pass skips the day with the waiting message (`ib-skipped-unsettled-close` when `waitingClose` is set, [texts](telegram-days.md#skipped-day-messages)), no hold; later passes `waiting`, until a settle, an answer or a stored close unblocks it ([skipped days](morning.md#skipped-days-waits-and-the-replan)) |
| 5 | `no-funds` | ended, no next cycle | nothing: the owner closes the run | a skipped day `no-funds`, no hold; the run is then served for the day |
| 6 | `no-close` | no last close, or one of 0 or below | a close stored | a missing last close, or a `no-close` plan under the lock, is a skipped day `no-data` with the day hold, unless on a `retry` or `final` pass neither of the two closes before today is stored while an older one is, with no answer or recorded split for them: then the safety-net split check holds the run first (trigger `missing`, step 6 of [a pass](morning.md#how-a-pass-serves-one-run)) |
- Code: `apps/server/src/domain/ib/view-plan.ts` (`planView`), `apps/server/src/domain/ib/view-types.ts` (`IbPlanView`), `apps/server/src/domain/ib/split-block.ts` (`splitBlockFor`), `apps/server/src/domain/ib/expected-split.ts` (`expectedSplitFor`), `apps/server/src/domain/ib/plan-blocked.ts` (`blockedNow`), `apps/server/src/domain/ib/runs.ts` (`readForPlan`), `apps/server/src/pipeline/ib-day-run.ts` (`planRun`), `apps/server/src/pipeline/ib-day-paused.ts` (`holdForJump`), `apps/server/src/pipeline/ib-day-skip.ts` (`skippedDay`)
- Tests: `apps/server/test/ib-cycles-waiting-close.test.ts`, `apps/server/test/ib-day-waiting-close.test.ts`

## Reference price
One `ib_reference_prices` row per ticker and New York day, stored once with the source `premarket` and never replaced (the `source` column holds no other value: [migration 0046](../../shared/migrations-2.md#0046-the-reference-source-narrows-to-premarket)). Without it the plan is provisional on the replay's last close (`ref.source` `provisional-close`, [a provisional plan](reference.md#a-provisional-plan)).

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
  psent --> final: the button's own run, from 04:30
  psent --> diff: stored with no replacement for the run
  diff --> final: Resend, a later send of changed orders
```

| From | To | Trigger | Code |
| --- | --- | --- | --- |
| no row | row stored | the first insert of the day, first writer wins: a pass, the candle job's reference step, "Try fetching the current price" or the waiting orders' sender ([after a recorded split and other unblocking events](split-after.md#the-waiting-orders-sender)); never the last close ([who stores](reference.md#who-stores-the-reference-and-readings-that-never-store)) | `storeReference` |
| no row | (unchanged) | "Resend" before 04:30 of the order day (or for a later order day): a `provisional` row, not in `SENT_KINDS`, so nothing replaces it and the 04:30 pass plans the run ([outside a pass](day-log.md#a-plan-sent-outside-a-pass)) | `logPlan` |
| no row | provisional orders sent | the 04:30 job's `morning` row, or from 04:30 of the order day a `resend` row ("Resend", the waiting orders' sender, the retry of an undelivered message) | `logPlan` |
| provisional orders sent | final, replaced | a pass's or the candle step's own insert, or the button's for the other active runs on the ticker, before 09:30 on the order day: one message with the replace and reason lines ([replacement](reference.md#replaceprovisional-the-replacement-before-0930)) | `replaceProvisional` |
| provisional orders sent | final, replaced | "Try fetching the current price" for its own run: `stored` sends the replacing orders from 04:30 until the day's close, with no 09:30 limit ([the button](reference.md#try-fetching-the-current-price)) | `sendChangedOrders` |
| provisional orders sent | final, `sent: 'differs'` | the price is stored and the run gets no replacement: after 09:30 by the candle step (every run on the ticker stays `differs`) or by the button (every run but the pressing one); by a `retry` or `final` pass, which hands its step only the runs not served, so a served run is not replaced; by the waiting orders' sender, which replaces nothing for the ticker's other runs; or while the run was paused or blocked. "Resend" sends ([Resend](morning-resend.md#resend)), as does a later send of changed orders (a settle, say) | `sentAgainst` |
| row stored | run held | the price moved like a whole-number split on a run that holds shares: no replacement ([jump](split-holds.md#the-pre-market-jump)) | `holdSplitJumps` |
- Code: `apps/server/src/domain/ib/reference-price.ts` (`storeReference`, `referencePrice`), `apps/server/src/wire/ib-premarket.ts` (`finalizePass`, `finalizeReference`, `replaceProvisional`), `apps/server/src/http/routes/ib-reference.ts` (`ibReferenceRouter`), `apps/server/src/wire/ib-orders.ts` (`sendChangedOrders`), `apps/server/src/domain/ib/resend.ts` (`logPlan`), `apps/server/src/domain/ib/view.ts` (`sentAgainst`), `apps/server/src/wire/ib-split-jump.ts` (`holdSplitJumps`), `apps/server/src/db/schema-ib.ts` (`ibReferencePrices`)
