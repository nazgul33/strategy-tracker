# IB queue cleanup: every open item's disposition

Started 2026-12-17 from `main` at `801c8de0`. Design: `docs/superpowers/specs/2026-12-17-ib-queue-cleanup-design.md` (the owner's decisions 1 to 6, the calls C-a to C-h, the clusters C1 to C6 and the principles P1 to P4). Source: a holistic re-triage of the 2026-12-14 reassessment of the 27 open IB issues (about 195 items), read against the code at `801c8de0`.

## Legend

- **Drop**: obsolete (removed by #296, a past deploy), or about tests, code layout or a feature a single owner does not need; closed with a pointer here.
- **C1 to C6**: built in that cluster of the design.
- **Accept**: harmless and left as it is; **Accept P1 to P4**: covered by that written principle (design, Cluster 6).
- **Manual**: the owner acts by hand on what the app shows (table below).
- **Keep (PR x)**: a small item done as it is, in that PR.
- **OC**: an owner check, with its state.

## Manual actions

| Items | What you see | What you do |
| --- | --- | --- |
| #244.2, #260.6, #242.5 (with #242.6) | A write by Telegram's settle, "Filled as assumed" or a correction makes an earlier early sale stop counting. The Orders tab says "nothing is assumed, because it does not fit this run's fills" (`ib.early.misfit`), and the Pending tab flags the day `misfit` (`ib.assumed.flag.misfit`) with "Edit and book". | Rebook that day, or leave it. No new ask on Telegram. (owner decision 5) |
| #240.2, #225.4, #238.1 | An orders message that never arrived, a replacement not retried, or a morning the server never served. The Orders tab shows the day's delivery state, and no 04:30 message comes. | Press Resend on the run page. |
| #249.6 | A day settled on the 17:00 close whose close the morning corrected. | Undo that settle and settle again, or use "Edit and book". |
| #202.5 | A take-profit booked `before-close` that filled after it. The new place column shows it (Cluster 3). | Edit the fill and tick "Filled after the close". |
| #247.2 | A photo with no caption is matched only to active runs. | Put the run id in the caption to pin it to a paused run. |
| #181.3 | A broker that dates fills in Korean time shows a row a day late. | Edit the row's date before you tick it. |
| #244.5 | A cycle-end question while screenshot rows of its book days still wait. The ask lists the days. | Cancel, book those rows, and press again. |
| #251.9 | An unscheduled closure that is missing from the calendar. The 04:30 job warns `ib-market-closed`. | Add the day to `packages/calendar/src/nyse-data.ts` and redeploy, as `AGENTS.md` says. |
| #236.1 | A split the recorder can never record skips the run each morning, and the skip text names it. | See call C-e. |

## Owner checks

Of the 41:
- **Moot (14):**
  - the old Pending tab: #180.1 to #180.5, #199.3, #199.9, #260.20;
  - past deploys and the single image: #199.1, #199.2, #199.4, #225.2, #228.3, #228.1.
- **Covered by daily use (13; closed, call C-c):**
  - real trading days: #199.5, #199.6, #199.7, #225.1;
  - web pages: #199.8, #199.10, #199.11, #199.12, #180.7, #185.1;
  - the real bot: #180.8, #180.9, #180.10.
- **Korean read (1):** #199.13 goes to #295.
- **README (6):** one review (call C-d).
- **Still meaningful (7):**
  - #228.4: watch the first live pre-market split jump. It is rare, so check it when it happens.
  - #228.2, #236.4, #247.5, #247.6, #169.1: five read-only queries on production in one sitting (old split markers, old-basis closes, answers after a backfilled close, the estimated close dates, a null `assume_from`). The queries are in their followups files.
  - #251.1: tick #190 and #194.

## Every open item

| Item | Decision | What it is (from the 2026-12-14 reassessment; match an issue box by this text, not by its number) |
| --- | --- | --- |
| #260.1 | C1 | 174.1: after a "not expected" or partial fill is confirmed by hand, the day's other waiting fills of that side are marked possible duplicates and "Confirm all" skips t... |
| #260.2 | C1 | 174.2: on a day with no stored close `looseMarks` takes `orders == null` and treats every booked fill as loose; read the day's sent `orders` through `answerOrders` ins... |
| #260.3 | C1 | 174.3: two equal fills with no order price, confirmed one at a time, mark the second as a possible duplicate |
| #260.4 | C1 | 174.4: a no-order-price fill meant for an unfilled order of the same side and shares reads "already booked" once the filled order is booked (`labelDay` `mine.find(same)`) |
| #260.5 | C1 | 174.5: after a date edit onto another fill's with the same order price one of the two is marked; also the owner's open question (a later screenshot fill after "Edit an... |
| #260.6 | Manual (owner decision 5) | 200.8: a correction or later entry that contradicts an early sale is accepted and the sale stops counting with no word (`checkEarlyLoss` runs only for typed fills, sin... |
| #260.7 | C3 | 200.10: show a booked fill's place (before, at, after the close) in the Fills tab; `IbFillDto.dayPart` already carries it and the table has no such column |
| #260.9 | Accept | 168.4: the same price is shown with raw decimals in explanation steps (`usdText`) and rounded to cents elsewhere (`priceUsd`) and in the log line |
| #260.10 | Keep (PR B, call C-k) | 168.5: clearing the fee of an "Edit and book" line refills the automatic fee (`feeTouched = patch.fee.trim() !== ''`, then `autoFeeUsd`); keep an emptied field empty,... |
| #260.11 | C2 (owner decision 4) | 168.6: counts differ on one page (banner and tab, "Filled as assumed (N days)", the server's settle of unflagged older days) |
| #260.12 | Keep (PR B) | 168.7: `ibNotCountedYet` is rendered by `IbOrdersPanel` and `IbPendingPanel` at once when the Pending tab is open |
| #260.13 | Keep (PR B) | 168.8: the banner's "Open Pending" only switches the tab (`openPending`); no scroll, no focus |
| #260.14 | Keep (PR B) | 168.9: the dialog swaps form and confirm step inside one Modal and focus falls to the body (only the delete step has `data-autofocus`) |
| #260.15 | C3 | 168.10: `IbFillDto.orderPrice` is declared and never shown (VR's `VrFillsPanel` shows it) |
| #260.16 | Accept | 177.5: the exact form of an uncertain order shown outside a listed assumed day when no high is stored |
| #260.17 | Keep (PR B) | 177.7: "Go to pending" after an upload and the dashboard's IB link land on the `#/ib/pending` list, not the run's Pending tab |
| #260.18 | Drop (#296) | 177.8: sections for days outside the assumed days come after all assumed days, not in date order; "No day is running on assumed fills." (`ib.assumed.empty`) shows abov... |
| #260.19 | Drop (#296) | 177.9: Edit / Confirm / Reject have no per-row accessible name (no aria-label in `IbPendingRowTable.tsx`), and focus drops to the page when a decided row disappears |
| #260.20 | OC moot → Drop | 177.10: the 9-column table inside a day section has not been looked at on a phone |
| #260.21 | Accept | #161(i): the later-split remark (`laterSplitTexts`) shows only on an opened log entry |
| #260.22 | Accept | #185: the Pending tab does not say a screenshot is kept (`imageKept` is in the DTO and read only by `useKeepAsk`) |
| #251.1 | OC meaningful | The owner's checks of #190 and #194: tick or close them |
| #251.2 | Accept P1 | No owner-visible marker for a day whose candles were dropped (only the `[ib-candles] dropped` log) |
| #251.3 | Accept P1 | A dropped day's mid-session row is filled by the daily high even if the high came before the row was sent |
| #251.4 | Accept P1 | An early day's line: a rise of 40% or a fall of about 29% or more drops that day's early judgement; a crash day on a 3x ETF can withdraw a real take-profit |
| #251.6 | Accept P1 | A ticker's first session has no previous close, so its candles are judged with no check |
| #251.7 | Accept P3 | The `settle-waiting` and `split-fraction` marks are written without the run lock |
| #251.8 | Accept P2 | A crash between claiming a take-profit mark and sending its line loses the line; a failed undo leaves the claim |
| #251.9 | Manual | The day after an unscheduled closure not added to the calendar: the day's orders wait and later passes may pause a run for a suspected split |
| #251.10 | Accept | A closure the outside site only learns of after 04:30 is missed that day |
| #251.11 | C5 | Other hard-coded 16:00s: the only one left outside `order-day.ts` is `MARKET_CLOSE = '16:00'` in `split-hold-jobs.ts` (MR and VR after-split step); use `sessionCloseOf` |
| #251.12 | C4 | A morning with one IB run served and another not: `ib-market-closed` says no orders were sent, true only of the unserved runs |
| #251.13 | OC → the README draft (call C-d) | The owner's `README.md` is stale at about lines 282 to 291, 596 to 600, 857 to 861 and 863 to 867 |
| #249.3 | Accept P1 | Holes older than ten sessions are filled only by the bar cache; the line and extra fetch look back five trading days |
| #249.4 | Accept P3 | A morning that stops before the catch-up re-checks nothing; a paused-only ticker can keep that one evening value |
| #249.5 | Accept P3 | An active run whose morning failed before its fetch is not re-checked by the catch-up that morning |
| #249.6 | Manual | A day settled on a 17:00 close is not re-assumed when the morning corrects the close (D4; "Edit and book" exists) |
| #249.7 | Accept P1 | Half days are stored at 17:00; a fast host clock is not guarded (D3); a provider-time check stays an idea |
| #249.8 | Accept P1 | No owner-visible count of changed closes (only the `[closes] changed` log line) |
| #249.9 | Accept P2 | The 19:00 line needs the 19:00 run: if the server is down, none is sent (the 07:30 line covers it) |
| #249.10 | Accept P1 | A close that never comes keeps its quiet fetches (4 requests a trading day) until a close arrives or its runs close |
| #249.11 | Accept P2 | A manual morning re-run may repeat the 07:30 line; a restart plus a re-run on the sixth morning may repeat the final line (marks are in memory) |
| #249.12 | Accept P1 | A ticker held only by closed IB runs costs one stored-dates read every morning for good |
| #249.13 | Accept P1 | A morning whose database reads fail names nothing at 07:30 |
| #249.14 | OC → the README draft (call C-d) | The owner's `README.md` is stale at lines 841 and 843 (the 07:30 re-check and line, the evening job covering a closed run's close day, the backfill; line 843 still say... |
| #249.16 | Drop | The catch-up and the IB 07:30 slot can fetch the same ticker at once: two requests, safe |
| #249.17 | Drop | `insertMissingCloses` reports a date a concurrent writer stored; harmless |
| #247.1 | Accept | Paused runs and the split calendar: the candle and calendar tickers (`tickerList`) now include paused runs, but `askForSplits` and `goneBefore` still filter `status ==... |
| #247.2 | Manual | Paused runs and unpinned screenshots: unpinned intake lists active runs only |
| #247.3 | Keep (PR A) | A waiting row dated after the close is listed with no mark; only its confirm says refused |
| #247.4 | Accept P4 | A pair that only closed runs touch: if its automatic merge asks, nobody can decide (refused from a closed run) |
| #247.5 | OC meaningful | Answers and cash corrections stored after a backfilled close estimate (Q2) stay counted and locked; expected: none |
| #247.6 | OC meaningful | Old closed runs' estimated close date can differ from the day Close was pressed; a real date can be set in SQL |
| #247.7 | Accept | No way to reopen a closed run |
| #247.9 | OC → the README draft (call C-d) | The owner's `README.md` is stale at line 163, lines 216 to 246 and line 390 |
| #247.11 | Accept P4 | Shared split notices and the split board's run answers skip closed runs by design; revisit if a closed run's later split should be announced |
| #244.2 | Manual (owner decision 5) | Early loss is checked on typed fills, the single confirm and Edit and book only; "Confirm all", "Filled as assumed", the Telegram settles and corrections let a sale go... |
| #244.3 | C4 | A sell-out that needs the buys of the day not counted yet answers `ib-negative-shares` (generic text "Check the sells that come after it") |
| #244.4 | Accept | The Cycles tab lists the end morning M under k+1 while the end-morning correction counts in k; `laterSplits` of cycle 1 still lists that split; a date can be in two cy... |
| #244.5 | Manual | Waiting screenshot rows on the G5 book days do not block an end (only the one-step `pre` days do) |
| #244.6 | Accept P4 | Owner splits stored before the date bound stay; one dated before every run that could take it back stays for good |
| #244.7 | OC → the README draft (call C-d) | The owner's `README.md` is stale at lines 260 to 263, 265 to 269 and 887 to 888 |
| #244.8 | Accept | `/orders`' early line can be one cycle later than its row; the other half, `GET /pending` loading the parts twice, is DONE (G14b #268, `323aa464`) |
| #244.9 | Drop | `movesOntoEndMorning` is redundant with `answeredInLatest` (both still exist; defence in depth) |
| #244.10 | Drop (call C-b) | The replace path of the owner-split bound has no test of its own (neither file mentions the bound on a replace) |
| #242.1 | OC → the README draft (call C-d) | The owner's `README.md` is stale in eight places (lines 234 to 339 at 7648c6f) |
| #242.2 | Accept P1 | D1's edges: a changed close of a settled day sends nothing even when today's orders move another way; an assumption that moves while today's orders do not is told only... |
| #242.3 | Accept P3 | The day-price writers read then write without a lock (a missed change report, lost queued after-closes steps on restart, two replacements after a bar-cache write plus... |
| #242.4 | Accept P1 | The withdrawn line: its reason text says "corrected price data" also when later candles stop rule 3; a 17:00 day-high line can be withdrawn when the bar cache's high d... |
| #242.5 | Manual (owner decision 5), C2 | "Filled as assumed"'s refusal check does not compare the early sale (books stay the same) |
| #242.6 | Accept P1 | A misfit day keeps its `take-profit` mark: fixing the fills later does not tell the assumed line again |
| #242.7 | Accept P2 | The 15:00 final message does not repeat the provisional-orders reminder |
| #242.10 | C4 | `ib-orders-early-booked` does not compare shares: after a complete take-profit fill it still says "only for shares that order did not sell" |
| #240.1 | Accept P2 | Only orders messages record delivery; skipped-day, waiting, final and split messages and the Notices feed do not mark an undelivered message |
| #240.2 | Manual | After the cutoff an undelivered day is not retried; between the cutoff and the close an undelivered row equal to the plan is sent by nobody ("Resend" only) |
| #240.3 | Accept P2 | A swept or timed-out `none` row may have reached the owner (no replace line); a `pending` earlier row counts as reached |
| #240.4 | Accept P2 | A failing `setDelivery` leaves the row `pending` until the next start-up sweep |
| #240.6 | OC → the README draft (call C-d) | The owner's `README.md` is stale: around line 759 (Resend after a web answer) and lines 366 to 370 (a restart and a Telegram failure) |
| #240.7 | Keep (PR C) | The `/status` tests read the real hour through `orderDay` (line 69 still says the harness has no clock); give them a fixed clock as the `/orders` tests have (also #228) |
| #240.9 | Accept P2 | The reference press and the collect route still await `ibMorningIdle` |
| #238.1 | Manual | A day the server never served (down across the whole 04:30-cutoff window, or a run that throws every pass) gets no skipped row and no hold, so it counts as a normal da... |
| #238.2 | Accept P3 | The sent row and the day hold's removal share the run lock but not one DB transaction: a crash between them leaves a sent day held |
| #238.3 | Accept P4 | The Settings list's `run` state counts a correction up to three trading days after the entry, while the per-run unblock counts any later one |
| #238.5 | C4 | The gone message's sent sentence says runs "waited for" that entry even when a run was skipped for another reason; two gone entries on one ticker in one read both carr... |
| #238.6 | Accept P4 | A quiet or alone record can trigger `ib-split-merged` or `ib-split-merge-ask` about a provider split the owner was never told about |
| #238.8 | C4 | Korean: `ib-split-merged` and `ib-split-merge-ask` still write `{ownerOn}로` (lines 184, 188); the merge skip text writes `{ownerOn}자로` |
| #236.1 | Accept P4 until it happens (call C-e) | A split that can never be recorded is shown nowhere (only the `ib-skipped-split-pending` skip text); add a pending-splits view, a nudge after N failed days, or a way t... |
| #236.2 | C5 | A reported day that is already pending with the same ratio is tried at once on every price request (`dueSplits` takes a reported day whatever `last_tried_at` says); ap... |
| #236.3 | C4 | When the runs cannot be listed, `view === null` renders head + `split-recorded-runs-unknown` and drops `ctx.older` (the "Also recorded N older splits" line); append th... |
| #236.4 | OC meaningful | Old-basis `price_history` rows left by pre-G3 refreshes are not repaired; check the past log lines and, if any, delete those rows and their `bar_coverage` by hand |
| #236.5 | Accept P4 | A provider ratio that flips back and forth is amended, announced and resent each time |
| #236.9 | Accept P4 | `addSummary` is per group, so a refresh with several groups logs and sends one "older splits" summary each |
| #236.10 | Drop | The "left out N stored day(s)" count (`write.adjusted - bars before the day`) under-counts when the answer carries a day that is not stored; have `recordGroup` report... |
| #236.11b | Drop (call C-b) | An amendment-step case for a provisional day (only the `resendIfChanged` level covers provisional rows today) |
| #228.1 | OC moot → Drop | Run the pairs query before deploying (an owner's split with a provider's record of the same ratio within three trading days blocks its runs `split-merge`) |
| #228.2 | OC meaningful | Run the old-markers query (a dateless "no split" kept on an older cycle's split day keeps denying that split) and decide about each row |
| #228.3 | OC moot → Drop | Deploy the web build and the server together |
| #228.4 | OC meaningful | On the first live pre-market jump: the hold message arrives with the cancel line, no replacing message follows it, and after the provider records the split the release... |
| #228.7 | Accept P1 | The automatic merge counts booked fills only (`bookedNothingBetween`, `checkedClean`): an unsettled assumed day between the two days can change without a question when... |
| #228.9 | Accept P4 | A run blocked `split-jump` but not held has no "no split" (422 `ib-no-split-hold`) or "fix shares and price" (`ib-manual-not-split`) answer, only "Enter a split" |
| #228.10 | C5 | A `premarket` hold released by a recorded split whose new orders equal the last sent row sends nothing (`sentAgainst` `same`), though the hold message said to cancel them |
| #228.12a | Accept P3 | `pauseForJump` does not re-check the jump block under the lock, so a "no split" landing between the plan read and the pause can still pause the run |
| #228.12b | Accept P3 | A hold's release is two writes (run status, then the hold row), not one transaction; if the second fails the run stays paused `split-suspected` with no hold |
| #228.13 | C5 | A run whose latest cycle ended with no funds makes `endsNow` non-null before and after, so every pair on its ticker asks; compare the end before and after the merge in... |
| #228.14 | Accept P4 | After a merge deletes the owner's row, an ended cycle's answer on that day can read `answersSplit: false` on `GET /corrections` (display only) |
| #228.19 | Keep (PR C) | Other tests that inject `today` without `now` may still read the real New York clock: the `/status` tests of `wire-ib-status*` call `makeCapture({ runs })` with no `now` |
| #225.1 | OC closed as covered by daily use (call C-c) | 199.7: watch a live morning with no pre-market price at 04:30 (provisional message, one replacement from the 04:33 candle run, nothing from 05:00); include a morning w... |
| #225.2 | OC moot → Drop | Deploy outside 04:15–16:00 New York; per the #225 comment also run `SELECT COUNT(*) FROM ib_reference_prices WHERE source = 'last-close'` (expect 0) and check `STRICT_... |
| #225.3 | Accept P2 | Call A's 04:30 boundary is a clock: a Resend in the seconds after 04:30:00, before the pass reaches the run, makes that day's passes skip the run's checks |
| #225.4 | Manual | A replacement is tried once, by the call that stored the price; a failed send, a run paused or blocked then, and a plan changed afterwards are not retried |
| #225.5 | Accept (`reference.md` Known limits) | A ticker with no price at all is asked once per pass and once per candle run all day (15 s each, serial); candidate lever: let the candle step take only the candle aft... |
| #225.9 | Drop | `logPlan` reads `latestForDate` also when `replacesSent` is false (one extra query); the null and not-JSON branches of `isProvisionalRow` are untested |
| #225.12 | Drop | The condition of `loggedRef` is long (`source !== 'premarket' && source !== 'last-close' // ...`) |
| #221.1 | Accept | A reopened cycle's carried-over change rows are not re-checked against that cycle's splits, so a moved threshold can fall outside its range |
| #221.2 | Accept | No message when a move drops the reopened cycle's later change rows |
| #221.4a | Accept | `ibBudgetCents` returns a negative cash as it is (`cashCents <= 0` returns it) |
| #221.7b | Drop (verified harmless while planning: a closed run opens no cycle after its close, `nextCycleAt`) | The take-back's closed check runs after `readLocked`/`ensureCycle`, which may open a closed run's next cycle first |
| #221.7c | Drop (call C-b) | The second half of the test asserts rows only, not the run's values |
| #221.8 | Drop | `cashLanding`'s `waiting` argument never decides in a reachable state (a waiting cycle has bought) |
| #221.9e | Drop | The JSX of the new block in `IbRun.tsx` is laid out oddly |
| #221.9f | Drop | A new test repeats an edited `it.each` row |
| #221.12 | Accept | #206's removal-day window: a simulation run on the very day a told ticker's removal comes due could lose its candles between `barReady` and `simBars` |
| #221.13 | Accept (`engine.md` Known limits) | T is rounded half up to 10⁻⁹ of a turn at sells and cash corrections; buys are exact |
| #221.14 | Accept (`engine.md` Known limits) | The fee rate is the cycle's one value: a change re-judges the current cycle's earlier mornings and there is no dated history |
| #221.15 | Accept (`engine.md` Known limits) | The price line is strict: a close exactly on `average × (1 − accepted volatility range)` is not below it |
| #202.5 | Manual (via C3) | A take-profit screenshot row confirmed on a day not counted yet is stored `before-close` whatever the candle says (the hour between 16:00 and the evening close) |
| #202.10 | Drop (call C-b) | The smoke does not drive: the gained-day "cycle may be finished" message, a `misfit` early day, a flagged day judged with candles, a candle before a recorded split, a... |
| #200.10 | C3 | A booked fill's place (before, at, after the close) is shown nowhere but in the fill dialog's box |
| #200.15 | Accept P1 | A price reached in the half hour the orders were written, before the owner placed them, is counted |
| #200.17 | Accept P1 | A day with candles for only part of it, a stopped ticker, and the winter 19:00 and 19:30 candles on a day not collected live leave a price `uncertain` |
| #199.1 | OC moot → Drop | Before the deploy: settle every open assumed day before pressing any "Filled as assumed" under an old message |
| #199.2 | OC moot → Drop | Take the usual database backup before the deploy (migrations `0032_ib_fill_place.sql`, `0033_ib_day_notices.sql`) |
| #199.3 | OC moot → Drop | After the deploy, open each run's Pending and Orders tabs first; a take-profit "filled (price reached in the half hour from HH:MM)" must match the broker |
| #199.4 | OC moot → Drop | The start-up log shows both migrations; each run's shares, cash and average are unchanged |
| #199.5 | OC closed as covered by daily use (call C-c) | First candle run (minute 3 or 33): at most one take-profit line per run, no "These replace..." equal to the morning's, first-time ticker reports its days as gained |
| #199.6 | OC closed as covered by daily use (call C-c) | First day a take-profit really fills: the line's half hour, price and shares match the broker, no second message after 17:00, next morning's "Filled as assumed" moves... |
| #199.7 | OC closed as covered by daily use (call C-c) | Next 04:30 message's reference price against the broker's 04:30 price; on a morning with no 04:30 price, whether the 05:00 pass or the 07:30 reading took the 04:00 candle |
| #199.8 | OC closed as covered by daily use (call C-c) | Browser: Orders tab early take-profit line, the `misfit` wording, the "not counted yet" line |
| #199.9 | OC moot → Drop | Browser: Pending tab line per early day, filled take-profit with its half hour, "after the close", uncertain as "no stored price of the day reached it" |
| #199.10 | OC closed as covered by daily use (call C-c) | Browser: Summary Shares, Cash, Average are what the run holds now; "Today's orders were computed from ..." only when they differ from the plan's |
| #199.11 | OC closed as covered by daily use (call C-c) | Browser: fill dialog box "Filled after the close" (only for a normal take-profit), the warning that the day's assumed take-profit stops counting, default date today |
| #199.12 | OC closed as covered by daily use (call C-c) | Browser: "Edit and book" box on take-profit lines, ticked for a line judged after the close |
| #199.13 | OC → #295 Korean read | Korean texts of all the above and of the Telegram lines (`ib-take-profit-*`, `ib-orders-early-*`, `ib-waiting-after-candles`; keys exist in `packages/telegram/src/i18n... |
| #185.1 | OC closed as covered by daily use (call C-c) | First look at the keep question and `#/ib/vision-review` in a browser with `bun scripts/demo-seed.ts` |
| #185.5 | Keep (PR A, call C-i) | Deleting an entry on the Vision review page while fills of that screenshot still wait removes the picture they show (`discard` deletes the image row regardless of wait... |
| #185.9 | Accept | The Telegram bot has no keep question: a Telegram screenshot is kept or deleted by decisions on the web |
| #184.2 | Accept | Close the keep question when the list empties under it |
| #181.3 | Manual | Screenshot dates are read as New York dates; a broker dating fills in Korean time shows a fill a day late for part of the session |
| #181.6 | Drop | Task bodies of the plan are as first written |
| #180.1 | OC moot → Drop | Run G: the undated row under today's head, the warning that a confirm settles the day before its close |
| #180.2 | OC moot → Drop | Friday: confirm two fills one at a time (line about single confirms, "orders sent" note); on a fresh seed "Confirm all as expected" and its summary |
| #180.3 | OC moot → Drop | The "already booked" row: hint, note under the buttons and "the close implies" line read together |
| #180.4 | OC moot → Drop | "Filled as assumed", then a row's Confirm at once: buttons disabled while the list reads again; a stale tab's Confirm refused with the worded message |
| #180.5 | OC moot → Drop | The 9-column table under a day's orders at phone width; how the hint wraps in the label cell |
| #180.7 | OC closed as covered by daily use (call C-c) | `#/ib/pending`: upload for the strategy, the result lines, "Go to pending"; the runs list badges; the dashboard's waiting figure |
| #180.8 | OC closed as covered by daily use (call C-c) | Real bot: a photo with no caption shows four buttons in two rows, they go away on the press, the reply's counts by label |
| #180.9 | OC closed as covered by daily use (call C-c) | Real bot: a photo with a run id as its caption |
| #180.10 | OC closed as covered by daily use (call C-c) | Real bot: `/status` shows the waiting-fills line |
| #179.1 | Drop (#296) | Smoke does not run: a stored possible-duplicate mark, "not checked", IB's changed matcher cell on a ladder day, the resend after "Confirm all", a duplicate screenshot... |
| #179.5 | Drop (call C-b) | Dashboard waiting figure of an IB run with no cycle row is not pinned |
| #179.9 | Drop (call C-b) | Files at the size limit |
| #174.1 | C1 (call C-a) | After a "not expected" or partial fill is confirmed by hand, every other waiting fill of that day and side is marked and "Confirm all" books none; proposed refinement:... |
| #174.2 | C1 | On a day whose close is not stored, every booked fill is loose (`looseMarks`: no orders entry means all loose), so a midday take-profit marks that day's other sells un... |
| #174.3 | C1 | Two equal fills with no order price, confirmed one at a time: the second shows as a possible duplicate |
| #174.4 | C1 | A fill with no order price meant for an unfilled order of the same side and shares reads "already booked" once the filled order is booked |
| #174.5 | C1 (call C-a) | After an owner edits a fill's date onto another fill's with the same order price, one of the two is marked |
| #174.6 | Drop (#296) | The issue's one owner decision: after "Edit and book" left an order out as not filled, a later screenshot fill for that order is still booked by "Confirm all" when the... |
| #171.4 | Drop | `DashboardRepos extends IbLoadRepos` still carries the IB write surface, and the dashboard still loads holds, settled days and sent rows it never uses (the closes and... |
| #171.5 | Drop | `/status` and `/orders` still call `deps.today()` and `nyNowOf(deps)` separately (lines 16/36 and 45/72), two clock reads |
| #171.6 | Drop | `firstFailure` judges each prefix with the range check, so it could name a date whose end state is only out of range; not reachable with int32 fills and already noted... |
| #170.1 | Drop (call C-b) | the assumed-fills story has none of: `no-close` day, provider outage across passes, `bad-log`/`old-cycle` flags, two runs on a ticker, `ib-settle-with-later`/`ib-settl... |
| #170.3 | Drop | the expected message lines are still built with `t('ib-...')` from the catalog (`scripts/e2e-ib-assumed-kit.ts` lines 86-111), so wording is not pinned |
| #170.5 | Drop (call C-b) | eight small test gaps; `WOULD_BE_FILL_ID < ASSUMED_FILL_ID_BASE` is still unpinned (only referenced in `apps/server/src/domain/ib/entry.ts` and `booking.ts`, no test);... |
| #169.1 | OC meaningful | no start-up step fills an empty `assume_from`; new runs now store their start date (`assumeFrom: input.startDate`), so the trap is only a run created by an old server... |
| #169.4 | Drop | no version check exists in the web app; an old tab after a deploy still shows raw keys and no warning (#128 closed without one) |
| #161.27 | Keep (PR C) | `assumedBefore` filters days and early fills before the row's day but `now.assumedSplits` of the check result is not filtered by date |
| #161.38 | Drop | `renderIbSkipped` still builds ``ib-skipped-${v.reason}`` (lines 68, 79) |
| #161.45 | Accept | a log row's later-split remark shows only when the row is opened (`laterSplitTexts` in `IbLogEntry.tsx`); already listed in #260 as "#161 (i)" |
| #161.46 | Accept | after a 409 on the check the check button stays and the refusal repeats; `run()` only sets the error |
| #161.59 | Drop (call C-b) | the smoke now covers a pending split of a failed refresh (SRB in `scripts/e2e-split-recorder.ts`) and a ratio amendment, but not a provider record replacing an owner's... |
| #143.5 | Drop | `insertIfAbsent` still uses `.ignore()` (line 182), which hides a truncation (`isDuplicateKey` sharing is done) |
| #143.7 | Drop | the DTO types still say `bigint` (lines 8-9) where the wire is a string; the duplicated reopen step was not re-checked |
| #143.8 | Drop | `latestEnded` and `cycleEndMorning` still swallow every `RangeError` (lines 50, 110), including a books overflow |
| #143.9 | Drop | the log JSON columns are still parsed unguarded (`log-check.ts` lines 84, 104; `day-log.ts` line 58) |
| #143.10 | Drop | `for (const run of await repos.ibRunRepo.list())` (line 20) is outside the per-run `try` |
| #143.11 | Accept | a missing close is fetched in each run's `planRun` (`fetchClose`), not once per ticker; the reference price is stored before the plan's block is known (not re-read in... |
| #143.13 | Drop | IB still reuses `VrDeleteStep`, `VrPanelState` and the `vrDialog` helpers; #278's comment: deferred by owner ruling 1 to its own spec |
| #143.14 | C4 | `'?'` literals remain (`ib.ts` line 29, `ib-skipped.ts` lines 16-23, `ib-assumed.ts` line 47); an unknown kind shows its raw code; `chunk` still cannot split one line... |
| #143.16 | Drop (call C-b) | no test that a fill without a fee landing in a reopened earlier cycle uses that cycle's rate (nothing found for it) |
| #143.19 | Drop (call C-b) | no `/status` test with two active IB runs, no dashboard "closes read once" test with an IB run sharing a ticker, the 401 test covers `GET /api/ib/runs` only (nothing f... |
| #142.1 | Keep (PR C, call C-j) | `fillDate` is `earlier(fillDay(now))` with no clamp to the run's start, so on day 1 it precedes the start and answers `ib-before-start`; the web already uses today whe... |
| #142.3 | Drop (#296, call C-l) | `usdTextToCents` accepts up to 4 decimals and rounds half-up to cents silently, and `cashCents` strips one sign but a space after it is accepted (`parseUsd` trims) |
| #142.4 | Keep (PR B) | `<Modal ... closeOnEscape={false}>` has no `dismissible={!busy}` (the cash dialog has it) |
| #142.8 | Drop | there is still no public-URL setting or env, so the split message cannot carry a link |
| #142.11 | Keep (PR C) | `ticker: body.ticker` is stored as typed; every consumer calls `normTicker` instead |

#297, IB lines only:
- Removing `settledByHand` from the list goes into C2.
- The `ib-rebook-ends-next-cycle` "—" was already fixed by #296 (`RefusedKey.endsOn`, `ibPressErrorText`); PR B corrects the two doc lines that still say "—".
- The other IB behaviour and web lines are Accept: they are already the known limits in `docs/agentic_dev/strategies/ib/web-pending.md` and `docs/superpowers/followups/2026-12-14-confirm-checked-followups.md`.
- The shared code and test lines (copied press helpers, the second `listIbPendingPlaced` read, files at their limits) are done when that code is next touched.
