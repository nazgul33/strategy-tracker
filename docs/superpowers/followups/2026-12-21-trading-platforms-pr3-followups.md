# Trading platforms, PR 3 account runs at Manual: followups

Spec: `docs/superpowers/specs/2026-12-20-trading-platforms-design.md`. Plan: `docs/superpowers/plans/2026-12-21-trading-platforms-pr3-account-runs.md`. Branch `feat/platforms-pr3`.

## Deferred (decisions of the plan)
- Restore of a rejected MR or IB broker row (decision 16): neither strategy has a rejected list or a restore; a rejected row keeps its `broker_fill_id`, so the unique key stops a second intake and the owner books a wrongly rejected fill by hand. VR's restore works.
- The 03:30 token check (decision 18): moved to PR 4, where morning placement needs it; PR 3's reads renew the token through the existing keeper.
- A retired account stays as a row with wiped secrets; it cannot be restored (decision 17). The owner adds the account again; its nickname is free.
- Recorded choice, not a limit: the server keeps a create without `brokerAccountId` as an mPOP run (decision 2, controller ruling); only the web forms require the choice.

## To confirm on the owner's account
- `ovs_orders_history`: which date `oder_date` uses (Korea or US), and the cancel-row rule of decision 10 (a cancel row with state `0` counts as confirmed, cancelling the target's shares minus its filled shares).
- Meritz's time zone and date (Korea or US) for orders and executions.
- The fee: an unknown fee (history-only orders, or a fee seen before the last fill) falls back to the run's cost rate (decision 21). Confirm whether today's read still lists a session's orders at 16:20 New York. If Meritz dates orders by Korea date, almost every fee is unknown: before PR 4 auto-books, read the fee another way (the `transactions` read's `ovsc_deal_fee`, matched by date, ticker and shares) or hold auto-booking while a fee is unknown.
- Whether reservation daily orders show in the reads and notices, and how they are recognised (`parent_id` is set only when exactly one live reservation matches).
- `rsev_acpt_srno` against `oder_rsev_mst_no`, and `rsev_qty` against `odqt`.
- Modify handling (decision 10): a confirmed modify makes its target final as `cancelled` and is stored as a new order with `original_order_no`.
- The trade date is the New York day of the placed time, so an order placed for a later session than its placed day would read as expired with no fills; confirm on the account whether Meritz accepts such orders outside reservations. (Superseded by `docs/superpowers/specs/2026-12-29-meritz-order-ends-design.md`: the trade date is Meritz's order date.)
- Meritz identifies an order by order date and number; whether a number is unique across days is undocumented. The guard treats an exact match on an adjacent date as one order.
- Whether a Meritz fee of exactly 0 at fill time is real (a zero-commission account) or not yet computed.
- The WebSocket session limit per app key, and whether the server sends heartbeats.

## Known limits
- `other` (VWAP, TWAP), fractional and closed-run orders are not taken in: the intake logs one line and marks the order taken; the panel still shows it.
- An order placed after 20:00 New York gets that day as its trade date. (Superseded by `docs/superpowers/specs/2026-12-29-meritz-order-ends-design.md`: the trade date is Meritz's order date, its trading day.)
- Candidate runs are worked out again at answer time, so a run closed after the ask went out is no longer offered, and an answer for it is stale.
- The notice stream has no ping, idle watch or connect timeout, so a silent connection still shows `up`; the REST sweeps stay the source of truth.
- A final order whose stored executions fall short of its filled shares stays untaken and retries on every sync, with one log line each, until they match.
- An order routed at first sight to a run that closes before finality is skipped (logged) even if another candidate run is still open.
- A fills-waiting line that a crash prevents is not sent again; the rows are in Pending and the panel shows them.
- An order the app closed is not reopened when Meritz later shows fills; the owner gets a warning and books by hand. Automatic reopening of an app-expired order with nothing taken in should come before PR 4.
- A sync does not take the run lock, so a count that rises in the moment between `takeIn`'s check under the lock and `markTaken` is taken at the old count with no warning; conditioning `markTaken` on the count read under the lock would close it.
- The ask already sent keeps the share count it was sent with when an untaken order's count later rises; the answer books the new count.
- The late-fill warning ("book them by hand") also goes out for Personal, no-run and closed-run orders, where it does not fit.
- Every unfinished order expires at 20:00 New York (the owner's "slack plus warning" ruling, final review Important 1), so the fills of a partly filled at-the-close order reach Pending at the 20:10 sweep, not at 16:20; a filled order is final at once. (Superseded by `docs/superpowers/specs/2026-12-29-meritz-order-ends-design.md`: an end Meritz shows comes first, and 20:00 is the backstop.)

## Found by the e2e story
- `makeBrokerWiring` gave the panel the wall clock's New York day, so `forRun` hid a final order of the injected clock's day; the wiring now derives it from its `now` (the same in production).
