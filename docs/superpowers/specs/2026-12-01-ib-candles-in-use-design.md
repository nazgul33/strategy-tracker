# Infinite Buying reads the candles: the morning reference price and the take-profit — Design

Date: 2026-12-01
Status: draft for the owner's approval
Size: a project (it changes how assumed fills are worked out)
Depends on: `2026-12-01-intraday-candles-design.md` (the collector and the table `price_bars`)

## Intent and why

The method (`2026-11-28-ib-v4-method.md`, decisions D38, D43, D50) says two things the app only
half does:

- The reference price of a morning is the pre-market price at 04:30 New York. The app reads it
  with a request of its own and keeps one number.
- The "normal" take-profit is a limit order that works in the pre-market, the regular session and
  the after-market. The app judges it by the regular session's high alone, so a take-profit that
  filled outside it shows as "uncertain" and has to be booked by hand (#163).

With 30-minute candles of all three sessions stored, both can be read from one place, and the
take-profit can be judged the way the order really works. The owner also wants the candles used
during the day, and decided how: **when the candles show the take-profit price reached and the
order type is "normal", assume the take-profit filled, at that moment.**

## The owner's decisions

- The collected candles are shared with the 04:30 job, the take-profit rule and whatever else
  can use them.
- During the day, a "normal" take-profit whose price the candles show reached is assumed filled.
  A take-profit of type LOC is never judged before the close.

## Goals

1. The 04:30 job takes its reference price from the stored 04:00 candle, and falls back to
   today's request when that candle is not there.
2. A "normal" take-profit is assumed filled when a candle of its day, in any session, reached its
   price; reached only in the after-market, it is counted after the day's close fills.
3. On the day itself the take-profit is assumed filled as soon as a collector run sees the price
   reached: the run's figures count it from then on, the Orders tab says so, and the owner gets
   one Telegram line.
4. A day with no stored candles is judged exactly as today.

## Non-goals

- The close. Limit-on-close and market-on-close orders keep filling at the daily bar's official
  close; the last regular candle is a few cents off it.
- Judging any other order during the day. Only the take-profit limit can fill before the close.
- Changing today's orders when the take-profit is assumed filled: a fill dated a day counts from
  the next trading morning, as now.
- Values during the day anywhere else (the dashboard keeps valuing at the last stored close).
- Mean reversion and Value Rebalancing.
- The simulator (the next round); it will read the same candles through the same rule.

## Anti-goals

- A take-profit counted twice: once assumed from the candles and once booked by the owner.
- A day already settled that changes because a later candle reached the price.
- A morning priced on the last close because the candle was late, when today's request would
  have had the pre-market price.
- A Telegram line every 30 minutes for the same take-profit.
- An assumption the owner cannot trace: wherever the take-profit is assumed filled, the page and
  the message say in which session and at what time the price was reached.

## Approaches

**The take-profit rule**

1. **Judge by the candles of every session, from the moment the orders went out; fall back to
   the daily high where no candles are stored** (chosen). It is what D38 describes, uses data
   the app holds, and leaves every day before collecting began as it is.
2. **Keep the regular-session high and add an "after hours" tick-box for the owner.** No rule
   change, but it leaves the owner booking by hand what the app can see.
3. **Fetch the day's candles on demand when a day is judged.** No stored data needed, but a
   day older than 60 days could never be judged again, and every read would depend on the
   provider.

**During the day**

1. **Assume at once, count at once, tell once** (chosen; the owner's decision). The figures move
   when the price is reached.
2. **Tell at once, count next morning.** Simpler, but the page would show shares the owner no
   longer holds for the rest of the day, which is what the owner asked to end.

## How it works

### The reference price

Each pass of the 04:30 job already begins by asking the provider for the last close and the split
events of its tickers. Right after that, and before any run is planned, the pass runs the
collector's regular fetch (the last 5 days, never a backfill, also for a ticker the collector has
not seen yet) for each of those tickers. A split that fetch reports and the recorder cannot
record makes the ticker `split-pending` for the pass, exactly as one reported by the close
request does.

The reference price of a ticker is then, in this order:

1. the close of the stored 30-minute candle that starts at 04:00 New York today;
2. when there is none (the provider had not put it on the grid yet, or the collector stored
   nothing for the ticker): today's 1-minute request, as now (`fetchPreMarketPrice`);
3. the last close, as now.

It is stored once per ticker per day in `ib_reference_prices`, source `premarket` for 1 and 2.
The two pre-market readings were measured equal on five days (the 04:00 candle's close is the
last 1-minute close of 04:00 to 04:29). The 1-minute request stays as the second step because a
grid candle was seen to lag its own window, and a missing reference price prices the whole day's
orders on the last close.

### Which candles judge a take-profit

**The orders of a day and their moments.** A day can have several sent rows: the morning one and
resends. Each gets the moment it was sent, from the app's clock (a new column on `ib_day_logs`;
rows from before it are read through their creation time). The take-profit that was at the broker
at a given moment is the one of the row sent last before it.

**The windows.** Each sent row with a placed take-profit order of type `limit` has a window of
30-minute candles of that `trade_date`, any session: from the candle that contains the row's
moment up to, and not including, the candle that contains the next row's moment; the last row's
window runs to the day's last stored candle.

**The judgement,** taking the rows in the order they were sent:

- **Reached before the close:** a `pre` or `regular` candle of a row's window has a high at or
  above that row's take-profit price. That row's take-profit is assumed filled, at its price and
  with its shares, and counted before the day's close fills, as a limit fill is today. Later
  rows' take-profit orders are not judged: the shares are sold. So a take-profit that was
  assumed stays assumed when the orders are sent again later that day.
- **The daily high still counts** when the day's only window starts before 09:30 (no resend
  during the session): the daily bar's high at or above the price is "reached before the close"
  too. The regular candles' highest high was measured below the daily bar's high on many days,
  usually by a cent or two.
- **Reached after the close:** otherwise, a `post` candle of the last row's window has a high at
  or above its price. The order is assumed filled at its price and counted **after** the day's
  close fills.
- **Not seen reached:** the outcome stays `uncertain` (counted as not filled), with the text
  saying that no stored price reached it. The app does not claim "not filled": the after-market
  data is thin.
- **No stored regular-session candle for the day** (a day before collecting began, a hole the
  provider no longer fills): today's rule, the daily bar's high.

Candle highs are read in the day's own share basis, through the same conversion as the day's
close and high (`dayPrices`). A take-profit with a range remark was not placed, as today. A
take-profit of type LOC is judged at the close, as today. The other orders of a day are judged
from its newest sent row, as today.

**The engine.** `ibAssumeDay` is handed, for the take-profit, what the server worked out from the
windows (reached before the close, after it, or not seen, and for which row) and its filled row
says which. `IB_ENGINE_VERSION` becomes 4. Everything that calls it follows: the assumption, the
labels of waiting screenshot fills, the daily log, the morning message. The highs are loaded once
with the run's other parts, so every assumption computed within one request reads the same ones.

### A fill that counts after the close

Within a day the engine orders fills by id, and assumed fills come after booked ones. That
cannot place a booked after-market take-profit behind close fills that are still assumed, and
the average price depends on the order. So "after the close" becomes a property of a fill:

- `ib_fills` gains `after_close` (false for every existing fill). Within a day the engine counts
  the fills that are not after the close first, by id, then the ones that are, by id; assumed
  fills follow the same two groups.
- It is set by "Filled as assumed" for a take-profit assumed reached after the close; by a
  confirm, or "Confirm all", of a screenshot fill matched to such an order; by "Edit and book"
  for the line of such an order; and by the owner in the fill dialog, which gets a tick-box
  "filled after the close" for a fill of kind take-profit.
- `limitFirst` in the settle and `rankOf` in "Confirm all" put a limit fill first only when it
  is not after the close.

This is the first two points of #163.

### The day itself

Today's orders are out and its close is not counted yet (the order day before 16:00, then the day
"not counted yet"). Until now nothing of such a day is assumed. New: **its take-profit can be**.

- After every collector run, for each active IB run on a collected ticker whose orders went out
  today with a `limit` take-profit: when the rule above says "reached" and the run has no booked
  take-profit fill for today, the take-profit is assumed filled from now on.
- **Counted at once.** The assumed fill is part of the run's figures on every read from then on:
  the run page, the runs list, the dashboard, `/status`. It is computed, not stored, like every
  assumed fill.
- **Shown.** The Orders tab marks today's take-profit order "price reached at HH:MM (session),
  assumed filled"; the Pending tab names today as "take-profit assumed filled; the rest is judged
  at the close".
- **Told once.** One Telegram line per run per day, when it is first seen: ticker and run, the
  price, the candle's time and session, the shares, and that the fill is assumed. The app keeps
  that it was sent (per run and day), so a restart or the next run does not repeat it.
- **Not settled, not counted as waiting.** The day cannot be settled with "Filled as assumed" or
  "Edit and book" before its close is counted, as now, and it is not one of the days
  `pendingCount` counts. A take-profit fill the owner types for today stands in for the order,
  and the assumed one is gone (the rule that exists for a typed take-profit). A fill of another
  kind typed for today settles the day, as now, so the assumed take-profit is gone with it; the
  fill dialog's existing warning names it.
- **Every status.** A run paused or closed today keeps today's orders assumed, as now, and so
  its take-profit; the line is sent for active and paused runs.
- **Next orders unchanged.** Today's other orders stay as sent; the fill counts from the next
  trading morning.

**After the close.** A take-profit reached in the after-market on a day the owner has not
settled is assumed the same way (counted after the close fills) and told the same way. On a day
that **is** already settled (by "Filled as assumed", "Edit and book" or a typed fill), nothing
is assumed and nothing changes; the Telegram line then says that the price was reached and that
the day is settled, so the fill has to be booked by hand if it happened.

**Who tells.** A step that runs after every collector run, next to it (the collector itself
sends nothing). It judges today for every IB run with orders sent today, settled or not, without
the run lock, and keeps "told" per run and day only once the line was really sent.

### A past day that moves

A day's stored candles do not change once the day is over (the collector writes a past day's
candle only when it is missing), so a judged day moves only when missing candles arrive: a hole
that heals, a backfill, the first start after this is deployed. When a collector run stores
candles of a day before today for a ticker, the step above also does for each active IB run on
that ticker what a settle does: when the order day's final orders now differ from the ones last
sent, they are sent again, saying that they replace the earlier ones (`sendChangedOrders`). The
message explains the assumed days as every orders message does.

### When this is deployed

Assumed days that are still open and have stored candles (the backfill covers 60 days) are judged
by the new rule from the first read: a take-profit that was "uncertain" can become "assumed
filled", and the figures and the next orders move with it. The morning message explains each
such day as it explains any assumed day. Settled days and closed cycles do not change: nothing
shown for a closed cycle reads the candles.

## Constraints

- Money is bigint myriadths; no float.
- Assumed fills are computed on every read and never stored; the candles are read with one query
  per ticker for the days being judged, not one per order.
- The rule lives in `packages/strategies` (`ibAssumeDay`), which must not import the server; the
  server hands it the highs.
- The booked entries of a run still pass every check on their own; an assumed take-profit never
  carries a booked fill.
- All texts through the en/ko catalogs.

## Issues this closes or touches

- #163: a take-profit outside the regular session is assumed; a fill can be marked "after the
  close" and is then counted after the close fills, also when the owner types it or books it in
  "Edit and book". (A quarter sell typed as take-profit stays open.)
- #141: the result of the 04:31 check goes there; the 1-minute request stays as the fallback.

## Left to the builder

- Where "the line was sent" is kept (a row of the daily log with its own kind, or a small table).
- The form in which the judgement reaches `ibAssumeDay`.
- The migration: `ib_fills.after_close` and the sent moment on `ib_day_logs`.
- The wording, English and Korean, of the three texts (Orders tab, Pending tab, Telegram line)
  and of the changed "uncertain" text.
- Whether the collector run for one ticker inside the 04:30 pass is the collector's own function
  with a ticker filter or a smaller sibling.
- The smoke's steps: a morning priced from the 04:00 candle; a take-profit reached in a regular
  candle (assumed at once, told once, counted before the close fills); one reached only after the
  close; a typed take-profit fill replacing the assumed one; a day with no candles judged by the
  daily high; a settled day told but unchanged.

## Known limits

- The moment an order really reaches the broker is not known; the window starts with the candle
  in which the app sent it. A price reached in that same half hour before the owner placed the
  order is counted.
- The "Filled as assumed" button books the assumption as it stands when it is pressed, which
  after a late candle can differ from what the message above it showed (as today when a close is
  stored late).
- The newest candle is provisional until the next collector run, so the line can come up to
  about 33 minutes after the price was reached.
- A limit order fills only if someone trades at its price; a candle's high at the price is taken
  as that, as the regular-session high is today.
- On a winter day the candles of 19:00 and 19:30 exist only when collected live; a take-profit
  reached only then on a day not collected stays "uncertain".
