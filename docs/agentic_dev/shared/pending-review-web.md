# Shared: The pending review on the web
Scope: the web side of the review view MR, VR and IB share: its components, the ticks and the buttons that set them, what the middle column and the footer say, the confirm step, the press per run with its re-read, refusals, IB asks, result and popup, the test ids and the catalog keys.
Read with: [pending-review.md](pending-review.md) (the groups, lines and press the server builds), [pending-review-layout.md](pending-review-layout.md) (a group and a line in the wide and the narrow layout, the accessibility rules), [pending-web.md](pending-web.md) (the list read and the row dialogs), [web-shell.md](web-shell.md).
Main code: `apps/web/src/components/pending/PendingReview.tsx`, `apps/web/src/components/pending/pendingTicks.ts`, `apps/web/src/components/pending/pendingOutcome.ts`, `apps/web/src/components/pending/pendingPress.ts`, `apps/web/src/components/pending/reviewAdapter.ts`

The spec (D numbers below) is `docs/superpowers/specs/2026-12-14-confirm-checked-design.md`. Every file named here by its bare name is in `apps/web/src/components/pending/`. The page never pairs anything: it draws the groups as the view route answers them and sends ticks back.

## A page mounts one view over its runs
`PendingReview` takes `runs` (`{ runId, head?, groups }` each), `today`, one `adapter`, `reread`, `reading`, `onPressed` and `onBusyChange`. It draws, top to bottom: the result of the last press, the toolbar, per run its head and its groups, and the footer; with no group at all it says `pendingView.empty`. A run whose `head` is given, even as null, gets a head row: the title `pendingView.run.head` ("MR run #12 · SOXL"; `pendingView.run.name` when the adapter names no ticker), the page's `head` node (what it says of the run, such as what is held), and how many groups wait. A run with no `head` (a run's own tab) has no head row. When any run has a head, the footer, the confirm step and the result name each group's run. `reread` must resolve once the page holds the new answer and must not reject. `reading` (the page reads again), a running press and an open ask all make the view busy: every box and button is disabled. `onPressed` fires once per press, after its last re-read and question; `onBusyChange(true)` when a press begins and `(false)` when it is over (not for a read of the page's own), so the page rests its own buttons meanwhile: VR's lists and upload, IB's settles and Undo. `today` is passed through for the pages; no shared rule reads it.
- Code: `apps/web/src/components/pending/PendingReview.tsx` (`PendingReview`, `PendingReviewProps`, `PendingReviewRun`)
- Tests: `apps/web/src/components/pending/PendingReview.test.tsx`, `apps/web/src/components/pending/PendingReviewPress.test.tsx`, `apps/web/src/components/vr/VrReviewBusy.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D29)

## The read of a view
`usePendingView(load, deps, refreshKey)` reads once, again on a changed `refreshKey` and whenever `read()` is called; it answers `{ data, error, loading, reading, reads, read }`. It is `usePendingList` with any answer shape: the answer on screen stays while a later read runs or fails, `reading` is true during every read after the first, `reads` counts those that ended (VR's lists read again on each), and `error` is the value the last read threw, for the page to word.
- Code: `apps/web/src/components/pending/usePendingView.ts` (`usePendingView`), `apps/web/src/components/pending/usePendingList.ts` (`usePendingList`)
- Tests: `apps/web/src/components/pending/usePendingList.test.tsx`

## One adapter per page gives a strategy's cells, words and press
A `ReviewAdapter` holds no run: it reads `g.runId` from the group, and `press(runId, body)` is told the run, so one adapter serves every run of a page. It gives `strategy`, `testIdPrefix`, `ticker?(g)` (the ticker in group heads and run titles), `leftCells?` (the strategy's tags and MR's bucket picker under a left row, with the row's `pick` and `onPick`), `rowLinks` (Edit, Reject, Dismiss), `groupHead?` (`ReviewShots` lists a group's stored screenshots for it), `errorText(code, refused)` (the adapters use `codeText`: the strategy's catalog, then `pendingErr`, then the words every screen shares), `press`, `blocks?` (a reason that keeps "Confirm checked" disabled) and `askAccept?` (IB's answer to an ask). A click inside the adapter's cells or links never ticks the row's box. Shared code draws only two tags, `undated` and `assumed`; every other tag is the adapter's. An `undated` tag with `placed` says where the row was put (`pendingView.why.undated`); one without (the row stayed on its stored day) says `pendingView.why.undatedAlone`, as a row with no tag does.
- Code: `apps/web/src/components/pending/reviewAdapter.ts` (`ReviewAdapter`), `apps/web/src/components/pending/PendingReviewSide.tsx` (`isOwnClick`), `apps/web/src/components/pending/PendingReviewShots.tsx` (`ReviewShots`, `storedShots`), `apps/web/src/errortext.ts` (`codeText`)
- Tests: `apps/web/src/components/pending/PendingReviewLine.test.tsx`, `apps/web/src/errortext.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D30)

## A tick is a box of a group
A `TickId` is `<group key>#<side key>`; the "Nothing filled" box of an IB assumed day is `<group key>#N`. The side keys `L`, `C` and `R` (row, correction and fill ids) are unique over a page, so a tick id needs no run; `A<i>` and `N` are unique only because an IB view shows one run. `PendingReview` owns the set of ticked ids; the components report a click and never change it themselves.
- Code: `apps/web/src/components/pending/pendingTicks.ts` (`TickId`, `tickId`, `NOTHING_KEY`, `setBox`)
- Tests: `apps/web/src/components/pending/pendingTicks.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D13)

## The four categories
- "New": the left box of every `new` line; on an IB assumed day every order the close says filled, and "Nothing filled" on an unflagged day whose close says no order filled.
- "Updates" and "Differs": both boxes of every `update` or `differs` line. A line belongs to its category only when both of its boxes can be ticked by a button; otherwise neither box is, because the right box alone would delete a booked fill with nothing booked in its place.
- "Booked only": the right box of every `booked-only` line.

A box that is greyed or hand only ([pending-review.md](pending-review.md#greyed-and-hand-only-boxes)) belongs to no category and no count; a hand-only box is ticked by a click on it alone (a `booked-only` or `differs` line's right box with `from-screenshot` too: "Booked only", "Differs" and "Match screenshots" leave a fill a screenshot booked unticked, a hand tick deletes or replaces it; the reason under it is `pendingView.why.fromScreenshot`, "booked from a screenshot: tick it by hand to delete or replace it", and the Korean words say it with 기록). A toggle's count is the lines of its category ("Nothing filled" counts for one).
- Code: `apps/web/src/components/pending/pendingTicks.ts` (`Category`, `categoryBoxes`, `counts`)
- Tests: `apps/web/src/components/pending/pendingTicks.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D13)

## Toggles, Match screenshots and Clear
A toggle is on when every line of its category is ticked as it would tick it, off when none is, mixed otherwise; with a count of 0 it is disabled. Pressing an off or mixed toggle ticks its category, pressing an on toggle unticks it. "Match screenshots" turns all four on and leaves every other box as it is. "Clear" unticks every box, hand ticks included. The top buttons act on the whole view, a group's own buttons within that group. No button ticks "Nothing filled" in a day where an order is ticked: that would untick the order. The view opens with New and Updates on. The line under the toolbar says what the last button did (`pendingView.said.*`: the lines of the category now ticked of its count, or the boxes ticked after "Match screenshots"), with the group's name in front for a group's button; it opens with `pendingView.said.open`.
- Code: `apps/web/src/components/pending/pendingTicks.ts` (`toggleState`, `pressToggle`, `matchScreenshots`, `clearTicks`, `openingTicks`, `tickedLines`), `apps/web/src/components/pending/PendingReviewToolbar.tsx` (`PendingReviewToolbar`, `ReviewToggle`, `ReviewAction`)
- Tests: `apps/web/src/components/pending/pendingTicks.test.ts`, `apps/web/src/components/pending/PendingReview.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D14)

## Boxes that move together
- An MR correction line: ticking the left box ticks the right, unticking the right unticks the left.
- A right box with `notAlone` ticks only while its line's left box is ticked, and leaves with it.
- "Nothing filled" and the order boxes of its day exclude each other: ticking one side unticks the other.
- A greyed box never ticks.
- Code: `apps/web/src/components/pending/pendingTicks.ts` (`setBox`, `isAssumedKey`)
- Tests: `apps/web/src/components/pending/pendingTicks.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D14, D15)

## MR's bucket picks live beside the ticks
`PendingReview` keeps a map of `BucketPick` by tick id next to the ticks. A pick reaches the adapter's `leftCells` as `pick`, with `onPick` to set or clear it; the whole map goes to `adapter.blocks` and to `pressBodies`, which sends a pick as `bucketIdx` and `bucketIntent` on a left key that is booked on its own (a replace or an applied correction sends none). The adapter holds no pick.
- Code: `apps/web/src/components/pending/PendingReview.tsx` (`PendingReview`), `apps/web/src/components/pending/pendingTicks.ts` (`BucketPick`, `pressBodies`, `carryPicks`)
- Tests: `apps/web/src/components/pending/PendingReviewPress.test.tsx`, `apps/web/src/components/pending/pendingPress.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D15, D30)

## After a re-read the ticks are carried over
`PendingReview` compares the runs, group keys and versions it is given with those it last carried over to; a read that changes none of them changes no tick. Otherwise `carryOver` runs: a tick stays on a key still shown and not greyed, in a group whose version is unchanged or whose day the last press refused; a `notAlone` right tick stays only with its left; a group that is new or reads differently opens with New and Updates. `carryPicks` keeps a pick only in a group whose version is unchanged: a refused day that reads differently keeps its ticks and loses its picks. Refused days are kept by run and day (`<runId>:<day>`) from one press to the next: a refused day keeps its ticks through later reads too, such as the one after the owner mends the failing row.
- Code: `apps/web/src/components/pending/pendingTicks.ts` (`carryOver`, `carryPicks`), `apps/web/src/components/pending/PendingReview.tsx` (`signature`)
- Tests: `apps/web/src/components/pending/pendingTicks.test.ts`, `apps/web/src/components/pending/pendingPress.test.ts`, `apps/web/src/components/pending/PendingReview.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D14)

## The middle column says what the ticks do
`lineOutcome(line, l, r, ctx)` answers the outcome key (`pendingView.out.<key>`) and whether it warns in amber, by the line's kind and its two ticks, as the table of spec D16 gives it: MR words a replace "replaces it in place" and a correction "applies the change"; an `update` booked without its delete "books it twice" (amber); a row with a `mark` tag that is ticked (by hand when hand only, by "New" when the view explained the mark: `explained`) "may be a duplicate" (amber); an unticked IB assumed order "did not fill" once its day has a tick, else "stays assumed". `nothingOutcome` words the "Nothing filled" row. The column also shows the kind badge and a short note of what differs.
- Code: `apps/web/src/components/pending/pendingOutcome.ts` (`lineOutcome`, `nothingOutcome`, `OutcomeKey`), `apps/web/src/components/pending/pendingReviewText.ts` (`noteText`, `outcomeTone`)
- Tests: `apps/web/src/components/pending/pendingOutcome.test.ts`, `apps/web/src/components/pending/PendingReviewLine.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D16)

## The footer
It stays at the bottom of the view. Per group, one line, named as the group's head: "+2 fills, −1 fill, bought +3 sh, +$90.55 · 6 booked after", or "no change". The shares of an MR or VR group are worded by its side, "bought" or "sold", with the signed change in booked shares (books less deletes), so a sell day never reads as shares gained; the amount is booked worth less deleted worth. An IB day says the shares bought and sold by its bookings, "{n} assumed orders settled as not filled", "settled with nothing filled", or "stays assumed" with no tick. Then the totals `pendingView.foot.total` (`aria-live="polite"`) and "Confirm checked ({n})", n the ticked boxes: disabled at 0, while the view is busy, and while `adapter.blocks` answers a reason, which is shown beside it. Under them: how many `same` rows are cleared from waiting, how many unticked rows stay waiting, and in amber how many lines would book the same order twice. Many groups scroll inside the footer.
- Code: `apps/web/src/components/pending/PendingReviewFooter.tsx` (`PendingReviewFooter`), `apps/web/src/components/pending/pendingOutcome.ts` (`groupSummary`, `footerTotals`), `apps/web/src/components/pending/pendingReviewText.ts` (`groupName`, `signedCount`, `signedUsd`)
- Tests: `apps/web/src/components/pending/PendingReview.test.tsx`, `apps/web/src/components/pending/pendingOutcome.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D17)

## The confirm step
"Confirm checked" opens `ConfirmCheckedDialog`. Per group the press changes: "Books", "Deletes", "Replaces" (both boxes of a line, as "booked fill → row"), "Applies the change" (an MR correction with both boxes), "Settles as filled" and "Settled as not filled" (an IB assumed day: the ticked orders, and the rest once the day has a tick; every order with "Nothing filled"), "{n} already booked: they leave the list" for `same` rows, and in amber each `update` line that would book its order twice. A group with nothing of these is left out. Each ticked `L` row that is `edited`, has a stored image and is not kept gets a "Keep the screenshot for review" box; the kept ids go into the body's `keep`, and they start empty each time the step opens. "Back", the close mark and Escape return to the view; while the request runs, or the view is read again with the step open, nothing closes the step and neither button works.
- Code: `apps/web/src/components/pending/ConfirmCheckedDialog.tsx` (`ConfirmCheckedDialog`), `apps/web/src/components/pending/pendingOutcome.ts` (`stepLists`, `stepIsEmpty`)
- Tests: `apps/web/src/components/pending/ConfirmCheckedDialog.test.tsx`, `apps/web/src/components/pending/PendingReviewPress.test.tsx`, `apps/web/src/components/pending/pendingOutcome.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D23, D29)

## The press is one request per run
`pressBodies` builds one body per run in ascending run id: every group with a tick or a `same` line (an assumed day: only with a tick), its `take`, `delete`, `settle` and `keep`. `useConfirmChecked(adapter).press` sends them in that order and resolves with the answers; `results` holds each run's answer since the step was confirmed. A request that fails is that run's answer as words, and the next run is still pressed: a 4xx (the run refused as a whole, nothing written) in `adapter.errorText`'s words, any other failure as the app's error words plus `pendingView.maybeBooked`. A failed run's words also show on its run head (`role="alert"`). After the answers the step closes and the view is read again.
- Code: `apps/web/src/components/pending/useConfirmChecked.ts` (`useConfirmChecked`, `failureText`), `apps/web/src/components/pending/pendingTicks.ts` (`pressBodies`), `apps/web/src/components/pending/pendingPress.ts` (`RunAnswer`, `isFailure`)
- Tests: `apps/web/src/components/pending/PendingReview.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D19, D20, D21)

## What a refused or stale day leaves
`heldBy` reads the answers: each `refused` day is held by run and day (its ticks stay, see the carry-over), and each refused key is put on its box in the group that was pressed, a refused "Nothing filled" (key `N`) on that day's own box. `refusedShown` gives the group components the refusals by tick id, only for a group that still reads as it was pressed: once a group reads differently its old reason is gone. The failing line shows `adapter.errorText` under it (`role="alert"`); the day's other ticked lines say `pendingView.held` with the failing line's name, looked up in the day's groups. A `stale` day is simply read again: its group reads differently, so it opens with New and Updates.
- Code: `apps/web/src/components/pending/pendingPress.ts` (`heldBy`, `refusedShown`, `Held`, `RefusedLine`), `apps/web/src/components/pending/PendingReviewLine.tsx` (`ReviewRefusal`), `apps/web/src/components/pending/pendingReviewText.ts` (`heldByName`)
- Tests: `apps/web/src/components/pending/pendingPress.test.ts`, `apps/web/src/components/pending/PendingReview.test.tsx`, `apps/web/src/components/pending/PendingReviewPress.test.tsx`, `apps/web/src/components/pending/PendingReviewGroup.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D14, D26)

## An IB ask is answered after the re-read
When an answer carries an `ask`, the view is read again and the ticks carried over first; then `adapter.askAccept(ask)` is called. With an accept, that run is pressed again with `accept` on the body. The second press sends only what `groupsAfterAsk` allows: that run's groups of the asking day and of later days, each only while its version is the one the confirm step showed. A group that reads differently has opened again with New and Updates and waits for the owner's next press, and earlier days are never sent again. When the asking day itself reads differently, nothing is asked; when it does so, or is gone, by the time the owner has answered (another read landed while the question was open), nothing is sent. With null (the owner backs out, or the adapter's question fails) nothing is sent and the ticks stay. `accept.acceptCycleEnd` is the ask's token, a string. A second answer's days replace the same days of the first in the result (`mergeAnswers`); another ask in it is handled the same way.
- Code: `apps/web/src/components/pending/pendingPress.ts` (`groupsAfterAsk`, `asksOf`, `mergeAnswers`, `versionsOf`), `apps/web/src/components/pending/PendingReview.tsx` (`answer`, `land`)
- Tests: `apps/web/src/components/pending/PendingReviewPress.test.tsx`, `apps/web/src/components/pending/PendingReview.test.tsx`, `apps/web/src/components/pending/pendingPress.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D14, D21, anti-goals)

## The result
`ConfirmCheckedResult` (`role="status"`, above the toolbar until the next press) lists per run each day as "Done", "Refused", "Changed: read again" or "Not run", with the counts that are not 0 (booked, deleted, cleared, applied, "day settled"). A refused day adds the reason of the line it failed on, or, when no line is named, the day's own `error` code in `adapter.errorText`'s words. A run whose request failed shows its words instead of days. On a page with run heads each entry names its run.
- Code: `apps/web/src/components/pending/ConfirmCheckedResult.tsx` (`ConfirmCheckedResult`), `apps/web/src/components/pending/pendingResultText.ts` (`dayText`, `DAY_STATUS`)
- Tests: `apps/web/src/components/pending/PendingReview.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D21, D29)

## A press that did not write everything opens a popup
When a press is over (after its last re-read and question: an IB ask is asked first, and a second press's days count), `unwritten` reads `results`. A run whose request failed, or a day `refused`, `stale` or `not-run`, opens `ConfirmCheckedAlert`; a press whose every day is done opens none. It is `Modal` as [an alert](web-shell.md#dialogs): `role="alertdialog"`, named by its title (`pendingView.alert.title`), described by its list, with one button, "OK", where focus starts. OK and Escape close it, and focus goes to "Confirm checked". Per run (under the run's name on a page with run heads) it lists the failed request's words, or each day that is not done in the result's words (`dayText`) and, under them (`dayWhy`): the line a refused day failed on (`alert.line`, only while that line's alert shows), `alert.stale`, and for a day not run `alert.notRun`, or `alert.asked` on the day of a question that was not accepted. Days that were done are only counted (`alert.done`). The result and the line alerts stay behind it.
- Code: `apps/web/src/components/pending/ConfirmCheckedAlert.tsx` (`ConfirmCheckedAlert`), `apps/web/src/components/pending/pendingPress.ts` (`unwritten`, `UnwrittenRun`), `apps/web/src/components/pending/pendingResultText.ts` (`dayWhy`, `failedOn`), `apps/web/src/components/pending/PendingReview.tsx` (`alerted`)
- Tests: `apps/web/src/components/pending/PendingReviewAlert.test.tsx`, `apps/web/src/components/pending/pendingPress.test.ts`, `apps/web/src/components/ib/IbReview.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (decision 18)

## Test ids
`p` is the adapter's `testIdPrefix`, `gid` is `<runId>-<group key>`, `id` a tick id, `lineKey` the tick id of a line's left side (else its right).
- The view: `{p}` (the root), `{p}Empty`, `{p}Run-<runId>`, `{p}RunTitle-<runId>`, `{p}RunCount-<runId>`, `{p}RunError-<runId>`.
- The toolbar: `pendingReviewTools`, `pendingReviewToggle-<category>`, `pendingReviewMatch`, `pendingReviewClear`, `pendingReviewSaid`.
- A group: `{p}Group-{gid}`, `{p}GroupHead-`, `{p}GroupInfo-`, `{p}GroupCounts-`, `{p}GroupWhy-`, `{p}Band-`, `{p}Heads-`, `{p}Replaced-`, `{p}Unmatched-`, `{p}GroupMatch-`, `{p}GroupClear-` (all `{gid}`), `{p}GroupToggle-<category>-{gid}`.
- A line: `{p}Line-{lineKey}`, `{p}Kind-`, `{p}Note-`, `{p}Out-`, `{p}Strip-`, `{p}Error-`, `{p}Held-` (all `{lineKey}`; "Nothing filled" has them under its own tick id), `{p}Side-{id}`, `{p}Box-{id}`, `{p}Why-{id}`, `{p}Verb-{id}`.
- The footer: `{p}Foot`, `{p}FootGroup-{gid}`, `{p}FootTotal`, `{p}FootRest`, `{p}FootTwice`, `{p}Blocked`, `{p}Confirm`.
- The step: `confirmCheckedStep`, `confirmCheckedGroup-{gid}`, `confirmCheckedBooks-`, `confirmCheckedDeletes-`, `confirmCheckedReplaces-`, `confirmCheckedApplies-`, `confirmCheckedSettles-`, `confirmCheckedNotFilled-`, `confirmCheckedNothing-`, `confirmCheckedClears-`, `confirmCheckedTwice-` (all `{gid}`), `confirmCheckedKeep-{id}`, `confirmCheckedBack`, `confirmCheckedGo`.
- The result: `confirmCheckedResult`, `confirmCheckedDay-<runId>-<day>` (with `data-status`), `confirmCheckedRunError-<runId>`.
- The popup: `confirmCheckedAlert`, `confirmCheckedAlertRun-<runId>`, `confirmCheckedAlertRunName-`, `confirmCheckedAlertRunError-` (all `<runId>`), `confirmCheckedAlertDay-<runId>-<day>` (with `data-status`), `confirmCheckedAlertWhy-<runId>-<day>`, `confirmCheckedAlertDone`, `confirmCheckedAlertOk`.
- Code: `apps/web/src/components/pending/PendingReview.tsx` (`PendingReview`), `apps/web/src/testing/pendingReviewKit.ts` (`pendingReviewKit`), `apps/web/src/testing/pendingReviewPage.ts` (`pendingReviewPage`)

## Catalog keys
Every word of the view is under `pendingView.` in `apps/web/src/i18n/en.json` and `apps/web/src/i18n/ko.json`: the layout (`left`, `right`, `match`, `band.*`, `col.*`, `group.*`, `run.*`, `void.*`, `verb.*`), the kinds (`kind.*`), the outcomes (`out.*`), the buttons and their line (`tick`, `btn.*`, `said.*`, `confirm`), the reasons (`why.*`, `off.*`), the notes and sources (`note.*`, `source.*`, `type.*`, `shot`, `fill`, `fillOrder`), the labels (`aria.*`), the footer, step, result and popup (`foot.*`, `step.*`, `result.*`, `alert.*`, `held`, `maybeBooked`, `empty`) and IB's rows (`ib.*`). The press's own codes are `pendingErr.pending-view-changed`, `pendingErr.pending-day-held` and, for a run refused as a whole, `pendingErr.invalid-body` and `pendingErr.not-found` (the code `not found`); a strategy's codes keep its keys. An adapter's own words are under `pendingView.` too (`tag.edited`, `group.beforeCycle`). Korean keeps the words the rest of the app uses for "book" and "settle". `apps/web/src/catalog.test.ts` keeps the two catalogs equal and ordered.
- Code: `apps/web/src/components/pending/pendingReviewText.ts` (`kindKey`, `fillWords`, `sourceWord`, `runName`)
- Tests: `apps/web/src/catalog.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D35)

## Known limits
- A second press after an IB ask whose request fails replaces that run's earlier days in the result with the failure's words: [the followups file](../../superpowers/followups/2026-12-14-confirm-checked-followups.md).
- The result stays above the toolbar until the next press; it has no dismiss: [the followups file](../../superpowers/followups/2026-12-14-confirm-checked-followups.md).
