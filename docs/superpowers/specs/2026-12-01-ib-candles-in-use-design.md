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

1. The 04:30 job takes its reference price from the stored 04:00 candle.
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
- Orders that differ from today's on a morning where the candle and the present request agree.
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

On each pass of the 04:30 job, for each ticker it is about to plan, the job first runs the
collector for that ticker (the same fetch-and-store, with its guards), then reads the stored
30-minute candle that starts at 04:00 New York today. Its close is the reference price, stored in
`ib_reference_prices` with source `premarket` as today. With no such candle, the last close is
used, as today. The job's own 1-minute request (`fetchPreMarketPrice`) is removed.

The two readings were measured equal: the 04:00 candle's close is the last 1-minute close of
04:00 to 04:29. The price is still stored once per ticker per day.

### Which candles judge a take-profit

For a day d and the take-profit order of the day's newest sent orders (type `limit`):

- **The window** starts with the 30-minute candle that contains the moment those orders were
  sent (the 04:30 candle for the morning message; the candle of a resend when the orders were
  sent again that day) and ends with the day's last stored candle. Candles of `trade_date` d
  only, of any session.
- **Reached before the close:** a `pre` or `regular` candle of the window has a high at or above
  the order's price. The order is assumed filled at its price and counted before the day's close
  fills, as a limit fill is today.
- **Reached after the close:** no such candle, but a `post` candle of the window has. The order is
  assumed filled at its price and counted **after** the day's close fills.
- **Not seen reached:** the outcome stays `uncertain` (counted as not filled), with the text
  saying that no stored candle reached the price. The app does not claim "not filled": the
  after-market data is thin (no candle after 19:00 on a winter day that was not collected live).
- **No stored regular-session candle for d** (a day before collecting began, a hole the provider
  no longer fills): today's rule, the daily bar's high.

Candle highs are read in the day's own share basis, through the same conversion as the day's
close and high (`dayPrices`). A take-profit of type LOC is judged at the close, as today.

`ibAssumeDay` gains the two highs as inputs (the highest `pre`/`regular` high and the highest
`post` high of the window, each possibly absent) and its filled row says which of the two it was.
`IB_ENGINE_VERSION` becomes 4. Everything that calls it follows: the assumption, the labels of
waiting screenshot fills, "Filled as assumed" (a take-profit reached after the close is stored
after the close fills), the daily log, the morning message.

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
- **Not settled.** The day cannot be settled with "Filled as assumed" or "Edit and book" before
  its close is counted, as now. A take-profit fill the owner types for today stands in for the
  order, and the assumed one is gone (the rule that exists for a typed take-profit).
- **Next orders unchanged.** Today's other orders stay as sent; the fill counts from the next
  trading morning.

**After the close.** A take-profit reached in the after-market on a day the owner has not
settled is assumed the same way (counted after the close fills) and told the same way. On a day
that **is** already settled (by "Filled as assumed", "Edit and book" or a typed fill), nothing
is assumed and nothing changes; the Telegram line then says that the price was reached and that
the day is settled, so the fill has to be booked by hand if it happened.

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

- #163: a take-profit outside the regular session is assumed, and an after-market one is counted
  after the close fills. (Its points about "Edit and book" and a quarter sell typed as
  take-profit stay open.)
- #141: the reference price has one source; the result of the 04:31 check goes there.

## Left to the builder

- Where "the line was sent" is kept (a row of the daily log with its own kind, or a small table).
- The form in which the highs reach `ibAssumeDay`, and the name of the field that says "before"
  or "after" the close.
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
- A resend narrows the window to the candles from the resend on, also when the take-profit's
  price did not change.
- The newest candle is provisional until the next collector run, so the line can come up to
  about 33 minutes after the price was reached.
- A limit order fills only if someone trades at its price; a candle's high at the price is taken
  as that, as the regular-session high is today.
- On a winter day the candles of 19:00 and 19:30 exist only when collected live; a take-profit
  reached only then on a day not collected stays "uncertain".
