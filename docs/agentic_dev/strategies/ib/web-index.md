# IB: Web components
Scope: an index of every Infinite Buying web component under `apps/web/src/components/ib/`, with the section that owns its rule; the pages themselves are in [web.md](web.md).
Read with: [web.md](web.md), [web-entries.md](web-entries.md), [web-pending.md](web-pending.md), [sim-web.md](sim-web.md), [web-confirm.md](web-confirm.md), [reverse.md](reverse.md), [cycle-view.md](cycle-view.md).
Main code: `apps/web/src/components/ib/`, `apps/web/src/pages/IbRun.tsx`

## Component index
Under `apps/web/src/components/ib/` unless a path is given; the rule column links the section that owns it.

| File | What it shows or does | Rule |
| --- | --- | --- |
| `apps/web/src/pages/IbRuns.tsx` | The runs list and the create dialog | [The runs list](web.md#the-runs-list) |
| `apps/web/src/pages/IbRun.tsx`, `IbRunHeader.tsx`, `IbPendingBanners.tsx`, `IbStatusConfirmModal.tsx`, `IbClosedRecord.tsx` | The run page; its header, its two Pending banners and its close or pause question; the closed run's date line | [The run page](web.md#the-run-page), [closed](web.md#a-closed-run-on-the-page) |
| `apps/web/src/pages/IbPending.tsx` | The IB Pending page | [The IB Pending page](web.md#the-ib-pending-page) |
| `apps/web/src/pages/IbSim.tsx`, `apps/web/src/pages/IbSimRun.tsx` | The simulator's form and result page | [sim-web.md](sim-web.md#the-form-page) |
| `IbCreateForm.tsx`, `IbSettingsFields.tsx` | The create form; the settings fields it shares with the simulator | [The runs list](web.md#the-runs-list), [the fields](reverse-settings.md#the-fields-on-the-web) |
| `IbSettingsModal.tsx`, `ibSettingsBody.ts`, `IbReverseChoice.tsx` | The settings dialog, its body and the flip question | [reverse-settings.md](reverse-settings.md#the-question-in-the-settings-modal) |
| `ReverseAboveField.tsx`, `ReverseOnPriceField.tsx`, `reverseText.ts` | The threshold field, the price-trigger box, the threshold text | [reverse-settings.md](reverse-settings.md#the-fields-on-the-web) |
| `IbReverseLine.tsx` | The threshold line and Take back under the summary | [reverse.md](reverse.md#the-run-details-reverse-and-the-summary-line) |
| `IbSummary.tsx` | The cycle line and the stats | [The summary](web.md#the-summary) |
| `IbOrdersPanel.tsx`, `IbOrderTable.tsx` | The day's orders, notes and buttons; the order table | [The Orders panel](web-orders.md#the-orders-panel) |
| `IbDayCancelNote.tsx` | What the card says of a voided list and of the one that replaced it | [A voided day](web-orders.md#a-voided-day) |
| `IbExplain.tsx`, `explainText.ts` | The explanation steps, worded | [Words of a price seen in a candle](web.md#words-of-a-price-seen-in-a-candle) |
| `ibSeenText.ts` | Where a take-profit's price was seen | [Words of a price seen in a candle](web.md#words-of-a-price-seen-in-a-candle) |
| `ibText.ts`, `ibEntryText.ts` | Shared words: modes, blocks, kinds, remarks; fills and corrections | [The runs list](web.md#the-runs-list), [The Corrections tab](web.md#the-corrections-tab) |
| `IbFillsPanel.tsx`, `IbFillDialog.tsx`, `ibFillChecks.ts` | The Fills tab and the fill dialog | [The Fills tab](web-entries.md#the-fills-tab-and-the-fill-dialog) |
| `ibFillWarning.ts`, `useFillWrite.tsx`, `IbEarlyLossStep.tsx` | The fill dialog's warnings, writes and early-sale step | [The fill dialog's warnings](web-entries.md#the-fill-dialogs-warnings) |
| `useCycleEndAccept.tsx`, `IbCycleEndDialog.tsx`, `IbCycleEndFills.tsx`, `ibAlsoFills.ts`, `cycleEndText.ts` | The cycle-end warning, the day's other fills booked with it and the worded write errors | [A write that can end a cycle](web-entries.md#a-write-that-can-end-a-cycle) |
| `IbPendingPanel.tsx`, `ibAssumedText.ts` | The Pending tab: assumed days and the settles | [The Pending tab](web-pending.md#the-pending-tab-assumed-days-and-the-settles) |
| `IbAssumedDialog.tsx`, `IbAssumedLine.tsx`, `IbAssumedOrders.tsx` | "Edit and book", its lines and its orders with their marks | [settles.md](settles.md#edit-and-book), [the dialog's orders](web-pending.md#edit-and-book-lists-every-order-of-the-day), [a fill's place](settles.md#how-each-path-sets-a-fills-place) |
| `IbAssumedDayTable.tsx` | An assumed day's orders with their outcomes (also a sim day) | [Words of a price seen in a candle](web.md#words-of-a-price-seen-in-a-candle) |
| `IbSettleUndo.tsx` | The last settle and its Undo | [settles.md](settles.md#the-undo-on-the-web) |
| `IbPendingReview.tsx`, `ibReviewAdapter.tsx`, `ibReviewRow.ts` | The pending review of the tab: a group per day, IB's notes, links and group heads | [The view: a group per day](web-pending.md#the-view-a-group-per-day) |
| `ibPendingRowText.ts`, `IbPendingRowDialog.tsx`, `useIbPendingActions.ts` | A waiting row's label words; the edit dialog; reject | [A waiting row's notes, links and edit dialog](web-pending.md#a-waiting-rows-notes-links-and-edit-dialog) |
| `useIbAsk.tsx` | The asks of "Confirm checked": cycle end, early loss, the move of later fills | [The press, its words and its asks](web-pending.md#the-press-its-words-and-its-asks) |
| `useKeepAsk.ts` (in `apps/web/src/components/pending/`, shared with MR and VR) | The keep question's state | [vision-review.md](vision-review.md#the-keep-question-on-the-pending-tab) |
| `IbCorrectionsPanel.tsx`, `IbCashDialog.tsx` | The Corrections tab; the cash adjustment | [The Corrections tab](web.md#the-corrections-tab), [cash corrections](writes.md#cash-corrections) |
| `IbSplitDialog.tsx` | A split entered by hand, with the replace step | [split-owner.md](split-owner.md#replacing-an-earlier-answer) |
| `IbManualDialog.tsx` | "Fix shares and price" | [split-fix-shares.md](split-fix-shares.md#the-dialog-and-what-answers-a-split) |
| `ibManualFigures.ts` | The shares, average price and cash "Fix shares and price" fills in from a split ratio and the books before the split | [split-fix-shares.md](split-fix-shares.md#the-dialog-and-what-answers-a-split) |
| `useConfirmAction.ts` | The confirm step the split banners and the Corrections tab share: the open question, a busy flag until the run is read again, the worded error | [web-confirm.md](web-confirm.md#one-hook-for-the-confirm-step) |
| `IbHoldBanner.tsx` | The open-split banner and its answers | [the IB banner](../../shared/run-split-holds-web.md#the-ib-banner) |
| `IbJumpBanner.tsx` | A price jump nothing paused, and its two answers | [The web answers a jump](split-holds.md#the-web-answers-a-jump) |
| `IbExpectedSplitBanner.tsx` | The expected-split banner | [The expected-split banner](web.md#the-expected-split-banner) |
| `IbSplitBanner.tsx` | The assumed splits and their answers | [split-holds.md](split-holds.md#the-books-block-and-ib-split-answer-first), [splits.md](splits.md#answering-a-split) |
| `IbSplitMergeBanner.tsx` | A pair of splits to decide | [split-pairs.md](split-pairs.md#the-owner-decides-a-pair) |
| `IbSplitMismatchLine.tsx` | An answer whose ratio is not the recorded one | [splits.md](splits.md#ratio-mismatch) |
| `splitErrText.ts` | A refusal that names runs | [split-owner.md](split-owner.md#other-runs-on-the-ticker) |
| `IbRunCyclesPanel.tsx`, `IbRunDayDetail.tsx`, `ibCycleText.ts` | The Cycles tab and a day's detail | [cycle-view.md](cycle-view.md#the-cycles-tab) |
| `IbLogEntry.tsx`, `IbLogState.tsx`, `IbLogCheckResult.tsx` | A logged row: its state, orders, check button and result | [cycle-view.md](cycle-view.md#a-days-detail-on-the-web), [day-log.md](day-log.md#the-log-check) |
| `cycles/` (`IbCycleTable`, `IbCycleDayTable`, `cycleText`) | The cycle and day tables a run and a sim share | [cycle-view.md](cycle-view.md#the-shared-cycle-and-day-tables) |
| `sim/` (`IbSimCycleTable`, `IbSimDayDetail`, `IbSimPrepare`, `ibSimErrors`, `ibSimForm`, `ibSimText`) | The simulator's tables, popup, checks and words | [sim-web.md](sim-web.md#the-web-files) |

- Code: `apps/web/src/pages/IbRun.tsx` (`todayAssumed`), `apps/web/src/components/ib/IbSummary.tsx` (`IbSummary`), `apps/web/src/components/ib/IbOrdersPanel.tsx` (`IbOrdersPanel`), `apps/web/src/components/ib/IbPendingPanel.tsx` (`IbPendingPanel`), `apps/web/src/components/ib/IbAssumedDialog.tsx` (`IbAssumedDialog`), `apps/web/src/components/ib/IbFillDialog.tsx` (`IbFillDialog`), `apps/web/src/components/ib/IbRunCyclesPanel.tsx` (`IbRunCyclesPanel`), `apps/web/src/components/ib/IbSplitBanner.tsx` (`IbSplitBanner`), `apps/web/src/components/ib/sim/IbSimCycleTable.tsx` (`IbSimCycleTable`), `apps/web/src/components/ib/cycles/IbCycleTable.tsx` (`IbCycleTable`)
- Tests: `apps/web/src/components/ib/IbPendingPanel.test.tsx`, `apps/web/src/components/ib/IbFillDialog.test.tsx`, `apps/web/src/components/ib/IbAssumedDialog.test.tsx`, `apps/web/src/components/ib/sim/IbSimCycleTable.test.tsx`, `apps/web/src/components/ib/cycles/IbCycleTable.test.tsx`
