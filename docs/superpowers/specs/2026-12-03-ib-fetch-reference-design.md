# "Try fetching the current price" on an Infinite Buying run page (issue #203) — Design

Approved by the owner on 2026-12-03. Built together with stage 3 of the IB simulator
(`docs/superpowers/specs/2026-12-02-ib-sim-design.md`, "Stage 3: the run page").

## Intent and why

When an IB run's orders for today are provisional (no reference price is stored for the day, so they
stand on the last close), the owner wants final orders now, not at the next pass of the 04:30 job or
at the first reading from 07:30 that finds the day's stored 04:00 candle. Today the page only offers
"Resend" and "Save to log"; the latter keeps a snapshot of the preview, which is not what the owner
wants at that moment.

## Goals

- A button "Try fetching the current price" that turns today's provisional orders into final ones
  when a pre-market price can be had, at any time of the day (also before 07:30).
- Final orders that differ from orders already sent today reach Telegram at once, as a replacement.
- When no price comes back, the owner is told plainly that the orders shown are provisional.

## Non-goals

- No change to how the 04:30 job, the readings from 07:30 or the send after a recorded split choose
  the day's reference price.
- No button for an order day other than today (after 16:00 the order day is tomorrow: no pre-market
  price exists for it yet).

## Anti-goals

- Never replace a stored reference price.
- Never store a reference while a split the provider reported is still pending (the pre-market price
  would be in post-split terms and the books in pre-split terms).
- Never store the last close as the reference from the button (that is what "provisional" already is).
- Never unblock a plan blocked by an expected split, a pending split, a hold, a pause or a wait to be
  settled.
- Never send orders by themselves when no orders were sent for the day.

## Decisions (the owner's)

1. **Any time, after asking for splits (option B).** The button is offered whenever today's orders
   are provisional and the plan is not blocked; it is not limited to 07:30 on. Because before 07:30
   the passes of the 04:30 job own the day's reference for a reason (they ask the provider for the
   last close and its splits first, so they know a reported split is pending), the button does the
   same steps a pass does before it stores anything.
2. **Sent by itself when it differs (option B).** When orders were already sent for today (a
   `morning` or `resend` row) and the final orders differ, they are sent at once to every allowed
   chat as a replacement ("these replace the earlier orders"), logged as a `resend` row, as after
   "Filled as assumed" (`sendChangedOrders` with `onlyReplace`). When nothing was sent yet, nothing
   is sent; the page shows the final orders as not sent and "Resend" sends them.
3. **"Save to log" goes away** (builder's call, accepted with the approval): the Daily log tab goes
   in stage 3, and a saved preview would only add a `provisional` row to the day's detail. The
   `send: false` path of `POST /api/ib/runs/:id/resend` goes with it once nothing calls it.

## How it works

**Shown** on the Orders tab next to the provisional line, only when: the plan's reference is
provisional (`ref.source` is not stored / the plan says provisional), the plan's day is New York's
today, and the plan is not blocked (`split-expected`, a pending split, a hold, `paused`, `unsettled`,
`cycle-ended`, `no-close`).

**A press** (`POST /api/ib/runs/:id/reference`, a new route; names are the builder's), in this order:

1. Wait for a running pass of the 04:30 job to finish (`ibMorningIdle`), as the collect route and
   the gained-candles step do.
2. Ask the provider for the last close and the split events of the run's ticker, as a pass does
   (`fetchCloseOutcome` / the pass's `askForSplits`, so that a reported split is recorded through the
   real split recorder and announced as always). A reported split that cannot be recorded (pending)
   stops the press: nothing is stored, 409 with a code the web words as "A split the price provider
   reported is not recorded yet; the orders stay provisional. Try again later."
3. Under the run lock, read the plan again (`readForPlan`): when it is blocked, or no longer
   provisional (another reading or a pass stored a reference meanwhile), store nothing and answer
   with the plan as it is (no error for "already final").
4. `referencePrice(deps, ticker, today, null)` with the provider's pre-market price (15-second limit):
   the pre-market price, else the close of the day's stored 04:00 candle, never the last close;
   stored with `insertIfAbsent`, so a stored price is never replaced.
5. With a reference stored: after the lock, `sendChangedOrders` with `onlyReplace` (nothing when no
   orders were sent today or the orders are the same). The answer says whether it was stored and
   whether orders were sent (`resent`).
6. With none: nothing is stored or sent; the answer says so (`no-price`), and the page says "No
   pre-market price could be fetched. The orders shown are provisional: they are worked out from
   the last close."

The provider failing, timing out or having no pre-market price (before 04:00) all end in step 6. The
press never throws to the owner: a provider error is the `no-price` answer, logged.

## Approaches considered

- **A. Only from 07:30** (the reading rule): simple, but useless from 04:30 to 07:30, when the owner
  most wants it. Not chosen.
- **B. Any time, after the pass's own split step** (chosen): reuses the 04:30 job's steps and the
  existing reference rule, so there is no second copy of a rule and a pending split is never missed.
- **C. Any time, fetching the price alone**: would store a post-split price over pre-split books on a
  morning a split is pending. Rejected.

## Constraints

- Every provider request stays behind the 15-second limit and the injectable `fetch`.
- All copy in the English and Korean catalogs; any new Telegram text in both languages (none is
  expected: the replacement message exists).
- No source file over about 300 lines; tests for the route (stored, already final, blocked, pending
  split, no price, sent/not sent) and the web button.

## Left to the builder

- The route's name and answer shape, and the 409 code's name.
- Where the pass's split step is factored out so the route and `pipeline/ib-day.ts` share it.
- The button's busy state and where its messages show.
