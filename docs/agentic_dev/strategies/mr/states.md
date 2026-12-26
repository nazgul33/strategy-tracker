# MR: States
Scope: every state machine of a mean-reversion run: the run status, a bucket, an order, a pending fill, a screenshot's capture row, a correction and a simulation, and the enums the MR tables hold.
Read with: [engine.md](engine.md), [engine-morning.md](engine-morning.md), [booking.md](booking.md), [booking-sells.md](booking-sells.md), [edits.md](edits.md), [capture.md](capture.md), [capture-confirm.md](capture-confirm.md), [sim.md](sim.md), [api.md](api.md), [web.md](web.md), [runs-and-locks.md](../../shared/runs-and-locks.md).
Main code: `apps/server/src/db/schema.ts`, `apps/server/src/domain/repo-types.ts`, `packages/core/src/domain.ts`, `packages/core/src/mr-fills.ts`, `apps/server/src/http/routes/mr-runs-create.ts`, `apps/server/src/http/routes/mr-runs-status.ts`, `apps/server/src/domain/mr/retire-legs.ts`, `apps/server/src/domain/capture-claim.ts`, `apps/server/src/domain/mr/correction-types.ts`

## Run status
`strategy_runs.status` is `active`, `paused` or `closed` (`RunStatus`); the table of moves, `RUN_TRANSITIONS`, with `POST /api/mr/runs/bulk-status` ([run status and its transitions](../../shared/runs-and-locks.md#run-status-and-its-transitions)), which rows the status writes touch ([`runRepo`](../../shared/runs-and-locks.md#runrepo-returns-mean-reversion-runs-only)) and which routes take no run lock ([`withRunLock`](../../shared/runs-and-locks.md#withrunlock-one-in-process-lock-per-run-not-reentrant)) are shared. A mean-reversion run is created `active` by `POST /api/mr/runs`. `PATCH /api/mr/runs/:id` checks the status value (400 `invalid status`), then that the id is a mean-reversion run (404 `not found`), then the move (409 `invalid transition`).

```mermaid
stateDiagram-v2
  [*] --> active: POST /api/mr/runs
  active --> paused: PATCH or bulk-status, paused
  paused --> active: PATCH or bulk-status, active
  active --> closed: PATCH or bulk-status, closed
  paused --> closed: PATCH or bulk-status, closed
```

| From | To | Trigger | Code |
| --- | --- | --- | --- |
| (none) | `active` | `POST /api/mr/runs` (with its seed, when given) | `mrRunsCreateRouter`, `create` |
| `active` | `paused` or `closed` | `PATCH /api/mr/runs/:id`, `POST /api/mr/runs/bulk-status` | `mrRunsStatusRouter`, `updateStatus`, `updateStatusMany` |
| `paused` | `active` or `closed` | the same two routes | `mrRunsStatusRouter`, `updateStatusMany` |
| `closed` | (none) | `PATCH` answers 409 `invalid transition`; bulk-status skips it | `RUN_TRANSITIONS` |

What each status means for mean reversion:
- `active`: the 07:30 morning pipeline plans it (orders, ages, digest: [the morning pipeline](engine-morning.md#the-morning-pipeline)); a screenshot handed in for the strategy `mr` can land on it, unless the run gets its fills from a broker account ([how a screenshot reaches an MR run](capture.md#how-a-screenshot-reaches-an-mr-run)); `/status` lists it.
- `paused`: not planned, so no order is written and its stored ages do not move (they move only when a morning plans the run, when a buy opens a bucket ([a buy](booking.md#a-buy)) or when a rebuild runs, [the state follows the fill history](booking.md#the-state-follows-the-fill-history); every one of them stores the trading-day age since the buy date, so the first morning after a resume finds the right age; the readers show today's ages meanwhile, [Ages and the forced exit](engine.md#ages-and-the-forced-exit)); it is no candidate for an un-pinned screenshot; the dashboard, the close jobs and the candle job still count it.
- `closed`: not planned and no candidate for an un-pinned screenshot; the dashboard, the close jobs and the candle job all leave it out; final. The close cancels the run's open orders ([cancelling an order](engine-morning.md#cancelling-an-order)), and every owner write on its books is refused ([a closed run is a record](edits.md#a-closed-run-is-a-record)).
- Active and paused: a pinned screenshot reaches the run (a run at a broker account refuses it), and fills, pending confirms, corrections, the pool, the gaps and the cut-loss can be written. Pausing cancels no order: an open one rolls to `stale` the next morning. Closed: only Reject, a correction's dismiss and the gaps and cut-loss edit remain ([a closed run is a record](edits.md#a-closed-run-is-a-record)).
- Code: `apps/server/src/http/routes/mr-runs-status.ts` (`mrRunsStatusRouter`), `apps/server/src/domain/run-transitions.ts` (`RUN_STATUSES_SERVER`, `RUN_TRANSITIONS`), `apps/server/src/db/repos-mr-runs.ts` (`getMrRunRepos`, `updateStatus`, `updateStatusMany`), `apps/server/src/pipeline/day.ts` (`runMorningPipeline`), `apps/server/src/wire/capture-status.ts` (`onStatus`), `apps/server/src/wire/capture-route-candidates.ts` (`activeCandidates`, `accountRunEvent`)
- Tests: `apps/server/test/http-mr-runs.test.ts`, `apps/server/test/day-split-hold.test.ts`, `apps/server/test/http-mr-closed-writes.test.ts`
- Spec: `docs/superpowers/specs/2026-11-11-run-lifecycle-bulk-status-design.md`

## A bucket
A bucket's state is `empty`, `held` or `force_sell` (`BucketState`), kept in the run state (`mr_runs.state_json`) and copied to `mr_buckets.state` on every save ([where a run's data lives](engine.md#where-a-runs-data-lives)). A run has `bucketCount` buckets (10 by default), indexed from 0 and shown from 1.

```mermaid
stateDiagram-v2
  [*] --> empty: run created
  empty --> held: a buy into it
  held --> held: a buy added, or a partial sell
  held --> force_sell: a morning or a rebuild ages it past 20
  force_sell --> force_sell: a partial sell, or a morning's ageing
  held --> empty: a sell of all its shares
  force_sell --> empty: a sell of all its shares
  force_sell --> held: a rebuild whose buy date is no longer past due
  held --> empty: a rebuild without its buy
  held --> empty: a split answer leaves it no share
  force_sell --> empty: a split answer leaves it no share
  force_sell --> empty: a rebuild without its buy
```

| From | To | Trigger | Code |
| --- | --- | --- | --- |
| `empty` | `held` | a buy booked into it, a seeded position, or a buy replayed or moved in by a rebuild; its age starts at its buy date | `applyBuyFill`, `bookUnlocked`, `seedMrRun`, `rebuildState` |
| `held` | `held` | a buy added ([adding a buy to a held bucket](booking.md#adding-a-buy-to-a-held-bucket)); a sell of part of its shares, which appends a tranche to `closed` ([partial fills](engine.md#partial-fills)) | `addBuyFill`, `applySellFill` |
| `held` | `force_sell` | the morning plan or a rebuild: the trading days since its buy date, above 20 ([ages and the forced exit](engine.md#ages-and-the-forced-exit)) | `ageState`, `rebuildState` |
| `force_sell` | `force_sell` | a sell of part of its shares (the rest stays `force_sell`, a tranche is appended); each morning's plan derives its age again | `applySellFill`, `ageState` |
| `held` or `force_sell` | `empty` | a sell of all its shares; the order legs are retired ([retiring the legs](booking.md#retiring-the-legs-of-an-emptied-bucket)) | `applySellFill`, `retireLegs` |
| `force_sell` | `held` | a rebuild after an edit of the bucket's buy date to one that is not past due: the rebuild ages the replay to today, and a bucket past 20 stays `force_sell` | `rebuildState` |
| `held` or `force_sell` | `empty` | an edit, a delete, a move or a recalculation whose history no longer has the bucket's shares | `rebuildState`, `deleteMrFill`, `moveMrFills` |
| `held` or `force_sell` | `empty` | a split answer that leaves it no whole share; taking the answer back restores it ([taking an answer back](../../shared/run-split-holds-answer.md#taking-an-answer-back)) | `applyMrSplit`, `answerSplit`, `takeBackSplit` |

A `force_sell` bucket takes no added buy (`bucket-not-mergeable`; a bucket due today counts as `force_sell` here before the morning marks it, [Ages and the forced exit](engine.md#ages-and-the-forced-exit)) and gets one `market_sell` a morning in place of its target and stop.
- Code: `packages/core/src/domain.ts` (`BucketState`, `Bucket`), `packages/core/src/mr-fills.ts` (`applyBuyFill`, `addBuyFill`, `applySellFill`, `isMergeableBucket`), `packages/strategies/src/mean-reversion.ts` (`ageState`), `apps/server/src/domain/mr/recompute.ts` (`rebuildState`), `apps/server/src/domain/mr/split.ts` (`applyMrSplit`), `apps/server/src/domain/run-split-answer.ts` (`answerSplit`, `takeBackSplit`)
- Tests: `packages/core/test/mr-fills.test.ts`, `packages/core/test/mr-fills-age.test.ts`, `packages/core/test/mr-fills-buckets.test.ts`, `apps/server/test/mr-rebooking.test.ts`

## An order
`mr_orders.status` is `open`, `filled`, `stale` or `cancelled` (`OrderStatus`); `kind` is `buy_loc`, `sell_loc`, `stop_sell` or `market_sell` ([order kinds](engine.md#order-kinds)). Orders are never reopened ([orders are never reopened](edits.md#orders-are-never-reopened)).

```mermaid
stateDiagram-v2
  [*] --> open: the morning plan, or a re-plan after a split answer
  open --> stale: the next morning's roll
  open --> filled: a fill that answers it
  stale --> filled: a late fill of its day
  open --> cancelled: the owner, a close, a split answer, or a bucket emptied
  stale --> cancelled: a bucket emptied
  filled --> [*]
  cancelled --> [*]
```

| From | To | Trigger | Code |
| --- | --- | --- | --- |
| (none) | `open` | the morning plan, or the re-plan after a split answer, writes the day's orders, dated today, with the aged state in one transaction | `planRun`, `planMrAfterSplitAnswer`, `computeAndSave`, `saveStateWithOrders` |
| `open` | `stale` | the next morning's roll: every `open` order dated before today ([stale orders](engine-morning.md#stale-orders)) | `rollStaleMr`, `markStale` |
| `open` or `stale` | `filled` | a buy booked on its date flips the run's first `open` or `stale` `buy_loc` of that date; a sell that empties its bucket flips the order it was attributed to ([the order that flips](booking-orders.md#the-order-that-flips)) | `bookUnlocked`, `retireLegs` |
| `open` | `cancelled` | the owner's cancel with a reason ([cancelling an order](engine-morning.md#cancelling-an-order)) | `cancelMrOrder` |
| `open` | `cancelled` | the run is closed: every `open` order of the run, on any date, reason `strategy-change` ([cancelling an order](engine-morning.md#cancelling-an-order)) | `cancelOpenMrOrders` |
| `open` | `cancelled` | a split answer's re-plan, or its take-back: the run's `open` orders dated today, reason `split` ([after an answer](../../shared/run-split-holds-jobs.md#after-an-answer)) | `planMrAfterSplitAnswer`, `takeBackSplit` |
| `open` or `stale` | `cancelled` | a sell, an edit or a delete empties the order's bucket: reason `broker-filled` after a sell, `other` after a removed buy ([retiring the legs](booking.md#retiring-the-legs-of-an-emptied-bucket)) | `retireLegs` |

A partial sell leaves its order as it was ([a partial sell](booking-sells.md#a-partial-sell)). Two columns ride along and are not states: `cancel_reason` (`broker-filled`, `strategy-change`, `stale-price` or `other`, the owner's `CANCEL_REASONS`, or `split`) and `reported_at` (set once the digest that named the stale order as unconfirmed was recorded, [the unconfirmed-orders line](engine-morning.md#the-unconfirmed-orders-line)).
- Code: `apps/server/src/db/schema.ts` (`mrOrders`), `apps/server/src/domain/repo-types.ts` (`OrderStatus`, `OrderKind`), `apps/server/src/domain/mr/order-ops.ts` (`rollStaleMr`, `cancelMrOrder`, `cancelOpenMrOrders`, `CANCEL_REASONS`), `apps/server/src/domain/mr/retire-legs.ts` (`retireLegs`), `apps/server/src/domain/mr/booking.ts` (`bookUnlocked`), `apps/server/src/pipeline/mr-day-plan.ts` (`computeAndSave`), `apps/server/src/pipeline/split-hold-jobs.ts` (`planMrAfterSplitAnswer`), `apps/server/src/domain/run-split-answer.ts` (`takeBackSplit`)
- Tests: `apps/server/test/mr-booking.test.ts`, `apps/server/test/mr-retire-legs.test.ts`, `apps/server/test/http-mr-orders.test.ts`

## A pending fill
`mr_pending_fills.status` is `pending`, `confirmed` or `rejected` (`PendingStatus`). Each change of status is one guarded `UPDATE ... WHERE status = 'pending'` (`decide`), so a decided row never changes again; a confirm also writes the booked side, shares, price, fee, date, and bucket onto the row in that statement. A pending fill read from a broker row carries its `broker_fill_id` (unique; null for a screenshot or a plain row) and no `capture_id`: the check `mr_pending_fills_one_source` refuses a row with both, and the repository reads leave out a null `brokerFillId` (`withoutNullBrokerFillId`), so a screenshot or plain row, and a fill that is no broker fill, has no such key.

```mermaid
stateDiagram-v2
  [*] --> pending: a fresh fill of a screenshot, or a broker order
  pending --> confirmed: confirm or Confirm checked (web), Yes (Telegram)
  pending --> rejected: reject (web), No (Telegram)
  confirmed --> [*]
  rejected --> [*]
```

| From | To | Trigger | Code |
| --- | --- | --- | --- |
| (none) | `pending` | a fill the dedup found fresh ([the pending row](capture.md#the-pending-row)) | `ingestMrCapture` |
| (none) | `pending` | a final order read from the broker of a run at a broker account | `takeIn` |
| `pending` | `confirmed` | a Confirm checked press: the row is booked, replaces a booked fill, or equals one and is cleared ([the four steps](confirm-checked.md#the-four-steps)) | `runDaySteps`, `replaceInPlace` |
| `pending` | `confirmed` | a confirm booked through the one booking path ([confirming a pending fill](capture-confirm.md#confirming-a-pending-fill)); a booking refusal leaves it `pending` | `confirmMrPendingFill`, `bookUnlocked` |
| `pending` | `rejected` | a reject ([rejecting a pending fill](capture-confirm.md#rejecting-a-pending-fill)) | `rejectMrPendingFill` |

Flags, not states: `needsBucket`, `dateAfterToday`, `mergeHint` and a substituted date ([flags on a pending row](capture.md#flags-on-a-pending-row)). A `pending` row counts against a re-read of the same trades; a `rejected` one does not ([duplicates and conflicts](capture.md#duplicates-and-conflicts)).
- Code: `apps/server/src/db/schema.ts` (`mrPendingFills`), `apps/server/src/domain/repo-types.ts` (`PendingStatus`, `PendingRow`), `apps/server/src/db/repos.ts` (`decide`), `apps/server/src/domain/mr/confirm-pending.ts` (`confirmMrPendingFill`, `rejectMrPendingFill`), `apps/server/src/db/pending-broker-key.ts` (`withoutNullBrokerFillId`), `apps/server/src/domain/broker/intake.ts` (`takeIn`), `apps/server/src/domain/mr/confirm-checked-steps.ts` (`runDaySteps`), `apps/server/src/domain/mr/replace.ts` (`replaceInPlace`)
- Tests: `apps/server/test/mr-booking-confirm-overrides.test.ts`, `apps/server/test/mr-decisions.test.ts`, `apps/server/test/db-broker-key-reads.test.ts`

## A screenshot's capture row
`captures.status` is one of `pending`, `parsed`, `unparseable`, `duplicate` and `confirmed` (`CaptureStatus`), but the code writes only `parsed` (a read that worked) and `unparseable` (one that failed: only a direct caller of `ingestMrCapture` gets there, since the routing stops a failed read earlier). A capture row belongs to one run and one image hash (unique). Whether a take-in of the same hash is refused is worked out at each take-in from two predicates, never stored: `hasLiveForCapture` (the capture has a `pending` row) and `hasOpenForCapture` (an `open` correction was recorded with this capture).

```mermaid
stateDiagram-v2
  state "parsed, hasLiveForCapture or hasOpenForCapture true" as parsedTaken
  state "parsed, both false" as parsedFree
  state "unparseable, both false" as unparseableFree
  [*] --> parsedTaken: first take-in, pending rows or a new open correction written
  [*] --> parsedFree: first take-in, nothing of its own left waiting
  [*] --> unparseableFree: first take-in of a failed read, a direct caller only
  parsedTaken --> parsedTaken: the same screenshot again, duplicate
  parsedTaken --> parsedFree: last pending row decided, no open correction left
  parsedFree --> parsedTaken: the same screenshot again, read again, rows written
  parsedFree --> parsedFree: the same screenshot again, read again, nothing new
  parsedFree --> unparseableFree: read again and failed
  unparseableFree --> parsedTaken: read again, rows written
  unparseableFree --> parsedFree: read again, nothing new
```

| From | To | Trigger | Code |
| --- | --- | --- | --- |
| (none) | `parsed`, a predicate true | a hash this run has not seen, read: the row is inserted with `parsed`, then at least one pending row is written (the image is stored) or a new `open` correction is recorded with this capture | `claimCapture`, `ingestMrCapture`, `recordCorrections` |
| (none) | `parsed`, both false | the same, but only duplicates, or conflicts that leave no `open` correction of this capture (a reused correction keeps its first capture) | `matchCapturedFills`, `recordCorrections` |
| (none) | `unparseable`, both false | a failed read handed straight to `ingestMrCapture`: the row is inserted with `unparseable` and the answer is `rejected` | `ingestMrCapture` |
| (none) | (none) | an insert that loses the race on (run, hash): `duplicate`, nothing written | `claimCapture` |
| a predicate true | the same | the same screenshot again: `duplicate`, nothing written | `claimCapture` |
| `parsed`, a predicate true | `parsed`, both false | its last `pending` row confirmed or rejected and no `open` correction of it left | `confirmMrPendingFill`, `rejectMrPendingFill`, `applyMrCorrection`, `dismissMrCorrection` |
| both false | by the new read | the same screenshot again: the row is reused and its status written again (`parsed` or `unparseable`), `bookedEarlier` when it has a `confirmed` row ([the capture row and a re-sent screenshot](capture.md#the-capture-row-and-a-re-sent-screenshot)) | `claimCapture` |

The life of the image (kept or deleted with the last decision) is [the MR side of vision review](capture-confirm.md#the-mr-side-of-vision-review).
- Code: `apps/server/src/db/schema.ts` (`captures`), `apps/server/src/domain/repo-types.ts` (`CaptureStatus`), `apps/server/src/domain/capture-claim.ts` (`claimCapture`), `apps/server/src/db/repos.ts` (`hasLiveForCapture`, `hasOpenForCapture`), `apps/server/src/domain/mr/booking.ts` (`ingestMrCapture`)
- Tests: `apps/server/test/capture-claim.test.ts`, `apps/server/test/mr-booking-capture-reupload.test.ts`

## A correction
`mr_fill_corrections.status` is `open`, `applied` or `dismissed` (`CorrectionStatus`); `stale` is worked out on every read (`isCorrectionStale`: the fill is gone or no longer matches the snapshot) and never stored. Both decisions run under the run lock and flip the row only from `open` (`decide`).

```mermaid
stateDiagram-v2
  [*] --> open: a screenshot reads a booked fill at another price
  open --> applied: apply (not while stale)
  open --> dismissed: dismiss
  applied --> [*]
  dismissed --> [*]
```

| From | To | Trigger | Code |
| --- | --- | --- | --- |
| (none) | `open` | a conflict with a booked fill that no open or dismissed correction of the same fill, price and proposed shares, still matching its snapshot, blocks (an order booked in several fills gets none) ([corrections proposed from a screenshot](capture.md#corrections-proposed-from-a-screenshot)) | `recordCorrections` |
| `open` | `applied` | apply, alone or in a Confirm checked press: the fill is edited to the proposed price and fee (and shares, when proposed); 409 `correction-stale` while stale ([applying or dismissing a correction](edits.md#applying-or-dismissing-a-correction)) | `applyMrCorrection` |
| `open` | `dismissed` | dismiss, stale or not; also a Confirm checked delete on the correction's line | `dismissMrCorrection` |

A dismissed correction that still matches its fill blocks a new one for the same fill, price and proposed shares; an applied one never does.
- Code: `apps/server/src/domain/mr/correction-types.ts` (`CorrectionStatus`, `isCorrectionStale`), `apps/server/src/domain/mr/capture-corrections.ts` (`recordCorrections`), `apps/server/src/domain/mr/corrections.ts` (`applyMrCorrection`, `dismissMrCorrection`)
- Tests: `apps/server/test/mr-corrections.test.ts`, `apps/server/test/mr-booking-capture-corrections.test.ts`

## A simulation
`mr_sim_runs.draft` is true (a draft) or false (saved); [drafts](sim.md#drafts) has the routes.

```mermaid
stateDiagram-v2
  [*] --> draft: POST /api/mr/sim
  draft --> draft: PUT (Apply)
  draft --> saved: POST save
  draft --> [*]: DELETE (Discard), or the start-up sweep after 7 days
  saved --> saved: never changed or deleted
```

| From | To | Trigger | Code |
| --- | --- | --- | --- |
| (none) | draft | a new simulation, stored once computed | `runMrSim` |
| draft | draft | Apply: config and days swapped in one transaction guarded by `draft = true` | `updateMrSimRun` |
| draft | saved | Save; a second save is 409 `sim-finalized` | `mrSimRouter` |
| draft | (deleted) | Discard, or [the draft sweep at start](sim.md#the-draft-sweep-at-start) | `mrSimRouter`, `runBootSweeps` |
- Code: `apps/server/src/db/schema.ts` (`mrSimRuns`), `apps/server/src/sim/mr-sim.ts` (`runMrSim`, `updateMrSimRun`), `apps/server/src/http/routes/mr-sim.ts` (`mrSimRouter`), `apps/server/src/wire/boot-sweeps.ts` (`runBootSweeps`)
- Tests: `apps/server/test/http-mr-sim-drafts.test.ts`

## Enums of the MR tables
| Column or type | Values | Meaning |
| --- | --- | --- |
| `strategy_runs.status` | `active`, `paused`, `closed` | [run status](#run-status) |
| `strategy_runs.strategy_key` | `mean-reversion` | every run `POST /api/mr/runs` makes |
| `mr_buckets.state`, `BucketState` | `empty`, `held`, `force_sell` | [a bucket](#a-bucket); VARCHAR(16) in the table |
| `mr_orders.kind` | `buy_loc`, `sell_loc`, `market_sell`, `stop_sell` | [order kinds](engine.md#order-kinds) |
| `mr_orders.status` | `open`, `filled`, `stale`, `cancelled` | [an order](#an-order) |
| `mr_orders.cancel_reason` | `broker-filled`, `strategy-change`, `stale-price`, `other`, `split` | VARCHAR(32); null while not cancelled |
| `mr_fills.source` | `capture`, `manual`, `seed`, `broker` | a confirmed pending fill, a typed fill, a seeded position, a fill booked from a broker row |
| `mr_fills.order_type` | `target`, `stop`, `market`, `unknown`, null | VARCHAR(16) typed `'target' \| 'stop' \| 'market' \| 'unknown'`; null for a manual fill and a seed, `unknown` for a buy from a screenshot or a broker row: [what a booked fill remembers](booking-orders.md#what-a-booked-fill-remembers) |
| `mr_fills.side`, `mr_pending_fills.side`, `mr_fill_corrections.side` | `buy`, `sell` | VARCHAR typed `'buy' \| 'sell'` |
| `mr_pending_fills.status` | `pending`, `confirmed`, `rejected` | [a pending fill](#a-pending-fill) |
| `vision_reviews.outcome` | `confirmed`, `rejected` | [the MR side of vision review](capture-confirm.md#the-mr-side-of-vision-review), [the shared decision](../../shared/vision-records.md#a-decision-vision_reviews) |
| `mr_fill_corrections.status` | `open`, `applied`, `dismissed` | [a correction](#a-correction) |
| `captures.status` | `parsed`, `unparseable` written; `pending`, `duplicate`, `confirmed` in the enum | [a screenshot's capture row](#a-screenshots-capture-row) |
| `mr_ledger.kind` | `buy`, `sell`, `seed`, `adjust`, `split` | VARCHAR(32); [the state follows the fill history](booking.md#the-state-follows-the-fill-history) lists the `ref` of each |
| `mr_sim_runs.draft` | true, false | [a simulation](#a-simulation) |
| `CaptureOutcome` | `duplicate`, `rejected`, `{ pending }`, `{ pending, conflicts }`, `{ conflicts }` | what a take-in did ([what Telegram says about a capture](capture.md#what-telegram-says-about-a-capture)) |
| `ConflictCorrection.status` | `open`, `dismissed`, `fill-gone`, `several` | what a conflict with a booked fill did |
| `SellOrderType` | `target`, `stop`, `market`, `unknown` | [a sell's order type](booking-sells.md#a-sells-order-type) |
| `AttributionRule` | `order-price`, `ordered-shares`, `shares`, `price`, `older` | [the attribution notice](booking-orders.md#the-attribution-notice) |
| `MorningResult` | `weekend`, `closed`, `conflict`, `data-error`, `sent` | [the morning pipeline](engine-morning.md#the-morning-pipeline) |
| `SimEvent` | `fill`, `skipped` (reason `stop-preempted` or `insufficient-cash`) | [the fill model](sim.md#the-fill-model) |
- Code: `apps/server/src/db/schema.ts` (`strategyRuns`, `mrBuckets`, `mrOrders`, `mrFills`, `mrPendingFills`, `mrFillCorrections`, `captures`, `mrLedger`, `mrSimRuns`), `apps/server/src/domain/repo-types.ts` (`FillSource`, `CaptureStatus`), `apps/server/src/domain/mr/booking.ts` (`CaptureOutcome`), `apps/server/src/domain/mr/capture-dedup.ts` (`ConflictCorrection`), `apps/server/src/domain/mr/order-type.ts` (`SellOrderType`), `apps/server/src/domain/mr/sell-match.ts` (`AttributionRule`), `apps/server/src/pipeline/day.ts` (`MorningResult`), `apps/server/src/sim/mr-sim.ts` (`SimEvent`)
- Tests: `apps/server/test/migration-sql-broker-fill-source.test.ts`

## Removed or legacy
- Run status `done`: removed from the enum (migrated to `closed`); `PATCH /api/mr/runs/:id` still reads an unknown stored status as having no move (`?? []`), so such a row answers 409.
- `captures.status` `pending`, `duplicate` and `confirmed`: no code writes them now; a row stored by an older version may hold one (a capture answered `duplicate` once got a row of its own).
- Order status `skipped` and `mr_orders.skip_reason`: `skipped` is not in the enum and no code writes `skip_reason`; the web still gives `skipped` a neutral tone and shows a `skip_reason` with the `orderReason*` labels.
