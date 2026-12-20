# Leftovers cleanup: every open item's disposition

Started 2026-12-19 from `main` at `0a470661`; revised 2026-12-20 under the owner's seven rules. Design: `docs/superpowers/specs/2026-12-19-leftovers-cleanup-design.md` (the rules, the owner's decisions, the calls L-a to L-m, the clusters and their three PRs). Source: two reads of every open item of the sixteen issues against the code at `0a470661` (under the 2026-12-17 policy, then under the seven rules), each checked by the controller.

## Legend

- **Drop**: moot (fixed, gone, or not true of the code); or only about test coverage, test names, smoke wording or design records (call L-a); or with no effect for the owner and neither dead nor copied code (performance at this scale, agent-doc wording that is not wrong). A note "C-b" cites that call of the 2026-12-17 cleanup, which L-a carries on.
- **Accept**: harmless and left as it is; **Accept P1 to P4**: covered by that principle of the 2026-12-17 cleanup (`docs/superpowers/specs/2026-12-17-ib-queue-cleanup-design.md`, Cluster 6), call L-f.
- **Manual**: the owner acts by hand on what the app shows (the note says what he sees and does).
- **Build (cluster)**: built in that cluster of the design. D: dead code; U: copied code; W: messages and information; X: small fixes; K: typed Telegram keys; Docs: the agent docs. PR 1 holds D1, D2, D5, U1, U2, U5, U6 and X5; PR 2 holds W1 to W10, X1 to X4, X6, X7, U3, U7, D3, Docs and the README draft; PR 3 holds K, D4, U4 and the full sweep of copied test helpers (U8, owner decision 4).
- **To #295**: Korean wording, for the owner's read. **README**: in the one README draft (PR 2).
- Items are numbered per issue in body order; "KL" is an issue's Known limits paragraph, counted as one item; `#301.c1` is an item from a comment on #301; `#107.5` to `#107.23` are the bullets of #107's comment of 2026-11-24.
- The first triage's verified notes stay in the third column; where the disposition changed, the last column says what is done now.

## Counts (187 items)

| Disposition | Items |
| --- | --- |
| Build | 63 |
| Drop | 94 |
| Accept | 21 |
| Manual | 6 |
| To #295 | 1 |
| README | 2 |

All sixteen issues close after the last of the three PRs has merged, each with one comment pointing here (call L-i).

## #301 IB queue cleanup leftovers

| Item | Summary | Still true? (pointer) | Disposition | Note/change |
| --- | --- | --- | --- | --- |
| 301.1 | `FillOrigin.store` has no setter | Still true: `apps/server/src/domain/ib/booking.ts` (`FillOrigin.store`). Only `apps/server/test/ib-pending-confirm.test.ts` ("a store that stores nothing") sets it | Build (D1) | Remove `FillOrigin.store`, its `if (origin.store !== undefined) throw e` branch and its one test, and the never-set `FillOrigin.judged`. The batch path's own `store` stays: its only caller is `addIbFillWithOthers`. |
| 301.2 | `bookIbFillLocked`'s `read` is never passed | Still true: the only caller is `addIbFill` (same file), and it does not pass `read` | Build (D1) | Remove the parameter and always call `beginWrite`; `bookIbFillsLocked`'s `given`, never passed either, goes too. |
| 301.3 | `ibPendingRepo.confirm` has no caller in `src` | Still true: `apps/server/src/db/repos-ib-pending.ts` (`confirm`). Seven test files and the fake seed rows with it | Build (D2) | No caller in `src` (rule 1): removed with its type and its fake; the tests seed confirmed rows through one helper over `writeDay`. |
| 301.4 | `confirm-checked.md` near its cap; Known limits lines have no link | Still true: `docs/agentic_dev/strategies/ib/confirm-checked.md` is 24,895 of 25,600 bytes; both Known limits lines lack the followups link | Build (Docs) | Both Known limits lines link `docs/superpowers/decisions/2026-12-17-ib-queue-cleanup.md` (that cleanup has no followups file). |
| 301.5 | The press's `ib-cycle-end-blocked` refusal gives no reason and no days | Still true: `apps/server/src/domain/ib/confirm-checked.ts` and `confirm-checked-assumed.ts` throw `DayRefused` with the code only. `ibPressErrorText` (`apps/web/src/components/ib/ibReviewAdapter.tsx`) shows `ibErr.ib-cycle-end-blocked`, which ends "Settle them first:" with nothing after it | Build (W1) | The refused key carries the error's days (`RefusedKey.days`); the press, the dialogs and the banners word them with one shared `cycleEndBlockedLines`, once per refused day. |
| 301.6 | Telegram says "for 1 shares" | Still true: two lines in `packages/telegram/src/i18n-ib-take-profit.ts` ("{shares} shares are assumed sold") and `packages/telegram/src/i18n-ib.ts` (`ib-orders-early-*`, "for {shares} shares") | Build (W2) | The nine English Telegram strings that write a share count followed by "shares" say "{n} sh", as `ib-order-line` does. The Korean (주) is unchanged. |
| 301.7 | The web merge banner says `…로` where Telegram says `자로` | Still true: `apps/web/src/i18n/ko.json` (`ib.splitMerge.text`, `ib.splitMerge.mergeConfirm`) | Build (W8) | The web's Korean merge banner says 자로, as Telegram does (rule 3); #295 keeps the owner's final read. |
| 301.8 | A test title says "sale-before-close" but asserts only the code | Still true (`apps/server/test/ib-pending-confirm-ends.test.ts`) | Drop | C-b |
| 301.9 | No pass-order test for a quarter sell and a take-profit with equal shares; one stale title | Still true | Drop | C-b. On the page, the row shows which order it books as, and Edit can change that order. |
| 301.10 | No test for a look-alike row with a different fee, or for an owner-edited assumed fill | Still true | Drop | C-b |
| 301.11 | The engine's source-scan regex is brittle; a MOC row whose side was edited keeps the `market` key | Still true: `apps/server/src/domain/ib/pending-view.ts` (`Placed.market` comes from the order price that was read) | Drop | The test half is C-b. `IB_MARKET_KINDS` is `reverse-sell` only, so a row edited to a buy has no market fill to pair with. |
| 301.12 | `editedRowBooked` misses a check | Still true (`scripts/e2e-ib-capture-total.ts`) | Drop | C-b |
| 301.13 | `e2e-ib-capture-keep` lost its checks; no test of a press that keeps the image and is refused | Still true | Drop | C-b |
| 301.14 | The one-step capture leg's ask matches on the kind only | Still true (smoke) | Drop | C-b |
| 301.15 | `demo-seed-capture` uses `.find(...)!` and `booked === 1` | Still true | Drop | C-b |
| 301.16 | The IBCP paragraph of `e2e-ib.md` says "confirmed by hand" | Still true: `docs/agentic_dev/testing/e2e-ib.md` | Build (Docs) | `docs/agentic_dev/testing/e2e-ib.md` says the row is booked by a press of that row alone, as `scripts/e2e-ib-capture.ts` does. |
| 301.17 | `IbPendingPanelResent`'s `it.each` repeats another case | Still true | Drop | C-b |
| 301.18 | The correction half of decision 5 is pinned only by reading the code | Still true | Drop | C-b |
| 301.19 | No test that `run-closed` wins over `cycle-closed`; a `.find(...)!`; a long ternary | Still true | Drop | C-b |
| 301.20 | Reads of waiting rows take no lock; other test and comment nits | Still true | Accept P3 | The test and comment parts are C-b. |
| 301.21 | "Open Pending" scrolls the tab to one line above the centre | Still true | Build (X3) | `openPending` scrolls with `block: 'start'` and a scroll margin for the sticky header. |
| 301.22 | Test names say "Review Focus N" | Still true (`apps/server/test/ib-day-market-closed.test.ts`, `apps/server/test/wire-ib-status-orders.test.ts`) | Drop | C-b |
| 301.23 | `earlyOf` builds `booked` on every call | Still true: `apps/server/src/domain/ib/day-log.ts` (`earlyOf`) | Drop | Negligible cost with one owner. |
| 301.24 | The Code line of `telegram-days.md` could list `sentToday` | `sentToday` is in `apps/server/src/pipeline/ib-day.ts` | Drop | Nice to have in the docs, not wrong. |
| 301.25 | No test for the branch where `tell` returns false | Still true | Drop | C-b |
| 301.26 | Only the add path is tested for `ib-negative-shares-uncounted`; an unneeded cast | Still true (`apps/server/src/domain/ib/entry.ts`, `apps/web/src/i18n/ibNegativeSharesUncounted.test.ts`) | Drop | C-b |
| 301.27 | An unused `_told` binding | Still true: `apps/server/src/wire/ib-after-split.ts` | Drop | It is the rest-spread idiom that strips `toldToCancel`. Naming only. |
| 301.28 | `MORNING` is declared in three `/status` test files | Still true | Build (U5) | `MORNING`, `seedIb` and their siblings move into one fixture, `apps/server/test/wire-ib-status-fixture.ts` (rule 2). |
| 301.29 | A default-date test could assert the exact date | Still true | Drop | C-b |
| 301.c1 | (comment) Two equal rows of one order with the same known order price, booked in two presses: the second is cleared without being booked | Still true: `apartOf` in `apps/server/src/domain/ib/pending-view.ts` keeps apart only pairs missing an order price. `ib_pending_fills` has no link to the fill it booked. Listed in the Known limits of `docs/agentic_dev/strategies/ib/confirm-checked.md` | Build (X4) | In `apartOf` a marked row stays apart from a fill booked from a screenshot: the twin shows as new, ticked by hand only, with its mark, and nothing is cleared without his tick (call L-j). |

## #297 Confirm checked leftovers

| Item | Summary | Still true? (pointer) | Disposition | Note/change |
| --- | --- | --- | --- | --- |
| 297.1 | An MR sell whose bucket only a buy in the same press creates takes two presses | Still true: Known limits of `docs/agentic_dev/strategies/mr/confirm-checked.md` (the picker is built from the read) | Manual | The write refuses `choose-bucket` when two buckets fit. Press again once the buy's day is booked. |
| 297.2 | `rebookLater` is offered only on a day whose whole write is one delete | Still true: `apps/server/src/domain/ib/confirm-checked.ts` (`rebookDelete`) | Manual | The press refuses `ib-fill-after-cycle-end`. Tick that delete alone, press, then do the rest. |
| 297.3 | An MR replace in place keeps the fill's bucket | Still true (`apps/server/src/domain/mr-replace.ts`) | Manual | Use "Move fills", or book the row alone and delete the old fill in a second press. |
| 297.4 | An MR waiting row stores no `date_read` | Still true: `apps/server/src/domain/mr-pending-view-items.ts` (the plan P1 comment) | Accept | An undated row is ticked by hand only; editing its date makes it dated. |
| 297.5 | Undoing an "Edit and book" settle cannot bring back the fills it deleted | Still true: `ibSettleRepo.undo`. `ib.undo.body` says only "The {n} fills it booked are deleted" | Build (W3) | When the settle's `how` is `manual` ("Edit and book", or the press's settle of an assumed day), the Undo confirm (`apps/web/src/components/ib/IbSettleUndo.tsx`) adds a conditional sentence: any fills this settle deleted do not come back with the Undo. No storing of deleted rows. |
| 297.6 | The kept VR route `confirmVrPending` deletes the replaced fill with no tick | Still true: `apps/server/src/domain/vr/pending.ts` (`confirmVrPending`, `confirmReplacing`). Only the client in `apps/web/src/api.vr.ts` and scripts call it; no screen and no Telegram path does | Build (D4) | No screen and no Telegram path calls the VR single confirm: its route, domain and repo code and the web client's two unused methods go, with the delete it made without a tick; three scripts book through the press. The read-only VR list goes too, and what read rows through it moves to the view or the repo (owner decision 5, call L-l). |
| 297.7 | A VR stored mark still cites a typed fill after that fill is edited or deleted by hand | Still true | Manual | The row stays ticked by hand only, with its mark. Tick it by hand, or edit the row (an edit works the mark out again). |
| 297.8 | A crossed MR correction cannot be applied from the view | Still true (hand only, reason `crossed`) | Build (W5) | A crossed MR correction gets its own hand-only reason: dismiss it and take the screenshot again (`apps/web/src/components/pending/pendingReviewText.ts`). |
| 297.9 | Replacing with a row that has no fee resets the fee to the automatic fee | Still true: the note `pendingView.note.feeToAuto` is shown | Accept | The note is visible; type the fee in Edit before ticking. |
| 297.10 | `undatedDayOf` reads only waiting rows | Still true: `apps/server/src/domain/pending-view.ts` (`undatedDayOf`) | Accept | The row is ticked by hand only either way; only the day it shows on moves. |
| 297.11 | Decision 14: a day booked as one total, or a partly booked order, stays hand only | Still true | Manual | Tick the marked row by hand. |
| 297.12 | A failed second press after an IB ask replaces the listed days with the error | Still true (Known limits of `docs/agentic_dev/shared/pending-review-web.md`) | Build (X1) | A failed second press keeps the first press's days and adds its failure under them (`mergeAnswers`). |
| 297.13 | The press result has no dismiss | Still true: `apps/web/src/components/pending/ConfirmCheckedResult.tsx` | Build (X1) | The press result gets a dismiss button (`clear()` in `useConfirmChecked`). |
| 297.14 | Focus falls to `<body>` when the button is disabled or gone | Still true | Build (X1) | Focus falls back to the result box when "Confirm checked" is disabled or gone. |
| 297.15 | VR: a failed first read hides the Rejected and Set aside lists; one run's failure fails the whole page | Still true: `apps/web/src/pages/VrPending.tsx` (`Promise.all` of the views) | Build (X2) | `Promise.allSettled` on the page: a failed run shows its error and Retry, the others draw; the run tab keeps its Rejected and Set aside lists when its view fails. |
| 297.16 | VR mark text drops the "(order price …)" part | Still true: `MarkTag` in `apps/server/src/domain/pending-view.ts` has no order price; `markText` in `apps/web/src/components/vr/vrReviewAdapter.tsx` passes `orderPrice: null` | Build (W4) | `MarkTag` gains an optional `orderPrice` (the cited fill's) and `markText` shows "(order price …)" again. |
| 297.17 | IB: the `expected` flag can miss a read after a failed reload | Still true: `apps/web/src/components/ib/IbPendingPanel.tsx` (`expected`) | Build (X3) | A refresh key like MR's replaces the `expected` flag. |
| 297.18 | IB: the tab also reads `GET /api/ib/runs/:id/pending` | Still true: `apps/web/src/components/ib/IbPendingReview.tsx` (`listPending`) | Build (U4) | The view's tags carry the matched order and the saved kind, so the tab drops its second request. The read-only IB list, its route and the web client's `listPending` go, and what read rows through them moves to the view or the repo (owner decision 5, call L-l). |
| 297.19 | No note says that booking a row matched to the day not counted yet settles that day before its close | Still true | Build (W6) | A day with rows and no stored close says on its head that booking a row settles the day now and its other orders count as not filled. |
| 297.20 | `ib-rebook-ends-next-cycle` shows "—" for its date | Fixed: `ibPressErrorText` reads `refused.endsOn`, and `rebookDelete` sets it | Drop | Fixed in #296; PR B corrected the docs. |
| 297.21 | MR and VR run heads do not say what the run holds | Still true (`head` in `apps/web/src/pages/VrPending.tsx`) | Build (U3) | The VR head shows the run's shares and pool from the summary the page already reads; the MR view adds holdings and `costPpm`, and its head shows them. |
| 297.22 | MR: the page reads `GET /api/runs` only for the cost | Still true: `apps/web/src/components/forms/MrPendingReview.tsx` (`api.listRuns`) | Build (U3) | `MrPendingReview` uses the view's `costPpm` and drops `GET /api/runs`; a run created after the page opened gets its automatic fee too. |
| 297.23 | MR: lost order type text, "Detected" day, missed-field note and per-row thumbnail; `bucket-changed` names no bucket | Still true (`pendingView.mr.err.bucket-changed`) | Accept | The edit dialog shows the image, and the view read again shows the buckets. |
| 297.24 | Widths are not pinned by a test; fields under 16 px zoom in on an iPhone | Still true: the viewport in `apps/web/index.html` has no `maximum-scale` | Accept (owner) | The owner, 2026-12-19: he rarely uses the web app on an iPhone, so the zoom on focus stays. The widths half is Drop (C-b). |
| 297.25 | The separators of a line are written in the components | Still true | Accept | They are the same in both languages. |
| 297.26 | `PendingReview` takes the view's `today` and nothing reads it | Still true: the `today` prop in `apps/web/src/components/pending/PendingReview.tsx` (293 lines) | Build (D3) | Remove `today` from `PendingReview` and `VrPendingReview`, and `Shown.today` in `apps/web/src/pages/VrPending.tsx`. |
| 297.27 | Three copies of `usd`, `MIN_DATE` and the checks | Still true | Build (U1) | `usd`, `MIN_DATE` and the side, shares, price and date checks move into `apps/server/src/domain/fill-fields.ts`; the fee stays in each parser (the rules differ); IB fills gain the price cap and the earliest date (call L-k). |
| 297.28 | The three press files copy their helpers | Still true | Build (U2) | `idOf`, the VR and MR `tickedOf`, `sideRank`, the image-drop loop and VR's `refuseAll` (MR's inline refusal calls it) move into `apps/server/src/domain/pending-press.ts`; IB's own `tickedOf(group)` stays. |
| 297.29 | Redundant reads (`mrPendingView`, `listIbPendingPlaced` read twice) | Still true | Build (U2) | `mrRunGroups` takes the page's read when given one; `ibViewGroups` hands back the placed rows it read. |
| 297.30 | A linked row whose link another row took stays `new` with no note | Still true: in `packages/core/src/pending-pairing.ts` only `crossed` says why | Build (W7) | `pairGroup` lists a linked row whose fill is on another line or not in the day; the view makes it hand only with that reason (call L-j). |
| 297.31 | The IB list's `settledByHand` is only listed | Fixed: removed from `apps/server/src/domain/ib/pending-list.ts` (cluster 2 of the cleanup) | Drop | Fixed. |
| 297.32 | Tests: `dayThen` and `checkedFills` repeat; the fake `writeDay`; no shared repo case | Still true | Build (D1) | `checkIbFillsLocked` (no caller) goes. `checkedFills` and `dayThen` stay apart: they differ in the fills' source, the operation shape and the empty-day answer, so joining them would change the booking path (rule 6). The fake `writeDay` and the shared repo case stay dropped (test coverage, call L-a). |
| 297.33 | `pressAlertOkOver` covers clicks only | Still true (`apps/web/src/testing/dom.ts`) | Drop | C-b |
| 297.34 | Files at their limits | Still true (293 and 296 lines; `docs/agentic_dev/shared/README.md` at 8,172 bytes) | Drop | The checker forces doc splits; code files are split with their next change. |

## #292 Shutdown waits with the current vision limit

| Item | Summary | Still true? | Disposition | Note/change |
| --- | --- | --- | --- | --- |
| #292.1 | The shutdown drain waits `min(current limit, 8 s)`, not the limit the running read started with | Still true: `drainReads` in `apps/server/src/wire/capture-inflight.ts` takes the `visionLimitMs` that `shutdown` in `apps/server/src/main.ts` reads | Build (U6) | `captureInflight.maxLimitMs(currentMs)` answers the longest limit; `drainReads` and `waitForReads` both use it under today's cap. `shutdown` and its text pins do not change. |

Close after the wave: yes

## #291 Morning wait does not cover several reads queued in one chat

| Item | Summary | Still true? | Disposition | Note/change |
| --- | --- | --- | --- | --- |
| #291.1 | `waitForReads` caps at one read's limit + 10 s, not the sum of one chat's queued reads | Still true: `capMs` in `apps/server/src/pipeline/vr-day-wait.ts` | Build (W9) | `vr-cycle-held-queued` ends like its siblings: "Run morning pipeline" in the web app continues today once nothing waits. |

Close after the wave: yes

## #266 Telegram catalog keys are not checked

| Item | Summary | Still true? | Disposition | Note/change |
| --- | --- | --- | --- | --- |
| #266.1 | `t(code: string, ...)` takes any string; a renamed or removed key fails only at run time | Still true: `t` in `packages/telegram/src/i18n.ts` sends an unknown code as itself, so the owner gets a raw key in a Telegram message | Build (K) | Typed catalog keys (`MsgKey`; `t(code: MsgKey, …)`; one runtime guard `isMsgKey` where a code arrives as data). One type check catches literal keys, template-built keys and maps to removed keys, including the issue's own `renderIbSkipped` example (rule 5). The dead `sell-capped` goes with it. Fallback: the source-scan test (call L-m). |

Close after the wave: yes (after cluster K)

## #258 Smoke: `checkPriceBars` failed intermittently

| Item | Summary | Still true? | Disposition | Note/change |
| --- | --- | --- | --- | --- |
| #258.1 | Find the failing assertion | Recurred twice (comment). Likely cause: `adjustedHoldSplit` in `apps/server/src/domain/hold-adjusted.ts` needs `recordedAtMs > hold.at`, and both are stored to the second | Drop | The cause is not shown (call L-g), and a rerun passes. The closing comment records the two candidates. |
| #258.2 | Reproduce under load and capture the log | as above | Drop | Same as #258.1 (call L-g). |
| #258.3 | Make the check deterministic | as above | Drop | Same as #258.1 (call L-g). |

Close after the wave: yes

## #257 G15 leftovers: the MR and VR split pause

| Item | Summary | Still true? | Disposition | Note/change |
| --- | --- | --- | --- | --- |
| #257.1 | Any open unpinned capture choice blocks a zero-share auto answer; MR checks open or stale orders only on the trading day before the split | Still true: `hasUnbookedFills` in `apps/server/src/domain/run-split-unbooked.ts` (`prevTradingDay`, `listOpen`; #278 already ignores a choice pinned to another run) | Manual | What he sees: a split question for a run with no shares. What he does: he answers it (Confirm with 0 shares). If a pre-split fill turns up after an auto answer, the booking is refused for the split: he takes the answer back on the run page (`takeBackSplit`), books the fill and answers again. |
| #257.2 | Sub-cent cash is rounded silently; the banner reloads once too often (the take-back part was fixed by #278) | Sub-cent fixed: `limitDecimals` on the cash field in `apps/web/src/components/SplitFiguresForm.tsx` stops a third decimal. The reload is still true (`run` in `apps/web/src/components/SplitHoldBanner.tsx`: `onChanged` then `reload`) | Build (U7) | `SplitHoldBanner` stops reloading after `onChanged()` remounts it (it still reloads on a 409). |
| #257.3 | `README.md` still says MR and VR books are not adjusted for a split; no section on the hold, question, banner or `splitHoldFrom` | Still true, now at `README.md` lines 822 to 823 and 1029 to 1030; no section | README | Goes into the one agent-drafted README update (C-d). |
| #257.4 | Korean texts of the G15 keys | #224 is closed. #295 already carries them ("From #224: ... the MR and VR split pause": `split-hold-question`, `confirm-err-split-held`, `splitErr.split-held`) | To #295 | Nothing new to add. |
| #257.KL | Known limits (C9, C10, a VR cycle's V, C5, the one-rung gap, the question repeating after a crash) | Recorded in `docs/superpowers/followups/2026-12-10-mr-vr-split-pause-followups.md` | Accept | P3 and P4 cover them. |

Close after the wave: yes (after the README draft)

## #255 G11c leftovers: the candle collector's guards

| Item | Summary | Still true? | Disposition | Note/change |
| --- | --- | --- | --- | --- |
| #255.1 | The release test counts 60 calendar days, while `60d` reaches about 84; a provider hole can release a hold that a fitting split explains | Still true: `left` in `collectBars` uses `rangeStart` (`apps/server/src/market/price-bars.ts`) | Accept P4 | Needs a provider hole and a recorded provider split that fits the hold's factor. The next overlapping answer holds the ticker again. |
| #255.2 | `docs/agentic_dev/shared/candles-collect.md` is near its cap | Moot: 20,107 of 25,600 bytes | Drop | The checker forces a split when a file goes over its cap. |
| #255.3 | The smoke's CNDC release needs `held_at` and `recorded_at` at least 1 s apart | Still true (same cause as #258) | Drop | Same as #258: the cause is not shown (call L-g). |
| #255.4 | The late-entry step reads `newestStart` again | Still true: `serveTicker` in `apps/server/src/pipeline/price-bars.ts` | Build (U6) | `serveTicker` reads `newestStart(ticker, '30m')` once for both steps. |
| #255.5 | `calendarFactors` is read for each marked ticker on every run | Still true: `apps/server/src/pipeline/price-bars-late.ts` | Drop | Negligible at this scale. |
| #255.6 | `compareTerms` is O(days x candles) | Still true: `apps/server/src/market/price-bar-terms.ts` | Drop | Perf only. |
| #255.7 | No collector-level `restartedOn` test or `providerSplits` wiring test | Test only | Drop (C-b) | |
| #255.8 | No failed-unmark test and no job-level in-time entry test | Test only | Drop (C-b) | |
| #255.9 | `apps/server/test/price-bars-hold.test.ts` de-duplicates with a Set | Still true (2 `new Set`) | Drop (C-b) | |
| #255.10 | Pin the literal back-off sequence | `apps/server/test/retry-deadlocks.test.ts` sets `random = 0.5` | Drop (C-b) | |
| #255.11 | `scripts/test-db-session.ts` sweep is untested; one undroppable `st_t_*` database aborts sessions | Test and dev-only tooling | Build (X5) | `startSession` logs a failed drop of a stale `st_t_*` database and goes on. |
| #255.KL | Known limits (189.4, 189.5, C7, ...) | Recorded in `docs/superpowers/followups/2026-12-10-collector-guards-followups.md` | Accept | P4. |

Close after the wave: yes

## #254 G11b leftovers: candle health and the split calendar refusal

| Item | Summary | Still true? | Disposition | Note/change |
| --- | --- | --- | --- | --- |
| #254.1 | A row with an over-long symbol and an unreadable ratio counts as bad | Still true: `parseSplitCalendar` in `packages/market-data/src/split-calendar.ts` | Accept | It only nudges the half-bad threshold. |
| #254.2 | A throwing `settings.getAll()` fails the whole calendar read | Still true: `readCalendar` in `apps/server/src/pipeline/split-calendar.ts` | Accept | Failing is safer than asking 180 days back, and the stale line tells him after two days. |
| #254.3 | A failed refusal-state write after "ended" was told | Rare: only when a settings write fails | Accept P3 | |
| #254.4 | `todayEt` import sits among the relative imports | Still true | Drop (C-b) | |
| #254.5 | A press in `lateAnswer` at start-up holds the bot's other updates | Short window at boot | Accept P3 | |
| #254.6 | An answer POST can wait behind a hung read past the 255 s idle timeout | Moot: every calendar request is cut at 15 s (`request` in `packages/market-data/src/provider.ts`, `AbortSignal.timeout`) | Drop | |
| #254.7 | The refusal question goes to every allowed chat; the other chats keep their buttons | Still true; a later press answers `kept` or `stale` correctly | Accept P2 | One owner. |
| #254.8 | The "applied at the next read" line can survive onto a newer question | Still true: no `key` on `SplitCalendarRefusal` in `apps/web/src/pages/Settings.tsx` | Build (X6) | `key={board.data.refusal.token}` on `SplitCalendarRefusal` in `apps/web/src/pages/Settings.tsx`. A newer question also clears the local "stale" line, which is right: the newer question is on screen. |
| #254.9 | `restartedOn === undefined` would render "null" | The server omits it (`restartedOn?: string` in `apps/web/src/api.splitcalendar.ts`) | Drop | Cannot happen. |
| #254.10 | `isBoard` accepts `{}` as a refusal | Still true | Drop | Defensive only; the server never sends it. |
| #254.11 | `useAsync` has no request-order guard | Fixed: `latest` ref in `useAsync` (`apps/web/src/components/hooks.tsx`) | Drop | |
| #254.12 | No Settings focus re-read test | Test only | Drop (C-b) | |
| #254.13 | `split-calendar-answer.test.ts` gaps | Test only | Drop (C-b) | |
| #254.14 | `SplitCalendarRefusal.test.tsx` does not count POSTs | Test only | Drop (C-b) | |
| #254.15 | The queue test leaves `tail` hung on failure | Test only | Drop (C-b) | |
| #254.16 | The answer hint is written three times in tests | Test only | Build (U5) | `apps/server/test/split-notice-hint.test.ts` imports the fixture's hints; the copy in `packages/telegram/test/splits.test.ts` stays (a package does not import `apps/`). |
| #254.17 | Smoke step 18 checks | Smoke only | Drop (C-b) | |
| #254.18 | Smoke step 17 checks | Smoke only | Build (D5) | The unused `_sent` parameter of `checkCandleHealth` goes. |
| #254.19 | The followups' marker bullet omits two markers | Design record | Drop | |

Close after the wave: yes

## #252 Split notice: a failed send is not retried

| Item | Summary | Still true? | Disposition | Note/change |
| --- | --- | --- | --- | --- |
| #252.1 | A `price-split` notice that fails to send is not retried | Still true: `makeSplitNotice` in `apps/server/src/wire/split-notice.ts` sends once through `broadcastNotice` | Accept P2 | What the owner still gets: (1) `broadcastNotice` (`apps/server/src/wire/broadcast.ts`) records the row before sending, so the notice is in the web's System notices and Alerts. (2) Each MR and VR run on the ticker is held, gets its own question (`askSplitHold`, marked only once a copy is recorded), a held line every morning, a run-page banner and a "held" mark on the dashboard. (3) An active IB run's next orders message explains the assumed split. (4) A paused IB run explains it when it resumes. Only the Telegram copy of the summary is lost. The issue's line "MR and VR have no split handling yet" is out of date. |

Close after the wave: yes

## #230 Agent docs leftovers

| Item | Summary | Still true? | Disposition | Note/change |
| --- | --- | --- | --- | --- |
| #230.1 | `ib/README.md` is near its cap | Moot: 6,539 of 8,192 bytes | Drop | The checker enforces the cap. |
| #230.2 | `ib/reverse.md` is near its cap | Moot: 17,003 of 25,600 bytes | Drop | |
| #230.3 | Three link labels name the old file | Fixed: no `[morning.md](reference.md` or `[splits.md](split-pairs.md` left | Drop | |
| #230.4 | The checker's description omits glob names and fenced blocks | Still true (`AGENTS.md`, `docs/agentic_dev/README.md`) | Build (Docs) | The glob and fenced-block behaviour go into "The checker" in `AGENTS.md`; `docs/agentic_dev/README.md` links it instead of repeating the list. |
| #230.5 | The bare-file-name rule is not enforced | Still true | Build (Docs) | Repo-root paths for the bare code names and links for the doc names in `docs/agentic_dev/shared/splits.md` and `docs/agentic_dev/strategies/ib/reference.md`. |
| #230.6 | The `ib/README.md` summary lost some precision | Still terse (line 13) | Build (Docs) | The nouns are named (an accepted write, an early take-profit day, a settle undone). |
| #230.7 | `mr/telegram.md` links one anchor twice | Fixed: no `capture.md#telegram-yes-and-no` left | Drop | |
| #230.8 | The `shared/splits.md` link lacks the restart exception | Still true (line 14) | Build (Docs) | The restart section of `docs/agentic_dev/shared/candles-store.md` is linked too. |
| #230.9 | `shared/prices-and-closes.md` "as well" wording | Wording only | Build (Docs) | Reworded so the first "counts as missing" stands alone. |
| #230.10 | `shared/settings.md` "always empty" password field | Wording only | Build (Docs) | "A password field the page never fills (the stored key is not sent back)." |
| #230.11 | `shared/candles-ui.md` repeats the save rule | Wording only | Build (Docs) | The save rule is linked to `docs/agentic_dev/shared/settings.md`, not repeated. |
| #230.12 | `shared/candles-store.md` `held_through` for a calendar-factor hold | Still imprecise (line 19) | Build (Docs) | The calendar-factor case (`calendarShown`) is added. |
| #230.13 | `ib/states.md` no-close row, missing diagram edge, no Code column | Detail only | Build (Docs) | The `no-close` row links the held-run case of `docs/agentic_dev/strategies/ib/morning.md`; the mode diagram gains `held --> ce`. A Code column stays dropped. |
| #230.14 | The reference-price summary omits the replacement at any hour | Still true (`ib/README.md` line 17) | Build (Docs) | "or by the button at any hour" is added in both files. |
| #230.15 | Short "Read with" lines | Moot: `ib/morning.md` and `ib/splits.md` list six each | Drop | |
| #230.16 | Run the duplicate-sentence scan again | Tooling | Build (Docs) | The repeated marks rule stays in one capture doc and is linked from the other; the scan is rerun once. |
| #230.17 | `scripts/agentic-docs-coverage.ts` keep or delete | Still there with its test | Build (D5) | `scripts/agentic-docs-coverage.ts` and its test go, with their mentions. |
| #230.18 | About 125 `/tmp/agentic-docs-*` folders | Moot: none left in `/tmp` | Drop | |

Close after the wave: yes

## #197 Split calendar: small code leftovers and test gaps

| Item | Summary | Still true? | Disposition | Note/change |
| --- | --- | --- | --- | --- |
| #197.1 | `tickers.hold` is a hand-written statement | Still true: `db.execute` in `apps/server/src/db/repos-price-bars.ts` | Drop (C-b) | The DB suite runs it, and so does production. |
| #197.2 | Run lists read twice per advance notice; `calendar-no-run` overlaps `split-recorded-none` | Overlap moot (`calendar-no-run` is gone); the double read is perf (`apps/server/src/wire/split-calendar-notice.ts`) | Drop | |
| #197.3 | `checkLog` validates only the shape of the logged expected split | Still true: `apps/server/src/domain/ib/log-check.ts` | Drop | An aid; the row is the app's own write. |
| #197.4 | After a failed re-read, Settings keeps the old board under the error | Still true: `apps/web/src/pages/Settings.tsx` | Build (X6) | While the board's last read failed, only the error shows; the next focus or press reads it again. |
| #197.5 | No `loadSplitBoard` test on real repositories | Test only | Drop (C-b) | |
| #197.6 | The smoke does not drive several cases | Smoke only | Drop (C-b) | |
| #197.7 | `bars-behind` has no smoke line | Smoke only | Drop (C-b) | |
| #197.8 | The 07:00 one-retry guard is not tested through the job | Test only | Drop (C-b) | |
| #197.9 | `hold` was not run on `mariadb:11.4` | Production has run on it since | Drop (C-c) | A failure would show as `[price-bars] collect failed` and in candle health. |
| #197.10 | The plan's task bodies are as first written | Design record | Drop | |

Close after the wave: yes

## #192 Candle collector: test and smoke gaps

| Item | Summary | Still true? | Disposition | Note/change |
| --- | --- | --- | --- | --- |
| #192.1 | The smoke does not provoke a restart mid-run, a failed daily request and similar cases | Smoke only | Drop (C-b) | |
| #192.2 | The fake provider is a model; file sizes | Layout moot (`scripts/e2e.ts` is 136 lines) | Drop (C-b) | |
| #192.3 | Tests leave timers behind | Test only | Drop (C-b) | |
| #192.4 | The fake candle store keeps `endAt` | Moot: no `endAt` in `apps/server/test/price-bar-fakes.ts` | Drop | |
| #192.5 | A test name says more than the test checks | Naming | Drop (C-b) | |
| #192.6 | The Korean notice test pins only the ticker | Test only | Drop (C-b) | |
| #192.7 | The table test does not pin the time zone | Test only | Drop (C-b) | |
| #192.8 | The plans' task bodies are as first written | Design record | Drop | |

Close after the wave: yes

## #148 Small leftovers from #144

| Item | Summary | Still true? | Disposition | Note/change |
| --- | --- | --- | --- | --- |
| #148.1 | No index on `capture_choices.created_at` | Fixed: `capture_choices_chat_created_idx` in `apps/server/src/db/schema.ts` (#284) | Drop | |
| #148.2 | Settings read twice per capture | Fixed: one `load()` through `live.vision()` in `apps/server/src/wire/live-settings.ts` (#289) | Drop | |
| #148.3 | The time-limit range is mirrored as literals | Partly fixed: the bounds live in `packages/core/src/vision-timeout.ts`; the en/ko text still says "5 to 240" | Build (U7) | The hint and the error take `{min}` and `{max}` from `packages/core/src/vision-timeout.ts`. |
| #148.4 | Settings re-reads without waiting; Save before load does nothing | The second half is moot: the form renders only after load (`Spinner`); the first half is harmless | Build (X6) | Save and key removal await the re-read before the button frees. |
| #148.5 | `extractWithin` accepts any `timeoutMs` | Only test callers pass a raw value | Drop | |
| #148.6 | The catalog key `settingsErr.invalid visionTimeoutSec` contains a space | Naming | Drop (C-b) | |
| #148.7 | The unreachable `notFound` branch in `useHashRoute` | Comment only | Build (D3) | `useHashRoute` parses the hash once; the unreachable branch goes. |
| #148.8 | The `db-vr-pending` race test uses a 200 ms wait | Fixed in #278 | Drop | |
| #148.9 | `App.test.tsx` real 20 ms wait | Test only | Drop (C-b) | |
| #148.10 | `capture-route.test.ts` real timers | Test only | Drop (C-b) | |
| #148.11 | `VrPendingUpload.test.tsx` repeats the setup | Test only | Build (U7) | The two VR Pending tests share one set-up under `apps/web/src/testing/`. |
| #148.12 | The README says Telegram and the web word a failure the same way; the time-out lines differ after the dash | Still true: `README.md` around line 593 vs `capture-vision-timeout` and `upload.visionTimeout` | README | |
| #148.13 | An album of image files gets one "send it as a photo" line per file | Still true | Build (X7) | One "send it as a photo" line per album (a bounded set of `media_group_id`s); a restart may repeat it once. |
| #148.14 | Several timed-out photos give identical lines; replies are not threaded | Still true: `reply` in `apps/server/src/wire/capture.ts` has no message id | Build (W10) | Each read's replies, the failure notice included, are threaded to its photo; with no message id the sends stay as today. |
| #148.15 | A time-out is recorded as a System notice | Still true | Accept | Consistent with the other read failures. |

Close after the wave: yes (after the README draft)

## #136 Small leftovers from #130

| Item | Summary | Still true? | Disposition | Note/change |
| --- | --- | --- | --- | --- |
| #136.1 | The dashboard smoke has no ticker with two closes and no paused MR run | Partly done by Z1; the rest is still true | Drop (C-b) | |
| #136.2 | `pool-edit.test.ts` copies the lock helpers | Test only | Build (U5) | `deferred` and `tick` live in one test helper. |
| #136.3 | The fakes' `saveStateWithPool` is not atomic | Test fake (`apps/server/test/http-fakes.ts`) | Drop (C-b) | |
| #136.4 | `http-runs.test.ts` dashboard value with cash only | Test only | Drop (C-b) | |
| #136.5 | `day-close-catchup.test.ts` has no mixed-case case | Test only | Drop (C-b) | |
| #136.6 | `http-dashboard.test.ts` "same body" check is weak | Test only | Drop (C-b) | |

Close after the wave: yes

## #107 Small leftovers from #74/#96, plus #109/#112 (comment)

| Item | Summary | Still true? | Disposition | Note/change |
| --- | --- | --- | --- | --- |
| #107.1 | The `bucket-not-held` test uses a mocked throw; the copy is unreachable | Still true: `confirm-err-bucket-not-held` mapped in `apps/server/src/wire/capture-confirm.ts` | Build (D5) | The confirm codes the no-overrides path cannot raise lose their mappings and `confirm-err-*` entries, after a grep confirms each; a code that still arrives reads `confirm-err-unknown` with the code. |
| #107.2 | `wire-capture-confirm.test.ts` mutates the fake row | Test only | Drop (C-b) | |
| #107.3 | An old spec's "Kept when" table | Historical spec | Drop | Design record as written. |
| #107.4 | An old spec lists `sell-attributed-why-market` | Historical spec | Drop | |
| #107.5 | A 200 `{"message":"ok"}` reads as a refused request | Still true: `pickStatedError` in `packages/ingest/src/chat-call.ts` | Accept | The original error line shows it. |
| #107.6 | Only four places count as a stated error | Still true | Accept | Others read "not OpenAI-compatible", with the original error shown. |
| #107.7 | The setup advice is attached to 429 and 5xx too | Still true | Accept | The owner's decision; the status is shown. |
| #107.8 | The trailing-punctuation strip is obsolete | Still in `normalizeErrorText` | Build (D3) | `stripTrailingPunctuation` goes; the service's text keeps its punctuation, and the README draft drops its masking sentence. |
| #107.9 | A thrown `undefined` reads as "undefined" | Theoretical | Drop | |
| #107.10 | The 200-code-point cap copies an array | Perf | Drop | |
| #107.11 | A long placeholder key masks ordinary words | Still true; documented in `README.md` | Accept | |
| #107.12 | Only the first `unknown-run` becomes 404; route tests | Route type and tests | Drop (C-b) | |
| #107.13 | `uploadlines.ts` against a rolled-back server | A cached tab; reload | Drop | |
| #107.14 | `CaptureOutcomeDto` is all-optional | Type layout | Drop (C-b) | |
| #107.15 | Web constants mirror the server's | Comments hold them | Build (U6) | The upload image types, the 8 MiB limit and the time-out marker move into `packages/core/src/capture-limits.ts`, used by the web and the server. |
| #107.16 | A literal `null` 200 body throws `TypeError`; comment wording | Still true (`apps/web/src/api.ts` line 252) | Drop | |
| #107.17 | `fileSizeText` shows "1024 KB" | Fixed: MB from 1000 KB (`apps/web/src/uploadpick.ts`) | Drop | |
| #107.18 | `RecalcSummary.test.tsx` act warnings | Test only | Drop (C-b) | |
| #107.19 | `main-boot-order.test.ts` pins `idleTimeout` as text | Test only | Drop (C-b) | |
| #107.20 | `extract-http-error.test.ts` wall-clock bounds and style | Test only | Drop (C-b) | |
| #107.21 | `ADVICE_EN` defined three times; describe names | Test only | Build (U5) | The three tests read `capture-vision-setup-advice` from the catalog. |
| #107.22 | URL revoke, `lookup` and `$` tests missing | Test only | Drop (C-b) | |
| #107.23 | `scripts/e2e-web-upload.ts` trailing newline | Layout | Drop (C-b) | |

Close after the wave: yes. The Korean points the issue sent to #50 are in #295 ("From #159 and #50").
