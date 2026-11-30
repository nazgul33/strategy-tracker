# Infinite Buying piece 2: assumed fills and screenshot intake — Design

Date: 2026-11-29
Status: approved by the owner on 2026-11-29 (Parts 1 to 3 first; Part 4, splits, added the same
day at the owner's direction and approved after one revision)

## Intent and why

Infinite Buying (IB) sends its orders at 04:30 New York every trading day, and each day's orders
depend on what filled the day before. In piece 1 (`2026-11-28-ib-core-design.md`) fills are typed
in by hand, so a fill that is not typed before 04:30 gives that morning wrong orders.

Value Rebalancing solved the same gap by waiting: its cycle is held while fills are unconfirmed.
IB cannot wait, because it sends orders every day. The owner's answer: IB does not need to wait.
Nearly every IB order is a limit-on-close or market-on-close order, so the stored close says
whether it filled. The app assumes yesterday's fills from yesterday's orders and close, sends
today's orders on that, and says clearly that it did. The owner then settles the day in whichever
way is least work.

This is piece 2 of 2 for IB. It replaces the one-line scope piece 1 gave it ("screenshot intake").

Rule book: `docs/superpowers/specs/2026-11-28-ib-v4-method.md` section 11, referred to as "§11".

## The owner's decisions

1. The 04:30 job never waits for fills. Where a day's fills are not booked, the app assumes which
   of that day's orders filled, computes today's orders on that, and explains it to the owner.
2. A day's assumption can be settled in three ways, all available:
   - **Filled as assumed**: one tap books the assumed fills.
   - **Edit and book**: the owner edits the assumed fills by hand and books them as manual fills.
   - **Screenshot**: real fills from a broker screenshot.
3. Screenshot fills wait on the IB run page, each labelled against what was expected, and the
   owner confirms them there (as with VR). Nothing from a screenshot is booked by itself.
4. The assumption is made from the orders **as they were sent**, read back from the daily log,
   and is computed fresh each time. It is never stored.

Everything else in this document is the designer's call. The calls are listed at the end.

## Goals

- The 04:30 orders are right on a morning when yesterday's fills are not booked, provided the
  owner placed the orders as sent.
- The owner always sees which days are running on assumed fills, what was assumed for each
  order and why, in the morning message, on the run page and in the daily log.
- Each of the three ways turns an assumed day into booked fills.
- A broker screenshot, on Telegram or the web, can become fills on an IB run.

## Non-goals

- Booking screenshot fills without the owner's confirmation.
- Confirming or rejecting screenshot fills on Telegram.
- An IB Vision review screen, a "keep image" option, or an IB simulator.
- Reading intraday or extended-hours prices to decide the take-profit limit order.
- Taking a settled day back to "assumed".
- Any change to MR or VR intake, beyond the new IB button on the Telegram question.

## Anti-goals

- A fill counted twice: once as assumed and once as booked.
- An assumption the owner cannot see. No order is ever computed on assumed fills without the
  message and the page saying so.
- A stored assumption. Only what happened is stored: orders sent, fills, settled days.
- A new cycle frozen on assumed fills. A cycle's pool and surplus come from real fills only.
- Any change to a day that was complete before this piece: on an existing run, no day before
  the upgrade is ever assumed.

## Approaches considered

1. **Assume from the orders as sent (picked by the owner).** For each day not yet settled, take
   the order rows the app sent that day from the daily log, and the stored close and high, and
   work out the assumed fills. They enter the replay like fills. Good: it reflects what was at
   the broker; a later settings change or a late fill cannot rewrite it. Cost: the daily log is
   read back, which narrows piece 1's rule that the log is never read back as state.
2. **Assume from recomputed orders.** The replay recomputes each past day's orders and assumes on
   those. Keeps piece 1's rule whole, but the orders are recomputed with today's settings and
   books, so the assumption can rest on orders that were never placed. Rejected.
3. **Store assumed fills as rows at 04:30.** Easy to show and edit, but the evening view needs
   today's assumption before any job has written it, and stored rows go stale when a close is
   corrected. This is the stored state piece 1 ruled out. Rejected.

## Part 1 — The assumption

### Words

- A day is **settled** when one of these holds: it is before the run's `assume_from` date; it
  has a settled mark; the run has a booked fill dated that day whose order kind is not
  `take-profit` (see "The take-profit exception").
- An **assumed day** is a trading day of the run's latest cycle (dated on or after its start)
  that is not settled, has sent orders, whose session has ended, and that is before the morning
  being computed. Days of earlier cycles are never assumed.
- The **sent orders** of a day are the order rows of the newest `ib_day_logs` row for that trade
  date of kind `morning` or `resend`. `provisional`, `skipped` and `paused` rows do not count, so
  a paused or skipped day has no sent orders and nothing is assumed for it.
- An assumed day is **open** when it has at least one assumed fill or a flag (below). Open days
  are what the owner is asked to settle.

A resend during the day replaces the morning's orders as the day's sent orders: the owner asked
for them again, so they are taken as what is at the broker.

The newest finished day is a special case: until its close is stored (the evening job, or the
04:30 job's own fetch) it is "not counted yet". It has no flag and is not open; the page says
that its fills are not counted yet. The 04:30 job never plans without that close, as today.

### What is assumed for each order

Inputs: the day's sent orders, its stored close, and its stored high when there is one. The
sent orders are in the share basis of that day; the close and the high are converted to that
basis first (Part 4).

| Order | Assumed |
| --- | --- |
| carries the remark `below-range` (buy) or `above-range` (sell) | **not placed**; never filled |
| LOC buy at P | **filled** at the close when close ≤ P, else **not filled** |
| LOC sell at P | **filled** at the close when close ≥ P, else **not filled** |
| MOC sell | **filled** at the close |
| limit sell at P (take-profit, type "normal") | **filled** at P when the high ≥ P (with no stored high: when close ≥ P); else **uncertain**, counted as not filled |

- Every assumed fill is for the order's full share count.
- Its fee is computed from the cycle's fee rate, as for a typed fill with the fee left empty.
- "Uncertain" exists because the limit order also works before and after the regular session,
  which the stored high does not cover. An uncertain row never makes a day open; it is named in
  the explanation so the owner can book it if it did fill.

### Flags

A flagged day counts as **nothing filled** and is open until the owner settles it by hand, or
until the cause of the flag goes away (flags are computed fresh, like the assumption):

- `misfit`: the books cannot carry the day's assumed fills (shares or cash would go below zero).
  This happens when an earlier day was settled differently from its assumption after the later
  day's orders were sent. Days are checked oldest first; a flagged day's fills are left out
  whole.
- `old-cycle`: the day's sent orders were computed for a cycle that has since ended (the log row
  carries an earlier cycle number than the cycle the day now falls in). The app cannot tell what
  the broker did with them, so nothing is assumed. A resend on that day logs the new cycle's
  orders and removes the flag.
- `no-close`: the close of a day older than the newest finished day is not stored.
- `bad-log`: the day's logged orders cannot be read.

### The take-profit exception

The take-profit order of type "normal" is the one order that can fill away from the close, so
the owner may want to book it the moment it fills, hours before the day's other orders are
decided. Therefore:

- A booked fill with order kind `take-profit` does not settle its day. It replaces the
  assumption for that day's take-profit order only; the day's other orders are assumed as usual.
- Any other booked fill settles its whole day (owner-visible rule: "a booked fill replaces the
  day's assumption, except a take-profit fill").

### How the replay uses it

- The server builds the assumed fills of the latest cycle (new module in `domain/ib/`, with the
  per-order rule as a pure function in `packages/strategies/src/ib/`) and hands the engine the
  booked fills plus the assumed ones. The engine's replay and books are otherwise unchanged; an
  assumed fill dated day d counts from the next trading morning, like any fill.
- Every figure the app shows for the run uses these books: the run page, the runs list, the
  dashboard value, `/status`, the 04:30 orders, the evening view and the resend. The run page
  and the list say when assumed fills are included; the dashboard gets no mark.
- A day's fills are assumed as soon as its close is stored, so the evening view of tomorrow's
  orders includes today's assumption once the evening job has run.
- **Writes and assumed fills.** Every write of fills (typed, edited, deleted, any settle) is
  checked as today (no negative shares or cash, the cycle-end guard) on the booked fills as
  they would be after the write, plus the assumed fills of the days **before** the day written.
  When such a check fails only because of an earlier day's assumed fill, the refusal names the
  day to settle first. Assumed fills of **later** days never refuse a write: they are computed
  again after it, and a later day that no longer fits is flagged `misfit`. The existing guard
  against ending a cycle while a **booked** fill is dated on or after the end morning is
  unchanged.

### A cycle never ends on an assumption

- Whether the holding is sold out is judged on the books with assumed fills. The next cycle is
  frozen only when it is sold out and every fill before the end morning is a booked one.
  Unsettled days of that cycle before the end morning (all with nothing assumed filled) then
  belong to an earlier cycle and are no longer assumed.
- Days on or after the end morning belong to the new cycle by date. Orders sent on them before
  the cycle was found ended get the `old-cycle` flag.
- When the books with assumed fills show the holding sold out, the run is **waiting to be
  settled**: no orders are computed. This is a new blocked state of the plan, separate from
  "cycle ended, not enough to fund another" (which the replay's `cycle-ended` means today). The
  page and the morning message say "the cycle looks finished; settle the assumed days to start
  the next one", with the "Filled as assumed" button.
- The job treats this like a run it could not serve: it tries again at 05:00, 06:00 and 07:00,
  and at 07:00 logs a skipped day (no hold) and says so once. Settling later in the day shows the
  new cycle's orders on the page at once.

### The 04:30 job

It plans on the books above, adds the assumption to the message and the log row, and handles
the new "waiting to be settled" state as described. A retry does not send a run whose orders for
today were already sent by a resend. The rest is as in piece 1.

### How it is explained

Owner's decision: the assumption is always explained.

- **Morning message.** Before the orders, one block per assumed day that is open, plus
  yesterday's block whenever yesterday is assumed:

  ```
  SOXL IB #12 · orders for Tue 2026-12-08
  Monday's fills are not booked. Assumed from the close 31.02:
    filled      buy LOC 12 @ 31.40 (main) → 12 @ 31.02
    not filled  2 buys, 28 ladder rows, quarter sell
    uncertain   take-profit sell 75 @ 36.20: the day high was 31.80. If it filled before or
                after hours, book it as a take-profit fill.
  Today's orders build on this. Settle it with the button, on the run page, or by screenshot.
  [ Filled as assumed ]
  ```

  Required content per block: the day, the close (and the high when it decided a row), every
  row assumed filled with its fill price, a count of the rows assumed not filled, every
  uncertain or not-placed row by name, and any flag in words. The button appears when at least
  one unflagged assumed day exists.
- **Run page.** A banner "N days are running on assumed fills" linking to the Pending tab; the
  summary marks the books as including assumed fills; the "how these were computed" section
  starts with the assumption steps.
- **Daily log.** Each log row keeps the assumed days it was computed on (state) and the
  assumption steps (explanation). `IB_ENGINE_VERSION` goes to 2. "Check against current books"
  replays with the assumption as it stands now, so a day settled differently shows as a
  difference.
- **Orders that differ from the sent ones.** When the orders the page shows for today differ
  from the ones last sent, the orders panel says so and that tomorrow's assumption will use the
  sent ones unless they are resent.

## Part 2 — Settling a day

Every way writes the day's settled mark in the same transaction as its fills, under the run
lock. From then on the day's booked fills are used and nothing is assumed for it. A settle is a
write and passes the checks under "Writes and assumed fills".

1. **Filled as assumed.** Books every assumed fill of every unflagged assumed day up to and
   including the given day, as fills with source `assumed`, the order's kind and the order's
   price as order price, and marks those days settled (days with nothing assumed filled too).
   One transaction: all or nothing. Flagged days are left and named in the answer. It books the
   assumption as it stands at that moment and answers with what it booked; with nothing left to
   book it says so. Available as the button under the morning message and on the run page.
2. **Edit and book.** For one assumed day, the run page opens a form holding the assumed-filled
   rows (side, shares, price, fee, order kind); uncertain rows are listed unticked. The owner
   changes, removes, adds or ticks rows and books the result as fills with source `manual`.
   Booking no rows records "nothing filled that day". This is also how a flagged day is settled.
3. **Screenshot.** Confirming a waiting screenshot fill (Part 3) books it with source `capture`
   and settles its day.

Also: adding a fill on the Fills tab, or moving one to another date, settles the day it lands
on. Deleting a fill never un-settles a day. On the Fills tab and in way 3, a fill with order
kind `take-profit` follows the take-profit exception: it does not settle the day. Ways 1 and 2
always settle, because they cover the whole day.

The fill dialog warns before a fill settles a day that has sent orders and is not settled yet:
it says how many assumed fills would stop counting, or, when the day's close is not in yet, that
nothing will be assumed for the day's other orders, and it points to "Edit and book". There is
no warning for a take-profit fill.

After a settle on Telegram, the answer lists what was booked. It then sends the order day's
orders, logged as a `resend` row, only when those orders are final (the day's reference price
is stored, so the plan is not provisional) and they differ from the ones last sent or none were
sent. Otherwise it sends no orders. On the web the page shows the recomputed orders with the
note above and the existing resend button.

## Part 3 — Screenshot intake for IB

### Routing

- `ib` becomes a third strategy a screenshot can name: `POST /api/captures` accepts
  `strategy=ib` and an IB run id as `runId`; a Telegram caption may pin an IB run; the Telegram
  question gets a fourth button (Mean reversion, VR, IB, Cancel).
- Scoped to `ib`, each ticker in the screenshot is matched against the active IB runs only: none
  is "no run", more than one is "several active runs", as for the other strategies. A pinned IB
  run takes its own ticker whatever its status.
- Waiting IB fills hold nothing. A parked Telegram photo holds VR cycle steps as today and has
  no effect on IB.

### Intake

For an IB run and the fills routed to it, inside the run lock, as VR does it:

1. **Same screenshot again**: refused when it already produced a row for this run.
2. **Matching against what the run has**: its booked fills, waiting rows and rejected rows. The
   rules are VR's (`2026-11-26-vr-capture-design.md`, "VR intake" rule 2: drops first in a fixed
   order, marks never use an entry up, rejected rows, two rows of one screenshot with one order
   price) with one difference. For an incoming fill and an entry of the same side and date:

   | | order prices both known and equal, or either unknown | both known and different |
   | --- | --- | --- |
   | same shares and price | dropped | kept, **unmarked** |
   | same shares, other price | kept, marked, citing the entry's price | kept, unmarked |
   | other shares | unmarked when either is unknown; marked when both are known and equal | kept, unmarked |

   The difference is the top right cell, which VR marks. In IB every LOC order of a side fills
   at the same close, and every ladder row is one share, so equal shares and price with
   different order prices is the normal case. VR's behaviour does not change.
3. A fill with no date gets the day the screenshot arrived and is marked so; a fill dated after
   today is kept, marked, and cannot be confirmed until its date is corrected.
4. The screenshot is stored when at least one row was created, kept while one of its rows waits,
   and deleted with the last one. The server-start sweep keeps screenshots with a waiting IB row.

Telegram answers per run, without buttons: how many fills wait on the run page and how they are
labelled, how many were dropped as already booked or rejected, how many are possible duplicates.

### Labels

Each waiting row is labelled, when it is shown, against the sent orders of its day and what the
close implies for them. Labels are computed, not stored, and each order matches at most one row.

| Label | When |
| --- | --- |
| **as expected** | an order of that day with the same side and order price, assumed filled, and the same shares. With no order price on the row (a market order, or a view without it): the same side and shares as one order assumed filled |
| **differs** | an order of that day matches by side and order price, but the shares differ or the order was assumed not filled, uncertain or not placed |
| **not expected** | no order of that day matches. On a shared account this is most likely another strategy's fill |
| **no orders** | no orders were sent for that day, or its logged orders cannot be read |
| **not checked yet** | the day has sent orders but its close is not stored |

- Labels do not depend on whether the day is settled or flagged `misfit` or `old-cycle`: they
  compare the row with the day's sent orders and what its close implies for each.
- A "not checked yet" row gets its real label once the close is stored.
- A fill price that differs from the stored close does not change the label; the row's own
  price is what gets booked, and the assumed price is shown next to it.

### The Pending tab

One tab holds everything waiting for the owner: assumed days and screenshot rows, by day.

```
[Fills] [Pending 2] [Cycles] [Daily log] [Corrections]        [Upload screenshot]
                                                      [Filled as assumed (1 day)]

Mon 2026-12-07 · close 31.02 · assumed                              [Edit and book]
  order                              assumed             screenshot
  buy LOC 12 @ 31.40   main          filled 12 @ 31.02   12 @ 31.02   as expected    edit · confirm · reject
  buy LOC 12 @ 30.55   average       not filled          —
  sell LOC 25 @ 33.10  quarter       not filled          —
  sell limit 75 @ 36.20 take-profit  uncertain (high 31.80)  —
  —                                  —                   buy 5 @ 30.80 (order 30.80)  not expected  edit · confirm · reject
  Confirming a screenshot fill replaces this day's assumption.       [Confirm all as expected]
```

- **Edit** changes side, shares, price, fee and date of a waiting row. **Confirm** books it
  under the rules of a typed fill, with the order kind of the order it matches. **Reject**
  discards it.
- **Confirm all** books the waiting rows that need no second look: labelled "as expected", not
  a possible duplicate, with a date read from the screenshot. Buys before sells, oldest first,
  with the result summary VR's has.
- When a day is still assumed and has waiting rows, the tab lists the orders assumed filled that
  no waiting row matches, and says that confirming replaces the day's assumption.
- Ladder rows assumed not filled are folded into one line.
- The tab count is the number of open assumed days plus the number of waiting rows.

## Part 4 — Splits and stored prices

Added on 2026-11-29 after the owner's review. The owner's decisions:

- When a stock splits or merges, the stored price history of the ticker is updated to the
  adjusted figures. (Piece 1 said the opposite: stored closes are never rewritten and the replay
  adjusts them on the fly. That was the designer's call there, and it is reversed here.)
- A closed cycle is immutable. It is shown from its own fills and its own log, never from the
  price history, and it carries a remark when the stock split or merged after it.
- A detected split is **assumed** until the owner answers. The run is not paused for it, and
  the owner can take the assumption back.
- A split or a merge can have a fractional ratio, and the owner must always be able to step in
  by hand for a split or a reverse split. (Decided on review of the plan, 2026-11-29.)

This settles three of the four points of issue #140 and most of issue #138; see "What this
settles" below.

### The rule

`price_history` holds the provider's current figures, which are split-adjusted (checked against
Yahoo: its daily bars for the days before NVDA's 10-for-1 split of 2024-06-10 come back at a
tenth of the prices traded then, and the same answer lists the split with its day, numerator 10
and denominator 1). The bar cache overwriting a stored close is therefore correct, not a defect.

What must hold: **the stored prices of a ticker are adjusted for exactly the splits recorded for
it as the provider's.** That record and the prices are always written together. A split the
owner entered by hand is recorded too, marked as the owner's; the stored prices are not adjusted
for it, and the replay reads them accordingly (below).

### Recording a split

- A new shared table `price_splits` holds, per ticker, the recorded splits: the day E from which
  the new share count holds, numerator, denominator, who it comes from (the provider or the
  owner), when it was recorded.
- **Fractional ratios.** The provider gives a ratio as two numbers that may be fractions (1.5
  and 1). It is stored as two whole numbers in lowest terms (3 and 2). A ratio that cannot be
  written with whole numbers up to 1,000,000 is logged and not recorded.
- Every request for daily prices also asks the provider for its split events: the evening close
  job, the morning catch-up, the bar cache, and the 04:30 job, which now asks for every IB
  run's ticker every morning whether or not a close is missing.
- When an answer reports a split that is not recorded, and a stored price of the ticker is
  dated before it, the server fetches the ticker's bars from its oldest stored day through the
  last finished day and then, in one step, overwrites the stored bars and records the split. If
  that fetch fails, the split is not recorded, no price dated before it is stored from the
  answer that reported it, and the next request tries again.
- A reported split with no stored price before it is recorded without a fetch: every price
  stored later comes adjusted from the provider. (Amended during the build: the plan first
  ignored such a split, which left the record incomplete once older prices were fetched.)
- In the same step a stored reference price of that ticker for day E with source `last-close`
  is set to the refreshed close of the trading day before E. (It was a copy of that close in the
  old basis.)
- The owner gets one message per recorded split: ticker, day, ratio and the runs that trade it.
  For MR and VR runs it says that their books are not adjusted; they have no split handling.

### An assumed split

For an IB run, a recorded split of its ticker dated within the run's latest cycle is
**answered** when the run has a correction of kind `split`, `manual` or `none` dated that day.
Otherwise it is **assumed**: the replay treats it as a split correction with the recorded ratio
from day E. The run keeps running. Like assumed fills, the assumption is computed and never
stored, and every figure the app shows uses it.

It is explained wherever orders are: a block in the morning message ("The provider reports a
2-for-1 split on Tue 12-15. Assumed until you answer: 120 shares at 15.00, was 60 at 30.00"), a
banner on the run page, and the assumed split in each daily log row computed on it.

The owner's answers, all on the run page, the first also as a button under the message:

1. **Split as assumed.** Books a split correction with the recorded day and ratio. No figure
   changes.
2. **Fix shares and price.** Books a `manual` correction for that day with the owner's share
   count and average price, for when the broker's result is not the plain ratio (a fraction of
   a share paid in cash; the cash goes in as a cash adjustment).
3. **No split.** Books a `none` correction for that day: the run denies the split. This is the
   way back: books and prices are read as if the split had not happened (next section).

**Taking an answer back.** Each of the three answers can be removed, which returns the split to
"assumed"; the owner can then answer again. A removal is a write and is checked like one.

A split correction is always the answer to a recorded split. The owner's own ratio entry stays,
but it now records the split first, so the replay knows how to read the prices around it (see
"A split entered by hand").

An assumed or answered split rounds a fraction of a share down. When the broker's result is
different (a fraction paid in cash, or rounded up), the owner uses "fix shares and price".

An unanswered split blocks the freezing of the next cycle, as assumed fills do ("waiting to be
settled").

### How the replay reads closes

For a morning d, a stored close dated c, and each recorded split (day E, ratio r) of the ticker:

> **A provider's split** (the stored prices are adjusted for it): multiply the close by r when
> c is before E and either d is before E or the run denies the split.
>
> **An owner's split** (the stored prices are as traded): divide the close by r when c is
> before E, d is on or after E, and the run does not deny the split.

- A provider's split, accepted or assumed: a morning before E sees the closes as they were in
  its own share basis; a morning on or after E sees them as stored.
- A provider's split, denied: every morning sees the closes before E as they were before the
  provider adjusted them. Nothing in `price_history` is changed; the run reads through the
  adjustment.
- An owner's split, accepted or assumed: a morning on or after E sees the closes before E in
  the new share basis; a morning before E sees them as stored.
- An owner's split, denied: no close is converted.

(Piece 1 divided the closes dated before a split for mornings on or after it, assuming stored
closes were never adjusted.) The same conversion applies to the close and the high an assumption
of fills is made from (Part 1: a day's sent orders are in that day's basis), to "check against
current books", and to the close the run page and the dashboard value the holding at.

### When the provider reports nothing

Piece 1's morning check stays as the safety net: when the closes of the last two trading days
fall in a split band, or neither is stored, and no split is recorded for those days, the run is
put on split hold as in piece 1. The answers there are "enter split ratio" (next section), "fix
shares and price" and "no split".

### A split entered by hand

The owner can always record a split or a reverse split himself: on a split hold, and at any
time from the run's Corrections tab. He gives the day and the ratio as two whole numbers (3 new
shares for 2 old covers a 1.5-for-1 split; 1 new for 8 old a reverse split).

- It is recorded for the ticker as the owner's split and, in the same step, answered for this
  run with a split correction. Other IB runs on the ticker assume it until they are answered,
  as with a provider's split.
- The stored prices are not touched. The provider does not report this split, so its prices are
  not adjusted for it, and the replay reads them through the owner's-split rule above.
- It is refused when a split is already recorded for that ticker and day (the owner answers
  that one), and it passes the same checks as any correction.
- **If the provider reports the same split later**, its record replaces the owner's (ratio
  included) together with the usual refresh of the prices, and the owner is told.
- **Removing it.** An owner's split with no answer from any IB run can be removed again (a
  wrong day or ratio). The run that entered it takes its answer back first. The removal is
  refused when an IB run's books would not hold without the split.

### Closed cycles

- Nothing shown for a closed cycle reads `price_history`. Its pool, surplus, dates, fees and
  realized P&L come from its fills and corrections (as today), and its daily log rows are shown
  as stored.
- "Check against current books" is offered only for log rows of the latest cycle of a run that
  is not closed. Rows of earlier cycles are records and cannot be re-checked. (Today any row
  can be.)
- A closed cycle, and each of its log rows, shows a remark when a split of the ticker is
  recorded for a day after the cycle ended: "The stock split N-for-M on <date>, after this
  cycle. Prices and share counts here are as they were then."

### Upgrade

At the first start after the upgrade, a ticker for which an IB run already has a split
correction from piece 1 gets its split recorded and its prices refreshed, so that no stored
close of such a ticker is left in the old basis. How is left to the builder.

### What this settles

Issue #140:

| Point | Settled? |
| --- | --- |
| The bar cache can overwrite stored closes with split-adjusted history, which the replay then adjusts again | **Yes.** Adjusted history is the rule, a split is recorded together with a refresh of the whole history, and the replay reads from the adjusted basis |
| The dashboard values post-split shares at a pre-split close | **Yes.** Shares and prices change basis together, at the moment the split is recorded |
| The fallback reference price of the split day is in the pre-split basis | **Yes.** It is rewritten when the split is recorded |
| A gap among the last five closes is silent, and nothing backfills a close missing inside a cycle | **No.** This is not about splits. It stays open, with issue #133 (backfill a missed session) |

Issue #138 (not asked for, but it falls out of the same change):

| Point | Settled? |
| --- | --- |
| A run paused across a split is not caught on resume | **Yes.** A split is recorded per ticker whatever the run's status |
| A morning the job did not run leaves the same gap | **Yes.** Any later price request records the split |
| The split day's own orders are computed before the split can be seen | **Partly.** Yes when the provider reports the split by 04:30 that day; not when it is late |
| Two missing closes raise the hold only at 07:00 | **No.** Unchanged |

### Limits that remain

- If the provider reports a split late, the orders sent before it reports are computed on the
  old basis. The safety net above holds the run the next morning.
- An assumed split rounds a fraction of a share down. The owner corrects it with "fix shares and
  price".
- MR and VR books are not adjusted for a split; their owner gets the message only.

## Data model

One generated migration (plus the backfill below, pinned in `migration-sql.test.ts`):

- `ib_settled_days`: `run_id`, `trade_date` (primary key together), `how` (`assumed`, `manual`,
  `capture`, `fill`), `created_at`.
- `ib_pending_fills`: as `vr_pending_fills` (run, capture, side, shares, price, fee nullable,
  `filled_on`, `date_read`, `dup_price`, `order_price`, status `pending` / `confirmed` /
  `rejected`, created).
- `ib_fills`: `source` gains `assumed`; new nullable `order_price` (copied on confirm, set from
  the order for an assumed fill, empty for a typed fill, never changed by an edit).
- `ib_runs.assume_from`: the first day that may be assumed. A new run gets its start date.
  Existing runs get the day of the upgrade, so none of their earlier days is ever assumed.
- `price_history.high` already exists. The evening and catch-up close jobs store the day's high
  with the close, and never empty a high that is already stored.
- `price_splits` (shared, no prefix): `ticker`, `effective_on` (primary key together),
  `numerator`, `denominator`, `source` (`provider` or `owner`), `recorded_at`. A provider's row
  is written only together with the refresh of the ticker's prices (Part 4).
- `ib_corrections` is unchanged. A correction of kind `split`, `manual` or `none` dated the day
  of a recorded split is the run's answer to it; an answer can now be deleted.

Piece 1's rule becomes: `ib_day_logs` is never read back as state, except a day's order rows
(and the cycle number logged with them). The assumption for a day that is not settled is made
from them, and screenshot rows of any day are labelled against them.

## Known limits

- **Splits**: see "Limits that remain" in Part 4.
- **The take-profit limit order outside the regular session** is never assumed filled; the
  owner books it.
- **Partial fills** are not assumed; the owner books them with "Edit and book" or a screenshot.

## Server

- Engine (`packages/strategies/src/ib/`): the per-order assumption rule and its explanation
  steps, pure; engine version 2.
- `domain/ib/`: building the assumed fills of a cycle (sent orders, closes, flags, fit check);
  the books and the replay input including them; settle (filled as assumed, edit and book);
  IB screenshot intake, matching, labels, confirm, reject, confirm all; the cycle rule above.
- `pipeline/ib-day.ts`: as described under "The 04:30 job".
- `wire/capture-route.ts`: `ib` as a strategy and as a pinned run, one new outcome event.
- HTTP under `/api/ib/runs/:id`: the assumed days with their rows (in the run detail or its own
  route), `POST` filled-as-assumed, `POST` edit-and-book for a day, and `pending` list, edit,
  confirm, reject, confirm all. `POST /api/captures` accepts `ib`.
- Telegram (`packages/telegram`, `wire/`): the assumption block, the "Filled as assumed" button
  and its answer, the "cycle looks finished" message, the IB button on the strategy question,
  the IB intake answer, `/status` naming the number of open assumed days. While a photo is
  parked, the button is answered like every other press ("choose a strategy first").
- Close jobs: store the high.
- Part 4: `packages/market-data` returns the provider's split events with daily bars and with
  the last close (Yahoo's chart endpoint with `events=splits`). Recording a split with the
  refresh sits with the price store (`market/`, `db/repos-bars.ts`), used by every caller that
  fetches prices. The replay's close conversion in `packages/strategies/src/ib/replay.ts`, fed
  with the ticker's recorded splits and which of them the run denies. The assumed split, the
  three answers and taking one back in `domain/ib/`, with routes under `/api/ib/runs/:id`. The
  04:30 job asks for split events every morning and adds the assumed-split block. The log-check
  and remark rules in the log routes and the cycle views. One Telegram message per recorded
  split, and the "Split as assumed" button.

## Web

- IB run page: the Pending tab above with its link `#/ib/<id>?tab=pending`, the banner, the
  "Edit and book" dialog, the edit dialog for a waiting row, Confirm all with its summary, the
  Upload screenshot button (pinned to the run), the source of each fill on the Fills tab
  (typed, screenshot, assumed), the fill dialog's warning, the orders panel's "differs from the
  sent orders" note.
- Part 4 on the IB run page: the assumed-split banner with its three answers (and "remove this
  split" for an owner's split), the ratio entry on the split-hold banner and the Corrections
  tab now recording the owner's split, taking an answer back on the Corrections tab, the remark on closed cycles and
  their log rows, and no "check against current books" on rows that cannot be re-checked.
- `#/ib/pending` replaces the "not available yet" page: the runs with open assumed days or
  waiting rows, and an Upload screenshot button for strategy `ib` (as VR's Pending page).
- The IB runs list shows the count per run. Upload result lines for an IB outcome link to the
  run's Pending tab.
- All copy through the en/ko catalogs.

## Build order

Three plans from this one design, each its own pull request:

1. **Splits and stored prices**: Part 4. It changes how the replay reads closes, so it goes
   first.
2. **Assumed fills**: Part 1, Part 2 ways 1 and 2, the Pending tab without screenshot rows.
3. **Screenshot intake**: Part 3 and way 3.

## Verification

- Engine tests: every row of the assumption table, both sides of each boundary (close equal to
  the price), the high rule and its fallback, range remarks, fees.
- Assumption tests: which days are assumed (settled by mark, by a booked fill, by `assume_from`;
  paused and skipped days; earlier cycles), the newest of `morning` and `resend` wins, each flag,
  days checked oldest first, a corrected close changes the assumption.
- Replay tests: a morning computed on assumed fills equals the same morning with those fills
  booked; "filled as assumed" leaves today's orders unchanged; a day settled differently changes
  later days and can flag a later day `misfit`.
- Cycle tests: an assumed sell-out freezes nothing and blocks orders; settling it opens the next
  cycle with the pool from booked fills; a cycle ended on booked fills with only empty assumed
  days closes as today.
- Job tests: the message block, the button, retries while waiting to be settled, the 07:00 skip,
  no second send after a resend, the log row's assumed days.
- Settle tests: each way, all-or-nothing, flagged days left out, "nothing filled", the mark
  written with the fills, no double count when a screenshot arrives after "filled as assumed".
- Take-profit exception: a take-profit fill booked before the close leaves the day assumed for
  its other orders and is not counted twice when the high reached its price; any other fill
  settles the day.
- Write checks: a write refused because of an earlier day's assumed fill names that day; a
  write that leaves a later day not fitting flags it `misfit`; a late-booked sell that ends a
  cycle flags the later days `old-cycle`, and a resend clears the flag.
- The newest finished day without a stored close is "not counted yet", with no flag; an older
  day without one is flagged `no-close`, and the flag clears when the close is stored.
- Intake tests: routing for `ib` (strategy, pin, no run, several runs), the matching table
  including several ladder fills at one close, each label, Confirm all, screenshot retention,
  VR and MR routing unchanged.
- Telegram tests in en and ko; web tests for the tab, both dialogs, the banner and the page.
- DB tests for the new tables, columns and the backfill.
- `scripts/e2e-ib*.ts`: a morning on assumed fills, filled as assumed, edit and book, nothing
  filled, an assumed sell-out held and then settled, a resend that changes the next assumption,
  a pinned and a strategy-scoped IB screenshot with all four labels.
- Split tests (Part 4):
  - recording: a reported split is recorded together with the refresh, from every caller that
    fetches prices; a failed refresh records nothing and stores no price dated before the split;
    a split already recorded does nothing; the last-close reference price of the split day is
    rewritten; the owner's message.
  - the replay: over a cycle with a split it gives the same modes and orders on adjusted closes
    as piece 1 gave on unadjusted ones, for mornings before and after the split day; an assumed
    split gives the same figures as the same split answered "as assumed"; a denied split gives
    the figures of a run whose prices were never adjusted.
  - answers: each of the three, taking each back, a split correction refused without a recorded
    split, an unanswered split blocking the next cycle.
  - the 04:30 job: a split reported that morning is assumed in that morning's orders, with its
    block and button; the safety-net hold still trips when nothing is recorded.
  - closed cycles: the log check refused for a row of an earlier cycle and of a closed run, the
    remark on a closed cycle followed by a split, no read of `price_history` for a closed cycle.
  - an assumed day before a split is assumed on converted prices.
  - the upgrade step for a run that already has a split correction.
- `bun test` and `bun run typecheck` pass; AGENTS.md (overview, repo map, conventions) updated.

## Left to the builder

- File and module layout within the ~300-line rule; column types and indexes; route shapes and
  DTO names; the button-data format within Telegram's 64-byte limit.
- Whether IB's matcher is VR's with one switch or a module of its own, provided VR's results do
  not change.
- How the engine tells assumed fills from booked ones (a flag, an id range).
- How the backfill sets `assume_from` for existing runs.
- The exact layout and wording of the message block and the Pending tab, within the content
  listed above, in both languages.

## Calls the designer made

For the owner to check while reading:

1. The take-profit limit order is assumed filled only when the regular-session high reached it;
   otherwise it is "uncertain", counted as not filled, and never asks for settling by itself.
2. An order outside the broker's acceptance range is assumed not placed.
3. A booked fill on a day replaces that day's whole assumption, **except a take-profit fill**,
   which replaces only the take-profit order's assumption, so it can be booked the moment it
   fills. The fill dialog warns before any other fill settles a day.
4. A day with nothing assumed filled is not listed as needing to be settled.
5. The app may run on assumed fills for any number of days.
6. "Filled as assumed" books every unflagged assumed day at once, as the assumption stands at
   that moment, with source `assumed`.
7. A resend during the day replaces the morning's orders as what the next assumption is made from.
8. A cycle never ends on an assumption: an assumed sell-out stops the orders until it is settled.
9. A day whose assumed fills the books cannot carry counts as nothing filled and is flagged. So
   does a day whose orders were sent for a cycle that has since ended: when a late-booked sell
   ends a cycle, the orders sent after it are not assumed, and the owner books those days.
10. Every figure, the dashboard value included, uses the books with assumed fills.
11. Labels on screenshot rows, and Confirm all booking only "as expected" rows. A row whose
    day has no stored close yet is "not checked yet" and is not booked by Confirm all.
12. IB's matching differs from VR's in one cell.
13. Waiting IB screenshot fills hold nothing.
14. On an existing run nothing before the upgrade is assumed.
15. Three plans and three pull requests: splits, then assumed fills, then screenshots.
16. An earlier day's assumed fill can refuse a write (the answer names the day to settle first);
    a later day's never does, and is flagged `misfit` if it no longer fits.
17. A settle on Telegram sends today's orders only when they are final and changed, or were not
    sent yet.

In Part 4 (splits):

18. A split is assumed without the owner only when the provider reports it. When prices merely
    look like a split and the provider reports none, the run is held as in piece 1, and the
    owner enters the split by hand, fixes shares and price, or says there was none.
19. "Revert" is covered in two ways: "no split" denies an assumed split (the run then reads
    prices as if they had never been adjusted), and any answer can be taken back, which returns
    the split to assumed. The stored prices themselves are never turned back; they are always
    the provider's.
20. A split correction is always the answer to a recorded split. The owner's ratio entry
    records the split as the owner's first; the stored prices stay as the provider gives them,
    and the replay divides the closes before such a split for the mornings after it.
20a. A provider's fractional ratio is stored as whole numbers in lowest terms. A fraction of a
    share is rounded down until the owner fixes shares and price.
20b. If the provider later reports a split the owner entered, the provider's record replaces
    the owner's. An owner's split can be removed while no IB run has answered it.
21. Split events are asked for with every price request, and by the 04:30 job every morning.
22. "Check against current books" is offered only for the latest cycle of a run that is not
    closed.
23. The owner gets a message for every recorded split, also for tickers only MR or VR trade,
    whose books are not adjusted.
24. The fourth point of issue #140 (a silent gap among the last five closes) is not part of
    this work.
