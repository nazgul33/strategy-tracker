# Shared: The pending review's result and popup on the web
Scope: what the web says after a press of "Confirm checked" on the review view MR, VR and IB share: the result above the toolbar, and the popup of a press that did not write everything (when it opens, what it lists, a cancelled question, how it closes), with their test ids.
Read with: [pending-review-web.md](pending-review-web.md) (the view, the press per run, its refusals and IB asks), [pending-review.md](pending-review.md) (the press result the server answers), [web-shell.md](web-shell.md) (the shared dialog).
Main code: `apps/web/src/components/pending/ConfirmCheckedResult.tsx`, `apps/web/src/components/pending/ConfirmCheckedAlert.tsx`, `apps/web/src/components/pending/pendingResultText.ts`, `apps/web/src/components/pending/pendingPress.ts`

The spec (D numbers and decision 18 below) is `docs/superpowers/specs/2026-12-14-confirm-checked-design.md`. Every file named here by its bare name is in `apps/web/src/components/pending/`. The catalog keys named `alert.*` and `result.*` are under `pendingView.` ([the catalog keys](pending-review-web.md#catalog-keys)).

## The result
`ConfirmCheckedResult` (`role="status"`, above the toolbar until the next press) lists per run each day as "Done", "Refused", "Changed: read again" or "Not run", with the counts that are not 0 (booked, deleted, cleared, applied, "day settled"). A refused day adds the reason of the line it failed on, or, when no line is named, the day's own `error` code in `adapter.errorText`'s words. A run whose request failed shows its words instead of days. A second press of the same confirm step whose request fails keeps the run's days and adds the failure under them (`mergeAnswers`; `RunAnswer.failure`); the popup lists the run's days that are not done, then the failure. "Dismiss" (`confirmCheckedDismiss`, the key `dismiss`; off while a press runs) forgets the result (`clear` in `useConfirmChecked`), which also clears the run head's failure alert (`failureOf` reads the result); the line alerts of refused boxes stay. On a page with run heads each entry names its run. `dayText` builds a day's words; the popup says the same ones. A refused day's reason may have several lines (IB's blocked cycle end lists its days through `cycleEndBlockedLines`): the result and the popup keep the line breaks.
- Code: `apps/web/src/components/pending/ConfirmCheckedResult.tsx` (`ConfirmCheckedResult`), `apps/web/src/components/pending/pendingPress.ts` (`mergeAnswers`, `RunAnswer`), `apps/web/src/components/pending/useConfirmChecked.ts` (`useConfirmChecked`), `apps/web/src/components/pending/pendingResultText.ts` (`dayText`, `DAY_STATUS`), `apps/web/src/components/ib/cycleEndText.ts` (`cycleEndBlockedLines`)
- Tests: `apps/web/src/components/pending/PendingReview.test.tsx`, `apps/web/src/components/pending/PendingReviewResult.test.tsx`, `apps/web/src/components/pending/pendingPress.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D21, D29)

## A press that did not write everything opens a popup
When a press is over (after its last re-read and question: an IB ask is asked first, and a second press's days count), `pressAlert` reads the merged `results` through `unwritten`. A run whose request failed (a refusal of the run as a whole, or a failure with `maybeBooked`), or a day `refused`, `stale` or `not-run` (but for [a cancelled question](#a-question-the-owner-cancels-opens-no-popup)), opens `ConfirmCheckedAlert`; a press whose every day is done opens none. The result, the run head's alert and the line alerts stay as they are behind it.
- Code: `apps/web/src/components/pending/pendingPress.ts` (`unwritten`, `UnwrittenRun`), `apps/web/src/components/pending/pendingResultText.ts` (`pressAlert`), `apps/web/src/components/pending/PendingReview.tsx` (`alerted`, `answer`), `apps/web/src/components/pending/ConfirmCheckedAlert.tsx` (`ConfirmCheckedAlert`)
- Tests: `apps/web/src/components/pending/PendingReviewAlert.test.tsx`, `apps/web/src/components/pending/pendingPress.test.ts`, `apps/web/src/components/ib/IbReview.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (decision 18)

## What the popup lists
Per run, under the run's name on a page with run heads: each day that is not done in the result's words (`dayText`), with one line under it (`dayWhy`), then the failed request's words when there are any:
- a refused day: `alert.line` ("Failed on: {line}"), the line named as `pendingView.held` names it (`heldByName`), when that line's alert showed under it as the press ended; nothing for a day that names no line;
- a stale day: `alert.stale` ("The page was out of date and has been read again.");
- a day not run: `alert.notRun` ("An earlier day of this run stopped."). On the day of the run's question it says how the question ended instead: `alert.askFailed` with the failure's words when the adapter's question failed; `alert.stale` when the asking day read differently (after the re-read, so nothing was asked, or by the time the owner accepted, so nothing was sent); nothing when nothing says how it ended.

Days that were done are only counted (`alert.done`, `alert.doneOne`).
- Code: `apps/web/src/components/pending/pendingResultText.ts` (`dayWhy`, `failedOn`, `pressAlert`, `alertLineKey`), `apps/web/src/components/pending/ConfirmCheckedAlert.tsx` (`ConfirmCheckedAlert`), `apps/web/src/components/pending/pendingReviewText.ts` (`heldByName`)
- Tests: `apps/web/src/components/pending/PendingReviewAlert.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (decision 18)

## A question the owner cancels opens no popup
A question the owner cancels (an IB cycle end or early loss; a rebook later is accepted with no dialog) is his own choice. `PendingReview` hands `unwritten` [how each run's question ended](pending-review-web.md#an-ib-ask-is-answered-after-the-re-read); for a run whose end is `cancelled` it leaves out the asking day and every `not-run` day from that day on. With nothing else unwritten no popup opens; any other part (an earlier day of that run that is not done, another run) still opens it and is listed, without the cancelled days. The result still says "Not run" for them. A question that failed and an asking day that read differently are not cancels: they are listed.
- Code: `apps/web/src/components/pending/pendingPress.ts` (`unwritten`, `AskEnd`), `apps/web/src/components/pending/PendingReview.tsx` (`askEnds`)
- Tests: `apps/web/src/components/pending/PendingReviewAlert.test.tsx`, `apps/web/src/components/pending/pendingPress.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (decision 18)

## The popup shows the press as it ended
`PendingReview` keeps what `pressAlert` answered (a `PressAlert`: the runs, the count of done days, the named lines) until the owner's OK. A read that lands while the popup is open (the page's re-read of the run after `onPressed`, a changed `refreshKey`, a return to the window) changes nothing in it: a line it named stays named after its group reads differently and its own alert is gone. The popup is drawn at the root of the view, with or without groups. No page takes the view down for a re-read after a press, on a raised `refreshKey` or on a return to the window: a Pending panel shows its spinner only for its first read (and a changed run id), every later read keeps the answer on screen, and the run pages read the run again in place; a run that closes in the press keeps its tab.
- Code: `apps/web/src/components/pending/pendingResultText.ts` (`PressAlert`, `pressAlert`), `apps/web/src/components/pending/PendingReview.tsx` (`alerted`), `apps/web/src/components/hooks.tsx` (`useAsync`)
- Tests: `apps/web/src/components/pending/PendingReviewAlert.test.tsx`, `apps/web/src/components/vr/VrReview.test.tsx`, `apps/web/src/components/mr/PendingReviewPages.test.tsx`, `apps/web/src/components/ib/IbReviewRead.test.tsx`

## The popup as a dialog
It is `Modal` as [an alert](web-shell.md#dialogs): `role="alertdialog"`, named by its title (`alert.title`, "Not everything was written"), described by its list, with no close mark and no close on the backdrop. It has one button, "OK" (`alert.ok`), where focus starts; OK and Escape close it, and, when it closes, focus returns to "Confirm checked" (the footer's `confirmRef`); when that button is disabled or gone, to the result box (`tabIndex` -1). After Dismiss focus goes to "Confirm checked", else to the view's root. A long list scrolls inside the popup, so OK stays in view; the panel is the dialog's narrow one, which fits a phone.
- Code: `apps/web/src/components/pending/ConfirmCheckedAlert.tsx` (`ConfirmCheckedAlert`), `apps/web/src/components/pending/PendingReviewFooter.tsx` (`confirmRef`), `apps/web/src/components/Modal.tsx` (`Modal`)
- Tests: `apps/web/src/components/pending/PendingReviewAlert.test.tsx`, `apps/web/src/components/ModalAlert.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (decision 18)

## Test ids
- The result: `confirmCheckedResult`, `confirmCheckedDismiss`, `confirmCheckedDay-<runId>-<day>` (with `data-status`), `confirmCheckedRunError-<runId>`.
- The popup: `confirmCheckedAlert`, `confirmCheckedAlertRun-<runId>`, `confirmCheckedAlertRunName-`, `confirmCheckedAlertRunError-` (all `<runId>`), `confirmCheckedAlertDay-<runId>-<day>` (with `data-status`), `confirmCheckedAlertWhy-<runId>-<day>`, `confirmCheckedAlertDone`, `confirmCheckedAlertOk`.
- In tests, a click helper answers an open popup with OK before it clicks anything behind it, as the owner has to (`pressAlertOkOver`).
- Code: `apps/web/src/components/pending/ConfirmCheckedAlert.tsx` (`ConfirmCheckedAlert`), `apps/web/src/components/pending/ConfirmCheckedResult.tsx` (`ConfirmCheckedResult`), `apps/web/src/testing/dom.ts` (`pressAlertOkOver`)
