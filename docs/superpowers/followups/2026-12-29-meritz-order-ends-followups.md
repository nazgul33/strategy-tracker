# Meritz order ends and trade dates: followups

Spec: `docs/superpowers/specs/2026-12-29-meritz-order-ends-design.md`. Plan: `docs/superpowers/plans/2026-12-29-meritz-order-ends.md`.

## Still to measure

- The order date on a Sunday evening, a Friday evening and around a US holiday. The app takes Meritz's date as it comes, and one log line names an order whose date is not a NYSE trading day.
- A fill: whether the execution row carries a date of its own.
- The notice of a refusal and of `Market is closed`: neither was seen, so `refused` on a notice keeps following the documented fields.
- Other end texts may exist (an early close, a halted stock). An order whose text the app does not know stays open until the clock rule ends it.
- A partly filled at-the-close order: how its row reads after the close.
- The notice stream went silent on 2026-12-29 after four frames, without a close or an error; the cause is unknown, so no notice of a refusal or of `Market is closed` has been seen.
- An order Meritz answers as accepted can read back refused by the exchange seconds later, so a future order-placing feature must read the order back (measured 2026-12-29).
- A limit order made from a reservation stays open into the after-market (measured 2026-12-29).

## Follow-ups

- Today's list, the only read with fees, empties at 20:00 New York, so the 20:10 sweep reads that day's orders from the history, without fees.
- A broker row of a fill made from 20:00 New York is dated the next trading day, and the pending views and bookings compare it with the New York calendar day, so it cannot be booked until that day begins in New York (on a weekday evening, at midnight: 14:00 Korea time in winter). `today` for a broker row could follow Meritz's trading day.
- The Broker panel's day moves at 04:00 New York, so an order dated the next trading day that is already final in the evening is not listed until then (`panelDayOf`).
- The comment on `readAccount` (`apps/server/src/domain/broker/account-read.ts`) still explains the range by two Korean dates.
