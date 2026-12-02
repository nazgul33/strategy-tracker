# Infinite Buying reads the candles: the take-profit and the morning reference price — Design

Date: 2026-12-01 (revised the same day, after the candle collector and the split calendar were built)
Status: approved by the owner (2026-12-01)
Size: a project (it changes how assumed fills are worked out)
Depends on: `2026-12-01-intraday-candles-design.md` and `2026-12-01-candle-holds-design.md` (the
collector, the table `price_bars`, holds), `2026-12-01-split-calendar-design.md` (a run blocked on a
split morning, the send after a recorded split). `AGENTS.md` describes all three as built.

## Intent and why

The method (`2026-11-28-ib-v4-method.md`, decisions D38, D43, D50) says two things the app only
half does:

- The "normal" take-profit is a limit order that works in the pre-market, the regular session and
  the after-market. The app judges it by the regular session's high alone, and only once the day's
  close is stored. So a take-profit that filled outside the regular session shows as "uncertain"
  and has to be booked by hand (#163), and one that filled at 10:00 is not in the run's figures
  until the next morning.
- The reference price of a morning is the pre-market price at 04:30 New York. The app reads it
  with a request of its own at 04:30. When that request has nothing, or when the day's orders are
  made later (a hold answered after 07:00, a split morning answered on the web), the orders stand
  on the last close and are marked provisional (#141, #195).

With 30-minute candles of all three sessions stored, the take-profit can be judged the way the
order really works, during the day, and a morning whose request failed still has a pre-market
price in the database.

## The owner's decisions

- The collected candles are shared with the 04:30 job, the take-profit rule and whatever else can
  use them.
- During the day, a "normal" take-profit whose price the candles show reached is assumed filled,
  at that moment. A take-profit of type LOC is never judged before the close.
- Orders are not sent again when the recalculated orders of the day are the same as the ones sent.
- The reference price stays what D43 says: the pre-market price collected at 04:30, else the last
  close.

## What was measured since the first draft

On 2026-12-01 at 04:31 and 04:33 New York (posted on #141): the provider serves today's pre-market
bars live. The close of the 04:00 30-minute candle differed from the price of the 04:30 request by
2 cents on both tickers measured (the request also counts the 04:30 minute bar), and at 04:31 the
04:00 candle was not on the provider's grid yet (it was at 04:33). The first collector run that can
store the 04:00 candle is the one at 04:33, after the 04:30 pass. So the candle cannot replace the
request at 04:30, and the first draft's "measured equal" does not hold; the reference price below
is changed accordingly.

## Goals

1. A "normal" take-profit is assumed filled when a stored candle of its day, in any session,
   reached its price while the order was out; reached only in the after-market, it is counted
   after the day's close fills.
2. On the day itself the take-profit is assumed filled as soon as a collector run sees the price
   reached: the run's figures count it from then on, the run page says so, and the owner gets one
   Telegram line.
3. A day with no stored candles is judged exactly as today.
4. When a reference price is needed for today and none is stored, the stored 04:00 candle of today
   is used before the last close: by the passes from 05:00 on, by the send after a recorded split,
   and by every later reading of the day's plan.

## Non-goals

- The close. Limit-on-close and market-on-close orders keep filling at the daily bar's official
  close; the last regular candle is a few cents off it.
- Judging any other order during the day. Only the take-profit limit can fill before the close.
- Changing today's orders when today's take-profit is assumed filled: a fill dated a day counts
  from the next trading morning, as now.
- Replacing the 04:30 request, or waiting for a pre-market price: when the 04:30 pass has no
  pre-market price it uses the last close, as D43 says and as now. A reference price that is
  stored is never replaced by a candle.
- Running the collector from inside the 04:30 job.
- Values during the day anywhere else (the dashboard keeps valuing at the last stored close).
- Mean reversion and Value Rebalancing.
- The simulator (the next round); it will read the same candles through the same rule.

## Anti-goals

- A take-profit counted twice: once assumed from the candles and once booked by the owner.
- A day already settled that changes because a later candle reached the price.
- A Telegram line every 30 minutes for the same take-profit.
- Orders sent again that are the same as the ones at the broker.
- An assumption the owner cannot trace: wherever the take-profit is assumed filled, the page and
  the message say in which session and in which half hour the price was reached.
- A reference price on the wrong share basis on a split morning.

## Approaches

**The take-profit rule**

1. **Judge by the candles of every session, from the moment the orders went out; fall back to the
   daily high where no candles are stored** (chosen). It is what D38 describes, uses data the app
   holds, and leaves every day before collecting began as it is.
2. **Keep the regular-session high and add an "after hours" tick-box for the owner.** No rule
   change, but it leaves the owner booking by hand what the app can see.
3. **Fetch the day's candles on demand when a day is judged.** No stored data needed, but a day
   older than 60 trading days could never be judged again, and every read would depend on the
   provider.

**During the day**

1. **Assume at once, count at once, tell once** (chosen; the owner's decision).
2. **Tell at once, count next morning.** Simpler, but the page would show shares the owner no
   longer holds for the rest of the day, which is what the owner asked to end.

**The reference price**

1. **The 04:30 request first, the stored 04:00 candle as the fallback before the last close**
   (chosen). The request is D43's price and is there at 04:30; the candle is in the database
   afterwards, for every reading that today falls back to the last close.
2. **The candle first** (the first draft). It would move the price by a cent or two against the
   rule in use, and at 04:30 the candle is not stored, so the 04:30 job would have to run the
   collector itself: a fetch that can hold a ticker or record a split in the middle of a pass.
3. **Leave the reference price alone.** Keeps the provisional orders of #141 and #195.

## How it works

### Which candles judge a take-profit

**The sent rows of a day and their moments.** A day can have several sent rows in the daily log:
the morning one and resends (the kinds `morning` and `resend`). Each has the moment it was written
(`ib_day_logs.created_at`, read as an instant; no new column). The take-profit that was at the
broker at a given moment is the one of the row written last before it. Today the app keeps only the
newest sent row of a day; the judgement needs all of them.

**The windows.** Each sent row with a placed take-profit order of type `limit` has a window of the
stored 30-minute candles of that `trade_date`, any session: from the candle that contains the
row's moment up to, and not including, the candle that contains the next sent row's moment; the
last row's window runs to the day's last stored candle. (The 04:00 candle is before the 04:30 row's
moment and is in no window.)

**Which rows take part.** Only the sent rows that were logged for the same cycle as the day's
newest sent row. A row sent for a cycle that ended during the day (a fill typed after the morning's
orders went out, and the next cycle's orders sent the same day) is not judged: its shares belong
to a cycle that is over.

**The judgement,** taking the rows in the order they were written, the first that holds:

1. **Reached before the close, seen in a candle:** a `pre` or `regular` candle of a row's window
   has a high at or above that row's take-profit price. That row's take-profit is assumed filled,
   at its price and with its shares, and counted before the day's close fills, as a limit fill is
   today. Later rows' take-profit orders are not judged: the shares are sold. So a take-profit
   that was assumed stays assumed when the orders are sent again later that day.
2. **Reached before the close, seen in the daily high:** the day's close is stored and the daily
   bar's high is at or above the price, in the two cases where the high can be put to one order:
   the day has one sent row with a take-profit, written before 09:30; or the day has no stored
   regular-session candle at all (a day before collecting began, a ticker whose candles were
   stopped, a hole the provider no longer fills), where it is put to the newest sent row, which is
   today's rule. The regular candles' highest high was measured below the daily bar's high on many
   days, usually by a cent or two, so the high is read even when candles are stored.
3. **Reached after the close:** a `post` candle of the last row's window has a high at or above
   its price. The order is assumed filled at its price and counted **after** the day's close
   fills.
4. **Not seen reached:** the outcome stays `uncertain` (counted as not filled), with the text
   saying that no stored price reached it. The app does not claim "not filled": the after-market
   data is thin.

Whatever candles of the day are stored take part, so a price reached in the pre-market stays
"reached" when the day's later candles are missing. A day whose close is not stored is judged by
its candles alone (1, 3 and 4).

The candle that decides is the earliest one that reached the price; its start and session are
kept with the judgement for the texts. When the daily high alone decided there is no half hour to
name: the texts then say that the regular session's high reached the price.

**The day's orders as judged.** A day's orders, wherever a day is judged, are the newest sent
row's orders with its take-profit order replaced by the judged one (the order of the row whose
price was reached; the newest row's own when none was). When the newest row has no take-profit
order and an earlier row's was reached, the judged order is added. The assumption and its rows,
"Filled as assumed" and "Edit and book", the labels of waiting screenshot fills and the marks of
booked fills against orders, and the Orders tab all read this one list, so a fill of the earlier
row's take-profit is matched to the order it answered.

Candle highs are read in the day's own share basis, through the same conversion as the day's close
and high (`dayPrices`): stored candles and stored daily prices are adjusted for the same recorded
splits. A take-profit with a range remark was not placed, as today. A take-profit of type LOC is
judged at the close, as today. The other orders of a day are judged from its newest sent row, as
today.

**One judgement, used everywhere.** One function works out a day's take-profit judgement from the
day's sent rows, its stored candles and its daily high. `ibAssumeDay` (in `packages/strategies`,
which does not import the server) is handed the result and its take-profit row says: filled or
uncertain, from which sent row (price and shares), before or after the close, and the deciding
candle. No new outcome value is added: an after-close take-profit is `filled` with a mark.
`IB_ENGINE_VERSION` becomes 4. Everything that calls `ibAssumeDay` follows: the assumption, the
labels of waiting screenshot fills, the daily log, the morning message. The labels use the
judgement for a row of any day that has a stored close, whatever became of the day or its cycle
(a label says what was expected that day; it is not a figure of a cycle); a day with no stored
close keeps the label "not checked", as today, and its rows still name the take-profit order. The candles of the days a
read judges are loaded once with the run's other parts (one query per ticker), so every assumption
computed within one request reads the same ones; a caller that hands in no candles gets today's
rule.

### A fill's place in its day

Within a day the engine orders fills by id, and assumed fills come after booked ones. That cannot
place a booked after-market take-profit behind close fills that are still assumed, nor a
take-profit typed late in front of close fills booked before it, and the average price depends on
the order. So the place becomes a property of a fill, with three values: **before the close** (a
limit take-profit that filled in the pre-market or the regular session), **at the close** (every
LOC and MOC fill) and **after the close** (a limit take-profit that filled in the after-market).

- `ib_fills` gains the place; every existing fill is "at the close", so nothing booked before this
  change moves (today's order by id stays their order). Within a day the engine counts the fills
  before the close, then the ones at the close, then the ones after it; within a place, booked
  fills before assumed ones, each by id. Assumed fills carry the place the judgement gives them.
- It is set from the order a fill answers: by "Filled as assumed" (a take-profit assumed reached
  before or after the close); by a confirm, or "Confirm all", of a screenshot fill matched to such
  an order; by "Edit and book" for the line of such an order. A fill the owner types with the kind
  take-profit on a run whose take-profit is "normal" is before the close, unless the owner ticks
  the fill dialog's new box "filled after the close"; on a run whose take-profit is LOC it is at
  the close and there is no box. The same holds for every take-profit fill the judgement did not
place: a confirmed screenshot fill matched to a take-profit order that was not assumed reached,
and a line of "Edit and book" for a take-profit judged uncertain, which gets the same box. A fill
whose kind is edited to take-profit is before the close (with the box); edited away from it, at
the close. An edit that touches neither the kind nor the box does not move a fill.
- `limitFirst` in the settle and `rankOf` in "Confirm all" keep ordering what they store; a
  take-profit after the close is not put first.

This is the first three points of #163.

### The day itself

Today nothing of a day is assumed before its close is counted: the order day itself (before 16:00,
its orders out) is not an assumed day, and from 16:00 until its close is stored it is the day "not
counted yet". New: **the take-profit of such a day can be assumed, alone.**

- When the rule above says "reached" for that day (from its candles only; the daily high is not
  stored yet) and the run has no booked take-profit fill dated that day and the day is not
  settled, the take-profit is assumed filled from then on. Nothing else of the day is judged
  before its close is stored.
- **Only when it fits.** When the run's books do not hold with that sale (the shares are not
  there: the owner booked something for the day since the orders went out), nothing is assumed
  and no line is sent; the Orders tab then says that the price was reached and that nothing is
  assumed because it does not fit the run's fills. With a take-profit fill already booked for the
  day nothing is assumed and no line is sent either: the booked fill stands.
- **Counted at once.** The assumed fill is part of the run's figures on every read from then on:
  the run page, the runs list, the dashboard, `/status`. It is computed, not stored, like every
  assumed fill, and it is an assumed fill in every rule about assumed fills (no cycle opens on it;
  a booked fill never rests on it).
- **Shown.** The Orders tab marks today's take-profit order "price reached in the half hour from
  HH:MM (session), assumed filled"; the Pending tab names the day: "take-profit assumed filled
  (price reached in the half hour from HH:MM, session); the rest is judged at the close". Times are
  New York time; the sessions are worded "pre-market", "regular session" and "after hours".
- **Told once.** One Telegram line per run per day, when it is first seen: "{name} ({ticker}): the
  take-profit price {price} was reached in the half hour from {time} New York ({session}).
  {shares} shares are assumed sold at {price}. If it filled otherwise, type the fill on the run's
  page. If it did not fill, use "Edit and book" there once the day's close is counted." (Before
  the close is counted there is no way to say "it did not fill"; the figures carry the assumed
  sale until then, as they carry an assumed limit fill today until the owner corrects it.) The
  app keeps that it was sent (per run and day) only when the
  message was really recorded, so a restart or the next collector run does not repeat it, and a
  message that reached nobody is tried again.
- **Not settled, not counted as waiting.** The day cannot be settled with "Filled as assumed" or
  "Edit and book" before its close is counted, as now, and it is not one of the days
  `pendingCount` counts. A take-profit fill the owner types for that day stands in for the order,
  and the assumed one is gone (the rule that exists for a typed take-profit). A fill of another
  kind typed for that day settles the day, as now, so the assumed take-profit is gone with it; the
  fill dialog's existing warning for such a day names it. A write that holds only with that
  assumed sale is refused with "settle first", as for any assumed fill; the way out for a day
  that cannot be settled yet is to type the take-profit fill itself.
- **Every status.** A run paused or closed that day keeps the day's orders assumed, as now, and so
  its take-profit; the line is sent for active and paused runs.
- **Next orders unchanged.** Today's other orders stay as sent; the fill counts from the next
  trading morning. Between 16:00 and the evening's close the next morning's plan, when looked at,
  counts the take-profit and not yet the close fills; the "not counted yet" line says so.

**After the close.** Once the day's close is stored the day is an ordinary assumed day, judged
whole. A take-profit reached in the after-market on a day the owner has not settled is assumed
(counted after the close fills) and told by the same line, when no line was sent for that run and
day before. On a day that **is** already settled (by "Filled as assumed", "Edit and book" or a
typed fill) nothing is assumed and nothing changes; the line then says: "{name} ({ticker}): the
take-profit price {price} was reached in the half hour from {time} New York ({session}), but
{date} is already settled, so nothing is assumed. If the order filled, book it on the run's page."
When the day's stored high alone shows the price reached (after the evening's close is stored),
both lines say "was reached in the regular session (the day's high was {high})" in place of the
half hour.

**Who tells.** A step that runs after every collector run that got as far as the tickers, after
the collector's own messages (the collector itself judges nothing). It judges New York's today for
every active or paused Infinite Buying run with orders sent today, settled or not, without the run
lock, and never throws into the collector.

**What the candles of today are.** Only finished candles are stored, and the candles of today are
written again by every collector run (a late print). The judgement is computed on every read from
what is stored, so it follows them: the line can come up to about 33 minutes after the price was
reached, and in the rare case that a later run takes a candle's high back below the price, the
assumption is gone again and nothing more is said.

### A past day that moves

A past day's stored candles do not change (the collector writes a past day's candle only when it is
missing), so a judged day moves only when missing candles arrive: a hole that heals, a backfill,
the first runs after this is deployed. The collector says, per ticker, which days before today
gained candles in a run (it already reads which candles of an answer are stored). For each active
Infinite Buying run on such a ticker the step above then does what a settle does, with one limit:
when orders were sent for the order day and the order day's final orders now differ from them,
they are sent again, saying that they replace the earlier ones (`sendChangedOrders`). Orders that
are the same are not sent; a run with no orders sent for the order day is left alone (nothing is
sent that was not sent before), and so is a blocked or provisional plan. The message explains the
assumed days as every orders message does, a day that no longer fits the books included (it is
flagged and counts as nothing, as today, and the owner settles it by hand).

When the new judgement leaves the order day's plan waiting to be settled (the cycle now looks
ended on an assumed sale) while orders of that day are out, nothing is sent, and the owner is told
once that day with the message the 07:00 pass sends for a run that waits to be settled: the orders
at the broker belong to a cycle that looks finished.

Which days gained candles is known to the collector run that stored them and is not kept: after a
restart of the server, or when the send fails, the run page says that the orders differ from the
ones sent, and the next morning's job plans from what is stored.

### The reference price

Unchanged at 04:30: each pass asks the provider for the pre-market price (the last 1-minute close
from 04:00 through 04:30), per run that it plans. New: one more source between that request and
the last close.

The reference price of a ticker for today is, in this order:

1. the stored reference price of the day (`ib_reference_prices`; never replaced, whatever its
   source);
2. the request, where it is made today: the passes of the 04:30 job and the send after a recorded
   split;
3. **new:** the close of the stored 30-minute candle that starts at 04:00 New York today (session
   `pre`); stored as the day's reference with the source `premarket`;
4. the last close, where it is used today (a planned run of a pass; the previous trading day's
   close in the send after a recorded split); a waiting pass of a split morning still stores no
   last close.

**New readers.** The readings that today only look for a stored reference and otherwise stand on
the last close as "provisional" also take step 3, for an order day that is today and from 07:30
New York on: the plan of the run page, "Resend" and every send after a settle or a confirm.
Before 07:30 the passes of the 04:30 job own the day's reference price (a pass can know that a
reported split is still pending, which no other reading can), and those readings are as today.
The first reading
that finds no stored reference and a stored 04:00 candle stores its close as the day's reference
(the first writer wins, as now), so the page and the send use one price and a later rewrite of
today's candle does not move it. The plan is then final, not provisional: a hold answered after
07:00, a run resumed during the day and a split morning answered on the web get orders on a
pre-market price. With no such candle everything is as today.

**The share basis.** The candles of today are the provider's prices of today's trades. On a split
morning the pre-market trades are at the new basis, like the request's price, which the waiting
passes already store. A ticker whose candles are stopped has no candle of today, so step 3 is
skipped for it.

### When this is deployed

Assumed days that are still open and have stored candles (the backfill covers 60 trading days) are
judged by the new rule from the first read: a take-profit that was "uncertain" can become "assumed
filled", and the figures and the next orders move with it; the day's orders are sent again only
when a collector run fills in candles of such a day (above), and otherwise the run page says that
the orders differ from the ones sent, as it does today. The morning message explains each such day
as it explains any assumed day. Settled days and closed cycles do not change: nothing shown for a
closed cycle reads the candles.

## Constraints

- Money is bigint myriadths; no float.
- Assumed fills are computed on every read and never stored; the candles are read with one query
  per ticker for the days being judged, not one per order or per day.
- The rule lives in `packages/strategies`, which must not import the server; the server hands it
  the judgement's inputs.
- The booked entries of a run still pass every check on their own; an assumed take-profit never
  carries a booked fill.
- The collector keeps its guarantees: the new step changes no candle, takes no part in holds and
  cannot make a collector run fail; `market/splits.ts`, `priceSplitRepo.record` and
  `adjustBarsBefore` do not change.
- Every path that sends orders keeps reading the plan as it does now (under the run lock, with the
  expected split): a run blocked by an expected split sends nothing and has no sent row, so
  nothing of it is judged.
- All texts through the en/ko catalogs. The English texts quoted in this document are verbatim.
- No source or test file over ~300 lines.

## Issues this closes or touches

- #163: a take-profit outside the regular session is assumed; a take-profit fill has a place in
  its day (before the close, or after it), also when the owner types it late or books it in "Edit
  and book". (A quarter sell typed as take-profit stays open.)
- #141, #195: a reading of today's plan with no stored reference price takes the stored 04:00
  candle before the last close, so a hold answered after 07:00 and a split morning answered on the
  web are no longer provisional when the candle is stored. The 04:30 request is unchanged.

## Left to the builder

- Where "the line was sent" is kept (a small table per run and day, or another place), and where
  the judgement's deciding candle travels to the views.
- The form in which the judgement reaches `ibAssumeDay`, and how every sent row of a day with its
  moment is read (today one row per day is kept).
- The migration (`0032`): the place of a fill on `ib_fills` and the storage of the told line.
- The read of candles by ticker and trade dates (none exists; the index by ticker, size and trade
  date does).
- How the collector reports which past days gained candles.
- The Korean of every text, and the English of the texts not quoted here: the changed "uncertain"
  texts (web and Telegram: no stored price of the day reached it), the Orders tab and Pending tab
  lines as worded above, the changed "not counted yet" line, the tick-box.
- The smoke's steps: a take-profit reached in a regular candle on the day itself (assumed at once,
  told once, counted before the close fills, a second collector run telling nothing); one reached
  only after the close; one reached in the pre-market before the regular session; a typed
  take-profit fill replacing the assumed one; a resend during the day with another take-profit
  price (two windows); a day with no candles judged by the daily high; a settled day told but
  unchanged; a past day that gains candles and has its changed orders sent once, and unchanged
  orders not sent; a reading of the plan with no stored reference taking the 04:00 candle; a
  morning whose request failed at 04:30 keeping the last close.

## Known limits

- The moment an order really reaches the broker is not known; the window starts with the candle in
  which the app wrote the orders. A price reached in that same half hour before the owner placed
  the order is counted.
- The "Filled as assumed" button books the assumption as it stands when it is pressed, which after
  a late candle can differ from what the message above it showed (as today when a close is stored
  late).
- A limit order fills only if someone trades at its price; a candle's high at the price is taken
  as that, as the regular-session high is today.
- A ticker whose candles are stopped has no candles for the days of the stop: its take-profit is
  not assumed during the day and is judged by the daily high afterwards, as before this change,
  and its mornings have no candle to fall back on.
- A day with candles for only part of it (a stop that began during the day, a provider gap) is
  judged by the candles that are there; when the orders were sent again during the regular
  session the daily high does not help, and a price reached in the missing part stays "uncertain".
- On a winter day the candles of 19:00 and 19:30 exist only when collected live; a take-profit
  reached only then on a day not collected stays "uncertain".
- A candle's high converted through a recorded split can differ from the provider's own figure in
  the last digit; and the candles of a ticker that was started again around a split are taken to
  be in the provider's adjusted terms, which the collector's comparison checks for only a few
  days.
- When the 04:30 request has nothing, the 04:30 orders go out on the last close although a
  pre-market price may exist three minutes later; that price is then not used for the day.
- A day's orders sent again because a past day gained candles also carry any other change that
  was waiting (a fill typed since, which by itself sends nothing).
- A day whose close is still missing when it is no longer the newest finished day is flagged
  ("no close") and counts as nothing, as today: a take-profit that was assumed early for it is
  gone until the close is stored or the owner settles the day by hand.
- "Start again" deletes a ticker's candles: open days judged from them fall back to the daily
  high until the candles are fetched again, and the winter evening candles do not come back.
- A pass that has no pre-market price stores the last close as the day's reference also for a run
  it then does not send (a run that waits to be settled); that run keeps the last close for the
  day although the candle is stored three minutes later.
