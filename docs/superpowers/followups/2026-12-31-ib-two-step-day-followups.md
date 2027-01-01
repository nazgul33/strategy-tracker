# The IB day in two steps, PR 1 of 3 (the stored day plan): followups

Spec: `docs/superpowers/specs/2026-12-31-ib-two-step-day-design.md`, cut `docs/superpowers/plans/2026-12-31-ib-two-step-day-cut.md`, plan `docs/superpowers/plans/2026-12-31-ib-two-step-day-pr1.md`. The as-built rules are in [the day plan](../../agentic_dev/strategies/ib/day-plan.md), [a cancelled day](../../agentic_dev/strategies/ib/day-cancel.md), [the market-closed day](../../agentic_dev/strategies/ib/market-closed.md) and [the 04:30 job](../../agentic_dev/strategies/ib/morning.md).

## Known limits
- "Resend" and the retry word the state stored when the day was fixed, in the language set now: a take-profit reached or booked since is not mentioned, and a booked share count named in the first message is not repeated: `apps/server/src/wire/ib-stored-send.ts`.
- "The market is open": a closed answer is in memory only, so after a restart and until a pass asks again (never from the cutoff on) a write, a recorded split or a calendar read can send first orders to an unmarked run: `apps/server/src/domain/ib/closed-answer.ts`.
- After a restart on a day answered "closed", a failed ask of the outside calendar counts as open and the pass serves every run: `apps/server/src/pipeline/ib-market-closed.ts`.
- A start-up pass from 07:00 on that finds every run served answers `idle` without asking the outside calendar, so a closed answer is not noted again after that restart: `apps/server/src/pipeline/ib-day.ts`.
- A cancel message that reached no chat is repeated by the passes only: not after the day's last pass (the run page says the orders are void): `apps/server/src/wire/ib-day-cancel.ts`.
- Nor is it repeated once the run is closed: the passes list only active and paused runs: `apps/server/src/pipeline/ib-day.ts`.
- Closing a run after its orders went out sends no cancel message; only a split and the owner's pause do: `apps/server/src/domain/ib/runs.ts`.
- After the last pass (15:00, or 12:00 before a 13:00 close) nothing sends first orders by itself to a run with no part: one resumed then has no way to them until the close, one skipped for no price only through a later write or split event. PR 2 adds a retry: `apps/server/src/wire/ib-waiting-send.ts`.
- An orders send slower than the 120-second send-turn limit can arrive after the cancel message of a pause made meanwhile: `apps/server/src/domain/send-turns.ts`.
- The settle dialog is not available for a cancelled day: a fill made before the cancel is booked by "Add fill" or a confirmed screenshot row; "Filled as assumed" books nothing for it, and a settle by hand is refused `ib-day-not-assumed`: `apps/server/src/domain/ib/settle.ts`.
- A take-profit told before its day was cancelled keeps its mark and no line takes it back (the cancel message tells him to add a fill made already): `apps/server/src/wire/ib-take-profit-notice.ts`.
- A calendar entry or a pending split that appears after the orders went out tells the owner nothing until the split is recorded, entered or removed: `apps/server/src/wire/ib-day-cancel.ts`.
- A cancel or jump hold that fails, or is cut off, after the day's last pass is not repeated that day: `apps/server/src/wire/ib-due-cancels.ts`.
- A removed split that the run had answered when the day was fixed is not derived: if the removal's cancel fails, no pass makes up for it: `apps/server/src/wire/ib-due-cancels.ts`.
- A repeated cancel message of a run held for a suspected split says that the price moved like a split, whatever raised the hold: `apps/server/src/wire/ib-day-cancel.ts`.
- A run resumed on the day its pause cancelled, whose stored price is in a split band, is held, and the hold message lists the cancelled orders to cancel once more: `apps/server/src/wire/ib-split-jump.ts`.
- A run blocked `split-jump` but not held has no "no split" and no "fix shares and price" for that day: `apps/server/src/wire/ib-split-jump.ts`.
- A pass that is first to tell of orders that differ for another cause (a corrected close, removed candles, a deploy during the day) uses up the day's one notice, which says "the books": `apps/server/src/wire/ib-after-write.ts`.
- A crash between a delivered notice and its `changed` row repeats the notice once after a restart; a mark that could not be removed after an untold notice leaves the owner untold until a restart: `apps/server/src/wire/ib-after-write.ts`.
- A day whose backfill fails at start-up has no parts and only a log line; each start tries again, and an open day drops out of the assumed books meanwhile: `apps/server/src/domain/ib/plan-backfill.ts`.
- Today's such day, after a start between 04:30 and the close, can be planned and sent a second time, possibly with other orders: `apps/server/src/domain/ib/plan-backfill.ts`.
- A deploy between the morning send and the close gives that day its parts from its newest sent row; a different engine result then raises the plain notice: `apps/server/src/domain/ib/plan-backfill.ts`.
- A day sent before the stored plan with different take-profits keeps only the newest: an earlier one that filled is no longer seen, and an unsettled day is no longer assumed sold on it: `apps/server/src/domain/ib/plan-backfill.ts`.
- On such a day, if the newest row was sent before 09:30, the day's high can answer `filled` where the rows answered `uncertain`: `apps/server/src/domain/ib/day-judgement.ts`.
- A day sent before the stored plan whose two sent rows name different cycles shows the first cycle's row with "—" and no send time: `apps/server/src/domain/ib/cycle-days.ts`.
- An old day sent on the last close cannot be sent again; a `resend` row of changed orders from an earlier version has no parts, and a day with no part is not retried: `apps/server/src/wire/ib-stored-send.ts`.
- A ticker of paused runs only has no reference price stored by itself, so no same-day split-fraction notice (the next day's closes comparison covers it): `apps/server/src/wire/ib-price-today.ts`.
- A day with no orders makes every booked fill that is not a screenshot fill loose, so each new row of that side is marked: `apps/server/src/domain/ib/pending-labels.ts`.
- After a "now" save of the reverse setting the save's lock is released before `afterWrite` takes its own, so another write can land between them: `apps/server/src/http/routes/ib-settings.ts`.
- A fall or rise within a day that looks like a change of terms drops the day's candles; its take-profit is then judged by the daily high, even a high reached before the orders were fixed: `apps/server/src/domain/ib/candle-check.ts`.
- A changed close or high of a settled day that moves today's orders (reverse mode's star price) is told only at the end of a later pass, if one runs: `apps/server/src/wire/ib-after-candles.ts`.
- A ratio the provider flips back and forth is amended and announced each time: `apps/server/src/wire/ib-after-split.ts`.
- Telegram is best effort: a failed skipped-day, waiting, paused, final or split message shows in the server log only, and the candle collect route still waits for a running morning pass: `apps/server/src/wire/ib-orders.ts`.
- A swept or timed-out `none` row may have reached the owner, who then gets the message twice; after the cutoff an undelivered day is sent again only by "Resend": `apps/server/src/domain/ib/delivery.ts`.
- The `split-fraction` mark is read, sent and put in separate steps, so two concurrent senders can both send: `apps/server/src/wire/ib-split-fraction.ts`.
- The day-price writers read, then write, with no lock: two racing writers can miss a change report, and a restart loses the queued after-closes steps: `apps/server/src/wire/ib-after-closes.ts`.
- The day hold is lifted after the fix transaction, so a process kill between the two leaves a fixed day held: a later pass or "Resend" lifts it, after the day's last pass only "Resend" (the reverse replay skips a held day): `apps/server/src/domain/ib/fix-day.ts`.
- The closed-market message is not repeated when its send fails (the once-a-day claim is used up before the send); the run page still offers the button: `apps/server/src/pipeline/ib-market-closed.ts`.
- A write made while the day's first orders message is still undelivered raises the plain notice at once, and the pass that then delivers the orders adds no remark: `apps/server/src/wire/ib-after-write.ts`. Holding the notice back on `dayDelivery(...).retry` alone would also silence it after the day's last pass, and while a split is pending or expected, when nothing delivers the orders.

## Follow-ups
- The price-of-today tests have no negative, non-numeric or empty-answer close, and do not pin the inclusive edges 04:00 and 15:59: `packages/market-data/test/price-of-today.test.ts`.
- `candlePriceOfToday`'s second `session === 'post'` test is unreachable and only narrows the type: `apps/server/src/domain/ib/reference-price.ts`.
- The comment of `splitSuspected` still says "as soon as a pre-market price is stored": `apps/server/src/domain/ib/split-check.ts`.
- `nowTime` is still sent on the wire and no web code reads it: `apps/server/src/domain/ib/view.ts`.
- `askTickerSplits` is exported only for a test: `apps/server/src/pipeline/ib-day.ts`.
- With no allowed chat, `ib.assumed.resultSent` says the orders went out to Telegram and the run page does not flag them: `apps/web/src/i18n/en.json`.
- A reverse question left open while the day gets fixed shows no fixed-day line, and a paused run never calls the check, so a reverse change to a run still paused on a cancelled day gets no date line (an active run's save does show it): `apps/web/src/components/ib/IbSettingsModal.tsx`.
- A jump found after a split already cancelled the day tells the owner to cancel a second time: `apps/server/src/wire/ib-day-cancel.ts`.
- A suspect day that the latest cycle does not assume still turns off the passes' jump check (skip it only when the cycle assumes one of the days): `apps/server/src/wire/ib-due-cancels.ts`.
- A split fixed on and then entered within one second is missed if its cancel also fails: `apps/server/src/wire/ib-due-cancels.ts`.
- `markCancelled` (`apps/server/src/domain/ib/cancel-day.ts`) and `ibDayCancelRepo.put` are called only by tests: `apps/server/src/domain/ib/repo-types-plan.ts`.
- The Close dialog does not say that the orders still stand at the broker (`ib.closeAssumes`; with planner's call 35): `apps/web/src/components/ib/IbStatusConfirmModal.tsx`.
- `ib.settingsSavedDiffer` blames the settings also when an earlier booking caused the difference, and omits that the fee rate applies at once, while `ib.ordersDiffer` and `ib-books-changed` say "books" after a settings save: `apps/web/src/i18n/en.json`.
- `ib.marketOpen.noOrders` points to a Telegram message that a second press does not send, and `ib.marketOpen.sent` shows for a day fixed with no orders: `apps/web/src/components/ib/IbOrdersPanel.tsx`.
- `/status` does not mention a day cancelled before a same-day resume, and `/orders` never says that a day differs: `apps/server/src/wire/ib-status.ts`.
- `ib.blocked.unsettledClose` on a fixed day says the next cycle's orders go out once the day is settled; they come the next trading morning: `apps/web/src/i18n/en.json`.
- The split hold and cancel texts are not chunked: at the 30-row ladder maximum, with a 128-character name and a remark on every line, they stay near 3,300 characters, under Telegram's 4,096; a higher row limit needs chunking: `packages/telegram/src/ib-day.ts`.
- `ib.pauseVoids` says "Today's orders were sent" also when the orders message reached no chat (the pause cancels that day too): `apps/web/src/components/ib/IbStatusConfirmModal.tsx`.
- The cancel message of a suspected split ends with `ib-split-answer`, which opens "No orders today." right after the list of today's orders to cancel: `packages/telegram/src/ib-day.ts`.
- Before today's close "Add fill" prefills the previous trading day (`fillDay`, `apps/server/src/domain/ib/order-day.ts`, sent as `fillDate` by `apps/server/src/domain/ib/view.ts`; the cycle's start date when that is later), and `apps/web/src/pages/IbRun.tsx` puts today instead only while today's take-profit is assumed, which a cancel ends (`earlyDaysOf`, `apps/server/src/domain/ib/assumed-early.ts`): on a cancelled day, an owner who follows "If one of them filled already, add the fill on the run's page." gets the previous day prefilled and must change it.
- A candle hold and a split recorded within the same second leave the ticker held (`apps/server/src/domain/hold-adjusted.ts` compares to the second, strictly; a documented rule; the e2e story moves the hold back for that reason): not reachable in practice, noted because the smoke met it about one run in ten before the story was fixed.
- A pause that cancels nothing is still two writes (the owner's hold, then the status): `apps/server/src/domain/ib/runs.ts`.
- The `split-pending` and `split-expected` skip heads say the orders "go out by themselves" without naming the day's close: `packages/telegram/src/i18n-ib.ts`.
- `checkOnBooks`, `takeProfitOn` and `afterBuys` repeat `checkOrders`, `tpOf` and the average loop: `scripts/e2e-ib-candles-kit.ts`.
- The daylight-time `clock` helper is copied into four stories: `scripts/e2e-ib-split-morning.ts`, `scripts/e2e-ib-split-amend.ts`, `scripts/e2e-ib-delivery.ts`, `scripts/e2e-ib-final-day.ts`.
- The demo seed's `morningOf` passes no `now`, so seeded days carry the seed's run time as their sent moment (the kit's clock assumes UTC-5: check summer time when passing it): `scripts/demo-seed-kit.ts`.

## Carried into PR 2
- An undelivered message of a limit-only day is never retried (only a fixed close part leads to `sendAgain`): `apps/server/src/pipeline/ib-day-run.ts` (`planRun`).
- "Resend" lifts the day hold when only the limit part is fixed: `apps/server/src/wire/ib-stored-send.ts` (`logStoredDay`).
- `fixDayLocked` answers `already` for any part, where the close part must be let through: `apps/server/src/domain/ib/fix-day.ts`.
- No test can fail on `liftDayHold`'s `part === 'close'` condition (add one that fixes only the limit part): `apps/server/src/domain/ib/fix-day.ts`.
- `ib-unsent-final` ("Today's orders were not sent") is false for a limit-only day and needs its own wording: `apps/server/src/pipeline/ib-day-skip.ts` (`unsentAtFinal`).
- A sent row with no parts reads as not undelivered: `apps/server/src/domain/ib/delivery.ts`.
- The log check of a `limit` row, while the close part is not fixed and the day hold stays, reads the day as held from the next trading day: `apps/server/src/domain/ib/log-check.ts`.
- `marketClosed` stays true until the close part is fixed, so it can stand beside a sent limit order: `apps/server/src/domain/ib/runs.ts`.
- A ticker of paused runs only gets no stored reference; "split detection keeps running" during a pause is PR 2's: `apps/server/src/wire/ib-price-today.ts`.

## Carried into PR 3
- `ib.marketClosed` ("so no orders were sent") is false once a limit part can be fixed while the day is answered closed: `apps/web/src/i18n/en.json`.
- On a limit-only day `orderDayWarning` is silent for a fill that matches the close orders' quarter sell: `apps/web/src/components/ib/ibFillWarning.ts`.

## Questions for the owner
Planner's calls of the cut, his to overrule (`docs/superpowers/plans/2026-12-31-ib-two-step-day-cut.md`):
- Call 32: a split cancels a day whose plan differed already for another reason (a late fill, a missing close; entered splits too). Keep?
- Call 35: closing a run after its orders went out sends no cancel message. Keep?

Open from the build:
- A calendar entry or a pending split that appears after the send tells nothing until the split is recorded, entered or removed: should the orders be cancelled earlier (`apps/server/src/wire/ib-day-cancel.ts`)?
- The outside calendar's "closed" answer is kept in memory only, so after a restart first orders can go out on a day already told as closed: a failed ask counts as open and the pass serves every run, and until a pass has asked again (never from the cutoff on) a write, a recorded split or a calendar read can send them to an unmarked run that an earlier pass that day skipped or whose split hold of that day was released. Store the closed day in a `settings` key (`apps/server/src/domain/ib/closed-answer.ts`)?
- A day sent by the old version whose start-up backfill fails could be sent twice after a first start between 04:30 and the close. This was accepted with the deploy check below, no guard. Keep it so, or add a guard in the fix path (`apps/server/src/domain/ib/fix-day.ts`)?
- Should "Add fill" prefill today on a day whose orders were cancelled (in this design's PR 3, the web, or earlier)? Today, until today's close, it prefills the previous trading day (`fillDay`, `apps/server/src/domain/ib/order-day.ts`).

## Deploy
- Before the deploy, look (read-only) at production's `ib_day_logs` rows of kinds `morning` and `resend` per trade date (a day with two differing sends keeps only the newest one's orders after the backfill) and at `ib_settled_days` for the one closed run: production has only two IB days, of one closed run.
- Make the first start outside 04:30 to the close (New York) of a trading day.
- If the backfill's first query fails, every run sent that morning is exposed to a second send, not one; the rule above and the log check below stand: `apps/server/src/domain/ib/plan-backfill.ts`.
- Then check the log for `[main] ib day plans: {n} parts written` and for no `[main] ib day plan not written: run {id}, {date}: …` or `[main] IB day plan backfill failed (continuing): …` line: [migration 0061](../../agentic_dev/shared/migrations.md).
