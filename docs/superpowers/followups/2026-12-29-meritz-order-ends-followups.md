# Meritz order ends and trade dates: followups

Spec: `docs/superpowers/specs/2026-12-29-meritz-order-ends-design.md`. Plan: `docs/superpowers/plans/2026-12-29-meritz-order-ends.md`.

## Still to measure

- The order date on a Sunday evening, a Friday evening and around a US holiday (the evenings of 2026-12-31 and 2027-01-01 will show the holiday and Friday cases). The app takes Meritz's date as it comes, and one log line names an order whose date is not a NYSE trading day.
- A fill: whether the execution row carries a date of its own.
- The notice of a refusal and of `Market is closed`: neither was seen, so `refused` on a notice keeps following the documented fields.
- Other end texts may exist (an early close, a halted stock). An order whose text the app does not know stays open until the clock rule ends it.
- A partly filled at-the-close order: how its row reads after the close.
- The notice stream went silent on 2026-12-29 after four frames, without a close or an error; the cause is unknown, so no notice of a refusal or of `Market is closed` has been seen.
- An order Meritz answers as accepted can read back refused by the exchange seconds later, so a future order-placing feature must read the order back (measured 2026-12-29).
- A limit order made from a reservation stays open into the after-market (measured 2026-12-29).

## Follow-ups

- Today's list, the only read with fees, empties at 20:00 New York, so the 20:10 sweep reads that day's orders from the history, without fees.
- A modify Meritz accepts and the exchange then refuses: a read in between closes the live target as `cancelled`, it stays so after the refusal, and its later fill gives only the late-fill warning, with no Pending row. Possible fix: require `rctf_cnfr_qty` above 0 in today's read, once it is measured when Meritz sets that field (`foldAmendments`, `storeOrder`).
- `Market is closed` makes an order final at the first read after the close; only unfilled orders were measured. Auction fills Meritz reported after that text would get the late-fill warning and need booking by hand.
- An Infinite Buying fill made in the evening and dated the next trading day is not in that day's 04:30 plan (the books count fills dated before the order day), and once booked it settles that day, so the app stops assuming fills for that day's orders. The same as a pre-market fill today.
- In Value Rebalancing an unconfirmed evening row holds a cycle that is due, so it can delay the next morning's new cycle.
- `apps/server/test/broker-pending-rows.test.ts` has no case of interleaved prices (A, B, A).
- In Infinite Buying `after-today` takes precedence over `run-closed`: if a run is closed while an evening row dated the next day waits, the row says it can be confirmed from 00:00 New York and turns `run-closed` at midnight. Not traced whether closing a run with a waiting row is otherwise blocked.
- The Pending views re-read on a return to the window, with no timer.
- The IB Pending view re-reads on a return to the window, but the IB run page does not re-read the run detail it is drawn with (`IbRun` has no refresh on focus; MR's run page has), so after a day passes the fresh view can sit beside a stale detail (no "Edit and book" on a new assumed day, an out-of-date "No close stored yet" note) until a reload.

## At deploy

- No migration. Check that `broker_orders` is empty in production just before (and in staging if it has an account run): a row stored under the old rule keeps its old trade date and may already be wrongly final.
