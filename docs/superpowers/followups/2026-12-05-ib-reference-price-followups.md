# IB day's reference price (G1): followups

Spec: `docs/superpowers/specs/2026-12-05-ib-reference-price-design.md`.
Plan: `docs/superpowers/plans/2026-12-05-ib-reference-price.md`.

Issues: closes #210. #141 stays open (141.3 and 141.4 are built; 141.1c, a ticker whose candles are stopped staying provisional unless a pass or the button gets a price, is accepted by the design; 141.5 is left, group G9). #143 stays open (143.11b is built). #156 stays open (156.1 is built; 156.2 to 156.6 are left). #195 stays open (195.8 and the second half of 195.6 are built; 195.1 to 195.5, 195.7, 195.9 to 195.11 and the first half of 195.6 are left, group G4). #199 stays open (199.7 is delivered and waits for the owner's live check; its other items are left). #200 stays open (200.11 and 200.13 are built). #201 stays open (201.7, 201.8, 201.9 and 201.c are built; 201.1 to 201.6 and 201.10 to 201.16 are left). #202 stays open (202.1 is built; 202.2 to 202.11 are left). The owner's review of the four Korean texts is #224.

## Deploy notes

- No migration. `ib_reference_prices` rows with the source `last-close` stay and are read as stored rows; the type value `last-close`, the engine's `ref-fallback` warning and the split recorder's rewrite of a `last-close` row stay, and only a row written before this change can meet them. No new setting and no new environment variable.
- Deploy on a weekend or a holiday, or on a trading day before 04:15 or after 16:00 New York. Only a `last-close` row dated the deploy day matters (it makes that day's plan final on the last close, as before, and the new rules would never replace it); past days' rows are read by nothing. To put a deploy day under the new rule anyway, delete that day's row by hand: `DELETE FROM ib_reference_prices WHERE source = 'last-close' AND trade_date = '<today>'`.
- Old `provisional` log rows keep their meaning (not sent, not in `SENT_KINDS`). The log check judges every row, old ones included, by the reference its own state records (a `premarket` or `last-close` price above 0; any other row is replayed as provisional on the replayed last close), no longer by the day's stored reference.
- A browser tab opened before the deploy keeps the old `ib.provisional` text until it is reloaded; nothing else in the web contract changed (the button's route now answers `too-early` before 04:30, a case the page already words).
- Behaviour the owner will see:
  - A morning with no pre-market price at 04:30 goes out as before, provisional on the last close, but nothing is stored for the day, and the provisional line now says what happens next. The first real price of the day (the pass at 05:00, 06:00 or 07:00, the candle run that stores the 04:00 candle, "Try fetching the current price", or the send after a recorded split) makes the plan final, and before 09:30 New York one message replaces the provisional orders, with the "replace" line and then the reason line. After 09:30 nothing is sent by itself; the run page shows `sent: 'differs'` and "Resend" sends it.
  - When the real price gives the same order lines, nothing is sent: the page shows the plan final and `sent: 'same'`.
  - The run page, "Resend" and every send after a settle, a confirm or a gained day only read the stored price; the 07:30 rule is gone.
  - After a recorded split with no price, the orders that follow go out provisional on the last close (they used to stand on the previous trading day's close stored as the reference).
  - "Try fetching the current price" answers `too-early` before 04:30 at once (no wait for the 04:30 pass, no provider request, also for a paused or blocked run); a plan that is final already answers `final`, never `stored`.
  - The log check of a row no longer reads the day's stored reference: a provisional row checks `same: true` after the price is stored, and so does the `resend` row that replaced it.
  - A "Resend" (or the send after a split) of a provisional plan from 04:30 of its order day is a `resend` row, one that counts as sent; before 04:30, or on an earlier day than its order day, it stays a `provisional` row, so the 04:30 pass still plans and checks the run (the owner may get the orders twice).
- Texts, English and Korean: `ib-ref-premarket` ("Reference price: {price} (pre-market price)", no "at 04:30": true for the fetched price and for the candle's close), `ib-provisional` and the web `ib.provisional` (they say what happens next), and the new `ib-orders-replace-provisional` (`packages/telegram/src/i18n-ib-assumed.ts`, right after `ib-orders-replace`). The Korean wording of all four is the builder's until the owner has read it (#224).
- 199.7, the owner's check on live mornings: the 04:30 message's reference against the broker's 04:30 price; on a morning with no pre-market price at 04:30, one replacing message arrives (from the 04:33 candle step or the 05:00 pass), once, with the "replace" line and the reason line, and the run page then reads final and `sent: 'same'`; on a morning whose candle comes after 09:30, no message comes and the page shows `differs`.

## Where the build departs from the design

The eight points the plan lists ("Where the spec cannot be built as written"):

1. The smoke's day 11 candle at $9.30 sends no message: with the last close $9.00 the order lines were equal (the reference only moves the ladder, the mid-big cap and the range remarks, and none moved), so decision 6 applies and the 04:33 run stores the price without a replacement. `e2e-ib-candles-end.ts` sets day 11's 04:00 candle after the 04:30 pass to 5 cents under the plan's take-profit price ÷ 1.3 (computed from `tpOf`), so the take-profit gains the above-range remark and the lines differ; every other assertion of the spec's day 11 stands.
2. The pass's step stores before the loop also for a ticker whose run the pass then does not plan. Three tests the spec's table missed assert that such a pass stores and asks nothing more (`ib-day-retry.test.ts` 2: the close fetch fails; `ib-day-split.test.ts` 1: the safety-net hold), and the smoke's `e2e-ib-splits.ts` "until the job stores the day's reference price the plan is provisional" reads final at once. This is decision 4 as written (the pre-market price is the ticker's real trading of the day); the three tests and the smoke label changed with it.
3. Three web tests assert `ib.provisional` (the spec said none): `pages/IbRun.test.tsx`, `components/ib/IbLogEntry.test.tsx`, `components/ib/IbOrdersPanel.test.tsx`; each takes the new English text.
4. `ib-sim.test.ts` has two changed tests, not one line.
5. `ib-after-split.test.ts` 'a provisional row of the owner's resend does not hide the skip': under call A the owner's Resend at 10:00 is a `resend` row (a sent row), so the record after it sends nothing. The test keeps its intent (an old `provisional` row after the skip does not hide it) with that row inserted directly, as its sibling inserts a `resend` row, and the 10:00 Resend is a test of its own.
6. The smoke kit's pre-market prices (`PRE` of `e2e-ib-kit.ts`) get no addition for days 8, 11, 12 and 13: measured, no assertion of those days fails.
7. Task order: the send after a recorded split (decision 10) and the simulator (decision 14) were built with the storing rule (`referencePrice` loses the parameter `ensureReference` used; `ib-sim-parity.test.ts` compares the real run's no-price day, provisional from then on, with the sim's), and the button's stored branch and the route's order (decision 11) with the readings (the branch existed only because readings stored). Call A came before the storing rule so that the send after a split writes its final row kind once.
8. `ensureReference`'s log line: the spec drops the fallback but says nothing of what is logged; one `console.log` ("ib orders after a recorded split: no pre-market price for the day, the plan is provisional:") replaces the old `console.error` "no reference price ..., nothing sent", since orders may still go out.

Found during the build:

9. `ib-resend-provisional.test.ts` 'sendProvisional sends a provisional plan' (a test of Task 3, so the plan could not list it) asserted "They become final once a pre-market price is stored for the day."; it takes the new provisional text, as the listed tests of `ib-resend-changed.test.ts` and `http-ib-log.test.ts` do.
10. The smoke's day 11 no longer shows a gained day that changes nothing sends nothing (the spec's smoke section says "kept"): the same 04:33 run now gains day 10's afternoon and stores the day's reference, so the label "the 04:33 run fills in day 10's afternoon, which changes nothing: no message, no row" was replaced by the replacement story (an extra second message still fails its exact count). The rule stays pinned by `ib-after-candles.test.ts` 'a gained day that changes nothing sends nothing'.
11. The smoke checks the day-11 replacement message by its first three lines (the head, `ib-orders-replace`, `ib-orders-replace-provisional`), by the `ib-ref-premarket` line and by the absence of the provisional line, not whole against a message built from the plan.
12. `loggedRef` (`log-check.ts`) and `planView` guard a price of 0 or below (a state edited by hand) so that the engine's new `RangeError` cannot reach the check route.

Final review (one fix wave after the whole-branch review):

13. R1: inside a pass only the step before the loop stores. `planRun` and `waitingDay` read the day's reference with `ibRefPriceRepo.get` alone, so a price that appears between two runs' plans can no longer be stored by the second run while the first stays provisional for good; the next pass's step or candle run stores it and replaces every provisional run on the ticker once. `ib-premarket-pass.test.ts` 'no price all morning' asks the provider once in every pass (`[2, 3, 4, 5]` became `[1, 2, 3, 4]`).
14. R2: "Try fetching the current price" also replaces the other active runs on the ticker when its own insert stored the row (`fetchIbReferenceResult`'s `storedNow`, `replaceProvisional`, before 09:30 only; the pressed run's own send is unchanged).
15. M1: the pass registry, `ibMorningBusy` and `ibMorningIdle` live in `pipeline/ib-morning-state.ts`, which breaks the import cycle between `wire/ib-premarket.ts` and `pipeline/ib-day.ts` (`ib-day.ts` re-exports both).

Builder's calls the plan lists: `finalizePass` is the pass's loop over tickers, in `wire/ib-premarket.ts`, because `pipeline/ib-day.ts` was at 296 lines (271 after the final-review wave; the import is one-way since the pass registry moved to `pipeline/ib-morning-state.ts`, item M1 above); a pass's counts do not count the step's replacements, and the step's answer is logged by nothing; `ordersViewOf` puts `replacesProvisional` in the view only when it is true; `logPlan` sets `replacesProvisional = replacesSent && !plan.provisional && isProvisionalRow(newest sent row of the plan's day)`; only `referenceAfterCandles` awaits `ibMorningIdle` (the step inside a pass would wait on itself); the log prefix of the step is `[ib-reference]`.

## Known limits

- **Call A's boundary is a clock, not "the pass has served this run".** A "Resend" pressed in the seconds after 04:30:00, before the 04:30 pass reaches the run, writes a `resend` row, and that pass and the later ones then skip the run's checks for the day (the split-pending skip, the safety-net split hold, the expected-split and unsettled waits), as any sent row does.
- **Call B: a replacement is tried once, by the call that stored the price.** A replacement whose send failed (its `resend` row is written under the lock, the message goes out after it, so the page reads `same`), a run that was paused or blocked when the price was stored, and a plan changed afterwards by a typed fill (which resends nothing by design) are not sent again by a later pass or candle run; the page shows `same` or `differs` and the owner presses "Resend". The same holds after the same-lines case (decision 6): the step's only chance for the run passed with nothing to send.
- **A split older than the `5d` candle answer that stays pending is not seen by the candle step.** The pass still leaves the run unplanned while the split is pending (no provisional sent row exists to replace), and what is stored once it is recorded is today's trading, in today's basis.
- **A ticker with no price is asked once per pass and once per candle run.** Until a ticker's reference row exists, every pass asks the provider's pre-market price once in its step, and every candle run that stored the ticker asks once more (`storeReference`), so a ticker of an IB run with no stored 04:00 `pre` candle and no provider price asks up to once per candle run for the rest of the day; each request is bounded by the 15-second limit and they are serial inside the job. A lever if it shows: let the candle step take the candle only after 09:30.
- **The basis of a provisional reference after "fix shares and price" with no split row** (195.6, first half, group G4): a provisional reference is the replay's last close, which a `manual` correction does not convert.
- **A paused-only ticker is stored by the candle step alone.** The passes store for the tickers of active runs, as `askForSplits` lists them.
- **After 09:30 nothing is replaced by itself**; a 04:00 candle first stored at 09:33 replaces nothing.
- **`POST /reference` can answer 500 after it sent.** The read of the other runs on the ticker (`ibRunRepo.list()`, for `replaceProvisional`) comes after the pressed run's send and is not caught: if it throws, the price is stored and the pressed run's orders went out, but the answer is an error (no data is lost; a second press answers `final`).
- **`POST /reference` can answer `stored` with the price another writer stored** between its plan read and its own insert; harmless, because the send deduplicates under the run lock (`resendIfChanged`).
- **A "Resend" of a provisional plan before 04:30 of its order day (or the evening before) is a `provisional` row, not a sent row**, so that the 04:30 pass still plans and checks the run; the owner may therefore get the orders twice (once from the Resend, once from the 04:30 pass).

## What is left open

- After a settle, a confirm or a gained day, a provisional plan is still not sent (`resendIfChanged` refuses it to every caller but the send after a recorded split); a candidate for G6 if provisional days turn out to last.
- The simulator's day detail shows `ib.provisional` ("... the orders that replace these are sent to Telegram by themselves ...") for a day with no candle price, which does not fit a simulation (F11 of the pre-flight scan: accepted, the spec says the detail shows the provisional plan). Stored sims are never recomputed, and the light column `refSource` stays `last-close`.
- The type value `last-close`, the engine's `ref-fallback` warning and the split recorder's rewrite of a `last-close` row are reachable only through rows written before the deploy; their removal is a cleanup for G3 and G14.
- A split morning's other items (195.1 to 195.5, 195.7, 195.9 to 195.11) and the first half of 195.6 are G4's.
- #224: the owner's review of the four Korean texts (`ib-ref-premarket`, `ib-orders-replace-provisional`, `ib-provisional`, the web `ib.provisional`).

The minor findings of the reviews that were deferred, not fixed:

- Task 2: `logPlan` reads `latestForDate` also when `replacesSent` is false (one extra query);  the null and not-JSON branches of `isProvisionalRow` are untested.
- Task 4: `http-ib-reference-candle.test.ts` calls `orderDayPlan` outside `withRunLock`; its kept 09:00 reading duplicates the first GET test (the plan's F12 allowed it).
- Task 6: the test of the step's wait for a running pass uses a 20 ms timing.
- Task 7: the condition of `loggedRef` at `log-check.ts:40` is long.
- Final-review wave: the two-run test of `ib-premarket-pass-step-only.test.ts` catches the old loop by its provider calls (the old `planRun` asked again and stored); a stronger version would answer null to the step and to the first run's plan and a price to the second run's, so that the old code's stranded run itself is what fails.

## Measured

The blast radius the plan measured with a throw-away prototype on `62dba80` (the spec's commit on `main` 3e05891; baseline `bun test` 7545 pass / 380 skip / 0 fail, DB 7880 pass, smoke 1396, demo seed 195 checks): `bun test` 7496 pass / 380 skip / 40 fail (39 failing tests and `ib-reference-candle.test.ts`, which no longer loaded), DB suite 41 fail, smoke 5 failed labels (`e2e-ib.ts` day 6, `e2e-ib-splits.ts:216`, `e2e-ib-candles-end.ts` day 11 (2) and day 12 (1)). The 39 tests by area: the storing rule, the send after a split and the sim 13 + the file; call A 4; readings and the button 8; the pass's step 3; the candle step 0; the log check 1; the repository's answer 3 (2 unit, 1 DB); texts 7 server and package tests + 3 web tests found by grep.

At the end of this branch (HEAD of Task 10, `4c823fb`): `bun run typecheck` clean; `bun test` 7604 pass / 381 skip / 0 fail (the skips are the DB-gated files, which self-skip without `TEST_DATABASE_URL`; the one more than the baseline is the new DB test 'reference prices: two inserts at once: one row, exactly one inserted'); the DB suite 7901 pass / 0 fail when it was last run (Task 3, the last task that touched a repository); the demo seed (`bun scripts/demo-seed.ts st_demo_ib_g1 --at 2026-11-30T10:00:00-05:00`) 195 of 195 checks, the scratch database dropped afterwards.

After the final review's fix wave (`456c407`), run by the controller: `bun run typecheck` clean; `bun test` 7610 pass / 381 skip / 0 fail; the DB suite 7946 pass / 0 fail; the smoke `e2e OK — 1398 assertions passed`.

## Smoke

`TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` counts, by stage of this work:

- 1396 assertions at main, before this work.
- 1398 after the rewrites of the existing steps (final, at `4c823fb`): `e2e OK — 1398 assertions passed` (day 11 of `e2e-ib-candles-end.ts` 3 → 6, day 12 3 → 2, and the two one-for-one rewrites of `e2e-ib.ts` day 6 and `e2e-ib-splits.ts`).

The existing smoke assertions that changed: `e2e-ib.ts` day 6 (the plan is provisional on the last close: `provisional-close`, the `ib-provisional` line, no `ref-fallback` line, nothing stored); `e2e-ib-splits.ts` after "no split" (the plan is final at once, on the pre-market price the 04:30 pass stored before it held the run); `e2e-ib-candles-end.ts` day 11 (the provisional morning message; the 04:33 run stores the 04:00 candle as `premarket` and sends one message that replaces the provisional orders, a `resend` row stamped 04:33; the 05:00 pass sends nothing; both rows check `same: true`; the plan at 09:00 is final with `sent: 'same'`) and day 12 (the 04:33 run stores the paused run's ticker's reference and sends nothing; resumed at 07:15 the plan is final at once, the 07:29 and 07:30 labels are gone). Day 13 (the button) is unchanged.

## PR closing list

Closes #210 (its one item: the route answers `too-early` before `morningIdle` and `askSplits`, pinned by 'at 04:10: too-early ...' and 'a paused run pressed at 04:10 ...' in `http-ib-reference.test.ts`). #141, #143, #156, #195, #199, #200, #201 and #202 stay open with the items named at the top. #224 (the Korean texts) is referenced, not closed.
