# Shared: The pending web pieces
Scope: the pieces the VR and IB Pending tabs are built on: the list read, the one-at-a-time actions, the keep question, the row links, the edit dialog and the price and fill text. Both tabs draw their rows with [the pending review](pending-review-web.md) and use these pieces around it.
Read with: [VR Pending tab](../strategies/vr/web-pending.md#the-pending-tab), [IB web pending](../strategies/ib/web-pending.md), [web-shell.md](web-shell.md).
Main code: `apps/web/src/components/pending/usePendingList.ts`, `apps/web/src/components/pending/usePendingActions.ts`, `apps/web/src/components/pending/useKeepAsk.ts`, `apps/web/src/components/pending/PendingRowActions.tsx`, `apps/web/src/components/pending/PendingRowDialog.tsx`, `apps/web/src/components/pending/pendingText.ts`

Each strategy keeps its own test ids (a `testIdPrefix` of `vrPending` or `ibPending`), its own wording (catalog keys passed as props; no key is shared between the strategies) and its own requests. `useKeepAsk` (the keep question) is shared, see below.

## The list read
`usePendingList` reads the list once, then again when `refreshKey` changes or `read()` is called (a Retry, or an action's re-read). `reading` is true during every read after the first, whatever started it, and `reads` counts the ones that have ended, succeeded or failed (VR's Rejected list reads again on each); both panels rest every box, row link and "Confirm checked" while it is true, because the rows on screen are stale until the read lands. A failed read keeps the old answer in `data` and sets `error`: both panels keep their view at rest under the error with Retry ([VR's Pending tab](../strategies/vr/web-pending.md#the-pending-tab), [IB's view](../strategies/ib/web-pending.md#the-view-a-group-per-day)).
- Code: `apps/web/src/components/pending/usePendingList.ts` (`usePendingList`)
- Tests: `apps/web/src/components/pending/usePendingList.test.tsx`, `apps/web/src/components/vr/VrPendingPanelStale.test.tsx`

## One action at a time
`usePendingActions` holds `busy` (a row id, or `list` for the re-read that follows an edit), the panel error and an `acting` ref (it also still holds row errors and a summary, which no caller uses since the tabs book through the view's press). `exclusive(who, run)` drops a second call made before the first has ended, even one made before the next render (two clicks in one frame send one request). `clearNotes` drops the summary and the panel error and tells the page (`onAction`); `settle(message?)` is the re-read after an edit is saved or a dialog found its row decided elsewhere, with the reason as the panel error. The strategy's own hook decides what its actions send and say: `useIbPendingActions` a reject; `useVrPendingActions` a reject, a restore and a bring back. Both word a failure in the panel and read the view again whatever was answered.
- Code: `apps/web/src/components/pending/usePendingActions.ts` (`usePendingActions`, `PendingBusy`), `apps/web/src/components/vr/useVrPendingActions.ts` (`useVrPendingActions`), `apps/web/src/components/ib/useIbPendingActions.ts` (`useIbPendingActions`)
- Tests: `apps/web/src/components/pending/usePendingActions.test.tsx`, `apps/web/src/components/vr/VrPendingPanelStale.test.tsx`

## The keep question
`useKeepAsk(acting, decide)` is the state of the keep question, generic over a row with `hasImage`, `imageKept` and `edited` (`KeepAskRow`): `ask(row, action)` opens the question for a reject, or a confirm of an `edited` row, when the row has a stored screenshot that is not kept yet, and otherwise calls `decide(row, action)` at once; `choose(keep)` closes it and calls `decide(row, action, true | undefined)`; `closeAsk` drops it with nothing sent; `asking` is the ref of the open question, for the handlers of one batch of clicks. `ask` does nothing while `acting` (the panel's own guard of a running action) or a question is open, so a choice always meets an idle panel; the panels also ignore Edit while `asking.current` is set. Both Pending tabs draw `KeepImagePrompt` for it and pass the answer to their own requests (`keepImage: true` only when kept). Both ask it for a reject only: their rows are booked by "Confirm checked", whose confirm step has the keep boxes.
- Code: `apps/web/src/components/pending/useKeepAsk.ts` (`useKeepAsk`, `KeepAsk`, `KeepAskRow`), `apps/web/src/components/forms/KeepImagePrompt.tsx` (`KeepImagePrompt`), `apps/web/src/components/vr/VrPendingPanel.tsx` (`VrPendingReview`), `apps/web/src/components/ib/IbPendingReview.tsx` (`IbPendingReview`)
- Tests: `apps/web/src/components/vr/VrPendingKeep.test.tsx`, `apps/web/src/components/ib/IbReview.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-13-shared-vision-review-design.md` (7)

## The row links
`PendingRowActions` draws Edit and Reject as the small links of a left row of the pending review (larger under 768 px, for a thumb); it has no Confirm: a row is booked by its tick and "Confirm checked". Each link's `aria-label` names its row (`pendingRowAction`: "{action}: {fill}", Korean "{fill} {action}"; the fill is "Buy 3 @ $44.39 on 2026-12-08"). `canEdit` (default true) hides Edit: VR's adapter hides it on a row of a closed run. The links carry no busy state, hint or error of their own: the view rests them through the disabled fieldset it puts around a row's own cells, and says itself why a row cannot be ticked. The ids are `{prefix}Edit-{id}` and `{prefix}Reject-{id}` (`vrPending`, `ibPending`).
- Code: `apps/web/src/components/pending/PendingRowActions.tsx` (`PendingRowActions`), `apps/web/src/components/vr/vrReviewAdapter.tsx` (`vrReviewAdapter`), `apps/web/src/components/ib/ibReviewAdapter.tsx` (`ibReviewAdapter`)
- Tests: `apps/web/src/components/pending/PendingRowActions.test.tsx`, `apps/web/src/components/vr/VrReview.test.tsx`, `apps/web/src/components/ib/IbReview.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D28, D31)

## The edit dialog
`PendingRowDialog` holds Side, Shares, Price, Fee and the date, the strategy's client checks (`check`) and its save (`save`); the strategy adds more fields through `extra` (IB's "Which order"). A second submit made before the first has ended is dropped. A 409 closes the dialog at once and hands the worded reason to `onStale(message)`, so the panel shows it and reads the list again; with `keepOpenOnSplit409` (VR sets it, IB does not) a split hold's 409 is a refusal and stays in the dialog. A failure that is not a refusal keeps the dialog open and closing it reads the list again. The error line has `role="alert"`.
- Code: `apps/web/src/components/pending/PendingRowDialog.tsx` (`PendingRowDialog`), `apps/web/src/components/vr/VrPendingDialog.tsx` (`VrPendingDialog`), `apps/web/src/components/ib/IbPendingRowDialog.tsx` (`IbPendingRowDialog`)
- Tests: `apps/web/src/components/pending/PendingRowDialog.test.tsx`, `apps/web/src/components/vr/VrPendingDialog.test.tsx`, `apps/web/src/components/vr/VrPendingPanelDialog.test.tsx`, `apps/web/src/components/ib/IbPendingRowDialog.test.tsx`

## The price and fill text
`readPriceUsd` words a price read from a screenshot (two decimals, up to four when the third or fourth is not 0, so a reading is never shown rounded; "—" for a non-integer); `pendingFillText` words a fill ("Buy 3 @ $44.39 on 2026-12-08") with the strategy's own key.
- Code: `apps/web/src/components/pending/pendingText.ts` (`readPriceUsd`, `pendingFillText`)
- Tests: `apps/web/src/components/pending/pendingText.test.ts`

## Removed or legacy
- `readPriceUsd` was in `vrText.ts`, which re-exported it until the VR panels imported it from `pendingText.ts`; `vrText.ts` no longer has it.
- The VR panel drew a list error in place of the whole tab (`VrPanelState`); it now draws it first, with the buttons and notes below.
- VR's rows had Edit, Confirm and Reject buttons in a table (`VrPendingRowTable`) and a Confirm all summary (`VrConfirmAllSummary`); the pending review replaced them.
- `PendingRowActions` drew Edit, Confirm and Reject as buttons, with the hint of a row dated after today (`{prefix}FutureHint-{id}`), the row's refusal (`{prefix}Error-{id}`) and the strategy's notes; Confirm (`canConfirm`, `onConfirm`, `busyRow`) went with the per-row confirm, and the button form (`links` false) with IB's row table.
- `ConfirmAllSummary` (the frame of a Confirm all summary: "Booked", the refused list, the strategy's lines) is gone with IB's "Confirm all", its last user; `ConfirmCheckedResult` says what a press did.
