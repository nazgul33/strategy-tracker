# IB: States (splits, holds, waiting rows, settles)
Scope: the rest of an Infinite Buying run's state machines (a recorded split and the run's answer, an owner's split and its pair, a hold, a waiting screenshot row with its labels, a settle record), each as a diagram and a transition table; the run, cycle, mode and day machines are in [states.md](states.md), plan blocked and reference price in [states-plan.md](states-plan.md), a closed run as a record in [closed-run.md](closed-run.md).
Read with: [states.md](states.md), [closed-run.md](closed-run.md), [Splits and answers](splits.md), [Split pairs](split-pairs.md), [Split holds](split-holds.md), [Waiting rows](pending.md), [Settles](settles.md).
Main code: `apps/server/src/db/schema-ib.ts`, `apps/server/src/domain/ib/splits.ts`, `apps/server/src/domain/ib/corrections.ts`, `apps/server/src/domain/ib/split-merge.ts`, `apps/server/src/domain/ib/split-hold.ts`, `apps/server/src/domain/ib/pending.ts`, `apps/server/src/db/repos-ib-settle.ts`

As in [states.md](states.md), each table row sums a transition up and links the section that owns the rule.

## A recorded split and the run's answer
A `price_splits` row (source `provider` or `owner`) dated within a run's latest cycle, as that run sees it. The answer is the run's `split`, `manual` ("fix shares and price") or `none` ("no split") correction dated that day ([which answer counts](splits.md#a-recorded-split-of-the-latest-cycle-is-assumed-until-answered)). A split dated before the latest cycle's start is not assumed. The row's own life is [the owner's split and its pair](#an-owners-split-and-its-pair).

```mermaid
stateDiagram-v2
  state "assumed" as asm
  state "answered (split)" as split
  state "answered (fix shares and price)" as manual
  state "denied (no split)" as none
  state "locked" as locked
  [*] --> asm: recorded, no answer that day
  asm --> split: Split as assumed, or the owner's entry
  asm --> manual: fix shares and price
  asm --> none: no split
  split --> asm: taken back
  manual --> asm: taken back
  none --> asm: taken back
  split --> locked: an ended cycle stands on it
  manual --> locked: an ended cycle stands on it
  none --> locked: an ended cycle stands on it
```

| From | To | Trigger | Code |
| --- | --- | --- | --- |
| (none) | assumed | a provider's record ([shared](../../shared/splits.md#writing-a-providers-record)) or an owner's entry on another run: a split correction computed for the replay, never stored ([assumed](splits.md#a-recorded-split-of-the-latest-cycle-is-assumed-until-answered)) | `splitStates`, `assumedCorrections` |
| assumed | answered `split` | `POST /corrections` with the recorded ratio, or "Split as assumed" ([answering](splits.md#answering-a-split)); the entering run of an owner's split ([entry](split-owner.md#the-owner-enters-a-split)) | `addIbCorrection`, `answerSplit` |
| assumed | answered `manual` | "fix shares and price", with the cash of a fraction or not ([only answers a split](writes.md#fix-shares-and-price-only-answers-a-split)) | `addIbCorrection` |
| assumed | denied (`none`) | "no split": the replay reads the split as `denied` | `addIbCorrection` |
| answered or denied | assumed | `DELETE /corrections/:id` ([taking back](splits.md#taking-an-answer-back)) | `removeIbSplitAnswer` |
| answered `split` | flagged `ratioMismatch` | its ratio is not the recorded one, as after a provider's record replaced the owner's row or amended the ratio ([mismatch](splits.md#ratio-mismatch)) | `differingRatio` |
| answered or denied | locked | an ended cycle stands on it: taking it back is 422 `ib-cycle-closed` ([the lock](writes.md#the-lock-beginwrite-and-landing)) | `cycleEndedBySplit` |

While assumed, the split may block the plan `split-books` ([plan blocked](states-plan.md#plan-blocked)) and a write may answer 422 `ib-split-answer-first`. A "no split" on an older cycle's split day stores no row ([older cycle](splits.md#a-no-split-on-an-older-cycles-split-day)).
- Code: `apps/server/src/domain/ib/splits.ts` (`splitStates`, `assumedCorrections`, `differingRatio`), `apps/server/src/domain/ib/corrections.ts` (`addIbCorrection`, `removeIbSplitAnswer`), `apps/server/src/wire/ib-actions.ts` (`answerSplit`), `apps/server/src/domain/ib/cycles.ts` (`cycleEndedBySplit`)

## An owner's split and its pair
An owner's `price_splits` row and the provider's row it may pair with: same ratio in lowest terms, days within three trading days, the owner's row not `kept_apart` ([pairs](split-pairs.md#pairs-the-same-split-twice)). The owner's changes and the automatic merge take every run lock on the ticker ([locks](split-owner.md#every-run-on-the-ticker-is-locked)); a provider's record takes none.

```mermaid
stateDiagram-v2
  state "owner's row" as owner
  state "pair" as pair
  state "provider's row" as prov
  state "kept apart" as apart
  state "removed" as gone
  [*] --> owner: the owner enters a split
  owner --> prov: provider reports the same day
  owner --> pair: provider records it a few days off
  pair --> prov: merged
  pair --> apart: Two different splits
  owner --> gone: removed, no run answered it
  pair --> gone: removed, no run answered it
  apart --> gone: removed, no run answered it
```

| From | To | Trigger | Code |
| --- | --- | --- | --- |
| (none) | owner's row | `POST /api/ib/runs/:id/splits`: source `owner`, answered for that run (an earlier answer of that day replaced only with `replaceAnswer`, [replace](split-owner.md#replacing-an-earlier-answer)); refused 422 `ib-split-near-recorded` near a provider's split of the same ratio ([entry](split-owner.md#the-owner-enters-a-split)) | `enterIbSplit`, `recordOwner` |
| owner's row | provider's row | the provider reports the same day: the row turns into the provider's (`replaced-owner`) ([record](../../shared/splits.md#writing-a-providers-record)) | `recordGroup` |
| owner's row | pair | the provider records the same ratio on another day within three trading days; unless the automatic merge takes it at once, every touched run is blocked `split-merge` until it is decided | `pairsOf`, `touchedBy` |
| pair | provider's row | `autoMergeSplit` when every touched run booked nothing between and the checks pass ([automatic](split-pairs.md#the-automatic-merge)), or the owner's `merge` ([decide](split-pairs.md#the-owner-decides-a-pair)): the answers of the latest cycles not ended moved to the provider's day, the owner's row deleted | `mergeOwner`, `decideIbSplitMerge` |
| pair | kept apart | the owner's `apart`: `kept_apart` true, both splits count | `keepApart` |
| owner's row, paired or kept apart | removed | `DELETE /api/ib/runs/:id/splits/:date` while no IB run has an answer of that day, the entering run's own included (`ib-split-answered`; [removing](split-owner.md#removing-an-owners-split)) | `removeIbOwnerSplit` |

Once merged, kept apart or removed, the decision route answers 409 `ib-split-no-pair` (404 when no recorded split near the owner's day is left).
- Code: `apps/server/src/domain/ib/owner-split.ts` (`enterIbSplit`), `apps/server/src/domain/ib/split-merge.ts` (`pairsOf`, `touchedBy`), `apps/server/src/domain/ib/split-merge-run.ts` (`autoMergeSplit`, `decideIbSplitMerge`), `apps/server/src/domain/ib/owner-split-remove.ts` (`removeIbOwnerSplit`), `apps/server/src/db/split-writer.ts` (`makeSplitWriter`, `recordGroup`), `apps/server/src/db/repos-price-splits.ts` (`recordOwner`, `mergeOwner`, `keepApart`, `removeOwner`)

## Hold
An `ib_holds` row: `reason` `owner`, `split-suspected` or `no-data`, `from_date`, and `to_date` null while open. A morning a hold covers (`from_date` on or before it, `to_date` null or after it) is `held` in the replay ([mode](states.md#mode)). A split hold also stores `split_trigger` (`closes`, `missing`, `premarket`) and the two prices it compared (null for `missing`).

A `no-data` row dated one trading day is **the day hold** of that day (`isDayHoldOf`: reason `no-data` and `from_date` the day). It is left out of every replay whose target is its own day while that day is the order day (`loadIbParts` filters it from `parts.holds` for its `assumeBefore`), so the plan of the order day shows its real block and, once unblocked, its orders; from the next trading day on the day counts as `held`: its mode is kept and its `reverseDay` is not counted. A `morning` or `resend` row dated the day deletes it (`removeDayHold`, `liftDayHold`: [the log](day-log.md#row-kinds-and-sent_kinds)); a `no-data` hold of an earlier day is never deleted. A day never sent keeps its hold, and the `final` pass tells the owner so ([the final message](telegram-days.md#the-final-message)). The first block of a day writes it with the skip for five reasons (`no-data`, `split-pending`, `split-expected`, `split-merge`, `split-books`: `DAY_HOLD_REASONS`), never for `unsettled` or `no-funds` (the cycle looks ended: no shares to hold, and a hold would block the first morning of the next cycle).

```mermaid
stateDiagram-v2
  state "owner, open" as own
  state "no-data, one day" as nd
  state "split-suspected, open" as sp
  state "closed" as closed
  [*] --> own: owner pauses
  own --> closed: resume or close
  [*] --> nd: a skipped day
  nd --> closed: its to_date
  nd --> [*]: deleted by a sent row of its day
  [*] --> sp: closes, missing or premarket
  sp --> closed: covering answer, explaining split, close
```

| From | To | Trigger | Code |
| --- | --- | --- | --- |
| (none) | `owner`, open | the owner's pause, from `pauseFrom` ([the route](api.md#runs)) | `setIbStatus` |
| `owner` | closed | resume or close: `to_date` the order day | `closeOpen` |
| (none) | `no-data`, from today to the next trading day | a cancel of the day's sent orders, the owner's pause among them: the day hold, unless there is one ([one write](day-cancel.md#one-write-for-mark-row-and-hold)) | `markCancelledLocked` |
| (none) | `no-data`, from today to the next trading day | the first block of the day that holds it, for `no-data`, `split-pending`, `split-expected`, `split-merge`, `split-books` or `no-price`: the day hold ([skipped days](morning.md#skipped-days-waits-and-the-replan)) | `skippedDay`, `DAY_HOLD_REASONS` |
| (none) | `split-suspected`, `closes` or `missing` | the 04:30 job's safety net; `missing` on a `retry` or `final` pass only ([safety net](split-holds.md#the-safety-net-of-the-0430-job)) | `splitSuspected`, `pauseForSplit` |
| (none) | `split-suspected`, `premarket` | the pre-market jump: where a pass or the waiting orders' sender stores the day's price, on the owner's resume, or in the 04:30 job (its loop, or its [owed cancels](day-cancel.md#a-pass-finds-the-cancels-still-owed)) ([jump](split-holds.md#the-pre-market-jump)) | `holdSplitJumps`, `pauseForJump` |
| `split-suspected` | closed, run active | an answer that covers it; an answer that does not leaves the run held, and two kinds of it are refused ([which answer covers a hold](split-holds.md#which-answer-covers-a-hold)) | `releaseSplitHold`, `coversHold` |
| `split-suspected` | closed, run active | a recorded split that explains it, or an owner's split on a sibling run ([explains](split-holds.md#a-recorded-split-releases-the-holds-it-explains)) | `releaseExplainedHold`, `releaseExplainedSiblings` |
| `no-data`, the day hold | deleted | a `morning` or `resend` row of its day | `liftDayHold`, `removeDayHold` |
| any open | closed | the run closed | `setIbStatus` |

The owner's resume of a run held for a split is refused ([run status](states.md#run-status)).
- Code: `apps/server/src/db/schema-ib.ts` (`ibHolds`), `apps/server/src/db/repos-ib.ts` (`closeOpen`, `removeDayHold`), `apps/server/src/domain/ib/load.ts` (`isDayHoldOf`, `loadIbParts`), `apps/server/src/domain/ib/fix-day.ts` (`liftDayHold`), `apps/server/src/domain/ib/runs.ts` (`setIbStatus`), `apps/server/src/domain/ib/cancel-day.ts` (`markCancelledLocked`), `apps/server/src/pipeline/ib-day-skip.ts` (`skippedDay`, `DAY_HOLD_REASONS`), `apps/server/src/domain/ib/split-check.ts` (`splitSuspected`), `apps/server/src/domain/ib/split-hold.ts` (`pauseForSplit`, `pauseForJump`, `releaseExplainedHold`), `apps/server/src/domain/ib/split-hold-rule.ts` (`coversHold`, `explainsHold`), `apps/server/src/domain/ib/corrections.ts` (`releaseSplitHold`), `apps/server/src/wire/ib-split-jump.ts` (`holdSplitJumps`), `apps/server/src/domain/ib/split-others.ts` (`releaseExplainedSiblings`)

## Waiting screenshot row
`ib_pending_fills.status` is `pending`, `confirmed` or `rejected`; only a `pending` row moves. Nothing from a screenshot is booked by itself.

`ib_pending_fills.capture_id` is nullable: a row read from a broker row has no screenshot and carries `broker_fill_id` instead (unique), and the check `ib_pending_fills_one_source` makes exactly one of the two set. A broker row reads back with `brokerFillId` and a null `captureId` (no ordinal, no image, no place in a capture list: `captureIdsOf` skips a null `captureId`); a screenshot row, and a fill that is no broker fill, reads back with no `brokerFillId` key (`withoutNullBrokerFillId`, on every read of `ib_pending_fills` and `ib_fills`). `ib_fills.source` also takes `broker` (with the fill's own unique `broker_fill_id`).

```mermaid
stateDiagram-v2
  [*] --> pending: the intake writes the row
  pending --> pending: edited
  pending --> confirmed: a press books or clears it
  pending --> rejected: reject
  confirmed --> [*]
  rejected --> [*]
```

| From | To | Trigger | Code |
| --- | --- | --- | --- |
| (none) | `pending` | a screenshot for the run ([intake](capture.md#the-intake-writes-waiting-rows-and-books-nothing)), or the broker intake for a broker row ([broker rows](../../platforms/orders-and-fills.md#the-intake-writes-broker-rows-into-pending)) | `ingestIbCapture`, `ibRowsOf` |
| `pending` | `pending` | `PUT /:pid` ([edit](pending.md#editing-a-waiting-row)) | `editIbPending` |
| `pending` | `confirmed` | a press booking its day whole ([day whole](confirm-checked.md#a-screenshot-day-is-one-write)); a fill with source `capture` and a frozen record ([records](vision-review.md#every-decision-writes-one-decision-row)); a broker row's fill has source `broker` and writes no record. A `same` row is cleared: confirmed with no new fill | `ibScreenshotDay` |
| `pending` | `rejected` | a reject; its decision (none for a broker row); the row stays an entry of later matching ([reject](pending.md#a-reject)) | `rejectIbPending` |
| `confirmed` or `rejected` | (none) | final: an edit or a reject is 409 `ib-not-pending`, a press that ticks the row is a stale day | `loadIbPending`, `writeDay`, `reject` |

The label is worked out at every read from the day's sent orders as judged, its stored close and high, its booked fills, its other waiting rows (each order goes to one row) and the row's own values, never stored ([labels](capture.md#the-label-of-a-waiting-row)); so it moves when one of those changes:

| Label | Its inputs | Moves when |
| --- | --- | --- |
| `not-checked` | orders sent, no stored close; may still name an order for its kind ([not checked](capture.md#a-day-not-checked-yet)) | the day's close is stored |
| `no-orders` | no sent orders, or the newest sent row unreadable | a readable sent row of the day |
| `as-expected` | matched to an order assumed filled with its shares ([the passes](capture.md#how-a-checked-days-rows-take-its-orders)) | a booked fill answers that order, another row takes it, or a new sent row, candle or close judges the order otherwise |
| `differs` | matched to an order whatever its outcome ([the passes](capture.md#how-a-checked-days-rows-take-its-orders)) | as for `as-expected` |
| `already-booked` | an order a booked fill answers would have matched it and, for a row with no order price, no unused order of its side and shares is left | that fill is deleted or no longer answers the order, or an order of its side and shares becomes free |
| `not-expected` | none of the above | a change of the day's orders, close or booked fills that leaves it an order |
- Code: `apps/server/src/db/schema-ib.ts` (`ibPendingFills`), `apps/server/src/domain/ib/capture.ts` (`ingestIbCapture`), `apps/server/src/domain/broker/pending-rows.ts` (`ibRowsOf`), `apps/server/src/domain/ib/pending.ts` (`editIbPending`, `rejectIbPending`), `apps/server/src/domain/ib/confirm-checked.ts` (`ibScreenshotDay`), `apps/server/src/db/repos-ib-pending.ts` (`writeDay`, `reject`), `apps/server/src/domain/ib/pending-labels.ts` (`labelRows`, `IB_PENDING_LABELS`), `apps/server/src/db/pending-broker-key.ts` (`withoutNullBrokerFillId`), `apps/server/src/domain/capture-ids.ts` (`captureIdsOf`)

## Settle record
An `ib_settles` row: `how` `assumed` ("Filled as assumed"), `manual` ("Edit and book", or an assumed day of "Confirm checked") or `close` (any other write that ends a cycle), `ended_cycle`, `fill_high_id` and `correction_high_id`; its fills and marks carry its id ([the settle record](settles.md#the-settle-record)). The run detail's `lastSettle` shows the latest cycle's newest one, with `blockedBy` `ended-cycle`, `later-entry`, `ends-cycle` or `books` ([the run detail](settles.md#what-the-run-detail-says-about-settles)).

```mermaid
stateDiagram-v2
  state "undoable" as und
  state "blocked (later-entry)" as later
  state "not the newest" as old
  state "locked" as locked
  [*] --> und: a settle that writes something
  [*] --> locked: an accepted cycle end
  und --> later: a fill or correction written after it
  later --> und: that entry deleted
  und --> old: a newer settle of the cycle
  old --> und: the newer one undone
  und --> locked: its cycle ends
  und --> [*]: Undo
```

| From | To | Trigger | Code |
| --- | --- | --- | --- |
| (none) | undoable | "Filled as assumed" or "Edit and book" that books, marks or deletes something; one that does none of these and ends nothing writes no record | `writeSettle` |
| (none) | locked | an accepted cycle end: the settle's own record with `ended_cycle`, or a `close` record ([IbClosing](writes-ends.md#ibclosing-an-accepted-end-in-the-writes-transaction)) | `writeClosing` |
| undoable | blocked `later-entry` | a fill or correction with an id above its high ids: 409 `ib-settle-has-later` | `hasLaterEntry` |
| blocked `later-entry` | undoable | that entry deleted again | `hasLaterEntry` |
| undoable | not the newest | a newer record of the cycle: 409 `ib-settle-not-latest` | `latestForCycle` |
| undoable | locked | its cycle ends or is no longer the latest: 422 `ib-cycle-closed` | `undoIbSettle` |
| undoable | (deleted) | `DELETE /api/ib/runs/:id/settles/:settleId`: the record, its fills and its marks in one transaction, its days assumed again; 422 `ib-undo-ends-cycle` when the cycle would end without them, a books code when the other entries do not fit without them ([Undo](settles.md#undo-the-latest-settle)) | `undoIbSettle`, `undo` |
- Code: `apps/server/src/db/schema-ib.ts` (`ibSettles`, `ibSettledDays`), `apps/server/src/db/repos-ib-settle.ts` (`writeSettle`, `writeClosing`, `latestForCycle`, `undo`), `apps/server/src/domain/ib/settle-undo.ts` (`undoIbSettle`, `hasLaterEntry`, `lastSettleView`)
