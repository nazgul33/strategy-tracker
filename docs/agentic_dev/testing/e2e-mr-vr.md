# Testing: E2E smoke, plumbing, mean reversion, VR and the dashboard
Scope: the shared plumbing of the operator smoke (`E2eCtx`, the bot handlers, the photo helper, the fake vision endpoint) and its steps before the Infinite Buying ones: the mean-reversion opening in `scripts/e2e-mr-opening.ts`, cut-loss, order types, moving fills, sim drafts, screenshot retention, web upload, the deterministic sim, Value Rebalancing, VR screenshots, the dashboard, the closes story and the split hold stories.
Read with: [e2e-order.md](e2e-order.md) (the step order), [README.md](README.md), [e2e-ib.md](e2e-ib.md), [unit-and-db.md](unit-and-db.md).
Main code: `scripts/e2e.ts`, `scripts/e2e-harness.ts`, `scripts/e2e-mr-opening.ts`, `scripts/e2e-ctx.ts`, `scripts/e2e-photo.ts`, `scripts/e2e-order-cancel.ts`, `scripts/e2e-move-fills.ts`, `scripts/e2e-vr.ts`, `scripts/e2e-vr-capture.ts`, `scripts/e2e-dashboard.ts`, `scripts/e2e-closes.ts`, `scripts/e2e-closes-kit.ts`, `scripts/e2e-split-holds.ts`, `scripts/e2e-split-holds-mr.ts`, `scripts/e2e-split-holds-mr-ratio.ts`, `scripts/e2e-split-holds-vr.ts`, `scripts/e2e-last-steps.ts`

## The shared context and the bot handlers
- Files: `scripts/e2e-ctx.ts`, `scripts/e2e-photo.ts`

`scripts/e2e-ctx.ts` is the shared plumbing every step module receives: `E2eCtx` (`ok`, `req`, `token`, `photo`, `upload`, `bot`) and the shared `ok` counter (`checksPassed` is printed at the end as the number of assertions passed). `c.bot` (`E2eBot`) is the bot's capture handlers called directly (`onPhoto`, `onChoice`, `onStatus`), the messages they send (`msgs`) and the fake vision answer (`setFills`: what the fake vision endpoint answers from now on; with no argument, the script's default). `c.upload(fills, form)` posts a form to `POST /api/captures` while the fake vision endpoint answers with `fills`. `scripts/e2e-photo.ts` is the `photo` capture helper (`makePhoto`): it sends an un-pinned photo (caption `NVDA 11/9 broker fill`) through the real capture handler, answers the strategy question (`cs:<id>:m`, `:v` or `:i`; mean reversion by default), takes the question out of the recorded messages, and fails the run when the photo was not asked about. The fake vision endpoint is a `Bun.serve` on 127.0.0.1 (port 0) that answers every request with the fills the step set, as an OpenAI-style `choices[0].message.content`.
- Code: `scripts/e2e-ctx.ts` (`E2eCtx`, `E2eBot`, `ok`, `checksPassed`, `jsonOf`), `scripts/e2e-photo.ts` (`makePhoto`)

## The mean-reversion opening
- Files: `scripts/e2e-mr-opening.ts`, `scripts/e2e-order-cancel.ts`

Inside `scripts/e2e-mr-opening.ts` (called by `scripts/e2e.ts`), on the script's fixed day 2026-11-09 (previous trading day 2026-11-06) and ticker NVDA, before any step module: `POST /api/login` with a wrong password answers 401 `invalid password`, a request with no token 401 `unauthorized`, the right password 200 with the `st_session` cookie (which authenticates too); a run created with a negative seed cash answers 400 `invalid seed`, the seeded run (32 shares at 178.50 in bucket 0) 201 with 10 buckets by default; a photo through the capture handlers (answered for mean reversion) gives the booked prompt with the capture-date notice and one pending row, the same photo again the duplicate-capture message and no second row (both photos reach the fake vision: the hash guard runs after extraction); `GET /api/pending` writes the price as a string, the confirm answers 200 and a second confirm 409 `not-pending`, and the fill lands in bucket 1; the morning pipeline (`runMorningPipeline` with an injected last close and calendar cross-check) sends exactly one digest to the allowed chat with its lines verbatim; the web view model `bucketCells` renders the live payload; an operator cancel of an open `sell_loc` answers 200 with `cancelReason`, an unknown reason 400 `invalid-reason`, a second cancel 409 `order-not-open`, a cancel through another run 404 `order-not-found`, with one Telegram push and one notification row.
- Code: `scripts/e2e-mr-opening.ts` (`checkMrOpening`), `scripts/e2e-order-cancel.ts` (`checkOrderCancel`)

## Cut-loss
- Files: `scripts/e2e-cutloss.ts`

The run stores `cutLossPpm` 35000 (3.5 %); the morning plan holds one open `stop_sell` per held bucket at the trigger, worked out by hand as floor-to-cent of `buyPrice × (1 000 000 − cutLossPpm) / 1 000 000` (172.25 and 173.21); a manual sell at a bucket's trigger empties that bucket, flips its `stop_sell` to filled and cancels its sibling `sell_loc` with the reason `broker-filled` (one push and one notification row), while the other bucket's orders stay as they were.
- Code: `scripts/e2e-cutloss.ts` (`checkPlannedStops`, `checkStopBooking`, `CUT_LOSS_PPM`)

## Order types and a future-dated fill
- Files: `scripts/e2e-order-type.ts`

Order-type attribution and a future-dated fill, each on a run of its own: OTWO holds two buckets where a sell at 160.00 fits bucket 0's stop and bucket 1's target, so an untyped sell is the owner's choice (a confirm without a bucket answers 422 `choose-bucket`, the same confirm with `overrides.bucketIdx` 200); OTYP holds one bucket, for a captured stop-market sell that needs no bucket choice. A manual fill dated the day after today answers 422 `fill-date-in-future` and books nothing.
- Code: `scripts/e2e-order-type.ts` (`checkOrderType`)

## Moving fills and a buy into a chosen bucket
- Files: `scripts/e2e-move-fills.ts`

On a run of its own (MVFL, no cut-loss, seeded, so its pool is the cash plus both buckets' cost and a move books no `adjust`) with two held buckets (10 sh at 178.50 in bucket 0, 10 sh at 150.00 in bucket 1) and the morning plan run: a manual sell of 5 sh at 160.00 fits only bucket 1's target, so attribution books it there (bucket 1 holds 5 sh). `POST /api/runs/:id/fills/move` of that fill to bucket 0 answers `{ ok: true, moved: 1, deltaCents: 0 }`; bucket 0 then holds 5 sh and bucket 1 10 sh, the cash is as it was, the fill carries bucket 0, and the day's order rows are byte-for-byte as before the move; a second move to the bucket it is in answers 422 `same-bucket`. A manual buy of 2 sh with `bucketIdx` 5 (empty) answers 200 and starts bucket 5 (held, 2 sh at 100.00, today's date) while the lowest empty bucket stays empty. Rules: [Moving fills to another bucket](../strategies/mr/edits.md#moving-fills-to-another-bucket), [A buy](../strategies/mr/booking.md#a-buy).
- Code: `scripts/e2e-move-fills.ts` (`checkMoveFills`)

## A closed run is a record
- Files: `scripts/e2e-closed-run.ts`

On a run of its own (CLRC, seeded with one held bucket, its orders planned by the morning) that is then closed (`PATCH /api/runs/:id`, which answers `cancelledOrders` equal to the planned open orders and leaves none open, the cancelled ones with `strategy-change`): a manual fill, a recalculation and a pool edit each answer 409 `run-closed`, a screenshot pinned to it answers one `run-closed` event (the fake vision endpoint's call count is unchanged: `E2eCtx.visionCalls`), the run's state and fills are as they were, and the gaps edit still answers 204 ([a closed run is a record](../strategies/mr/edits.md#a-closed-run-is-a-record)).
- Code: `scripts/e2e-closed-run.ts` (`checkClosedRun`)

## Sim drafts
- Files: `scripts/e2e-sim-drafts.ts`

`POST /api/sim` creates a draft over the read-through bar cache, wired over a counting upstream (AAPL, 2026-11-02 to 2026-11-06), so that "Apply did not refetch" is an assertion on the call count; `PUT /api/sim/:id` applies a changed cut-loss in place (same id, still a draft), `POST /api/sim/:id/save` finalizes (204), a `PUT` on a saved sim answers 409 `sim-finalized` and a `DELETE` 409, and `DELETE` discards a draft (204, then 404).
- Code: `scripts/e2e-sim-drafts.ts` (`checkSimDrafts`, `countingUpstream`)

## Screenshot retention
- Files: `scripts/e2e-vision-review.ts`

Screenshot retention and the mean-reversion Vision review list, with three captures of one NVDA buy: A (price corrected, `keepImage: true`) survives, is listed with its read and booked price, and is then discarded (`DELETE /api/vision-reviews/:captureId` 200, its image and record gone, a second delete 404); B (confirmed untouched) has its bytes and record swept; C (price corrected, not kept) is swept too: a correction alone keeps nothing. A fourth photo of two fills, the second with neither a fee nor a date read, keeps the first and confirms the second with the date filled in and the fee left derived (the derived fee is not marked as the owner's, the missed date is a recorded edit).
- Code: `scripts/e2e-vision-review.ts` (`runVisionReview`)

## Web screenshot upload
- Files: `scripts/e2e-web-upload.ts`

Multipart uploads through `POST /api/captures` and the shared capture core: a pinned upload (another ticker reported as `pin-skipped`), a strategy-scoped one, the duplicate guard for a repeat and across the bot and the web, and the errors: an unknown pinned run 404 `no-run`, a `text/plain` upload 415 `unsupported-image`, an upload naming neither a run nor a strategy 400 `invalid-body`. The step rejects what it left pending.
- Code: `scripts/e2e-web-upload.ts` (`checkWebUpload`)

## The deterministic sim
- Files: `scripts/e2e-sim.ts`

Deterministic sim fixtures and step: four NVDA bars give three sim days through the pure simulator (`simulateDays`), the run ends flat with cash 1000982, and `runSim` stores the sim run with its three day rows.
- Code: `scripts/e2e-sim.ts` (`checkDeterministicSim`)

## Value Rebalancing
- Files: `scripts/e2e-vr.ts`

A Value Rebalancing run: buy instruction, cycle 1 and its ladder, books, pause and close. On VRTQ: create, the morning's buy instruction, the opening buy, cycle 1 and its ladder, a rung bought, a refused oversell, a deposit and an adjustment, paused, closed. VRTI holds no shares, so an active run is told to buy every morning, which makes its silence once paused a real proof. The morning pipeline is the real one; `storingCloses` stores the checked close as `apps/server/src/main.ts` does (the shared script setup does not).
- Code: `scripts/e2e-vr.ts` (`checkVr`, `storingCloses`)

## VR screenshots
- Files: `scripts/e2e-vr-capture.ts`

VR screenshots: a pinned upload, the duplicate refusal, confirm / reject / edit, the cycle-1 hold, a second same-day screenshot matched by order price, a ticker shared by an MR and a VR run. On VRCA a pinned upload leaves three fills waiting (books untouched), the same screenshot is a duplicate, one fill is confirmed, one rejected and one edited and confirmed (the screenshot goes with the last decision); the same screenshot is still a duplicate and a different one whose fills are all known drops them; a second screenshot of the day has the next rung's fill wait unmarked (Confirm all books it) and a fill with a booked fill's order price marked. On VRCB a waiting fill holds the morning cycle step of a run with an opening buy and no cycle; Confirm all leaves the undated row waiting; rejecting it lets the next morning open cycle 1. On VRCM (one active mean-reversion run and one active VR run on a ticker) an upload scoped to `mr` lands on the mean-reversion run only and one scoped to `vr` on the VR run only. The script's date is fixed, so the hold is exercised on cycle 1, not on a roll.
- Code: `scripts/e2e-vr-capture.ts` (`checkVrCapture`)

## The dashboard
- Files: `scripts/e2e-dashboard.ts`

The dashboard: every row and total of `GET /api/dashboard` recomputed from the run lists and the stored closes (the run states and the newest stored close of the ticker, marks included), once before and once after a morning run; a paused VR run's missing close (VRDB, a ticker of its own) stored by the morning catch-up (`latestStoredCloseDate` and `storedCloseDates` wired as `apps/server/src/main.ts` wires them; the other steps' mornings do not have them); the evening job stores the day's close, and `closesBehind` follows the injected clock (07:45 New York for the morning checks, 17:30 around the evening job, never the wall clock), recomputed with the same rule: the close expected by that time of day.
- Code: `scripts/e2e-dashboard.ts` (`checkDashboard`)

## The closes story
- Files: `scripts/e2e-closes.ts`, `scripts/e2e-closes-kit.ts`

The missing-closes behaviour of [the close jobs](../shared/prices-and-closes.md), on four tickers of its own over 2027-10-04 to 2027-10-07 (EDT; after the candle story's last day, so the clock never moves back), through the real `catchUpCloses`, `runEveningCloses`, repositories, daily hook and routes. The fake provider (`scripts/e2e-closes-kit.ts`) answers the ten sessions ending at the clock's last finished session from a per-ticker price table, throws while a ticker's fail switch is on and records every request; the story's `DayDeps` is built once and only the clock moves, because the once-a-day guards are keyed on its `repos`. CLGA is an active mean-reversion run, CLHT a paused one whose provider fails all story, CLPA a paused VR run, CLCL an active IB run (all four created through the routes at 07:00 on 10-04 over the ten seeded sessions 09-20 to 10-01, CLGA without 09-29, CLHT up to 09-28). Mon 10-04 07:30: CLGA's 09-29 is backfilled at 10.50 while its other seeded days stay at 10.00 (insert-only), the changed closes of 10-01 are logged as `[closes] changed ...` (exactly two lines) and reported to the daily hook, the catch-up asks CLGA, CLHT and CLPA and not CLCL, and one 07:30 line names CLHT; 17:00 stores 10-04 for the three that answer. Tue 10-05: the IB run is closed at 10:00 (its last close is 10-04's); the 17:00, 18:00, 19:00 and 19:30 runs ask the closed run's close day every time, and exactly one 19:00 line (one `notifications` row) names CLHT, CLPA and CLCL. Wed 10-06 07:30: the closed run's close arrives and its reading moves (no orders message, no day log row), the 07:30 line names CLHT and CLPA; the evening runs ask only CLHT again and CLPA's answer backfills 10-05. Thu 10-07 07:30: CLHT's run of missing closes is six trading days, so the one final line goes out and no 07:30 line; a second catch-up asks CLHT and CLPA again and sends nothing, and the closed run reads as it did on Wednesday. The story's messages are four, compared whole with the catalog texts.
- Code: `scripts/e2e-closes.ts` (`checkCloses`), `scripts/e2e-closes-kit.ts` (`makeClosesKit`)

## The split hold stories
- Files: `scripts/e2e-split-holds.ts`, `scripts/e2e-split-holds-mr.ts`, `scripts/e2e-split-holds-mr-ratio.ts`, `scripts/e2e-split-holds-vr.ts`, `scripts/e2e-last-steps.ts`

The MR and VR split hold of [the shared hold rule](../shared/run-split-holds.md), the last step of the smoke, on runs of its own over 2027-12-01 to 2027-12-10 (EST), through the real HTTP app, `runMorningPipeline`, the Telegram handler `makeSplitHoldActions` and `makeAfterSplitAnswer`. The step stores `splitHoldFrom` itself (`apps/server/src/main.ts` does that at start-up and the smoke does not run it; the earlier stories read the key as absent, which is why the step comes last), gives the jobs a `DayDeps` of its own (clock, send, last close by ticker, the split calendar's fake list, run lists of SHMR, SHRT and SHVR only) and puts the HTTP clock and `afterSplitAnswer` back when it ends. SHMR (`scripts/e2e-split-holds-mr.ts`): three seeded buckets of 15 shares at 40.00 (cash 4000.00) and a 1-for-10 split the calendar lists for Mon 2027-12-06. Fri 04:15 the read stores the entry and the run is not held. Mon 07:30 the morning job sends one question (4 shares from 45, $200.00 in lieu, the buttons `sp:c:<id>:<day>:20000` and `sp:n:<id>:<day>`) and one held line, plans no order; a screenshot sell dated Monday is parked, its confirm and a typed fill answer 409 `split-held`. A press `sp:c` that carries other cash (100) stores nothing and replies that the question is out of date with the current figures; the press `sp:c` with 20000 stores the answer: buckets 2, 1, 1 shares (the spare share to the oldest bucket) at 300.00, 600.00 and 600.00 (each keeps its cost), one `split` ledger row of 20000, the day's orders planned and the digest sent with the close read through the answer (400.00); the parked sell confirms; `GET /api/runs/:id/split` shows the answer; a second press replies with the stored answer and plans nothing. SHRT (`scripts/e2e-split-holds-mr-ratio.ts`, #234): two seeded buckets of 25 shares at 40.00 and a calendar entry for Tue 2027-12-07 whose ratio text (`n/a`) cannot be read; Mon 04:15 the read stores it with a null ratio; Tue 07:30 the morning job holds the run, `GET /api/runs/:id/split` shows the hold with a null ratio and the pre-fill of 50 shares before with no figures after, no order is planned and `splitHoldStatusLines` (what `/status` adds) names the run; a `confirmed` answer is refused 422 `split-ratio-needed` and stores nothing; an `edited` answer with numerator 7, denominator 10 and 35 shares stores the ratio, the run holds 35 shares and the hold and the `/status` line are gone. SHVR (`scripts/e2e-split-holds-vr.ts`): cycle 1 opened on 2027-12-07 with 100 shares at 40.00; on Fri 12-10 at 10:00 the recorder (over a fake provider answer that refreshes the stored closes) records a 4-for-1 split: the question goes out at once (400 shares, no cash) and the notice names the held run, the morning job only says the run is held and a sell dated Friday answers 409 `split-held`. `POST /api/runs/:id/split-answers` with `edited` (400 shares, cash 0) stores the answer and the cycle message is sent again; the cycle reads 400 shares, lots times 4, V, the band and the Pool as they were, and the ladder's rungs a quarter to the cent; a sell of 40 books (360 shares) and the take-back answers 409 `split-answer-used`. Before the web answer the step makes the cycle an hour older with one `UPDATE vr_cycles` over the scratch database (`HoldKit.pool`): stored times have whole seconds and a cycle is read through the answers created after it (`>`), so a cycle and an answer made in one second would not scale.
- Code: `scripts/e2e-split-holds.ts` (`checkSplitHolds`), `scripts/e2e-split-holds-mr.ts` (`mrSplitHold`), `scripts/e2e-split-holds-mr-ratio.ts` (`mrSplitHoldRatio`), `scripts/e2e-split-holds-vr.ts` (`vrSplitHold`), `scripts/e2e-last-steps.ts` (`checkLastSteps`)
