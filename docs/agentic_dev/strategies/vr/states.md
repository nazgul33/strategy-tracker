# VR: States
Scope: every state machine of a VR run: the run status, the morning step (the run's phase as the job sees it), a ladder rung, a waiting screenshot row and a VR screenshot, plus the day notices, a fill's identity and the enums the VR tables hold.
Read with: [method.md](method.md), [books.md](books.md), [capture.md](capture.md), [api.md](api.md).
Main code: `apps/server/src/db/schema-vr.ts`, `apps/server/src/db/schema.ts`, `apps/server/src/domain/vr/repo-types.ts`, `apps/server/src/pipeline/vr-day.ts`, `apps/server/src/pipeline/vr-day-decide.ts`, `apps/server/src/domain/vr/runs.ts`, `apps/server/src/domain/vr/pending.ts`, `apps/server/src/domain/vr/capture.ts`

## Run status
The status is `strategy_runs.status` (`active`, `paused`, `closed`; `RunStatus`), shared by every strategy ([run status and its transitions](../../shared/runs-and-locks.md#run-status-and-its-transitions)). A run is created `active`; `PATCH /api/vr/runs/:id` moves it along `RUN_TRANSITIONS`: to `paused` or `closed` under the run lock, the write touching only a run that has a `vr_runs` row, and to `active` through [the one way to resume](../../shared/runs-and-locks.md#the-one-way-to-resume). From every status, any move the table does not list, the same status included, is 409 `invalid transition`. [A split](../../shared/split-pause.md#pausing) pauses an active run by itself (`pauseCause` `split`), and only the owner resumes it.

```mermaid
stateDiagram-v2
  [*] --> active: POST /api/vr/runs
  active --> paused: PATCH status paused, or a split
  paused --> active: PATCH status active
  active --> closed: PATCH status closed
  paused --> closed: PATCH status closed
```

| From | To | Trigger | Code |
| --- | --- | --- | --- |
| (none) | `active` | create | `createVrRun` |
| `active` | `paused` or `closed` | `PATCH /api/vr/runs/:id` | `setVrStatus` |
| `active` | `paused` | a split of the ticker | `openSplitEvents` |
| `paused` | `active` | `PATCH /api/vr/runs/:id`: 409 `split-unanswered` with the split while one has a question | `resumeRun` |
| `paused` | `closed` | `PATCH /api/vr/runs/:id` | `setVrStatus` |
| `closed` | (none) | final: every move is 409 `invalid transition` | `RUN_TRANSITIONS` |

What each status means for VR:
- `active`: the morning job serves it; a screenshot handed in for the strategy `vr` can land on it (unless the run is on a broker account); `/status` lists it, and `/orders` does when it has a rung or a buy line.
- `paused`: the morning job leaves it alone (a run paused between the job's list and its lock is skipped too, and once active again it opens at most one cycle); it is no candidate for an un-pinned screenshot; `/status` lists it (marked) and `/orders` does not; the dashboard still values it.
- `closed`: the morning job does not serve it, it is no candidate for an un-pinned screenshot, and `/status`, `/orders` and the dashboard leave it out; the run page's status and Settings buttons: [the run page](web.md#the-run-page), [the settings fields and dialog](web.md#the-settings-fields-and-dialog).
- A pinned screenshot is taken in for an `active` or `paused` run without a broker account (a closed run answers `run-closed`, a broker account run `account-run`).
- Closing a run with rungs still open sends [the close notice](telegram.md#closing-a-run).
- Every status: fill, cash and settings writes are taken unless the run is closed ([writes take the run lock; a closed run refuses them](books.md#writes-take-the-run-lock-a-closed-run-refuses-them)).
- Code: `apps/server/src/domain/run-transitions.ts` (`RUN_STATUSES_SERVER`, `RUN_TRANSITIONS`), `apps/server/src/domain/vr/runs.ts` (`setVrStatus`), `apps/server/src/wire/run-resume.ts` (`resumeRun`), `apps/server/src/wire/split-events.ts` (`openSplitEvents`), `apps/server/src/db/repos-vr.ts` (`getVrRepos`), `apps/server/src/db/schema.ts` (`strategyRuns`)
- Tests: `apps/server/test/http-vr-runs.test.ts`, `apps/server/test/http-vr-split-pause.test.ts`, `apps/server/test/vr-split-state-rows.test.ts`, `apps/server/test/vr-day-schedule.test.ts`

## The morning step
A run's phase is not stored: the morning job reads it from the latest `vr_cycles` row, the books and the waiting rows, and answers one of `vr-buy`, `vr-cycle`, `vr-held`, `needs-close`, `deleted-fills` or nothing (`Decision`, `Held`, `NEEDS_CLOSE`, `DELETED_FILLS`). A paused run is not stepped. The order of the checks is [the morning job's decision](method.md#the-morning-jobs-decision).

```mermaid
stateDiagram-v2
  state "No cycle, no share" as S0
  state "No cycle, shares held" as S1
  state "In cycle, shares held" as C1
  state "In cycle, no share" as C0
  [*] --> S0: run created
  S0 --> S0: morning: buy instruction (vr-buy)
  S0 --> S1: a buy is booked
  S1 --> S0: shares back to 0
  S1 --> C1: morning, nothing waiting: cycle 1 opens (vr-cycle)
  C1 --> C1: morning before the due day: nothing
  C1 --> C1: due morning: the next cycle opens (vr-cycle)
  C1 --> C0: shares back to 0
  C0 --> C0: morning before the due day: buy instruction for V (vr-buy)
  C0 --> C0: due morning: the next cycle opens with no ladder (vr-cycle)
  C0 --> C1: a buy is booked
```

| From | To | Trigger | Code |
| --- | --- | --- | --- |
| No cycle, no share | same | a morning with a usable close and nothing waiting: buy instruction, target the initial stock amount | `decide` |
| No cycle, shares held | in cycle, shares held | a morning with a usable close and nothing waiting: cycle 1 | `decide` |
| In cycle, shares held | same | a morning before the due day: nothing (no message, nothing written), unless its cycle message was never recorded and a close is usable: it is sent again | `decide`, `cycleDue` |
| In cycle, any | same, the next cycle | the due morning with a usable close and nothing waiting: roll (a cycle that opened with no share has no ladder until the next one) | `decide`, `nextScheduledStart` |
| In cycle, no share | same | a morning before the due day: buy instruction, target the cycle's V | `decide` |
| any phase | same | a split of the ticker is [open for the run](../../shared/split-pause.md#the-split-that-stops-a-run): nothing is written or sent, asked under the lock after the close fetch | `decide` |
| a step is due, or no share | same | he deleted fills today to answer a split and they are not booked again: `deleted-fills`, a message once a day, nothing written | `decide`, `stopForFills` |
| a step is due, or no share | same | a fill of today on a day a split event of the run was closed, not by "no split": nothing ([the fill rule](split-ladder.md#a-split-stops-the-run-and-the-ladder-goes-out-again)) | `decide`, `splitClosedToday` |
| in cycle, before the due day | same | a split stop kept the ladder back (`orders_wait`): [the ladder goes out again](split-ladder.md#a-split-stops-the-run-and-the-ladder-goes-out-again) | `processVrRun`, `sendWaitingLadder` |
| any phase with something due | same | a waiting row, or an open Telegram photo not pinned to another run: `vr-held`, nothing written ([the hold](capture.md#waiting-fills-hold-the-next-cycle-step)) | `decide`, `processVrRun` |
| any phase with something due | same | no usable close: `needs-close`, the data-error message, the run counts as failed | `decide`, `processVrRun` |
| in cycle | same | the cycle started today: no second cycle on one day (nothing, unless its message was never recorded: it is sent again) | `decide` |
| any | (changed by a write) | a fill or cash movement typed, edited or deleted, a waiting row booked, or a split answered | `addVrFill`, `confirmCheckedVr` |

- Code: `apps/server/src/pipeline/vr-day-decide.ts` (`decide`, `Decision`, `Held`, `NEEDS_CLOSE`, `DELETED_FILLS`), `apps/server/src/pipeline/vr-day.ts` (`processVrRun`, `processVrRuns`, `sendWaitingLadder`), `apps/server/src/domain/today-fills.ts` (`stopForFills`), `packages/strategies/src/value-rebalancing.ts` (`cycleDue`, `nextScheduledStart`)
- Tests: `apps/server/test/vr-day.test.ts`, `apps/server/test/vr-day-hold.test.ts`, `apps/server/test/vr-day-schedule.test.ts`, `apps/server/test/vr-day-split-hold.test.ts`, `apps/server/test/vr-day-failures.test.ts`

## A ladder rung
A rung is not stored: the cycle row fixes the ladder when it opens, and the cycle's counted fills ([what is left of the ladder](method.md#what-is-left-of-the-ladder)) use the rungs of each side up in order.

```mermaid
stateDiagram-v2
  [*] --> open: the cycle opens
  open --> partly_filled: counted shares cover part of its lot
  open --> filled: counted shares cover its lot
  partly_filled --> filled: more counted shares
  filled --> partly_filled: a counted fill edited or deleted
  partly_filled --> open: a counted fill edited or deleted
```

| From | To | Trigger | Code |
| --- | --- | --- | --- |
| open | partly filled or filled | a fill of the side booked after the cycle opened and dated on or after its start | `remainingRungs`, `cycleFills` |
| partly filled or filled | open or partly filled | such a fill edited, moved before the start or deleted | `remainingRungs` |
| any | (gone) | the next cycle opens, or the run holds no share | `ladderOf` |
| sell rung | (gone or shortened) | the sell rungs left offer more than all but one of the shares held now: cut from the last rung | `ladderOf`, `trimRungs` |

- Code: `packages/strategies/src/value-rebalancing.ts` (`remainingRungs`), `apps/server/src/domain/vr/view.ts` (`cycleFills`, `ladderOf`)
- Tests: `apps/server/test/vr-view.test.ts`

## A waiting screenshot row
`vr_pending_fills.status` is `pending`, `confirmed` or `rejected` (`VrPendingStatus`). Every change of status is one guarded `UPDATE ... WHERE status = <the status it leaves>`: a confirmed row never changes again, a decided row cannot be decided again (409 `vr-not-pending`) and only a rejected row can be restored (409 `vr-not-rejected` otherwise).

`vr_pending_fills.capture_id` is nullable: a row read from a broker row has no screenshot and carries `broker_fill_id` instead (unique), and the check `vr_pending_fills_one_source` makes exactly one of the two set. Such a row reads back with `brokerFillId` and a null `captureId` (it has no ordinal, no image and no place in a capture list: `captureIdsOf` lists the screenshots of some rows and skips a null `captureId`); a screenshot row, and a fill that is no broker fill, reads back with no `brokerFillId` key (`withoutNullBrokerFillId`, on every read of `vr_pending_fills` and `vr_fills`).

```mermaid
stateDiagram-v2
  [*] --> pending: screenshot intake (fill not dropped)
  [*] --> pending: broker intake
  pending --> pending: edit (PUT)
  pending --> confirmed: Confirm checked
  pending --> rejected: reject
  rejected --> pending: restore (Back to waiting)
  [*] --> pending: a set-aside fill brought back
  confirmed --> [*]
```

| From | To | Trigger | Code |
| --- | --- | --- | --- |
| (none) | `pending` | a kept fill of a screenshot taken in for the run | `ingestVrCapture`, `insertCapture` |
| (none) | `pending` | a broker fill taken in for a run on a broker account | `vrRowsOf`, `insertMany` |
| `pending` | `pending` | `PUT /api/vr/runs/:id/pending/:pid` | `editVrPending` |
| `pending` | `confirmed` | Confirm checked (a ticked row, or a `same` line cleared), in one transaction with the inserted fill and the decision of the row's read (a press also deletes the ticked fills in its day's write) | `confirmCheckedVr`, `vrPendingRepo` |
| `pending` | `rejected` | reject, in one transaction with the decision of the row's read | `rejectVrPending` |
| (none) | `pending` | a set-aside read brought back: the row is made from the read, marked as a possible duplicate, and the read becomes its `row` read ([set-aside fills](capture-records.md#set-aside-fills)) | `bringBackSetAside`, `vrPendingRepo` |
| `rejected` | `pending` | restore, the owner's undo of a mistaken reject: refused on a closed run (`run-closed`); its mark is worked out again | `restoreVrPending`, `vrPendingRepo` |

Flags of a waiting row, not states: `dup_price` set (a possible duplicate: the view holds the row of a `new` or `differs` line back as hand-only unless it explains the mark, [what a mark cites](capture-marks.md#what-a-mark-cites); the view shows the stored mark or a fresh match against the booked fills, [waiting rows](capture-rows.md#waiting-rows)), `date_read` false (no date in the screenshot: hand-only in the view, booked on its group's day when ticked); a row dated after today is greyed `after-today` in the view and cannot be ticked while its date is after today. An edit sets `date_read` true. A closed run takes no edit, Confirm checked, restore or bring back (`run-closed`); reject stays allowed. A rejected row stays an entry of the matcher; a confirmed row is not (its fill is). A restored row waits again, holds the next cycle step again and is shown in the view like any waiting row.
- Code: `apps/server/src/db/schema-vr.ts` (`vrPendingFills`), `apps/server/src/domain/vr/repo-types.ts` (`VrPendingStatus`), `apps/server/src/db/repos-vr-pending.ts` (`vrPendingRepo`), `apps/server/src/domain/vr/pending.ts` (`rejectVrPending`, `editVrPending`), `apps/server/src/domain/vr/pending-rejected.ts` (`restoreVrPending`), `apps/server/src/db/pending-broker-key.ts` (`withoutNullBrokerFillId`), `apps/server/src/domain/capture-ids.ts` (`captureIdsOf`), `apps/server/src/domain/broker/pending-rows.ts` (`vrRowsOf`)
- Tests: `apps/server/test/vr-pending.test.ts`, `apps/server/test/db-vr-pending.test.ts`

## A VR screenshot
A screenshot taken in for a VR run has a `captures` row of the run (status `parsed`) and, while one of its rows waits or a set-aside read of it is listed or it is kept or a marked sample, an image. Its state is not stored: it is worked out from that `captures` row, from whether the capture has rows of any status (`hasAnyForCapture`, which makes a take-in a duplicate) or waiting rows (`hasPendingForCapture`, which keeps the image), from whether a listed set-aside read or a keep flag holds it and from whether an image is stored.

```mermaid
stateDiagram-v2
  [*] --> claimed: first take-in for the run
  claimed --> no_rows: every fill dropped (no image)
  claimed --> set_aside: every fill dropped, a guess drop set aside (image stored)
  set_aside --> waiting: a set-aside fill brought back
  set_aside --> no_rows: the last set-aside day passes: image deleted at the next start-up sweep
  no_rows --> claimed: the same screenshot again: read again
  set_aside --> claimed: the same screenshot again: read again
  claimed --> waiting: rows written, image stored
  waiting --> decided: the last waiting row confirmed or rejected: image deleted unless kept or a set-aside read is listed
  decided --> waiting: a rejected row restored or a set-aside fill brought back
  waiting --> waiting: the same screenshot again: duplicate
  decided --> decided: the same screenshot again: duplicate
```

| From | To | Trigger | Code |
| --- | --- | --- | --- |
| (none) | claimed | a screenshot whose hash the run has not seen | `claimCapture` |
| claimed | no rows | the matcher dropped every fill and none was set aside | `ingestVrCapture` |
| claimed | set aside | the matcher dropped every fill and a guess drop is a listed set-aside read; the image is stored | `ingestVrCapture`, `storeCaptureImage` |
| set aside | waiting | a set-aside read of it is brought back | `bringBackSetAside` |
| set aside | no rows | no read of it is listed any more; the image goes at the next start-up sweep | `sweepOrphans` |
| no rows or set aside | claimed | the same screenshot again (re-read on its `captures` row) | `claimCapture` |
| claimed | waiting | at least one row written; the image is stored | `ingestVrCapture`, `storeCaptureImage` |
| waiting | decided | its last waiting row confirmed or rejected; the image is deleted unless it is kept, a set-aside read of it is listed or it is a marked sample | `dropVrImageIfDone` |
| decided | waiting | a rejected row of the capture restored, or a set-aside read of it brought back: the capture has a waiting row again; an image deleted at the decision stays gone, so the row then has no screenshot link | `restoreVrPending`, `bringBackSetAside` |
| waiting or decided | same | the same screenshot again: `duplicate`, nothing written | `claimCapture`, `hasAnyForCapture` |

- Code: `apps/server/src/domain/capture-claim.ts` (`claimCapture`), `apps/server/src/domain/vr/capture.ts` (`ingestVrCapture`), `apps/server/src/domain/vr/pending-support.ts` (`dropVrImageIfDone`), `apps/server/src/domain/vr/pending-set-aside.ts` (`bringBackSetAside`), `apps/server/src/domain/vr/pending-rejected.ts` (`restoreVrPending`), `apps/server/src/db/repos-vision.ts` (`sweepOrphans`), `apps/server/src/domain/capture-image.ts` (`storeCaptureImage`), `apps/server/src/db/repos-vr-pending.ts` (`hasAnyForCapture`, `hasPendingForCapture`)
- Tests: `apps/server/test/vr-capture.test.ts`, `apps/server/test/vr-pending.test.ts`, `apps/server/test/vr-set-aside.test.ts`, `apps/server/test/vr-capture-reads.test.ts`

## A day notice
`vr_day_notices` marks a once-a-day message a run has sent, keyed (`run_id`, `day`, `kind`); `put` of a key that is there is ignored, `has` reads it and `drop` removes it (a claim whose notice recorded nothing). The kinds (`VrDayNoticeKind`) are `vr-held` (the held-day message, also the one for deleted fills) and `vr-cycle` (the cycle message of the cycle that started on `day`). A cycle opened before migration `0048` has a `vr-cycle` row written by the migration, so that row does not say a message was sent. The buy instruction (`vr-buy`) has no notice: it re-sends each morning, as mean reversion's plan does. `vr_idempotency_keys` (`vrIdempotencyRepo`: `get` a run's key, `sweep` the keys stored before a cutoff, across runs) holds the keys of typed fills and cash movements (a key is case-sensitive: `idem_key` is `ascii_bin`, a collation the Drizzle schema does not carry, so a generated `MODIFY` of the column would drop it): route `fill` or `cash`, a 64-character hash of the body and the id the first request created.
- Code: `apps/server/src/db/schema-vr.ts` (`vrDayNotices`, `vrIdempotencyKeys`), `apps/server/src/db/repos-vr-notices.ts` (`getVrNoticeRepos`), `apps/server/src/domain/vr/repo-types.ts` (`VrDayNoticeKind`, `VrDayNoticeRepo`, `VrIdempotencyRepo`)
- Tests: `apps/server/test/db-vr.test.ts`
- Spec: `docs/superpowers/decisions/2026-12-12-vr-fixes.md` (ruling 9, R8)

## A fill's identity and what a screenshot showed
`vr_fills` and `vr_pending_fills` carry three nullable identity columns read from the screenshot (a broker row takes them from the broker's order): `order_type` (the order type, 주문구분; VARCHAR 32), `ordered_shares` (the order quantity, 주문수량, not the executed shares) and `order_time` (the order time, 주문시간, `HH:MM:SS`; CHAR 8). With the side, the date, the order price and the run's ticker they identify a screenshot fill on its day; a typed fill, a view without those columns and a row stored before migration `0049` have them null (Confirm checked stamps the identity and order price of a cleared `same` screenshot row on a booked fill that has none). Absent on an insert they are null; `writeDay` stores what the `NewVrFill` it is given carries (copying them from the row is the caller's job). `vr_capture_shown` (`vrCaptureShownRepo`: `insertMany`, `listForRun(runId, from?)`, ascending `filled_on` then id) records what each screenshot showed: its capture, run, day and side, and the entry it matched: a booked fill (`fill_id`) or a waiting, confirmed or rejected row (`pending_id`), and `updates` true when the screenshot's row is the same order read later with more executed (it updates that entry). `vrPendingRepo.insertCapture(rows, shown)` writes the waiting rows and the shown records in one transaction; a record with `pendingIndex` points at `rows[pendingIndex]` of the same insert, an index outside the rows throws and writes nothing. The intake reads its screenshot's records so as not to write one twice (`newShown`); the row list and the view read them to name the fill [an updating row](capture-rows.md#an-updating-row) updates.
- Code: `apps/server/src/db/schema-vr.ts` (`vrFills`, `vrPendingFills`, `vrCaptureShown`), `apps/server/src/db/repos-vr-shown.ts` (`getVrShownRepos`), `apps/server/src/db/repos-vr-pending.ts` (`insertCapture`), `apps/server/src/domain/vr/repo-types.ts` (`VrShownRow`, `NewVrShown`, `VrCaptureShown`, `VrCaptureShownRepo`)
- Tests: `apps/server/test/db-vr-identity.test.ts`, `apps/server/test/vr-fakes.test.ts`
- Spec: `docs/superpowers/decisions/2026-12-12-vr-fixes.md` (addendum A: rulings 13 and 14, R13 to R16)

## Enums of the VR tables
| Column or type | Values | Meaning |
| --- | --- | --- |
| `vr_runs.formula`, `vr_cycles.formula` | `basic`, `skill` | the next-V formula ([next V](method.md#next-v)) |
| `vr_fills.source` | `manual`, `capture`, `broker` | typed, a confirmed screenshot row, or a fill booked from a broker row (`vr_fills.broker_fill_id`, unique) |
| `vr_fills.side`, `vr_pending_fills.side` | `buy`, `sell` | a VARCHAR typed `'buy' \| 'sell'` |
| `vr_cash_moves.kind` | `open`, `deposit`, `withdraw`, `adjust` | [cash movements](books.md#cash-movements) |
| `vr_capture_shown.side` | `buy`, `sell` | the side of the row the screenshot showed |
| `vr_capture_shown.updates` | true, false | the screenshot's row is the same order read later with more executed ([a fill's identity](#a-fills-identity-and-what-a-screenshot-showed)) |
| `vr_pending_fills.status` | `pending`, `confirmed`, `rejected` | [a waiting screenshot row](#a-waiting-screenshot-row) |
| `vr_pending_fills.dup_kind` | `booked`, `waiting`, `rejected`, `twin`, `near-day`, `impossible`, or null | [what a mark cites](capture-marks.md#what-a-mark-cites) |
| `vr_cycles.v_kept` | true, false | the formula gave 0 or less and V was kept |
| `vr_day_notices.kind` | `vr-held`, `vr-cycle` | a VARCHAR typed `VrDayNoticeKind`: [a day notice](#a-day-notice) |
| `vr_idempotency_keys.route` | `fill`, `cash` | a VARCHAR typed `'fill' \| 'cash'` |
| `VrCaptureOutcome` | `duplicate`, or `{ waiting, dropped, possibleDuplicates, droppedFills?, setAside? }` | what an intake did |
| `VrExisting.kind` | `booked`, `waiting`, `rejected` | the matcher's entries, tried in that order |
| the morning outcome | `vr-buy`, `vr-cycle`, `vr-held`, `needs-close`, `deleted-fills`, none | [the morning step](#the-morning-step) |

- Code: `apps/server/src/db/schema-vr.ts` (`vrRuns`, `vrCycles`, `vrFills`, `vrCashMoves`, `vrPendingFills`), `packages/strategies/src/value-rebalancing.ts` (`VrFormula`, `VrCashKind`), `apps/server/src/domain/vr/capture.ts` (`VrCaptureOutcome`), `apps/server/src/domain/vr/capture-match.ts` (`VrExisting`)
- Tests: `apps/server/test/db-vr.test.ts`

## Removed or legacy
- `vr_day_notices` rows of kind `vr-split-held` stay stored; nothing writes or reads them.
