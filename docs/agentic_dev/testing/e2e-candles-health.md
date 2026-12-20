# Testing: Candle health and the split calendar's refusal in the smoke
Scope: steps 17 and 18 of the operator smoke (G11b): CHLT, a ticker whose candle fetches fail and recover, and RFZ, the split calendar's refusal of a list that dropped most of its rows and the owner's answer to it.
Read with: [README.md](README.md), [e2e-candles.md](e2e-candles.md) (the fake chart endpoint and the candle job's runs), [e2e-calendar-and-sim.md](e2e-calendar-and-sim.md) (the split calendar's fake list), [../shared/candles-health.md](../shared/candles-health.md), [../shared/split-calendar-refusal.md](../shared/split-calendar-refusal.md).
Main code: `scripts/e2e-candle-health.ts`, `scripts/e2e-split-calendar-refusal.ts`, `scripts/e2e-price-bars-kit.ts`

## CHLT: a failing ticker and a recovered one
- Files: `scripts/e2e-candle-health.ts`, `scripts/e2e-price-bars-kit.ts`

Step 17, after IBSC (`checkLastSteps` in `scripts/e2e-last-steps.ts` calls `checkCandleHealth` with the pool `db.$client` that `scripts/e2e.ts` hands it), on one ticker of its own (CHLT, `CHLT: 180` in the fake provider's table, now 210 trading days long) over Monday 2027-11-01 to Wednesday 2027-11-03 (EDT; the clock goes forward from IBSC's 2027-10-21). It builds its own kit (`makeKit`) with the run lists emptied (`only(…, () => false)` on the three run repositories), `simTickers` answering nothing (an earlier story's simulation ticker, SIMC, would be collected otherwise), the owner's list `chlt` alone (`PUT /api/settings`) and no split calendar, so no stale line can join a message. The provider's `fail` set answers 500 to every chart request for a ticker in it. The run is the real candle job over the real repositories and notice; the status route is the real router, once as served and once built anew.
- Mon 04:33: CHLT is stored from its 5-day answer, alone, and nothing is sent. 08:03: the 60-day backfill is marked and the state is `ok`.
- From 09:03 CHLT is in `fail`. After the 09:03, 09:33 and 10:03 runs the stored outcome is `failed` with the streak 1, 2, 3, the status route reads `ok` and nothing is sent. After the 10:33 run (streak 4) it reads `failing` with why `request-failed`, the day's one message is exactly `bars-failing` naming CHLT, and a `priceBarsRouter` built anew answers the same.
- 11:03, CHLT out of `fail`: stored, `ok`, `fail_streak` 0, still the one message.
- Tue 08:03: the past candles are answered at 2 times (`scale`): the run holds CHLT (`terms-changed`) and the day's message is exactly `bars-terms-changed` naming CHLT. 08:33, in the stored terms again: released, `ok`, `released_at` on record, no message yet (the day's was sent).
- Wed 04:33: the message is exactly `bars-released` naming CHLT, once. 05:03: nothing is sent and `released_at` is null.

The story ends with step 18, and then deletes CHLT's rows in `price_bars` and `price_bar_tickers`, the RFZ and CHLT rows of `split_calendar` and the settings key `splitCalendarRefusal` (through the pool, in a `finally` after the HTTP clock and the owner's list are put back), and checks that nothing is left.
- Code: `scripts/e2e-candle-health.ts` (`checkCandleHealth`), `scripts/e2e-price-bars-kit.ts` (`makeProvider`, `makeKit`)
- Spec: `docs/superpowers/specs/2026-12-10-candle-health-design.md` ("The smoke")

## RFZ: the split calendar's refusal
- Files: `scripts/e2e-split-calendar-refusal.ts`

Step 18, called by `checkCandleHealth` before its clean-up, over Monday 2027-11-08 and Tuesday 2027-11-09 (EST). It uses the split calendar kit's fake list (`makeList`) behind the real reader (`calendarDeps`) on the same story, tickers RFZA to RFZL (one entry a day from 2027-11-11 to 2027-11-23, none on the 16th) and CHLT (on the owner's list, dated 2027-11-16: five trading days after the story, so the Tuesday candle run looks for no factor of it), 13 upcoming rows. The story wraps the deps' `send` to keep the question's buttons (the kit's own send keeps the text only), presses the buttons through `makeSplitCalendarActions` over `answerRefusal` (replies kept) and posts through the HTTP app with `answerRefusal` set for the step; it also takes the story's one log line (`read refused`) and passes every other line on.
- Mon 04:15: 13 rows stored, none missed, read time stored, no state; the one message is CHLT's advance notice.
- Mon 12:15: the list lacks 8 of the 13 (CHLT among them) and adds RFZN: `refused`, RFZN has no row, the 8 keep `missed` 0, the read time is still 04:15's. The log line names 8 of the 13 and held 8. The state has a 12-hex token, `missing` 8, `listed` 13, CHLT first among the examples; one `calendar-refusal-question` message, whole ("lacks 8 of the 13", five examples and "and 3 more"), carries `sc:a:<t1>` and `sc:k:<t1>`.
- Mon 20:15: refused again, no second question, the token stays.
- Keep: the press replies `calendar-refusal-kept`, the board's `refusal.answer` is `keep`.
- Tue 04:15: refused, nothing stored, no question. 08:03: the candle run's daily message is exactly `bars-calendar-kept` (dated 2027-11-08, 8 missing): no stale line.
- Stale: a well-formed made-up token (`000000000000`; a token that is not 12 hex is ignored by the bot and 400 on the route) replies `calendar-refusal-stale` with the "newer" state and changes nothing; the route answers 409 `stale`.
- Accept: the current token. One fresh read runs at once (`asked` grows by one) and is applied in full: RFZN stored, the 8 gain one miss each, the read time stored; the state is gone, no `calendar-refusal-ended` is sent, the reply is `calendar-refusal-accepted` naming 8.
- Tue 12:15: the same list: the 8 turn gone (`missed` 2) and no question goes out (they are no longer listed with `missed` 0); CHLT's announced entry gives one `calendar-split-gone`.
- Code: `scripts/e2e-split-calendar-refusal.ts` (`checkSplitCalendarRefusal`), `scripts/e2e-split-calendar-kit.ts` (`makeList`, `calendarDeps`)
- Spec: `docs/superpowers/specs/2026-12-10-candle-health-design.md` ("The smoke")

The two steps add 42 assertions to the smoke (1620 before, 1662 after).
