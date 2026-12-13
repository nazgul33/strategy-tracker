# Shared: The pending web pieces
Scope: the pieces the VR and IB Pending tabs are built on: the list read, the one-at-a-time actions, the keep question, the row buttons, the edit dialog, the Confirm all frame and the price and fill text.
Read with: [VR Pending tab](../strategies/vr/web-pending.md#the-pending-tab), [IB web pending](../strategies/ib/web-pending.md), [web-shell.md](web-shell.md).
Main code: `apps/web/src/components/pending/usePendingList.ts`, `apps/web/src/components/pending/usePendingActions.ts`, `apps/web/src/components/pending/useKeepAsk.ts`, `apps/web/src/components/pending/PendingRowActions.tsx`, `apps/web/src/components/pending/PendingRowDialog.tsx`, `apps/web/src/components/pending/ConfirmAllSummary.tsx`, `apps/web/src/components/pending/pendingText.ts`

Each strategy keeps its own test ids (a `testIdPrefix` of `vrPending` or `ibPending`), its own wording (catalog keys passed as props; no key is shared between the strategies) and its own requests. `useKeepAsk` (the keep question) is shared, see below.

## The list read
`usePendingList` reads the list once, then again when `refreshKey` changes or `read()` is called (a Retry, or an action's re-read). `reading` is true during every read after the first, whatever started it, and `reads` counts the ones that have ended, succeeded or failed (VR's Rejected list reads again on each); both panels disable every row button and "Confirm all" while it is true, because the rows on screen are stale until the read lands. A failed read keeps the old rows in `data` and sets `error`: the panels draw the error with Retry first, no rows, and the notes of the last action below it (a failed Confirm all's "may have been booked" line is the panel error under the list error).
- Code: `apps/web/src/components/pending/usePendingList.ts` (`usePendingList`)
- Tests: `apps/web/src/components/pending/usePendingList.test.tsx`, `apps/web/src/components/vr/VrPendingPanelStale.test.tsx`

## One action at a time
`usePendingActions` holds `busy` (a row id, `all` for Confirm all, `list` for the re-read that follows an edit), the row errors, the summary, the panel error and an `acting` ref. `exclusive(who, run)` drops a second call made before the first has ended, even one made before the next render (two clicks in one frame send one request). `clearNotes` drops the summary and the panel error and tells the page (`onAction`); `settle(message?)` is the re-read after an edit is saved or a dialog found its row decided elsewhere, with the reason as the panel error. The strategy's own hook (`useVrPendingActions`, `useIbPendingActions`) decides what a confirm, a reject and Confirm all send and say.
- Code: `apps/web/src/components/pending/usePendingActions.ts` (`usePendingActions`, `PendingBusy`), `apps/web/src/components/vr/useVrPendingActions.ts` (`useVrPendingActions`)
- Tests: `apps/web/src/components/pending/usePendingActions.test.tsx`, `apps/web/src/components/vr/VrPendingPanelStale.test.tsx`

## The keep question
`useKeepAsk(acting, decide)` is the state of the keep question, generic over a row with `hasImage`, `imageKept` and `edited` (`KeepAskRow`): `ask(row, action)` opens the question for a reject, or a confirm of an `edited` row, when the row has a stored screenshot that is not kept yet, and otherwise calls `decide(row, action)` at once; `choose(keep)` closes it and calls `decide(row, action, true | undefined)`; `closeAsk` drops it with nothing sent; `asking` is the ref of the open question, for the handlers of one batch of clicks. `ask` does nothing while `acting` (the panel's own guard of a running action) or a question is open, so a choice always meets an idle panel; the panels also ignore Edit and Confirm all while `asking.current` is set. Both Pending tabs draw `KeepImagePrompt` for it and pass the answer to their own requests (`keepImage: true` only when kept); Confirm all never asks.
- Code: `apps/web/src/components/pending/useKeepAsk.ts` (`useKeepAsk`, `KeepAsk`, `KeepAskRow`), `apps/web/src/components/forms/KeepImagePrompt.tsx` (`KeepImagePrompt`), `apps/web/src/components/vr/VrPendingPanel.tsx` (`VrPendingPanel`), `apps/web/src/components/ib/IbPendingRows.tsx` (`IbPendingRows`)
- Tests: `apps/web/src/components/vr/VrPendingKeep.test.tsx`, `apps/web/src/components/ib/IbPendingRowsKeep.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-13-shared-vision-review-design.md` (7)

## The row buttons
`PendingRowActions` draws Edit, Confirm and Reject, then the strategy's notes (`children`), the hint of a row dated after today and the row's refusal (`role="alert"`). Each button's `aria-label` names its row (`pendingRowAction`: "{action}: {fill}", Korean "{fill} {action}"; the fill is "Buy 3 @ $44.39 on 2026-12-08"). A row dated after today has Confirm disabled and described by its hint (`aria-describedby`, the hint's id is `{prefix}FutureHint-{id}`). Every button is disabled while any action or read runs. `canEdit` and `canConfirm` (default true) hide Edit and Confirm (VR hides both on a closed run; Reject stays).
- Code: `apps/web/src/components/pending/PendingRowActions.tsx` (`PendingRowActions`), `apps/web/src/components/vr/VrPendingRowTable.tsx` (`VrPendingRowTable`)
- Tests: `apps/web/src/components/pending/PendingRowActions.test.tsx`, `apps/web/src/components/vr/VrPendingPanel.test.tsx`

## The edit dialog
`PendingRowDialog` holds Side, Shares, Price, Fee and the date, the strategy's client checks (`check`) and its save (`save`); the strategy adds more fields through `extra` (IB's "Which order"). A second submit made before the first has ended is dropped. A 409 closes the dialog at once and hands the worded reason to `onStale(message)`, so the panel shows it and reads the list again; with `keepOpenOnSplit409` (VR sets it, IB does not) a split hold's 409 is a refusal and stays in the dialog. A failure that is not a refusal keeps the dialog open and closing it reads the list again. The error line has `role="alert"`.
- Code: `apps/web/src/components/pending/PendingRowDialog.tsx` (`PendingRowDialog`), `apps/web/src/components/vr/VrPendingDialog.tsx` (`VrPendingDialog`), `apps/web/src/components/ib/IbPendingRowDialog.tsx` (`IbPendingRowDialog`)
- Tests: `apps/web/src/components/pending/PendingRowDialog.test.tsx`, `apps/web/src/components/vr/VrPendingDialog.test.tsx`, `apps/web/src/components/vr/VrPendingPanelDialog.test.tsx`, `apps/web/src/components/ib/IbPendingRowDialog.test.tsx`

## The Confirm all frame and the price text
`ConfirmAllSummary` draws "Booked", the refused list (IB's; `refusedHead` and `refused` are optional, VR refuses the whole press and passes none) and the strategy's own lines as `children`, under the ids `{prefix}Summary`, `{prefix}Booked` and `{prefix}Refused`. `readPriceUsd` words a price read from a screenshot (two decimals, up to four when the third or fourth is not 0, so a reading is never shown rounded; "—" for a non-integer); `pendingFillText` words a fill ("Buy 3 @ $44.39 on 2026-12-08") with the strategy's own key.
- Code: `apps/web/src/components/pending/ConfirmAllSummary.tsx` (`ConfirmAllSummary`), `apps/web/src/components/pending/pendingText.ts` (`readPriceUsd`, `pendingFillText`)
- Tests: `apps/web/src/components/pending/ConfirmAllSummary.test.tsx`, `apps/web/src/components/pending/pendingText.test.ts`

## Removed or legacy
- `readPriceUsd` was in `vrText.ts`, which re-exported it until the VR panels imported it from `pendingText.ts`; `vrText.ts` no longer has it.
- The VR panel drew a list error in place of the whole tab (`VrPanelState`); it now draws it first, with the buttons and notes below.
