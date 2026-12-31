# The IB day in two steps, with orders that are final (the IB simplification) — Design

Owner's decisions, 2026-12-30 and 2026-12-31, against `main` at `d1468361`. This is the first of three pieces of work the owner ordered:

1. **This design**: Infinite Buying sends its orders in two steps a day, and an order that went out is never replaced.
2. The candle source: the trading platform takes precedence over Yahoo for stored candles when an account is registered and usable (its own
   design, written later; see Left open).
3. PR 4 of the trading platforms (`docs/superpowers/specs/2026-12-20-trading-platforms-design.md`): the app places the orders at Meritz itself,
   Infinite Buying first.

A read-only map of today's code against these rules was made before this design (not committed). Every finding this design relies on is
restated where it is used. Truth order for the builder: code, then agent docs, then this design's "As built today" notes.

## Intent and why

Today the app plans an IB run's whole day at 04:30 New York and sends it in one message. The plan needs a "reference price" for the ticker. When
none is known at 04:30 the plan is *provisional* (it stands on the last close) and the orders are sent again when the price arrives before 09:30.
Orders are also sent again whenever the day's plan changes after it went out: after a settle, a booked screenshot, late candles, a setting, a
split answer, a restart. The owner then holds two or three versions of a day's orders and must work out at the broker which one stands.

The owner will soon let the app place these orders at a broker. An order placed there cannot be "sent again"; it can only be left or cancelled.
So the rule for every IB run, starting now while he still places by hand, becomes: **an order that went out is final for the day; orders are
only added or cancelled.** To make that safe, nothing goes out before the app has what it needs to be sure of it:

- the **take-profit** (the limit sell) goes out once, when split monitoring and a price of today have both succeeded;
- the **close orders** (everything that executes at the close) go out once, later, when a 30-minute candle that closed at 10:00 or later gives
  the price they are shaped by;
- a day that cannot be made sure of by 10:00 **pauses the run**, and it stays paused until the owner acts.

Success is: the owner never again gets a replacement of orders he already placed; on a normal day he gets exactly two order messages, and the
second one is the whole day on one screen; and PR 4 can place from the same stored plan without a rule of its own.

## Goals, non-goals, anti-goals

Goals:
- The IB day in two steps (take-profit, then close orders), each calculated once, stored once and sent once.
- The 10:00 pause with its three options, and a pause that lasts until the owner acts.
- A stored plan of the day in a table of its own, which every reader of "the day's orders" uses.
- The removal of provisional plans, of the automatic replacement, of "Try fetching the current price" and of every sender that sends changed
  orders again.
- The same rules in the IB simulator for the price that shapes the close orders.

Non-goals (not in this project):
- Placing, cancelling or reading orders at a broker; account runs; "no assumed fills" and the 20:00 settle (PR 4).
- A change of the candle collector or of its source (the second piece of work). This project reads the candle store as it is.
- Mean reversion and Value Rebalancing. No shared table changes shape; the new table carries the `ib_` prefix.
- A change of the IB method itself: the star price, T, the quarter sell, the take-profit's price and share count, reverse mode's rules, the
  budget. Only *which price* shapes the close orders, and *when* each part is fixed, change.

Anti-goals (these would make it a failure even if it works):
- A second version of orders already sent, under any name: a "preview" of the close orders on the pre-market price, a corrected table after a
  settle, a recalculated take-profit inside the second message.
- A take-profit sent "blind": before both checks passed, or on a fallback price.
- A reader that still takes "the newest sent log row" for the day and so quietly loses the take-profit (no fill assumed, a real fill labelled
  "not expected") once a day has two sends.

## The owner's decisions (binding)

1. **Order of checks.** Split monitoring runs first, then the price probe. The take-profit is triggered when both split monitoring and the
   price probe were successful. It is never sent blind.
2. **The 10:00 pause.** If the day's plan is not clear by 10:00 New York, the run is paused. The owner gets three options: retry the probe and
   the order; set until what trading date the run is paused; add a split manually. A paused day sends nothing at all, close orders included.
3. **Anything that blocks pauses.** Anything that blocks the plan at 10:00 pauses the run, not only the two checks: a split check that has not
   passed, no price of today, yesterday's close missing, a cycle end that rests on an assumption, no funds. One rule.
4. **The pause lasts until he acts.** The run stays paused until the owner acts; it does not end by itself the next morning. While a run is
   paused, candle collection and split detection keep running, and detected events are notified to him.
5. **The probed price is any price of today**: the newest pre-market price at the time of the probe, and after 09:30 a regular-session price
   too.
6. **The close orders' price.** The "big number" price comes from a 30-minute candle that closes at 10:00 New York or later. The first
   successful candle probe between 10:00 and 15:00 triggers the close-order plan (and, on an account run in PR 4, its placement).
7. **Collection and probe are separate.** Candle data collection is independent of the runs' candle probe: it runs through the whole
   pre-market, main market and after-market whatever any run needs. The tasks for the order plan and the orders run right after a collection
   run, when one is needed.
8. **No candle, no close orders.** If no candle probe has succeeded by the cutoff, no close orders go out; the owner is told, with a retry
   button that works until the cutoff.
9. **The cutoff.** Automatic close-order sends run through the collection run at 15:03 (the candle that closes at 15:00). The retry button
   works until 15:30. After the cutoff nothing is sent for the day.
10. **Final for the day.** An order that went out is final for the day; safety events only cancel; orders are only added or cancelled.
11. **Books that change after a send: final regardless.** When the books change after a table went out (a late or corrected fill, a settle
    that differs from the assumption, late candles, a setting, a split answer), the table stays as sent and he gets a notice that it no longer
    matches the books. No corrected table is sent.
12. **Only a split says "cancel".** Only split events produce a "cancel these orders" message. Every other book change gets the plain notice,
    and the owner follows up by hand. Amended by decision 17: his own pause says "cancel" too.
13. **The close orders' books.** The close orders are calculated from the books as known when they are triggered: everything booked for
    earlier days up to that moment. The take-profit sent earlier stays as sent.
14. **The two messages.** The first message carries the take-profit plus the figures already certain. When the close-order plan is ready, the
    second message repeats the data, including the take-profit order already sent (or the fact that there is none).
15. **The simulator.** It follows the same rule for the close orders' price. On a simulated day that has 1-hour candles only, the price is
    the close of the first regular candle (09:30 to 10:30), the 10:30 price.
16. **The stored day plan.** The day's plan is stored in a table of its own (the cleanest model), chosen against the directing session's pick
    of keeping the day log as the record. See Approaches.
17. **Pausing by hand cancels the orders already sent out** (given with his approval of the plan, 2026-12-31). A manual run (the owner places
    the orders, every run of this project) is notified that he has to cancel the orders. A semi-automatic run gets the notification and
    buttons, and an automatic run is notified after the cancellation; both come with PR 4. This amends decision 12: a split and the owner's
    own pause say "cancel". It replaces call C11.

## Readings and calls of the directing session (stated to the owner; he did not correct them)

These are not his words. A builder may rely on them; a reviewer should know they are calls.

- C1. **"Split monitoring succeeded"** means all of: the provider was asked for the ticker's splits and every reported split is recorded; no
  split the calendar expects is unanswered; the stored closes show no jump; the pair and books checks pass; and, once the price is in, the
  price of today shows no jump against the last close.
- C2. **The gate is the same on every day and for every run**, also on a day with no limit take-profit (a cycle's first buy, reverse mode, a
  take-profit of type `loc`). Such a day still gets the first message, so that a morning with no first message always ends in a pause message
  at 10:00.
- C3. **The candle's close replaces the reference price everywhere in the close orders**: the first-buy price (+10%), the mid-cycle cap
  (+15% when the buy price is more than 30% above it), the same cap on a reverse day's buy, the ladder's lowest row (-30%), and the range marks
  on every order that executes at the close. The price of today keeps two jobs: the jump check and the range mark on the limit take-profit.
- C4. **Today's own fills never move today's plan**: a take-profit that fills at 09:45 does not change that day's close orders (as built:
  `ibReplay` leaves out fills dated the plan's day).
- C5. **"Retry" and "Resume" run every check again.** When the checks pass, the run is active and the parts still due that day go out. When
  they fail, the run stays paused and says why. A split added by hand is followed by the same checks. After the day's cutoff, or on a day that
  is not a trading day, "Resume" simply ends the pause and the next trading morning starts as usual.
- C6. **The date of option two is the last paused day**; the run is active again from the trading morning after it. With no date the pause has
  no end. Setting a date counts as acting.
- C7. **A day whose close orders never went out is held**: it does not count as a day of the cycle in the replay (in reverse mode this keeps a
  missed day 1 for the next trading day). A take-profit that did go out on such a day is still judged and can still be assumed filled.
- C8. **The retry button for close orders** asks the collector for that one ticker once and then reads the store.
- C9. **The take-profit repeated in the second message is the stored one, unchanged.** When the books changed since it was fixed, one line says
  it no longer matches them.
- C10. **"Resend" repeats what was sent, word for word.** It never plans.
- C11. Replaced by decision 17. As first written: the owner's own pause, pressed after the take-profit went out, stops that day's close
  orders and the take-profit stays his to cancel. Now: his pause on a day with a fixed part, pressed before that day's close, sends the cancel
  message for the orders sent and writes the day's cancel mark (C23), the pause holds from today, and nothing more is fixed that day, also
  when he resumes the same day (C15). A pause pressed after the day's close, or with no part fixed, cancels nothing. His resume on a day with
  no cancel mark is the path of C5.
- C12. **A simulated day with no candle at all has no close orders**, as a real run, and the result page shows the number of such days.
- C13. **`ib-waiting-after-candles`** (late candles show yesterday's take-profit filled after today's orders went out) is a finished cycle, not
  a split, so under decision 12 it loses its cancel wording and becomes the plain notice.
- C14. **Early-close day (13:00).** The 10:00 pause is unchanged; automatic close-order sends run through the 12:03 collection run and the
  retry button works until 12:30, that is 30 minutes before the close on both kinds of day.
- C15. **After a split's cancel message nothing more is fixed that day**; the next orders are the next morning's.
- C16. **Days before this change** get their plan rows by a one-time backfill from their newest sent log row, so that there is one way of
  reading a day. Production holds two days of one closed run.
- C17. **When the first close-order try fails** (10:03), the owner is told once, with the cause and the retry button, and the automatic tries
  go on; if the 15:03 try fails too he is told a second time that the button works until 15:30.
- C18. **The plain notice of decision 11 goes out once per run and day.** The run page shows the mismatch for as long as it lasts.
- C19. **The date option exists on the 10:00 pause only**, not on the owner's own pause.

Calls made after the builder check (2026-12-31), handed to the owner with this document:

- C20. **Each part is planned from everything known at the moment it is fixed: the books and the settings.** Nothing is frozen with the limit
  part. A setting saved at 07:00, after the first message, shapes the 10:03 close orders; a setting saved after a part was fixed applies to
  that part from the next morning. The reverse choice "from now" means the close part of today when it is not fixed yet, else the next day.
- C21. **What ends the 10:00 pause.** Only these: "Retry", "Resume", the date, a split added by hand, and the owner's answer to a split
  question (each followed by the checks of C5). A settle or another booking alone does not end it, as the owner accepted with decision 3; its
  confirmation offers "Retry" when the run is paused at 10:00. A cause that clears without him after 10:00 (the provider reports the split,
  the close arrives, a split hold is released by a recorded split) leaves the run paused under the 10:00 pause: he is told, with "Retry".
  Before 10:00 nothing of this applies: the run is active and the gate's tries go on.
- C22. **What the owner hears before 10:00.** A block he can clear himself (a cycle end that waits for his settle, a split question, no
  funds) is told at the first try that finds it, once a day, with its buttons as today, and the text says the run is paused at 10:00 if it
  is not cleared. A block that only waiting clears (no price of today yet, yesterday's close missing, a reported split not recorded yet) is
  not told before the pause message. A write of his before 10:00 that may clear a block (a settle, an answer, a booked fill) triggers a try
  of the gate at once, so the first message follows his action and not the next half hour.
- C23. **The cancel mark.** A cancel message (a split's, or the owner's own pause under decision 17; the mark says which) writes a mark for
  the run and day, in a record of its own (the parts are not touched).
  A day with the mark has no orders for every reader: nothing of it is judged or assumed filled, a fill that arrives anyway is the owner's to
  book, the day is held in the replay (C7), and no part is fixed after it (C15). The run's status is what the split check makes it (a jump
  pauses it with its split hold, as today; a split recorded with no hold leaves it active). PR 4 cancels at the broker from the same mark.
- C24. **One cycle per day.** If at the close step the books belong to another cycle than the limit part's (yesterday's sale was booked in
  between and the next cycle opened), no close part is fixed that day: the owner gets the plain notice, and the new cycle's first orders are
  the next morning's. This is what the owner was told with decision 13 ("if the newer books show that the cycle already ended, no close
  orders go out and you are told"); it costs the new cycle one day.
- C25. **A day the outside calendar says is closed** stays as built: no step of this design runs, nothing is written, no run is paused, and
  the owner is told once (`ib-market-closed`). The way out when that calendar is wrong was "Resend", which no longer plans; in its place
  that message and the run page offer "the market is open", which runs the day's steps for the run despite the answer.
- C26. **A run created or resumed during a trading day** goes through the gate at once. Blocked before 10:00, it waits for the tries like
  any run; blocked from 10:00 to the cutoff, it is paused like any run; after the cutoff it starts the next trading morning.

## As built today (what the change meets)

- **The job.** `runIbMorning` (`apps/server/src/pipeline/ib-day.ts`) runs `early` passes at 04:30, 05:00 and 06:00, `retry` passes each half
  hour from 07:00 to 14:30 and a `final` pass at 15:00 (`apps/server/src/pipeline/wire.ts`, `runIbSlot`, `passKindAt`). The candle job runs at
  minutes 3 and 33 from 04:33 to 21:03 (`runPriceBars`) and then calls three IB steps: `notifyIbTakeProfit`, `referenceAfterCandles`,
  `resendAfterCandles`.
- **What blocks a plan.** `planView` (`apps/server/src/domain/ib/view-plan.ts`), first match wins: `paused`, `split-pending`,
  `split-expected`, `split-merge`, `split-books`, `split-jump`, `unsettled`, `no-funds`, `no-close`. A jump pauses the run at once with a split
  hold (`holdForJump`, `pauseForJump`), and so does the closes check (`pauseForSplit`). `no-data` and the waiting split reasons write a
  one-day hold (`DAY_HOLD_REASONS`).
- **The reference price.** `ib_reference_prices`, one row per ticker and day, never replaced, written only by `storeReference`
  (`apps/server/src/domain/ib/reference-price.ts`) from `fetchPreMarketPrice`, which accepts one-minute prices from 04:00 to 04:30 only, else
  the close of the stored 04:00 candle. A ticker with no trade in that half hour fails every probe, at any hour.
- **Where the reference enters the engine** (`packages/strategies/src/ib/orders.ts`): the first buy (`normalDay`, `firstBigPpm`), the cap
  (`midBig`, `capRows`, `acceptancePpm`, `midBigPpm`), the reverse day's cap (`reverseDay`), the ladder floor (`ladder`, `ladderCoverPpm`) and
  the marks (`markRange`). Nothing else uses it: not the star price, the quarter's price and shares, the `average` row, the reverse sell, the
  budget, T or the mode. **The take-profit's price and shares do not use it**: price is `average × (1 + takeProfitPpm)`, shares are
  `held - floor(held / 4)`. The reference gives the limit take-profit only its `above-range` mark, and blocks the plan through the jump check.
- **One sent row is the whole day.** `ib_day_logs` rows of kind `morning` or `resend` (`SENT_KINDS`) hold the full order list (`orders_json`),
  the plan's figures (`state_json`), the explanation, the engine version, the insert moment and the delivery. These readers take the newest
  sent row of a day as the day's orders, or any sent row as "the day was served": `sentOrdersOf`; `partsOf` and `ibJudgeTakeProfit`
  (`packages/strategies/src/ib/take-profit.ts`: each row opens a new window, and the day-high rule needs exactly one part sent before 09:30);
  `assumption` and `earlyDaysOf`; `loadDaysExpected`; `sentAgainst` and `IbOrdersPanel.tsx`; `ibOrdersBlocks` (`/orders`); `headOf` and
  `cycleDays`; `checkLog`; `servedToday`, `planRun` and `skippedDay`; `liftDayHold`; `pauseFrom`; `waitingRuns`; `dayDelivery`; `closedTell`.
- **Senders of changed orders** (all through `sendChangedOrders` / `resendIfChanged` or `logIbPlan`, which plan again from current books):
  `replaceProvisional`, the reference route, `resendAfterCandles`, `makeDailyChangedHook`, `resendAfterAmendment`, `sendWaitingOrders`, the
  send after a recorded split (`toldToCancel`, `evenIfSame`), the Telegram settle (`onFills`), the web settles and "Confirm checked"
  (`resendAfter`), the settings route (`reverseFrom: 'now'`), `runIbStartupResend`, and "Resend". Typed fills already send nothing.
- **Paused today.** Status `paused` is set by the owner (`setIbStatus`, an open `owner` hold) or by a split check (`hold_reason`
  `split-suspected`). There is no "paused until a date" and nothing resumes a run on a date; `ib_holds.to_date` exists and the replay honours
  it (`isHeld`, exclusive end). The passes already ask for splits and tell fractional moves for paused runs (`askForSplits`,
  `noticeSplitFractions`).
- **The simulator.** `simReferencePrice` (`apps/server/src/sim/ib-sim-prices.ts`): on a 30-minute day the close of the 04:00 candle, on a
  1-hour day the open of the 04:00 candle, else a provisional plan on the last close. `simDay` makes one plan and one sent moment a day.

## Approaches

Three ways of holding a day that now has two sends were laid out; the owner picked the second.

1. **Keep the day log as the record; the second row is the whole day.** The first row is the take-profit message; the second row holds the
   take-profit copied as sent plus the close orders. "The newest sent row is the whole day" stays true, so most readers do not change, and old
   days read as before. Trade-off: a copied take-profit that must never be recalculated, and "which step" becomes a mark on a log row. This was
   the directing session's pick, for the fewest places that can fail quietly.
2. **A stored day plan of its own (picked).** A new table holds each run's fixed plan of the day in two parts; the log becomes a list of
   messages and day events. One place says what the day's orders are, and PR 4 places from it. Trade-off: the most work: a table, a migration,
   every reader moved over, and the days before the change brought across. The owner chose it as the cleanest model.
3. **Two partial log rows, every reader merges them.** Nothing is copied, but every reader changes, a missed one fails quietly, and the second
   message (which repeats the day) no longer matches its row. Dropped.

## The design

### 1. The stored day plan

A new table, `ib_day_plans`, holds what was fixed for a run and a trading day. A day has at most two **parts**:

- the **limit part**: the limit take-profit, or an empty list on a day that has none (C2);
- the **close part**: every order that executes at the close (`loc` and `moc` orders: the buys, the quarter sell, ladder rows, reverse-mode
  orders, a take-profit of type `loc`).

One row per run, trade date and part, with a unique key on the three, so a part exists once or not at all. A row carries: the cycle number;
the part's orders; the price it was shaped or checked by, with its source and its moment (for the close part: the candle's size, start and
close); the figures of the books it stood on (shares, average, cash, T, star price, mode, the assumed days and splits, as `state_json` holds
them today); the explanation; the engine version; and the moment it was fixed (the app's clock, the value candles are matched against today).

Invariants, each to be pinned by a test:
- A part is written once, under the run lock, and is never updated or replaced. The only later change to a day's plan is the *addition* of its
  second part.
- The limit part is fixed before or together with the close part, never after it.
- **The day's orders are the union of the parts that exist**, and none at all once the day carries a split's cancel mark (C23). Every reader listed under "One sent row is the whole day" reads the plan, not a
  log row. "Was the day served?" becomes a question per part: the pass logic, the day hold, `pauseFrom` (C11: a pause pressed after the limit
  part stops the close part the same day) and the finder of waiting runs ask about the part they mean.
- The take-profit's window in `ibJudgeTakeProfit` runs from the limit part's moment to the end of the day. The close part opens no new window,
  and the day-high rule applies when the limit part was fixed before 09:30.
- A message never holds orders of its own. The first message, the second message, "Resend", `/orders` and the run page render the stored
  parts.

`ib_day_logs` stays, as the log of what happened and what was sent: a row per message with which part or parts it carried and its delivery,
and the rows for a paused day and for the notices of this design. Its existing columns keep the old days readable on the log page. Kinds,
columns and names are the builder's (see Left to the builder).

Days before the change (C16): a one-time, idempotent backfill writes plan rows for every day that has a sent row and no plan, from that day's
newest sent row: its limit take-profit as the limit part, the rest as the close part, both with the row's moment, reference and figures.
After it, no reader has a second path for old days.

### 2. The day

All times New York. "Collection run" is the candle job's run at minutes 3 and 33, which is not changed (decision 7).

| When | Step | Result |
| --- | --- | --- |
| 04:30 to 10:00 | **The gate**: split monitoring, then the price of today, then every other block of the plan (C1, decision 3) | Clear: the limit part is fixed and the first message goes out. Not clear: no order is sent, the owner is told what he can clear himself (C22), and the gate is tried again |
| 10:00 | **The pause step**: one last try of the gate for each active run with no limit part today | Still not clear: the run is paused and the pause message goes out |
| 10:03 to 15:03, after each collection run | **The close step** for each active run whose limit part is fixed today and whose close part is not | A candle is there and the plan is clear: the close part is fixed and the second message goes out. Otherwise nothing, and the next run tries again |
| 15:03 | The last automatic close step | No close part: the day is held (C7) and the owner is told (C17) |
| 15:30 | The cutoff | The retry button stops; nothing more is sent for the day |

On an early-close day the last automatic close step is the 12:03 run and the cutoff is 12:30 (C14); both derive from the day's close
(`sessionCloseOf`), not from a fixed clock.

**The gate.** The order is the owner's: split monitoring first, then the price. A run that fails a split check is not asked for a price in
that try. A jump found by a check pauses the run at once with its split hold, as today; the 10:00 pause is for whatever still blocks then.
The gate is tried at 04:30 and then at least once each half hour until the pause step; whether the existing pass crons stay or the tries hang
on the collection runs is the builder's, within decision 7 (a try that needs fresh candles runs right after a collection run).

**The price of today** (decision 5). `ib_reference_prices` stays one row per ticker and day, stored once, never replaced. What may be stored
changes: any price dated today in New York from 04:00 on: the newest one-minute price the provider gives at the time of the try (pre-market,
or regular session after 09:30), else the close of the newest stored candle of today. The fallback on the last close is removed with the
provisional plan: with no price of today there is no price, and the gate is not clear.

**The limit part.** Fixed when the gate is clear, from the books of that moment. Its price and shares come from the books alone; the price of
today marks it `above-range` exactly as today.

**The close step.** It makes no request of its own. It reads the store for the newest finished 30-minute candle of the regular session, of
today, that closed at 10:00 or later (so the 09:30 candle is the first that counts, seen at 10:03), and plans the close part from the books
and the settings as known at that moment (decision 13, C20) with that candle's close in every place C3 names. Two runs on one ticker may be
served by different candles (after a retry); each part stores the candle it used. If the plan is blocked at that moment (for example the books
now show that the cycle ended yesterday and its end waits for a settle), no close part is fixed and the owner is told; the next collection run
tries again, and the retry button is there. If the books now belong to another cycle than the limit part's, no close part is fixed that day
at all (C24).

**A day with no close part** is held in the replay (C7). **A paused day** sends nothing; the pause's hold covers it.

**Catching up after a restart.** A server that was down at a step runs it late, once, when it comes up: the gate before 10:00; the pause step
(its last try, then the pause) any time after 10:00 until the day's close for a run with no limit part; the close step until the cutoff. The
start-up check that sends changed orders (`runIbStartupResend`) is removed.

**A run created or resumed during the day** goes through the gate at once (C26). **A day the outside calendar says is closed** runs no step
and pauses no run, as today (C25).

### 3. The pause

- **Status.** The run's status is `paused`, with a reason of its own next to `split-suspected` and a hold from today, so that everything that
  reads `paused` keeps working. The pause step skips a run that is already paused (the owner's own pause, a split hold): those keep their own
  flows. The reason must not inherit the split hold's refusal to resume (`ib-split-hold`).
- **The pause message** names the cause or causes in plain words and offers the three options.
  - **Retry** (C5): every check again, in the gate's order. Clear: the run is active, the limit part is fixed and sent, and from 10:03 on the
    close step runs at once for this run (C8), so one press can bring both messages. Not clear: it stays paused and the answer says why. It
    works until the day's cutoff; after it, see "Resume".
  - **Pause until a date** (C6): the owner names a trading day, today or later; it is the last paused day. On the trading morning after it the
    run is active before the 04:30 gate looks at it. The date can be changed or dropped while the pause lasts.
  - **Add a split manually**: the existing owner's split entry (`POST /api/ib/runs/:id/splits`, `IbSplitDialog`). Telegram has no split
    entry, so the Telegram button opens the run page. After the entry the checks of "Retry" run for every run on the ticker that this pause
    holds. Today's sender after a split entry looks only at active runs with a skipped row (`waitingRuns`) and frees only `split-suspected`
    holds (`releaseExplainedHold`); both must learn the new pause.
- **Resume** (the existing button) on a run paused at 10:00 is "Retry" while the day's cutoff has not passed. After the cutoff, or on a day
  that is not a trading day, it ends the pause at once and the next trading morning starts as usual (C5).
- **What does not end it** (C21): a settle or another booking by itself, and a cause that clears without the owner after 10:00. Each tells
  him the run is still paused and offers "Retry".
- **While paused** (decision 4): the collector keeps the ticker; the split request per ticker, the split calendar, the closes check and the
  fractional-move notice keep running for the run, and what they find is told to the owner as for an active run. A split found while the run
  is paused at 10:00 turns the pause into the split hold with its own answers.
- A price is stored per ticker and day, so one successful retry can free every run on the ticker that was paused for the price.

### 4. Final for the day

- Every sender of changed orders listed under "As built today" stops sending orders. `resendIfChanged`'s comparison of the current plan with
  what was sent stays as the *detector*: when it finds a difference after a part was fixed, the owner gets the **plain notice** (decision 11),
  once per run and day (C18): the orders sent today no longer match the books, they stay as sent, changes apply from the next morning, and he
  should check at the broker. The answers of the settle routes lose `resent` and `delivered` where they meant a re-send.
- **Split events** (a recorded, entered or amended split of the run's ticker dated today or earlier that changes the books of a day with a
  fixed part) send the **cancel message** naming the sent orders (`ib-split-sent-cancel` as it is used today after a jump) and write the
  day's cancel mark (C23): from then on the day has no orders for any reader, it is held, and nothing more is fixed that day (C15).
- **The owner's own pause** on a day with a fixed part, before that day's close, sends the same cancel message with its own wording (he
  paused the run, so he must cancel the orders sent today at his broker) and writes the cancel mark (decision 17). The two lists above are
  therefore the only causes of a cancel message: a split, and his pause.
- `ib-waiting-after-candles` becomes the plain notice (C13).
- A setting saved after a part was fixed applies to that part from the next morning; one saved before a part is fixed shapes it (C20). The
  reverse choice "from now" is worded accordingly.
- An undelivered message (it reached no chat) is retried as today, but the retry sends the stored part again; it never plans.

### 5. The messages

Texts are en and ko catalog entries; wording is the builder's within these contents.

- **First message** (the limit part is fixed): the take-profit order, or a line that there is none today; the figures already certain: the
  star price, T, the day's buy amount, the share count of the quarter sell (as a figure, not as an order line), the price of today and its
  source; one line that the close orders follow after 10:00.
- **Second message** (the close part is fixed): the whole day in one table. First the take-profit as it was sent, with its time (or "none
  today"), and when the books changed since, the line that it no longer matches them (C9). Then the close orders, with the candle's time and
  close.
- **Pause message** (10:00), **no close orders yet** (10:03, C17) and **no close orders, last call** (15:03), **the plain notice**, **the
  cancel message**: as described above. The retry buttons of the pause and of the missing close orders are Telegram buttons and web buttons.
- Removed with their senders: the provisional line and its source word, both replace lines, the skipped texts that promise retries until the
  old cutoff, and `ib-unsent-final` (the pause message takes its place).

What the owner sees on a normal day, as a sketch:

```
04:31  SOXL #2  take-profit
       SELL limit  30 @ 25.07
       star 21.14 · T 7.5 · buy today $500 · quarter sell 10
       price today 21.80 (pre-market)
       Close orders follow after 10:00.

10:03  SOXL #2  today's orders
       SELL limit  30 @ 25.07        sent 04:31
       SELL LOC    10 @ 21.14
       BUY  LOC    11 @ 21.14
       BUY  LOC    11 @ 21.80
       candle 09:30-10:00, close 21.62
```

### 6. The web

- **The run page** shows the day in two blocks. Take-profit: sent (with its time), waiting, or paused. Close orders: waiting for the candle
  (with the time of the next try), then the fixed table with its candle. A mismatch with the books shows as one line ("applies from the next
  morning"), in place of today's "differs" with a replacement.
- **The pause banner** on a run paused at 10:00: the cause and the three options (retry, a date picker limited to trading days, the split
  dialog). The runs list marks such a run.
- **"Resend"** repeats the stored parts (C10); 409 `ib-nothing-to-send` when no part is fixed for the order day.
- Removed: the provisional line, "Try fetching the current price" and its route (`POST /api/ib/runs/:id/reference`).
- The log, the cycle view and the day detail name a day's two prices and two moments, and no longer read a second send as "sent again".

### 7. The engine and the simulator

- The engine produces the two parts from two prices; whether `ibPlan` takes both or is called once per part is the builder's. One engine
  serves real runs and the simulator, and `IB_ENGINE_VERSION` is raised.
- The simulator plans each day in the same two parts. The take-profit keeps its price of today as now (the 04:00 candle). The close part
  takes the close of the first regular-session candle of the day that closes at 10:00 or later: on a 30-minute day the 09:30 candle (10:00),
  on a 1-hour day the 09:30 candle (10:30, decision 15); when that candle is missing, the next one of the day up to the cutoff. A day with no
  such candle has no close orders, is held as in a real run, and is counted on the result page (C12). The simulator has no gate and no pause,
  as today.
- Stored simulations are not recomputed; the engine version tells old results from new ones.

## Left to the builder

- Names and columns: the plan table's columns beyond what section 1 requires, the day-log kinds for the new messages and events, the new hold
  and pause reasons, notice marks (`ib_day_notices`), route paths and wire shapes, catalog keys.
- Whether the gate's tries stay on the existing pass crons or move to the collection runs, and how the passes' kinds (`early`, `retry`,
  `final`, `passKindAt`, `retryUntilOf`) are reshaped or removed.
- Where the candle's price is stored besides the plan row (the plan row is enough for this design).
- How the one-minute "price of today" is asked from the provider, within decision 5.
- The backfill's place (a migration step or a start-up step) and the handling of an old row that cannot be read (today's `bad-log` flag).
- The cut into pull requests. The directing session expects two: the server with the engine and the simulator, then the web. The app must
  work after the first one.
- Tests, with these as the minimum: each invariant of section 1; each reader of the day's orders on a day with one part, two parts and none;
  the gate's order; the pause step and its catch-up; every option of the pause; the close step with a candle, without one, and with books
  that changed since the limit part; both cutoffs on a normal and an early-close day; every former sender now sending the notice or nothing;
  the cancel message; simulator parity with a real run (`apps/server/test/ib-sim-parity.test.ts`); the e2e IB stories, which today pass one
  04:30 step as the whole day.
- The agent docs, in the same change as the behavior (`AGENTS.md`, "Agent docs"): most of `morning.md`, `morning-resend.md`, `reference.md`,
  `day-log.md`, the Telegram and state topics and `sim.md` under `docs/agentic_dev/strategies/ib/`, single sections of the rest, a line in
  `docs/agentic_dev/strategies/ib/history.md`, the job table in `docs/agentic_dev/shared/jobs.md`, the migration note, and the sentence of
  `AGENTS.md`'s overview that says the day's orders go out at 04:30.

## Risks the builder must hold

- **A missed reader fails quietly.** The list under "As built today" is the checklist; each entry needs a test on a two-part day.
- **The close orders now depend on the collector.** A ticker the collector holds (`terms-changed`), a pending split, a gap or a stopped
  collection stores no candle all day; until now that cost accuracy, now it costs the day's close orders. The C17 message must name such a
  cause when it is known.
- **A slow collection run delays the close step**, which comes after every ticker was asked. Near the cutoff that can lose the day; the retry
  button (C8) is the cover.
- **One provider.** A Yahoo outage from 04:30 to 10:00 pauses every IB run at once, and each needs the owner. One message that names all
  paused runs is better than one per run.
- **Races.** The pause step, the 10:03 collection run and a retry can overlap; a settle can land while the close step runs. The run lock
  serialises them, and each step reads the state again under the lock, as `planRun` does today. The close part's row says which books it used.
- **The limit order stays live at the broker** after a pause, a close of the run or a late split; Telegram is best effort, and a lost cancel
  message is only logged today.
- **Deploy** outside 04:30 to 16:00 New York on a trading day: a day must not start under the old rules and end under the new ones.
- **Known limits this removes**: a provisional plan never replaced after 09:30, a replacement tried only once, orders arriving twice around
  04:30, `POST /reference` answering 500 after a store. **Made worse, by decision**: no re-send covers a settle any more (decisions 11, 12).

## Left open (not in this project)

- **The candle source** (second piece of work). Measured at Meritz on 2026-12-30: `GET /market/v1/overseas/candles/minutes` gives real-time
  30-minute candles for all sessions, stamped with the end of the candle in Korea time; history is short (16 trading days of 30-minute candles
  for a liquid ticker, under 2 days for a thin one), nothing is split-adjusted, there is no split read, a half hour with no trade has no row,
  and the row for the half hour ending at midnight Korea time (10:00 New York in winter) carried the previous day's date on one of four
  tickers. Decided by the owner: the platform takes precedence for stored candles when an account is registered and usable; Yahoo is still
  collected when it is not, and stays for history and split reports. This project reads the store whatever its source.
- **PR 4.** Its design text contradicts this one in three places (provisional plans placed at 04:30, a reconcile after every resend, "wanted
  orders" as the newest sent row) and is revised with the PR 4 design, where the plan rows of section 1 become what is placed: the limit part
  at its fix, the close part at its fix. Decision 17's other two forms belong there too: on a semi-automatic run the cancel message carries
  buttons, and on an automatic run the app cancels at the broker from the cancel mark and tells the owner afterwards.
