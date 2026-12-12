# IB: States (splits, holds, waiting rows, settles)
Scope: the rest of an Infinite Buying run's state machines (a recorded split and the run's answer, an owner's split and its pair, a hold, a waiting screenshot row with its labels, a settle record), each as a diagram and a transition table; the run, cycle, mode, day, plan-blocked and reference-price machines are in [states.md](states.md).
Read with: [states.md](states.md), [Splits and answers](splits.md), [Split pairs](split-pairs.md), [Split holds](split-holds.md), [Waiting rows](pending.md), [Settles](settles.md).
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
| answered `split` | flagged `ratioMismatch` | its ratio is not the recorded one, as after a provider's record replaced the owner's row ([mismatch](splits.md#ratio-mismatch)) | `differingRatio` |
| answered or denied | locked | an ended cycle stands on it: taking it back is 422 `ib-cycle-closed` ([the lock](writes.md#the-lock-beginwrite-and-landing)) | `cycleEndedBySplit` |

While assumed, the split may block the plan `split-books` ([plan blocked](states.md#plan-blocked)) and a write may answer 422 `ib-split-answer-first`. A "no split" on an older cycle's split day stores no row ([older cycle](splits.md#a-no-split-on-an-older-cycles-split-day)).
- Code: `apps/server/src/domain/ib/splits.ts` (`splitStates`, `assumedCorrections`, `differingRatio`), `apps/server/src/domain/ib/corrections.ts` (`addIbCorrection`, `removeIbSplitAnswer`), `apps/server/src/wire/ib-actions.ts` (`answerSplit`), `apps/server/src/domain/ib/cycles.ts` (`cycleEndedBySplit`)

## An owner's split and its pair
An owner's `price_splits` row and the provider's row it may pair with: same ratio in lowest terms, days within three trading days, the owner's row not `kept_apart` ([pairs](split-pairs.md#pairs-the-same-split-twice)). Every change takes every run lock on the ticker ([locks](split-owner.md#every-run-on-the-ticker-is-locked)).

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
  apart --> gone: removed, no run answered it
```

| From | To | Trigger | Code |
| --- | --- | --- | --- |
| (none) | owner's row | `POST /api/ib/runs/:id/splits`: source `owner`, answered for that run (an earlier answer of that day replaced only with `replaceAnswer`, [replace](split-owner.md#replacing-an-earlier-answer)); refused 422 `ib-split-near-recorded` near a provider's split of the same ratio ([entry](split-owner.md#the-owner-enters-a-split)) | `enterIbSplit`, `recordOwner` |
| owner's row | provider's row | the provider reports the same day: the row turns into the provider's (`replaced-owner`) ([record](../../shared/splits.md#writing-a-providers-record)) | `recordGroup` |
| owner's row | pair | the provider records the same ratio on another day within three trading days; unless the automatic merge takes it at once, every touched run is blocked `split-merge` until it is decided | `pairsOf`, `touchedBy` |
| pair | provider's row | `autoMergeSplit` when every touched run booked nothing between and the checks pass ([automatic](split-pairs.md#the-automatic-merge)), or the owner's `merge` ([decide](split-pairs.md#the-owner-decides-a-pair)): answers moved to the provider's day, the owner's row deleted | `mergeOwner`, `decideIbSplitMerge` |
| pair | kept apart | the owner's `apart`: `kept_apart` true, both splits count | `keepApart` |
| owner's row or kept apart | removed | `DELETE /api/ib/runs/:id/splits/:date` while no IB run has an answer of that day, the entering run's own included (`ib-split-answered`; [removing](split-owner.md#removing-an-owners-split)) | `removeIbOwnerSplit` |

Once merged, kept apart or removed, the decision route answers 409 `ib-split-no-pair`.
- Code: `apps/server/src/domain/ib/owner-split.ts` (`enterIbSplit`), `apps/server/src/domain/ib/split-merge.ts` (`pairsOf`, `touchedBy`), `apps/server/src/domain/ib/split-merge-run.ts` (`autoMergeSplit`, `decideIbSplitMerge`), `apps/server/src/domain/ib/owner-split-remove.ts` (`removeIbOwnerSplit`), `apps/server/src/db/split-writer.ts` (`makeSplitWriter`, `recordGroup`), `apps/server/src/db/repos-price-splits.ts` (`recordOwner`, `mergeOwner`, `keepApart`, `removeOwner`)

## Hold
An `ib_holds` row: `reason` `owner`, `split-suspected` or `no-data`, `from_date`, and `to_date` null while open. A morning a hold covers (`from_date` on or before it, `to_date` null or after it) is `held` in the replay ([mode](states.md#mode)). A split hold also stores `split_trigger` (`closes`, `missing`, `premarket`) and the two prices it compared.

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
  [*] --> sp: closes, missing or premarket
  sp --> closed: covering answer, explaining split, close
```

| From | To | Trigger | Code |
| --- | --- | --- | --- |
| (none) | `owner`, open | the owner's pause, from `pauseFrom` ([the route](api.md#runs)) | `setIbStatus` |
| `owner` | closed | resume or close: `to_date` the order day | `closeOpen` |
| (none) | `no-data`, from today to the next trading day | the first block of the day, for `no-data`, `split-pending`, `split-expected`, `split-merge` or `split-books`: the day hold ([skipped days](morning.md#skipped-days-waits-and-the-replan)) | `skippedDay`, `DAY_HOLD_REASONS` |
| (none) | `split-suspected`, `closes` or `missing` | the 04:30 job's safety net; `missing` on a `retry` or `final` pass only ([safety net](split-holds.md#the-safety-net-of-the-0430-job)) | `splitSuspected`, `pauseForSplit` |
| (none) | `split-suspected`, `premarket` | the pre-market jump, where the day's price is stored ([jump](split-holds.md#the-pre-market-jump)) | `holdSplitJumps`, `pauseForJump` |
| `split-suspected` | closed, run active | an answer that covers it; an answer that does not leaves the run held, and two kinds of it are refused ([which answer covers a hold](split-holds.md#which-answer-covers-a-hold)) | `releaseSplitHold`, `coversHold` |
| `split-suspected` | closed, run active | a recorded split that explains it, or an owner's split on a sibling run ([explains](split-holds.md#a-recorded-split-releases-the-holds-it-explains)) | `releaseExplainedHold`, `releaseExplainedSiblings` |
| `no-data`, the day hold | deleted | a `morning` or `resend` row of its day | `liftDayHold`, `removeDayHold` |
| any open | closed | the run closed | `setIbStatus` |

The owner's resume of a run held for a split is refused ([run status](states.md#run-status)).
- Code: `apps/server/src/db/schema-ib.ts` (`ibHolds`), `apps/server/src/db/repos-ib.ts` (`closeOpen`, `removeDayHold`), `apps/server/src/domain/ib/load.ts` (`isDayHoldOf`, `loadIbParts`), `apps/server/src/domain/ib/resend.ts` (`liftDayHold`), `apps/server/src/domain/ib/runs.ts` (`setIbStatus`), `apps/server/src/pipeline/ib-day-skip.ts` (`skippedDay`, `DAY_HOLD_REASONS`), `apps/server/src/domain/ib/split-check.ts` (`splitSuspected`), `apps/server/src/domain/ib/split-hold.ts` (`pauseForSplit`, `pauseForJump`, `releaseExplainedHold`), `apps/server/src/domain/ib/split-hold-rule.ts` (`coversHold`, `explainsHold`), `apps/server/src/domain/ib/corrections.ts` (`releaseSplitHold`), `apps/server/src/wire/ib-split-jump.ts` (`holdSplitJumps`), `apps/server/src/domain/ib/split-others.ts` (`releaseExplainedSiblings`)

## Waiting screenshot row
`ib_pending_fills.status` is `pending`, `confirmed` or `rejected`; only a `pending` row moves. Nothing from a screenshot is booked by itself.

```mermaid
stateDiagram-v2
  [*] --> pending: the intake writes the row
  pending --> pending: edited
  pending --> confirmed: confirm, or Confirm all books its day
  pending --> rejected: reject
  confirmed --> [*]
  rejected --> [*]
```

| From | To | Trigger | Code |
| --- | --- | --- | --- |
| (none) | `pending` | a screenshot for the run ([intake](capture.md#the-intake-writes-waiting-rows-and-books-nothing)) | `ingestIbCapture` |
| `pending` | `pending` | `PUT /:pid` ([edit](pending.md#editing-a-waiting-row)) | `editIbPending` |
| `pending` | `confirmed` | a confirm whose `seen` still holds, under the checks of a typed fill ([confirm](pending.md#a-confirm-books-the-row-as-a-typed-fill)), or "Confirm all" booking its day whole ([day whole](pending.md#confirm-all-books-a-day-whole-or-not-at-all)); a fill with source `capture` and a frozen record ([records](vision-review.md#every-decision-freezes-one-record)) | `confirmIbPending`, `confirmAllIbPending` |
| `pending` | `rejected` | a reject; a frozen record; the row stays an entry of later matching ([reject](pending.md#a-reject)) | `rejectIbPending` |
| `confirmed` or `rejected` | (none) | final: 409 `ib-not-pending` (the guarded update matches no row) | `confirm`, `reject` |

The label is worked out at every read from the day's sent orders as judged, its stored close and high and its booked fills, never stored ([labels](capture.md#the-label-of-a-waiting-row)); so it moves when one of those changes:

| Label | Its inputs | Moves when |
| --- | --- | --- |
| `not-checked` | orders sent, no stored close; may still name an order for its kind ([not checked](capture.md#a-day-not-checked-yet)) | the day's close is stored |
| `no-orders` | no sent orders, or the newest sent row unreadable | a readable sent row of the day |
| `as-expected` | matched to an order assumed filled with its shares ([the passes](capture.md#how-a-checked-days-rows-take-its-orders)) | a booked fill answers that order, or a new sent row, candle or close judges the order otherwise |
| `differs` | matched to an order whatever its outcome ([the passes](capture.md#how-a-checked-days-rows-take-its-orders)) | as for `as-expected` |
| `already-booked` | an order a booked fill answers would have matched it | that fill is deleted or no longer answers the order |
| `not-expected` | none of the above | a change of the day's orders, close or booked fills that leaves it an order |
- Code: `apps/server/src/db/schema-ib.ts` (`ibPendingFills`), `apps/server/src/domain/ib/capture.ts` (`ingestIbCapture`), `apps/server/src/domain/ib/pending.ts` (`editIbPending`, `confirmIbPending`, `rejectIbPending`), `apps/server/src/domain/ib/pending-all.ts` (`confirmAllIbPending`), `apps/server/src/db/repos-ib-pending.ts` (`confirm`, `confirmMany`, `reject`), `apps/server/src/domain/ib/pending-labels.ts` (`labelRows`, `IB_PENDING_LABELS`)

## Settle record
An `ib_settles` row: `how` `assumed` ("Filled as assumed"), `manual` ("Edit and book") or `close` (any other write that ends a cycle), `ended_cycle`, `fill_high_id` and `correction_high_id`; its fills and marks carry its id ([the settle record](settles.md#the-settle-record)). The run detail's `lastSettle` shows the latest cycle's newest one, with `blockedBy` `ended-cycle`, `later-entry`, `ends-cycle` or `books` ([the run detail](settles.md#what-the-run-detail-says-about-settles)).

```mermaid
stateDiagram-v2
  state "undoable" as und
  state "blocked (later-entry)" as later
  state "not the newest" as old
  state "locked" as locked
  [*] --> und: a settle that books or marks something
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
| (none) | undoable | "Filled as assumed" or "Edit and book" that books or marks something; one that does neither and ends nothing writes no record | `writeSettle` |
| (none) | locked | an accepted cycle end: the settle's own record with `ended_cycle`, or a `close` record ([IbClosing](writes.md#ibclosing-an-accepted-end-in-the-writes-transaction)) | `writeClosing` |
| undoable | blocked `later-entry` | a fill or correction with an id above its high ids: 409 `ib-settle-has-later` | `hasLaterEntry` |
| blocked `later-entry` | undoable | that entry deleted again | `hasLaterEntry` |
| undoable | not the newest | a newer record of the cycle: 409 `ib-settle-not-latest` | `latestForCycle` |
| undoable | locked | its cycle ends or is no longer the latest: 422 `ib-cycle-closed` | `undoIbSettle` |
| undoable | (deleted) | `DELETE /api/ib/runs/:id/settles/:settleId`: the record, its fills and its marks in one transaction, its days assumed again; 422 `ib-undo-ends-cycle` when the cycle would end without them ([Undo](settles.md#undo-the-latest-settle)) | `undoIbSettle`, `undo` |
- Code: `apps/server/src/db/schema-ib.ts` (`ibSettles`, `ibSettledDays`), `apps/server/src/db/repos-ib-settle.ts` (`writeSettle`, `writeClosing`, `latestForCycle`, `undo`), `apps/server/src/domain/ib/settle-undo.ts` (`undoIbSettle`, `hasLaterEntry`, `lastSettleView`)

## A closed run as a record
`ib_runs.closed_on` is the New York calendar date a run was closed, `IbRunRow.closedOn` (`null` for a run that is not closed). It is set once, in the write that closes: `setIbStatus` passes `now.today` (not `orderDay`: a run closed on a Friday evening closed on that Friday) to `updateStatus`, which for `closed` writes `closed_on = COALESCE(closed_on, :closedOn)` in the transaction that writes the status; any other status leaves it, and `closed` has no way out, so it never changes. `closedOn` is on the run of `GET /api/ib/runs/:id` and of the list ([the routes](api.md#runs)).
- A closed row with no date can only be made by a test that closes through the repo without the fourth argument. It reads as having no close date: no cut-off and no date gate, and it is not counted by other runs.
- Migration `0042` backfills the runs closed before it with an estimate, the greatest of the latest cycle's start, the last `morning` or `resend` row and the last fill ([the migration](../../shared/migrations.md#0042-the-day-an-ib-run-was-closed)); it can be a trading day after the real close when the last orders were an evening resend.
- Later splits are not assumed: `closedOnOf(run)` is the run's `closedOn` when its status is `closed`, else `null`, and every helper of `apps/server/src/domain/ib/closed.ts` behaves for a `null` as for a run that is not closed (an active or paused run reads as always; the simulator passes a never-closed run). A recorded split dated after `closedOn` (`afterClose`) that the run has not answered is left out of `splitStates`, so nothing is assumed for it, and is `denied` in `priceSplitsOf` (the replay reads it as no split). A split dated on `closedOn` still applies, so the close day is read whole. An answered split (`split`, `manual` or `none`) reads as for any run. The callers pass `closedOnOf` of the run they read under its lock.
- A closed run is read as of its close date. `asOfDay(run, day)` is `day` for a run with no `closedOnOf`, else the earlier of `day` and `nextTradingDay(closedOn)`, the order day whose morning has the close day's close as its last close and the close day's fills in its books. It is applied where a read day enters: `loadIbParts` carries it as `assumeBefore` and, with a close date, keeps only the closes and candles dated on or before `closedOn` (so the value, T, mode, `prevCloses`, the assumption and the cycle days never move with a later price); `ensureCycle`, `readLocked`, `beginWrite` and `updateIbSettings` clamp their `target` with it. `buildIbDetail` judges `warnDays` and `settledByFills` at the earlier of today and `closedOn` and offers `fillDate` at most `closedOn`; `today` and `nowTime` stay the clock's. A run closed at 10:00 on C reads as a live run on C until C's close is stored (the last close is C - 1's, C is not counted yet), then moves once. A close day is stored and re-checked by the close jobs ([the catch-up](../../shared/prices-and-closes.md#the-morning-catch-up)); one never stored stays not counted ("Edit and book" settles it). A `no-close` day before the close day, within about ten sessions after closing, can be filled by any fetch of the ticker and then moves the closed run's figures.
- No cycle opens after the close date: `nextCycleAt` answers `{ waiting: false, next: null }` for a closed run when the next cycle would start after `closedOn`, as for a cycle ended with no funds, so no read or write opens one. A sell-out on C keeps its cycle as the latest (every write is `ib-cycle-closed`); a cycle whose end waits on an assumption still waits and can be settled.
- The date gate: a write dated after `closedOn` is refused, 422 `ib-run-closed-after` with `closedOn` (`IbClosedAfterError`, `refuseAfterClose`; `ibFail` answers it). `landing` checks it right after `ib-before-start`, so a typed fill, its edit's new date, a waiting row's confirm (and "Confirm all": the row is in `refused`, stays waiting), a split answer, "Edit and book" and the take-back of an answer dated after the close all meet it; `settleAsAssumed` lands on its newest settled day. `addIbCorrection` checks `effectiveOn` before `splitStates`, so every kind is refused, a "no split" marker too. `removeIbSplitAnswer` keeps the refusal instead of mapping it to `ib-cycle-closed`. On or before `closedOn` everything stays allowed: a fill, an edit, a delete (a delete has no date), a reject, a settle, an Undo, an answer dated `closedOn`. On Telegram `ib:s:` and `ib:f:` reply `ib-closed-after` ([the buttons](telegram-buttons.md#split-as-assumed-ibs)).
- A closed run takes no cash, settings or owner's split change: `refuseClosed(run)` throws `DomainError('ib-run-closed')`, which the routes answer 409 (`CONFLICTS` of `ibFail`; the settings save route answers `{ error }` 409 itself). It runs first, right after the run is read under the lock: in `addIbCorrection` for a `cash` correction right after parsing (so before `ib-cash-after-buy` and the date gate, whatever date the clock gives it), in `updateIbSettings` after the 404, and in `enterIbSplit`, `removeIbOwnerSplit` and `decideIbSplitMerge` right after `beginWrite` (before `landing`, so a date after the close is `ib-run-closed`, not `ib-run-closed-after`; a merge or apart on a run with no pair is `ib-run-closed`, not `ib-split-no-pair`). `cashAdjustable` of a closed run is false. `updateIbSettings` keeps its `asOfDay` clamp as defence in depth. The reverse take-back keeps its own check.
- Other runs on the ticker check a closed run up to its close date: `countsOn(run, day)` is true for an active or paused run and for a closed one with `day <= closedOn`. An owner's split's entry and removal count the other runs on the split's date (`partsOn`, `brokenBy`, `endedBy`), the merge on the pair's earlier day; a closed run is read as of its close date, so it refuses with `ib-split-breaks-run`, `ib-split-in-use` or `ib-split-ends-other-run` naming it, ahead of the pressing run's `ib-settle-first`. A merge that would move a counted closed run's answer onto a day after its close date is `ib-split-in-use` too, and the automatic merge asks; a counted closed run with no answer to move is checked like a live run and the merge goes through if its books pass. A run closed before the day is left alone. The bound of `earliestSplitDay` stays on live runs ([the split bound](split-owner.md#a-split-is-dated-no-earlier-than-the-first-fill)).
- Code: `apps/server/src/db/schema-ib.ts` (`ibRuns`), `apps/server/src/db/repos-ib.ts` (`updateStatus`), `apps/server/src/domain/ib/runs.ts` (`setIbStatus`, `readLocked`, `updateIbSettings`), `apps/server/src/domain/ib/closed.ts` (`closedOnOf`, `isAfterClose`, `afterClose`, `asOfDay`, `refuseAfterClose`, `refuseClosed`, `countsOn`), `apps/server/src/domain/ib/split-others.ts` (`partsOn`, `brokenBy`, `endedBy`), `apps/server/src/domain/ib/write-errors.ts` (`IbClosedAfterError`), `apps/server/src/http/routes/ib-entries.ts` (`ibFail`), `apps/server/src/domain/ib/splits.ts` (`splitStates`, `priceSplitsOf`), `apps/server/src/domain/ib/load.ts` (`loadIbParts`), `apps/server/src/domain/ib/cycles.ts` (`ensureCycle`, `nextCycleAt`), `apps/server/src/domain/ib/entry.ts` (`beginWrite`, `landing`), `apps/server/src/domain/ib/corrections.ts` (`addIbCorrection`, `removeIbSplitAnswer`), `apps/server/src/domain/ib/settle.ts` (`settleAsAssumed`), `apps/server/src/wire/ib-actions.ts` (`answerSplit`, `settleFills`), `apps/server/src/domain/ib/view.ts` (`buildIbDetail`)
- Tests: `apps/server/test/db-ib-closed-on.test.ts`, `apps/server/test/ib-fakes-closed-on.test.ts`, `apps/server/test/http-ib-close-date.test.ts`, `apps/server/test/ib-closed-helpers.test.ts`, `apps/server/test/ib-splits-closed.test.ts`, `apps/server/test/ib-closed-as-of.test.ts`, `apps/server/test/ib-closed-no-next-cycle.test.ts`, `apps/server/test/ib-closed-settings-save.test.ts`, `apps/server/test/http-ib-closed-refusals.test.ts`, `apps/server/test/http-ib-closed-writes.test.ts`, `apps/server/test/http-ib-closed-pending.test.ts`, `apps/server/test/wire-ib-actions-closed.test.ts`, `apps/server/test/http-ib-owner-split-closed.test.ts`, `apps/server/test/ib-split-merge-closed.test.ts`
