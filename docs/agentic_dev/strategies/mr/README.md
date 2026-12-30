# Mean reversion (MR): agent index

Scope: the mean-reversion strategy: runs, buckets, orders and fills, engine, booking and edits, screenshot fills, simulator, web pages, Telegram and routes.

Mean reversion splits a run's pool into buckets. Each trading morning at 07:30 New York the app plans, per active run that no unanswered split holds, one limit-on-close buy into a free bucket (when one is free and its budget buys a share) just under the last close (or the buy gap under it) and, per held bucket, a target sell and an optional cut-loss stop; a bucket aged past 20 gets a market sell instead. The owner places the orders; fills are typed in or wait as pending fills, read from a screenshot or, for a run at a broker account, from the broker. The state is stored in `mr_runs.state_json` and kept equal to a replay of the pool, the fills and the answered splits, [with a few exceptions](booking.md#the-state-follows-the-fill-history) (the cash of some older runs, ages between mornings). MR tables carry the `mr_` prefix.

## Glossary
- **Pool**: the run's capital; **budget**: a bucket's share of it, `floor(pool / 10)`.
- **Bucket**: one position slot, `empty`, `held` or `force_sell`; numbered from 1 on screen, from 0 in data.
- **Age**: the trading days since a bucket's buy date, one rule for the morning, a booking and a rebuild; past 20, the **forced exit** (a market sell).
- **Gap**: the buy and sell gaps (ppm) moving the buy limit and the target; 0 is the default formula.
- **Cut-loss**: a stop below the buy price (ppm, 0 is off).
- **Leg**: one of a bucket's sell orders (target, stop, market sell).
- **Tranche**: a row of `closed`, one sale of part or all of a bucket (a split that leaves a bucket no whole share writes one, sold at 0).
- **Digest**: the morning message of a run's orders.
- **Stale order**: an order no booked fill had filled by the next morning.
- **Pending fill**: a screenshot or broker fill waiting for Confirm or Reject.
- **Correction**: a price and fee (for a grown order the shares too) proposed for a booked fill from a later screenshot.
- **Seed**: positions and cash typed in when a run is created.
- **Recalculation**: rebuilding the state from the pool, the fills and the answered splits, booking any cash difference.
- **Draft**: a simulation not saved yet.

## State machines
- [Run status](states.md#run-status): `active`, `paused`, `closed`; created active, closed is final.
- [A bucket](states.md#a-bucket): `empty`, `held`, `force_sell`, by buys, sells, the morning's ageing, rebuilds and split answers.
- [An order](states.md#an-order): `open`, then `stale`, `filled` or `cancelled`; never reopened.
- [A pending fill](states-capture.md#a-pending-fill): `pending` to `confirmed` or `rejected`, final.
- [A screenshot's capture row](states-capture.md#a-screenshots-capture-row): `parsed` or `unparseable`, held by a pending row or an open correction.
- [A correction](states-capture.md#a-correction): `open` to `applied` or `dismissed`; stale is worked out.
- [A simulation](states.md#a-simulation): draft, saved or discarded.
- [Enums of the MR tables](states.md#enums-of-the-mr-tables).

## Topics

| File | Covers | Main code |
| --- | --- | --- |
| [states.md](states.md) | The run, bucket, order and simulation state machines and the enums, with diagrams and transition tables | `apps/server/src/db/schema.ts`, `packages/core/src/domain.ts` |
| [states-capture.md](states-capture.md) | The pending fill, capture row and correction state machines | `apps/server/src/domain/capture-claim.ts`, `apps/server/src/domain/mr/correction-types.ts` |
| [engine.md](engine.md) | Run data and settings, the bucket budget, pool edits, the planned orders (buy, target, stop, forced exit), ages, partial fills | `packages/strategies/src/mean-reversion.ts`, `packages/core/src/mr-fills.ts` |
| [engine-morning.md](engine-morning.md) | The morning pipeline and its unconfirmed-orders line, stale and cancelled orders | `apps/server/src/pipeline/day.ts`, `apps/server/src/domain/mr/order-ops.ts` |
| [booking.md](booking.md) | Booking a fill: state and ledger, buys, retiring an emptied bucket's legs, manual fills, seeding, future-dated fills, booking notices | `apps/server/src/domain/mr/booking.ts`, `apps/server/src/domain/mr/retire-legs.ts` |
| [booking-sells.md](booking-sells.md) | Sell attribution: the order type, which bucket a sell belongs to, narrowing the candidates, a partial sell | `apps/server/src/domain/mr/sell-attribute.ts` |
| [booking-orders.md](booking-orders.md) | The order a sell fills: what a booked fill remembers, the order that flips, the attribution notice | `apps/server/src/domain/mr/sell-match.ts`, `apps/server/src/domain/mr/order-type.ts` |
| [edits.md](edits.md) | Changing the fill history: edit, delete, move fills, recalculate, apply or dismiss a correction, orders never reopened | `apps/server/src/domain/mr/recompute.ts`, `apps/server/src/domain/mr/corrections.ts` |
| [capture.md](capture.md) | Screenshot fills: the split by ticker, re-sent screenshots, duplicates and conflicts, correction proposals, the pending row and its flags | `apps/server/src/domain/mr/capture-dedup.ts`, `apps/server/src/domain/mr/pending-flags.ts` |
| [capture-confirm.md](capture-confirm.md) | Confirm and reject a pending fill, Telegram Yes / No, the MR side of vision review | `apps/server/src/domain/mr/confirm-pending.ts`, `apps/server/src/domain/vision-records.ts` |
| [confirm-checked.md](confirm-checked.md) | The Confirm checked view: the groups of every run's waiting rows and open corrections, the lines they make, greyed and hand-only boxes | `apps/server/src/domain/mr/pending-view.ts`, `apps/server/src/domain/mr/pending-picks.ts` |
| [sim.md](sim.md) | The simulator: inputs, replay, fill model, forced exit at the end, drafts and their sweep, tables | `apps/server/src/sim/mr-sim.ts`, `apps/server/src/http/routes/mr-sim.ts` |
| [web.md](web.md) | Addresses, the runs list, the New run and Edit run dialogs, the run page, its Alerts tab, error wording | `apps/web/src/pages/MrRun.tsx`, `apps/web/src/components/mr/` |
| [web-orders.md](web-orders.md) | The Orders tab (day groups, repeated orders, cancel) and the History tab with recalculation | `apps/web/src/components/mr/OrdersPanel.tsx`, `apps/web/src/components/mr/RunHistory.tsx` |
| [web-fills.md](web-fills.md) | The Fills tab (day groups, row menu), the add and edit fill dialog with its bucket select, the Move fills dialog and its result | `apps/web/src/components/mr/FillDialog.tsx`, `apps/web/src/components/mr/MoveFillsDialog.tsx` |
| [web-pending.md](web-pending.md) | The Pending tab and page on the pending review: a row's bucket picker and links, the edit dialog, Reject and Dismiss, upload result lines | `apps/web/src/components/mr/PendingReview.tsx`, `apps/web/src/components/mr/reviewAdapter.tsx` |
| [web-sim.md](web-sim.md) | The simulator pages: the form, drafts and saved simulations, a simulation's replay | `apps/web/src/pages/MrSim.tsx`, `apps/web/src/pages/MrSimRun.tsx` |
| [telegram.md](telegram.md) | The digest and its notices, morning warnings, order and booking notices, the screenshot reply, Yes / No, `/status`, `/orders` | `packages/telegram/src/digest.ts`, `apps/server/src/wire/capture.ts` |
| [api.md](api.md) | The common rules of MR's routes; the run, fill, vision review, simulator and shared routes an MR page calls, with their success answers and errors in order | `apps/server/src/http/routes/mr-runs.ts`, `apps/server/src/http/routes/mr-fills.ts` |
| [api-pending.md](api-pending.md) | The pending, Confirm checked and correction routes, with their success answers and errors in order | `apps/server/src/http/routes/mr-pending.ts`, `apps/server/src/http/routes/mr-corrections.ts` |
| [design-record.md](design-record.md) | The specs, plans, followups and rulings behind mean reversion, by area | none |

Shared parts (status and locks, capture, photo queue, jobs, Vision review, notices, web shell): `docs/agentic_dev/shared/`.

## Design record
The specs, plans, followups and rulings: [design-record.md](design-record.md).
