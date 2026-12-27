# MR: States of screenshot rows and corrections
Scope: the state machines of what a screenshot or a broker order leaves to be decided on a mean-reversion run: a pending fill, a screenshot's capture row and a correction.
Read with: [states.md](states.md), [capture.md](capture.md), [capture-confirm.md](capture-confirm.md), [confirm-checked.md](confirm-checked.md), [edits.md](edits.md).
Main code: `apps/server/src/db/schema.ts`, `apps/server/src/domain/repo-types.ts`, `apps/server/src/domain/capture-claim.ts`, `apps/server/src/domain/mr/capture-ingest.ts`, `apps/server/src/domain/mr/confirm-pending.ts`, `apps/server/src/domain/mr/correction-types.ts`

## A pending fill
`mr_pending_fills.status` is `pending`, `confirmed` or `rejected` (`PendingStatus`). Each change of status is one guarded `UPDATE ... WHERE status = 'pending'` (`decide`), so a decided row never changes again; a confirm that books or replaces also writes the booked side, shares, price, fee, date, and bucket onto the row in that statement (a cleared `same` row keeps its own values). A pending fill read from a broker row carries its `broker_fill_id` (unique; null for a screenshot or a plain row) and no `capture_id`: the check `mr_pending_fills_one_source` refuses a row with both, and the repository reads leave out a null `brokerFillId` (`withoutNullBrokerFillId`), so a screenshot or plain row, and a fill that is no broker fill, has no such key.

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
| `parsed`, a predicate true | `parsed`, both false | its last `pending` row confirmed or rejected and no `open` correction of it left | `confirmMrPendingFill`, `rejectMrPendingFill`, `applyMrCorrection`, `dismissMrCorrection`, `runDaySteps` |
| both false | by the new read | the same screenshot again: the row is reused and its status written again (`parsed` or `unparseable`), `bookedEarlier` when it has a `confirmed` row ([the capture row and a re-sent screenshot](capture.md#the-capture-row-and-a-re-sent-screenshot)) | `claimCapture` |

The life of the image (kept or deleted with the last decision) is [the MR side of vision review](capture-confirm.md#the-mr-side-of-vision-review).
- Code: `apps/server/src/db/schema.ts` (`captures`), `apps/server/src/domain/repo-types.ts` (`CaptureStatus`), `apps/server/src/domain/capture-claim.ts` (`claimCapture`), `apps/server/src/db/repos.ts` (`hasLiveForCapture`, `hasOpenForCapture`), `apps/server/src/domain/mr/capture-ingest.ts` (`ingestMrCapture`), `apps/server/src/domain/mr/confirm-checked-steps.ts` (`runDaySteps`)
- Tests: `apps/server/test/capture-claim.test.ts`, `apps/server/test/mr-booking-capture-reupload.test.ts`

## A correction
`mr_fill_corrections.status` is `open`, `applied` or `dismissed` (`CorrectionStatus`); `stale` is worked out on every read (`isCorrectionStale`: the fill is gone or no longer matches the snapshot) and never stored. Both decisions run under the run lock and flip the row only from `open` (`decide`).

```mermaid
stateDiagram-v2
  [*] --> open: a screenshot reads a booked fill at another price, or as a grown order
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
