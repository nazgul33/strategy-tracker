# Infinite Buying reads the candles — deploy notes, where the build departs from the design, known limits and deferred follow-ups

Date: 2026-12-02
Branch: `feat/ib-candles-in-use` (on `main` after the split calendar, #193)
Spec: `docs/superpowers/specs/2026-12-01-ib-candles-in-use-design.md` (changed after the owner's approval by the controller's calls, commit `7a718e5`; the spec as it stands is the reference)
Plan: `docs/superpowers/plans/2026-12-01-ib-candles-in-use.md` (written before the rulings of the build, which are listed below: where they differ, the code is right)

## What the branch does

- **The take-profit is judged by the candles of every session** (`packages/strategies/src/ib/take-profit.ts`, `apps/server/src/domain/ib/day-judgement.ts`): every `morning` or `resend` row of a day has the moment it was written (`ib_day_logs.created_at`, read by `sentRows` in `db/repos-ib.ts`), the stored 30-minute candles of the day (`priceBarRepo.barsOn`, one read with the run's other parts in `loadIbParts`) are cut into one window per row, and the take-profit that was at the broker when its price was reached is the one assumed filled, before the close or after it, with the candle that showed it kept for the texts. Every assumption, the labels of waiting screenshot rows, "Filled as assumed" and "Edit and book" read the day's orders as judged. `IB_ENGINE_VERSION` is 4.
- **A fill has a place in its day** (migration `0032_ib_fill_place.sql`, `domain/ib/fill-place.ts`, `books.ts`): before the close, at the close or after it; every fill booked before it is at the close.
- **The day itself** (`domain/ib/assumed-early.ts`): the take-profit of the order day, or of the newest finished day before its close is stored, is assumed filled alone, counted at once, shown on the run page and told once (`wire/ib-take-profit-notice.ts`, `ib_day_notices`, migration `0033_ib_day_notices.sql`, `packages/telegram/src/i18n-ib-take-profit.ts`).
- **A past day that gains candles** (`market/price-bars.ts` `reportGained`, `wire/ib-after-candles.ts`): the order day's orders are sent again once when the new judgement changes them.
- **The reference price** (`domain/ib/reference-price.ts`): the stored 04:00 candle between the 04:30 request and the last close, for the passes from 05:00 on, the send after a recorded split and, from 07:30 New York, every reading of the day's plan.
- **The web**: the Orders and Pending tabs say where a take-profit was reached, the explanations and the fill warning follow, and the fill dialog and the lines of "Edit and book" have the box "Filled after the close".
- **The operator smoke** has a story for this, the last of the Infinite Buying steps: `scripts/e2e-ib-candles.ts` (with `-kit`, `-more` and `-end`), over the real 04:30, evening and candle jobs, the real collector and routes; the count was 1066 before the branch and is 1167.

## Deploy notes

- **Two migrations are applied at start-up.** `0032_ib_fill_place.sql` adds `day_part` to `ib_fills` (ENUM `before-close`, `close`, `after-close`, NOT NULL, default `close`: every existing fill, a take-profit fill typed before the deploy included, is at the close and keeps its place in its day, so nothing booked moves) and `0033_ib_day_notices.sql` creates `ib_day_notices` (empty). Take the usual database backup first.
- **Nothing new runs at start-up and no cron is added.** The two new steps run inside `runPriceBars`, after the collector's own messages, so the first of them is the next candle run of a trading day. No new environment variable and no new setting.
- **The first read after the deploy judges open assumed days by the new rule.** An open assumed day (not settled by a mark or a booked fill) whose sent day has stored candles is judged from them: a take-profit that was "uncertain" can become "assumed filled" (counted after the close fills when only an after-hours candle reached it), the figures of the run page, the runs list and the dashboard move with it, and so does the plan of the next orders. The day's orders are sent again only when a candle run fills in candles of a past day (a gap that heals, a backfill); otherwise the run page says that the orders differ from the ones sent (`sent: 'differs'`) and the owner presses "Resend". The morning message explains each such day as it explains any assumed day. Settled days and closed cycles do not change: nothing shown for a closed cycle reads the candles.
- **The first candle run of the day after the deploy can tell for today.** No take-profit line has been told before, so for a run with orders sent today whose take-profit the stored candles already show reached, the line comes at that run (once). A ticker collected for the first time (a new run's, or an owner's) reports days as "gained" at its first run whatever the time: the 5-day fetch of a run before 08:00 reports the days of that fetch, and the 60-day backfill of a run from 08:00 on reports every past day it stores; an Infinite Buying run on it whose orders for the order day now differ gets them sent again (once) at that run.
- **Before the deploy, settle every open assumed day** (the Pending tab's "Filled as assumed" or "Edit and book"), so that nothing is left to be judged by the new rule. **After it, open each run's Pending tab before pressing a button under an older Telegram message:** the button books the day as the app judges it now, which can differ from what that message showed.
- **Log rows written before the deploy keep what they say.** `IB_ENGINE_VERSION` 4 is written to new rows only; an old row's assumed days have no `place` and no `seen`, and the page words them plainly.
- **Do not restart the server in the minutes after a candle run that gained days.** The gained days live in the run's memory (see the known limits).

## Where the build departs from the design, or decides what it left open

- **The 04:00 candle** is the `pre` candle of the day whose New York start is 04:00 (`etTime`), and the readings of the plan take it only from 07:30 New York (a check of the clock the reading is given: a pass of the 04:30 job still running at 07:30 would find the row a reading stored and not ask its request).
- **The engine is handed the day's high as `high ?? close`:** with no stored high (or one below the close) the close decides, as before the change (goal 3). A take-profit filled by the close alone has no `seen`, and gets no Telegram line.
- **An uncertain judgement is only about the newest sent row's own placed limit take-profit.** When an earlier row's take-profit was reached, every take-profit order of the newest row, of any type, is replaced by it in the day's judged orders (so a later LOC take-profit is not counted next to it).
- **A sent row whose orders cannot be read, or whose cycle number is unknown while the newest row's is known, takes part with no take-profit** and closes the previous row's window; a day whose newest row cannot be read is not judged (`bad-log`, as before).
- **The daily high is put to an order only** when one row takes part and was written before 09:30, or when the day has no stored regular candle and the newest row has a placed limit take-profit (as the spec says; the build writes down that "one row takes part" counts the rows of the newest row's cycle).
- **A fill's place is a column of three values** (`ib_fills.day_part`), not a boolean. A take-profit fill the owner types on a run whose take-profit is "normal" is before the close. On an edit the web sends the box only when it ends up different from the stored place, so an old fill (stored "at the close") is never moved by an unrelated edit, and cannot be moved to "before the close" by the box alone (changing its kind away and back does).
- **"Confirm all" ranks rows by the place their fill is stored with** (before the close, buys, sells, after the close).
- **A write that makes an early take-profit of an earlier, not-yet-counted day no longer fit is accepted** (the early sale stops counting, `why: 'misfit'`); only a write that holds only with an early sale is refused with `ib-settle-first`, and typing the take-profit fill for that day is the way out.
- **The settled-day line is sent only for a day on or after the run's `assume_from`** (a day before it was never settled by the owner).
- **The step that tells is one at a time through the collector's own flag** and checks "still current" before each run; the mark `ib_day_notices` (run, day, kind) is written only when a copy was recorded.
- **The step after a candle run waits for a running pass of the 04:30 job before it serves any run** (`ibMorningIdle`), and sends only through `sendChangedOrders` with `onlyReplace`: nothing is sent that was not sent before.
- **The message for a cycle that looks finished after a past day gained candles has a text of its own** (`ib-waiting-after-candles`; the 07:00 message says that no orders were sent), and is sent only when a gained day's take-profit, seen in a candle, is assumed filled (not for a wait with another cause, nor for a sale seen only in the day's high).
- **`ibDayLogRepo.ordersForDates` is removed:** the labels read `sentForDates` and `barsOn`.
- **The summary's note "These figures include assumed fills." also shows for an early sale.** The summary's shares, cash and average price are the books' (what the run holds now); one line names the position today's orders were computed from when it differs.
- **An orders message says when the plan's own day has a take-profit the app already counts** (`ib-orders-early-assumed`, `ib-orders-early-booked`, from `plan.early`; nothing for `misfit`).
- **A sent row's moment is written by the app** (`ib_day_logs.created_at` = `FROM_UNIXTIME(at)` from the clock of the job or the HTTP deps; the database's now only when no moment is given).
- **A new fill's date defaults to today** when today's take-profit is assumed (the Telegram line invites that fill).
- **The smoke's direct write** (the candle story lists its own): the story deletes its ticker's rows of `price_bars` and `price_bar_tickers` when it ends, so that the candle story's status route starts empty. Every candle is stored by the collector. `scripts/e2e.ts` hands `db.$client` to `checkIbStories` for this (one changed line, none added). A sent row's moment is written by the app from the story's clock (the kit's `pass` gives the job `now`).

## Known limits

From the spec:

- The moment an order really reaches the broker is not known; the window starts with the candle in which the app wrote the orders. A price reached in that same half hour before the owner placed the order is counted.
- "Filled as assumed" books the assumption as it stands when it is pressed, which after a late candle can differ from what the message above it showed.
- A limit order fills only if someone trades at its price; a candle's high at the price is taken as that, as the regular-session high was.
- A ticker whose candles are stopped has no candles for the days of the stop: its take-profit is not assumed during the day and is judged by the daily high afterwards, and its mornings have no candle to fall back on.
- A day with candles for only part of it (a stop that began during the day, a provider gap) is judged by the candles that are there; when the orders were sent again during the regular session the daily high does not help, and a price reached in the missing part stays "uncertain".
- On a winter day the candles of 19:00 and 19:30 exist only when collected live; a take-profit reached only then on a day not collected stays "uncertain".
- A candle's high converted through a recorded split can differ from the provider's own figure in the last digit; the candles of a ticker that was started again around a split are taken to be in the provider's adjusted terms, which the collector's comparison checks for only a few days (the open items of #189 about candles in two sets of terms now matter to a reader: Infinite Buying judges them as they are).
- When the 04:30 request has nothing, the 04:30 orders go out on the last close although a pre-market price may exist three minutes later; that price is then not used for the day.
- A day's orders sent again because a past day gained candles also carry any other change that was waiting (a fill typed since, which by itself sends nothing).
- A day whose close is still missing when it is no longer the newest finished day is flagged ("no close") and counts as nothing: a take-profit that was assumed early for it is gone until the close is stored or the owner settles the day by hand.
- "Start again" deletes a ticker's candles: open days judged from them fall back to the daily high until the candles are fetched again, and the winter evening candles do not come back.
- A pass that has no pre-market price stores the last close as the day's reference also for a run it then does not send (a run that waits to be settled); that run keeps the last close for the day although the candle is stored three minutes later.

Found by the build:

- **A reported split that could not be recorded** (the run is held for the day): if the owner lifts the hold and resends the same day after 07:30, the reference is the candle's (new basis) against closes still on the old basis. Before this change the same resend stood on old-basis prices. Nothing stores "a split is pending".
- **The log check of a `provisional` row** logged before 07:30 reads as changed once a reading stored the candle as the reference.
- **A `no-close` day** (its close missing for more than a day) counts as nothing, its early take-profit too.
- **No way to say "it did not fill" before the day's close is counted:** the figures carry the assumed sale until "Edit and book" after the close.
- **Which days gained candles is kept in memory by the collector run:** after a restart of the server before the step ran the changed orders are not sent again by themselves (the run page says they differ); after a Telegram failure the `resend` row is already written, so the page reads "sent" and the owner presses "Resend" if the message did not arrive. **Changed by G6**: a start-up check sends changed orders again, and the delivery of an orders message is recorded, shown on the run page and retried by the passes ([the followups](2026-12-07-ib-messages-followups.md)).
- **The step after a candle run waits for a running morning pass with no upper bound** (inside the collector's flag, until the collector's 30-minute takeover) and logs one line when it starts to wait for a pass (`[ib-after-candles]`), nothing more when the wait is long; a Telegram send or a database call that never returns inside a pass or a step stalls it the same way. **Changed by G6**: the step no longer waits for a pass; the send turns bound a hung send to 2 minutes ([the followups](2026-12-07-ib-messages-followups.md)).
- **The same "replacement before the original" gap that the wait closes for the morning pass exists, more rarely, for a settle, "Resend", a confirm and the send after a recorded split:** their `resend` row is logged under the run lock and sent after it. **Changed by G6**: the send turns keep one run's messages in row order ([the followups](2026-12-07-ib-messages-followups.md)).
- **The candles of today can be rewritten by a later collector run:** in the rare case that a high is taken back below the price, the assumed sale is gone again and nothing more is said (the line was sent).
- **Changed by G7** ([the G7 followups](2026-12-07-ib-assumptions-followups.md)): the limits on a `no-close` day and on "it did not fill" (a `no-close` day's early sale counts; "Edit and book" is open on the day not counted yet), the candles of today rewritten (a take-profit line told and then taken back gets a withdrawn line), and the second sent row with the same take-profit (identical take-profits are one part, so the daily-high rule holds).
- **The step that tells and the run page read without the run lock** (as `/status` does).
- **The waiting message after a gained day is filed in the notices feed with the kind of a skipped day** (`ib-skipped`).
- **`loadIbParts` reads candles also for days settled by a booked fill (no mark);** the settled line needs one more candle read for a day settled by a mark.
- **A booked fill's place is not shown anywhere but in the fill dialog's box.**
- **A sent row's moment is the app's clock, the candles' starts are the provider's.** A skew of seconds between the two moves a window boundary only for a row written within seconds of a half-hour boundary.
- **A second sent row with the same take-profit** (a "Resend" of unchanged orders) switches off the daily-high rule for that day: the rule reads a day with a single row written before 09:30, so a price that only the day's high shows is then "uncertain" unless a candle shows it.
- **An unreported split followed by "Start again":** the refetched candles of days before the split are in the provider's new terms and an owner's split converts nothing for a day's own basis, so open assumed days before a reverse split could read as reached (a candle's high in new terms against an order price in old ones).
- **A take-profit screenshot row confirmed on a day not counted yet** is stored before the close whatever the candle says (the place of the order it is labelled against is judged without the close; the window is the hour between 16:00 and the evening close).
- **The Telegram line `ib-ref-premarket` says "pre-market price at 04:30"** also when the day's reference is the close of the 04:00 candle (found by the smoke: "Reference price: $9.25 (pre-market price at 04:30)" for a run resumed at 07:15 and read at 07:30). The page and the log say `premarket` for both.
- **A reading of the run page can write the day's reference price** (from 07:30, when none is stored and the 04:00 candle is): the first writer wins, as the spec says, so the page and the send use one price.

## Deferred follow-ups

Code:

- Sending the day's orders again by itself at the first read after a deploy (today only a candle run that fills in candles does).
- A stored record of the gained days, so that a restart does not lose the report.
- A marker like the morning pass's around the sends after a settle, "Resend", a confirm and a recorded split (the gap above).
- A way to say "it did not fill" before the close is counted; showing a booked fill's place (the fills table).
- The text of `ib-ref-premarket` ("pre-market price at 04:30") is also used for a 04:00 candle's close, which is the last pre-market trade before 04:30 (the web says "pre-market price" for both sources).
- **The orders message's "already booked" line needs a stored candle.** An early entry exists only when a stored candle shows the take-profit price, so a take-profit fill typed before the collector run that stores the candle (or on a ticker whose candles are stopped), followed by a resend the same day, gets a replacement message that lists a take-profit with no line. This is as before the change; deriving the line from a booked take-profit fill dated the plan's day would close it.
- **"Do not place the take-profit below" is too strong after a partial fill.** `ib-orders-early-booked` is sent for any take-profit fill booked for the day, whatever its shares: after a fill of 30 of 74 shares the replacement orders' take-profit still covers shares the first order did not sell. The assumed line can likewise point at a take-profit the new orders do not contain. Softer wording ("only for shares that order did not sell") is the fix.
- **Telegram `/orders` lists today's sent take-profit with no word that it is assumed or booked** (it prints the orders as sent).
- **The summary's basis line says "Today's orders" when none went out** (a paused or blocked plan with a fill dated today), and Mode, T, Star and Unit beside the books' shares are still the plan's, with no word.
- **A `resend` row carries the clock read at the start of its request or step**, not at the insert, so a day's rows can ascend by id while their moments do not, by seconds; the window rule then gives a candle to the later row from its earlier stamp. It cannot reach the 04:00 candle unless a request that began before 04:30:00 logs its row after the pass stored the reference.
- **`FROM_UNIXTIME` into a TIMESTAMP round-trips the instant in any session time zone except the repeated hour of a daylight-saving zone**, a Sunday night and never a trading time.
- `reference-price.ts` (domain) imports `etTime` from `wire/deps`, as `order-day.ts` does.
- `placeOf` in `pending-all.ts` works the place out a second time next to `bookIbFillsLocked` (they cannot differ for an as-expected row).
- The simulator reading the same rule (the next round).

Tests:

- `db-price-bars-days.test.ts` cleans `price_bars` only.
- No test pins the identity check in `ibJudgedOrders` (two equal but separate orders); no test fails if the would-be fills of the write check lacked the place (no check reads the order within a day today).
- `limitFirst` reads a flagged day's orders unjudged (as before the change); the early clause of `endsOnAssumption` cannot change the answer for a real caller.
- Two true lines for one early day on the Pending tab.
- The smoke does not drive: the "cycle may be finished" message of a gained day (`ib-after-candles-waiting.test.ts` does), a `misfit` early day, a flagged day judged with candles, a candle before a recorded split (`ib-assumed-candles-splits.test.ts`), a take-profit of type LOC, a run paused or closed on a day with an early sale, the dashboard's figures with an early sale.

Documents:

- `docs/superpowers/followups/2026-11-30-ib-assumed-fills-followups.md` and the design of assumed fills still describe a take-profit outside the regular session as "uncertain"; they are the record of that change and are not edited (this file and `AGENTS.md` are the truth now).

## For the controller to post

- **#163** ("IB assumed fills: a take-profit outside the regular session, and the order of a day's fills"): closed by `feat/ib-candles-in-use`: (1) a take-profit that filled before or after hours is assumed filled when a stored 30-minute candle of any session reached its price (counted after the close fills when only the after-market did, told once during the day); (2) a take-profit fill typed late has a place in its day (a take-profit of a "normal" take-profit is before the close, after it with the new box "Filled after the close"; stored in `ib_fills.day_part`, and the engine counts a day's fills by place), so the average no longer depends on when it was typed; (3) "Edit and book" lines for such an order carry the same box and are stored by place. Still open: (4) a sell typed with the kind take-profit on a day whose own take-profit order did not fill (a quarter sell typed as take-profit) is counted next to the assumed fill of the order it really answers; the fill dialog still does not warn about it.
- **#141 and #195**: the reading of the day's plan (the run page, "Resend", every send after a settle or a confirm) takes the stored 04:00 candle's close as the day's reference price before the last close, from 07:30 New York, so a hold answered after 07:00 and a split morning answered on the web are no longer provisional when the candle is stored; the passes from 05:00 and the send after a recorded split take it too. What remains: the split-pending case (a reported split that could not be recorded, resent after 07:30, stands on a candle in the new basis against closes in the old one), a ticker whose candles are stopped (no candle, as before), a reading before 07:30, and a morning whose 04:30 request failed (the last close is stored then and kept).
- **#189 and #196:** no point listed there is changed (the collector's guards, the holds, `adjustBarsBefore` and the recorder are untouched; `reportGained` only reads an answer after it is stored). One consequence for #189: the candles now have a reader, so a ticker whose candles are in two sets of share terms (the open cases of #189) would be judged from them as they are; "Start again" removes the candles and the judgement falls back to the daily high until they are fetched again.
