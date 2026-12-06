# IB: Web pages
Scope: the Infinite Buying pages of the web app (the runs list, the run page with its banners, summary, Orders panel and tabs, the Corrections tab, the IB Pending page), closing or pausing a run, the words of a take-profit seen in a candle, the expected-split banner, and an index of every IB web component with the section that owns its rule. The Fills tab, the fill dialog's warnings, the cycle-end question and the Pending tab are in [web-entries.md](web-entries.md).
Read with: [web-entries.md](web-entries.md), [pending.md](pending.md), [settles.md](settles.md), [assumed.md](assumed.md), [api.md](api.md), [api-more.md](api-more.md).
Main code: `apps/web/src/pages/IbRuns.tsx`, `apps/web/src/pages/IbRun.tsx`, `apps/web/src/pages/IbPending.tsx`, `apps/web/src/components/ib/`, `apps/web/src/api.ib.ts`, `apps/web/src/i18n/en.json`

## The IB pages
`#/ib` is the runs list, `#/ib/<id>` a run's page (`#/ib/<id>?tab=pending` opens it on the Pending tab, any other `tab` on Fills) and `#/ib/pending` the IB Pending page. `#/ib/vision-review` is the shared Vision review page with IB's source ([vision-review.md](vision-review.md#the-page-ibvision-review)); `#/ib/sim` and `#/ib/sim/<id>` are the simulator's ([sim.md](sim.md#the-form-page)). The menu, the addresses, the catalogs and the dialogs are shared (`docs/agentic_dev/shared/web-shell.md`); the IB keys start with `ib.` and the error words with `ibErr.`. The IB routes are called through `ibApi` ([api.md](api.md), [api-more.md](api-more.md)) and the simulator's through `ibSimApi`; the expected-split banner's dismiss goes through `splitCalendarApi`, an upload through `POST /api/captures`, the Alerts tab through the run's notifications, and the simulator form's `ready` read and the sim popup's candle steps through `priceBarsApi`. Prices arrive as myriadth strings and amounts as cents.
- Code: `apps/web/src/routes.ts` (`sectionRoute`), `apps/web/src/App.tsx` (`pageFor`), `apps/web/src/api.ib.ts` (`createIbApi`, `ibApi`)
- Tests: `apps/web/src/routes.test.ts`, `apps/web/src/AppIb.test.tsx`, `apps/web/src/api.ib.test.ts`

## The runs list
`IbRunsPage` ("IB runs", `ib.runsTitle`) lists every IB run, whatever its status, in ascending id: the name (a link to `#/ib/<id>`) with the ticker under it; the status badge, with "Split check" (`ib.splitCheck`) while the run is held for a split (`holdReason`) and the two badges of [the counts](pending.md#the-counts) (`ib.pendingRunLine`, `ib.waitingRunLine`), each a link to `#/ib/<id>?tab=pending`; Cycle, Mode (`modeText`), T, Shares, Cash and Value. "No IB runs yet." (`ib.empty`) when there is none. "New IB run" (`ib.new`) opens `IbCreateForm` (Escape does not close it): Name, Ticker (upper-cased as typed) and the settings fields (`IbSettingsFields`). Its client checks, the first failure shown: a name over 128 characters (`ib.invalidName`), a ticker not of 1 to 10 letters and dots (`runInvalidTicker`), the settings (`parseIbSettingsText`), a cost that is not a percent with at most 3 decimals (`runInvalidCostPpm`). An empty name becomes the ticker. Once created it says `ib.created` with a link to the run; the run is in the list once the dialog closes, however it is closed.
- Code: `apps/web/src/pages/IbRuns.tsx` (`IbRunsPage`), `apps/web/src/components/ib/IbCreateForm.tsx` (`IbCreateForm`), `apps/web/src/components/ib/ibText.ts` (`IB_TICKER_RE`, `IB_MAX_NAME`, `modeText`, `parseIbSettingsText`)
- Tests: `apps/web/src/pages/IbRuns.test.tsx`, `apps/web/src/components/ib/IbCreateForm.test.tsx`

## The run page
`IbRunPage` has a header (name, ticker, status badge, trade cost and creation time) with the status buttons (`runActions`; no Resume while the run is held, `holdReason` set), "Upload screenshot" (any status; pinned to the run) and Settings (not for a closed run; [the settings modal](reverse.md#the-question-in-the-settings-modal)). A failed status change is worded by `ibErr.*` under the header. Below come, in this order: the split-hold banner (`IbHoldBanner`), [the expected-split banner](#the-expected-split-banner), the assumed-split banner (`IbSplitBanner`), the merge banner (`IbSplitMergeBanner`), the ratio-mismatch lines (`IbSplitMismatchLine`), "{n} days are waiting to be settled." (`ib.assumed.banner`) while `pendingCount` is above 0 and "{n} screenshot fills are waiting to be confirmed." (`ib.waiting.banner`) while `waitingCount` is, each with "Open Pending" (`ib.assumed.bannerOpen`; an open Pending tab stays as it is); then [the summary](#the-summary), [the Orders panel](#the-orders-panel) and the tabs. A banner's answer reads the run again and remounts the open tab, and the banner's buttons stay off until the run is read.
- Code: `apps/web/src/pages/IbRun.tsx` (`IbRunPage`, `openPending`, `splitAnswered`), `apps/web/src/viewmodels.ts` (`runActions`)
- Tests: `apps/web/src/pages/IbRun.test.tsx`, `apps/web/src/pages/IbRunActions.test.tsx`, `apps/web/src/components/ib/IbBannersBusy.test.tsx`

## Closing or pausing on a day whose orders went out
Close always asks first ("Close this run? No further buys.", `confirmClose`). Pause asks only when today is a day a typed fill would settle (the run detail's [`warnDays`](web-entries.md#the-fill-dialogs-warnings) holds today: orders were sent today and the day is not settled), and otherwise goes straight through. On such a day the question adds "Today's orders were sent. Unless you book today's fills, they are assumed from today's close." (`ib.closeAssumes`). The status is sent only after Confirm ([the status route](api.md#runs)).
- Code: `apps/web/src/pages/IbRun.tsx` (`pressStatus`, `ordersSentToday`)
- Tests: `apps/web/src/pages/IbRunCloseAssumes.test.tsx`

## The run page's tabs
Fills ([the Fills tab](web-entries.md#the-fills-tab-and-the-fill-dialog)), Pending ("Pending {n}", `ib.tabPendingCount`, while `pendingCount` plus `waitingCount` is above 0; [the Pending tab](web-entries.md#the-pending-tab-assumed-days-and-the-settles)), Corrections ([below](#the-corrections-tab)), Cycles ([the Cycles tab](cycle-view.md#the-cycles-tab)) and Alerts (the run's notifications, `docs/agentic_dev/shared/notices.md`). Pressing a tab remounts its panel, which reads again, and reads the run again; so do a resend and a fetched price. What the page does when the upload dialog closes: [the upload popup](../../shared/capture-and-bot.md#the-upload-popup).
- Code: `apps/web/src/pages/IbRun.tsx` (`TABS`, `selectTab`, `openCount`)
- Tests: `apps/web/src/pages/IbRunPending.test.tsx`, `apps/web/src/pages/IbRunUpload.test.tsx`

## The summary
`IbSummary` shows the cycle line (`ib.cycleLine`) and the stats: Mode, T, the star percent (not in reverse mode), the star price, then what the run holds now, the books' average price, shares and cash (an early sale and a fill dated the order day count at once, as Value, Fees, the runs list, the dashboard and `/status` count them: [the day itself](assumed.md#the-day-itself-early-take-profits)), surplus, pool, the budget (or the unit), fees, Value "at {close} on {date}" and the reference price with its source. Under them: the reverse line ([`IbReverseLine`](reverse.md#the-run-details-reverse-and-the-summary-line)); "These figures include assumed fills." (`ib.assumedIncluded`) while an unflagged assumed day has a filled row or an early take-profit is `assumed`; and, when any of shares, cash and average differs from the plan's, one line naming the position today's orders were computed from: "Today's orders were computed from the position before today's fills: {shares} shares, cash {cash}, average {avg}." (`ib.summary.planBasis`; none when they are equal).
- Code: `apps/web/src/components/ib/IbSummary.tsx` (`IbSummary`)
- Tests: `apps/web/src/components/ib/IbSummary.test.tsx`, `apps/web/src/components/ib/IbSummaryEarly.test.tsx`, `apps/web/src/components/ib/IbSummaryBasis.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-01-ib-candles-in-use-design.md` ("The day itself")

## The Orders panel
"Orders for {date}" (`ib.ordersFor`), then the provisional line (`ib.provisional`, [texts](telegram.md#the-provisional-line-and-the-replacement-lines)) while the plan is provisional, and the "not counted yet" line (`notCountedYetText`: `ib.assumed.notCountedYet`, or `ib.assumed.notCountedYetEarly` when that day's take-profit is assumed filled already, "..., except its take-profit, which is assumed filled."). A blocked plan says why (`blockedText`, `ib.blocked.*`) and, when `sent` is `differs`, "Orders were sent for this day before this changed. ..." (`ib.ordersSentBefore`). Otherwise come the order table (`IbOrderTable`, or `ib.noOrders`), "These differ from the orders last sent ..." (`ib.ordersDiffer`) when `sent` is `differs`, "These orders were not sent. ..." (`ib.ordersNotSent`) when `sent` is `none` and the plan is final ([the run detail's `sent`](settles.md#orders-sent-after-a-settle)), the warnings, the explanation (a blocked plan keeps its assumed-day steps), and the buttons "Resend to Telegram" (its note `ib.resendSent` or `ib.resendNoSend` with the entry id; ["Resend"](morning.md#resend)) and ["Try fetching the current price"](reference.md#try-fetching-the-current-price).

The order day's early take-profit (`earlyOnPlanDay`, the early entry dated the plan's day; [the day itself](assumed.md#the-day-itself-early-take-profits)) is marked under its own row (the row equal to `early.order` in side, type, kind, price and shares): "Price reached in the half hour from {time} ({session}); assumed filled." (`ib.early.assumed`) or "...; nothing is assumed, because it does not fit this run's fills." (`ib.early.misfit`); nothing for `booked`. When no row of the plan is that order, and on a blocked plan, the note stands in a line of its own after the table with the order named first: "Take profit {shares} @ {price}." (`ib.early.order`).
- Code: `apps/web/src/components/ib/IbOrdersPanel.tsx` (`IbOrdersPanel`), `apps/web/src/components/ib/ibSeenText.ts` (`earlyOnPlanDay`, `earlyNote`, `notCountedYetText`), `apps/web/src/components/ib/IbOrderTable.tsx` (`IbOrderNote`), `apps/web/src/components/ib/ibText.ts` (`blockedText`, `warningText`)
- Tests: `apps/web/src/components/ib/IbOrdersPanel.test.tsx`, `apps/web/src/components/ib/IbOrdersPanelSent.test.tsx`, `apps/web/src/components/ib/IbOrdersPanelEarly.test.tsx`

## Words of a price seen in a candle
`apps/web/src/components/ib/ibSeenText.ts` has the words of where a take-profit's price was seen: the half hour of a stored candle is its start as HH:MM New York time (`nyClock` in `apps/web/src/format.ts`), its session "pre-market", "regular session" or "after hours" (`ib.session.*`). An assumed day's row (the Pending tab, a day's detail) words a filled take-profit seen in a candle "filled (price reached in the half hour from {time}, {session})" (`ib.assumed.outcome.filledSeen`), with ", after the close" for the place after the close (`ib.assumed.outcome.filledAfterClose`); one seen only in the day's high or filled by the close keeps "filled {shares} @ {price}", and an uncertain one reads "uncertain (no stored price of the day reached it)". The explanation steps say the same: `ib.explain.assumed-fill-seen` and `ib.explain.assumed-fill-seen-after-close` (the step `assumed-fill` with `seen` `candle`) and `ib.explain.assumed-uncertain`. The wire types are `IbEarlyDto`, `IbSeenDto`, `IbSessionDto` and `IbDayPartDto`, in `apps/web/src/api.ib.assumed.types.ts`, re-exported by `apps/web/src/api.ib.types.ts` (a fill's `dayPart` in `apps/web/src/api.ib.entries.types.ts`). An older logged plan has no `early`, `place` or `seen`, and the words then are the plain ones.
- Code: `apps/web/src/components/ib/ibSeenText.ts` (`sessionText`, `seenParams`), `apps/web/src/format.ts` (`nyClock`), `apps/web/src/components/ib/ibAssumedText.ts` (`assumedOutcomeText`), `apps/web/src/components/ib/explainText.ts` (`explainSentence`)
- Tests: `apps/web/src/components/ib/ibSeenText.test.ts`, `apps/web/src/components/ib/ibAssumedTextSeen.test.ts`, `apps/web/src/components/ib/explainAssumedSeen.test.ts`
- Spec: `docs/superpowers/specs/2026-12-01-ib-candles-in-use-design.md` ("The day itself")

## The Corrections tab
`IbCorrectionsPanel` lists the corrections newest first: Date, Correction, Set to (`correctionSetText`, with `ib.corrRatioMismatch` under an answer whose ratio is not the recorded one: [ratio mismatch](splits.md#ratio-mismatch)), Note and "Take back" (`ib.corrTakeBack`) on the current answer to a split (`answersSplit`), which asks `ib.corrTakeBackConfirm` ([taking an answer back](splits.md#taking-an-answer-back)). "Corrections cannot be edited. ..." (`ib.corrAppendOnly`). Its buttons: "Cash adjustment" (`ib.corrCash`, only while `cashAdjustable`: [cash corrections](writes.md#cash-corrections)) and "Split" (`ib.corrSplit`), which opens `IbSplitDialog` ([the owner enters a split](splits.md#the-owner-enters-a-split)): while the plan is blocked by an expected split it opens filled in as the banner's "Enter the split" does (both fields can still be changed), else empty and dated today.
- Code: `apps/web/src/components/ib/IbCorrectionsPanel.tsx` (`IbCorrectionsPanel`, `expectedSplit`), `apps/web/src/components/ib/ibEntryText.ts` (`correctionKindText`, `correctionSetText`)
- Tests: `apps/web/src/components/ib/IbCorrectionsPanel.test.tsx`, `apps/web/src/components/ib/IbCorrectionsPanelExpected.test.tsx`

## The expected-split banner
An Infinite Buying run whose plan is `split-expected` shows a banner (`apps/web/src/components/ib/IbExpectedSplitBanner.tsx`, in `apps/web/src/pages/IbRun.tsx` next to the split-hold and assumed-split banners; only while `plan.blocked` is `split-expected`: [the plan while blocked](split-expected.md#the-plan-while-blocked)): "The split calendar lists {ratio} for {date} and the price provider has not reported it. No orders are sent until this is answered. They go out by themselves once the provider reports the split or you dismiss the entry, and within half an hour after you enter the split or fix shares and price (until one hour before the close)." (`ib.expected.text`) and the three ways out:
- "Enter the split" (`ib.expected.enter`): `IbSplitDialog` filled in with the calendar's day and ratio, the ratio left empty when the calendar's text could not be read;
- "Fix shares and price" (`ib.hold.fixShares`): `IbManualDialog` with the entry's day fixed;
- "The calendar is wrong: dismiss" (`ib.expected.dismiss`): `POST /api/split-calendar/:entryId/decision` with `dismiss`, through `useSplitDecision` (`docs/agentic_dev/shared/split-decisions.md`); a 409 says "This was decided already." (`settings.decisions.decided`). The route sends the orders of the runs that waited for the entry before it answers ([the third caller of the waiting orders' sender](split-expected.md#the-waiting-orders-sender)), so the page it reads again shows them as sent, and the orders message is on Telegram.

Each reads the run again, and the buttons stay off until it has; then the page shows the day's orders as not sent and "Resend" sends them ([nothing sends orders while blocked](split-expected.md#nothing-sends-orders-while-blocked)).
- Code: `apps/web/src/components/ib/IbExpectedSplitBanner.tsx` (`IbExpectedSplitBanner`), `apps/web/src/components/useSplitDecision.ts` (`useSplitDecision`), `apps/web/src/splitratio.ts` (`ratioWords`)
- Tests: `apps/web/src/components/ib/IbExpectedSplitBanner.test.tsx`, `apps/web/src/pages/IbRunExpectedSplit.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-01-split-calendar-design.md` ("The web")

## The IB Pending page
`#/ib/pending` (`IbPendingPage`) lists, from the runs list, every IB run with either of [the counts](pending.md#the-counts) above 0, closed ones included (a run closed on a day whose orders went out keeps that day assumed): its name and ticker, a link to `#/ib/<id>?tab=pending`, and the lines `ib.pendingRunLine` and `ib.waitingRunLine`. The days are settled and the rows confirmed on the run's Pending tab. "Nothing is waiting: ..." (`ib.pendingPage.empty`) when no run has either. Its "Upload screenshot" hands the screenshot in for the strategy `ib`; after an upload, or "Go to pending", the page reads the runs again.
- Code: `apps/web/src/pages/IbPending.tsx` (`IbPendingPage`)
- Tests: `apps/web/src/pages/IbPending.test.tsx`, `apps/web/src/pages/IbPendingUpload.test.tsx`

## Component index
Under `apps/web/src/components/ib/` unless a path is given; the rule column links the section that owns it.

| File | What it shows or does | Rule |
| --- | --- | --- |
| `apps/web/src/pages/IbRuns.tsx` | The runs list and the create dialog | [The runs list](#the-runs-list) |
| `apps/web/src/pages/IbRun.tsx` | The run page | [The run page](#the-run-page) |
| `apps/web/src/pages/IbPending.tsx` | The IB Pending page | [The IB Pending page](#the-ib-pending-page) |
| `apps/web/src/pages/IbSim.tsx`, `apps/web/src/pages/IbSimRun.tsx` | The simulator's form and result page | [sim.md](sim.md#the-form-page) |
| `IbCreateForm.tsx`, `IbSettingsFields.tsx` | The create form; the settings fields it shares with the simulator | [The runs list](#the-runs-list), [the fields](reverse.md#the-fields-on-the-web) |
| `IbSettingsModal.tsx`, `ibSettingsBody.ts`, `IbReverseChoice.tsx` | The settings dialog, its body and the flip question | [reverse.md](reverse.md#the-question-in-the-settings-modal) |
| `ReverseAboveField.tsx`, `ReverseOnPriceField.tsx`, `reverseText.ts` | The threshold field, the price-trigger box, the threshold text | [reverse.md](reverse.md#the-fields-on-the-web) |
| `IbReverseLine.tsx` | The threshold line and Take back under the summary | [reverse.md](reverse.md#the-run-details-reverse-and-the-summary-line) |
| `IbSummary.tsx` | The cycle line and the stats | [The summary](#the-summary) |
| `IbOrdersPanel.tsx`, `IbOrderTable.tsx` | The day's orders, notes and buttons; the order table | [The Orders panel](#the-orders-panel) |
| `IbExplain.tsx`, `explainText.ts` | The explanation steps, worded | [Words of a price seen in a candle](#words-of-a-price-seen-in-a-candle) |
| `ibSeenText.ts` | Where a take-profit's price was seen | [Words of a price seen in a candle](#words-of-a-price-seen-in-a-candle) |
| `ibText.ts`, `ibEntryText.ts` | Shared words: modes, blocks, kinds, remarks; fills and corrections | [The runs list](#the-runs-list), [The Corrections tab](#the-corrections-tab) |
| `IbFillsPanel.tsx`, `IbFillDialog.tsx`, `ibFillChecks.ts` | The Fills tab and the fill dialog | [The Fills tab](web-entries.md#the-fills-tab-and-the-fill-dialog) |
| `ibFillWarning.ts`, `useFillWrite.tsx`, `IbEarlyLossStep.tsx` | The fill dialog's warnings, writes and early-sale step | [The fill dialog's warnings](web-entries.md#the-fill-dialogs-warnings) |
| `useCycleEndAccept.tsx`, `IbCycleEndDialog.tsx`, `cycleEndText.ts` | The cycle-end warning and the worded write errors | [A write that can end a cycle](web-entries.md#a-write-that-can-end-a-cycle) |
| `IbPendingPanel.tsx`, `ibAssumedText.ts` | The Pending tab: assumed days and the settles | [The Pending tab](web-entries.md#the-pending-tab-assumed-days-and-the-settles) |
| `IbAssumedDialog.tsx`, `IbAssumedLine.tsx` | "Edit and book" and its lines | [settles.md](settles.md#edit-and-book), [a fill's place](assumed.md#how-each-path-sets-a-fills-place) |
| `IbAssumedDayTable.tsx` | An assumed day's orders with their outcomes (also a sim day) | [Words of a price seen in a candle](#words-of-a-price-seen-in-a-candle) |
| `IbSettleUndo.tsx` | The last settle and its Undo | [settles.md](settles.md#the-undo-on-the-web) |
| `IbPendingRows.tsx`, `ibPendingRowText.ts` | The waiting rows by day and what a confirm does | [The Pending tab says what a confirm does](web-entries.md#the-pending-tab-says-what-a-confirm-does) |
| `IbPendingRowTable.tsx`, `IbPendingRowDialog.tsx` | A day's waiting rows; the edit dialog | [A waiting row's cells](web-entries.md#a-waiting-rows-cells-and-its-edit-dialog) |
| `useIbPendingActions.ts`, `IbConfirmAllSummary.tsx` | Confirm, reject, "Confirm all" and its summary | [Confirm on the web](web-entries.md#confirm-reject-and-confirm-all-on-the-web) |
| `useKeepAsk.ts` | The keep question's state | [vision-review.md](vision-review.md#the-keep-question-on-the-pending-tab) |
| `IbCorrectionsPanel.tsx`, `IbCashDialog.tsx` | The Corrections tab; the cash adjustment | [The Corrections tab](#the-corrections-tab), [cash corrections](writes.md#cash-corrections) |
| `IbSplitDialog.tsx` | A split entered by hand, with the replace step | [splits.md](splits.md#replacing-an-earlier-answer) |
| `IbManualDialog.tsx` | "Fix shares and price", with the fraction's cash | [writes.md](writes.md#fix-shares-and-price-on-the-web-and-in-telegram) |
| `IbHoldBanner.tsx` | The split-hold banner and its three answers | [split-holds.md](split-holds.md#the-holds-view) |
| `IbExpectedSplitBanner.tsx` | The expected-split banner | [The expected-split banner](#the-expected-split-banner) |
| `IbSplitBanner.tsx` | The assumed splits and their answers | [split-holds.md](split-holds.md#the-books-block-and-ib-split-answer-first), [splits.md](splits.md#answering-a-split) |
| `IbSplitMergeBanner.tsx` | A pair of splits to decide | [splits.md](split-pairs.md#the-owner-decides-a-pair) |
| `IbSplitMismatchLine.tsx` | An answer whose ratio is not the recorded one | [splits.md](splits.md#ratio-mismatch) |
| `splitErrText.ts` | A refusal that names runs | [splits.md](splits.md#other-runs-on-the-ticker) |
| `IbRunCyclesPanel.tsx`, `IbRunDayDetail.tsx`, `ibCycleText.ts` | The Cycles tab and a day's detail | [cycle-view.md](cycle-view.md#the-cycles-tab) |
| `IbLogEntry.tsx`, `IbLogState.tsx`, `IbLogCheckResult.tsx` | A logged row: its state, orders, check button and result | [cycle-view.md](cycle-view.md#a-days-detail-on-the-web), [day-log.md](day-log.md#the-log-check) |
| `cycles/` (`IbCycleTable`, `IbCycleDayTable`, `cycleText`) | The cycle and day tables a run and a sim share | [cycle-view.md](cycle-view.md#the-shared-cycle-and-day-tables) |
| `sim/` (`IbSimCycleTable`, `IbSimDayDetail`, `IbSimPrepare`, `ibSimErrors`, `ibSimForm`, `ibSimText`) | The simulator's tables, popup, checks and words | [sim.md](sim.md#the-web-files) |
