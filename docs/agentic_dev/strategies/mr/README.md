# Mean reversion (MR): agent index

Scope: the mean-reversion strategy: runs, buckets, orders and fills, engine, booking and edits, screenshot fills, simulator, web pages, Telegram and routes.

Mean reversion splits a run's pool into buckets. Each trading morning at 07:30 New York the app plans, per active run, one limit-on-close buy into a free bucket just under the last close and, per held bucket, a target sell and an optional cut-loss stop; a bucket aged past 20 gets a market sell instead. The owner places the orders; fills are typed in or wait as pending fills read from a screenshot. The state is stored in `mr_runs.state_json` and kept equal to a replay of the pool and the fills, [but for](booking.md#the-state-follows-the-fill-history) a seed's cash and the morning's `force_sell` marks and ages. MR tables carry the `mr_` prefix.

## Glossary
- **Pool**: the run's capital; **budget**: a bucket's share of it, `floor(pool / 10)`.
- **Bucket**: one position slot, `empty`, `held` or `force_sell`; numbered from 1 on screen, from 0 in data.
- **Age**: planned mornings since a bucket's buy (a rebuild: trading days); past 20, the **forced exit** (a market sell).
- **Gap**: the buy and sell gaps (ppm) moving the buy limit and the target; 0 is the default formula.
- **Cut-loss**: a stop below the buy price (ppm, 0 is off).
- **Leg**: one of a bucket's sell orders (target, stop, market sell).
- **Tranche**: a row of `closed`, one sale of part or all of a bucket.
- **Digest**: the morning message of a run's orders.
- **Stale order**: an order whose day ended with no booked fill.
- **Pending fill**: a screenshot fill waiting for Confirm or Reject.
- **Correction**: a price and fee proposed for a booked fill from a later screenshot.
- **Seed**: positions and cash typed in when a run is created.
- **Recalculation**: rebuilding the state from the fills, booking any cash difference.
- **Draft**: a simulation not saved yet.

## State machines
- [Run status](states.md#run-status): `active`, `paused`, `closed`; created active, closed is final.
- [A bucket](states.md#a-bucket): `empty`, `held`, `force_sell`, by buys, sells, the morning's ageing and rebuilds.
- [An order](states.md#an-order): `open`, then `stale`, `filled` or `cancelled`; never reopened.
- [A pending fill](states.md#a-pending-fill): `pending` to `confirmed` or `rejected`, final.
- [A screenshot's capture row](states.md#a-screenshots-capture-row): `parsed` or `unparseable`, held by a pending row or an open correction.
- [A correction](states.md#a-correction): `open` to `applied` or `dismissed`; stale is worked out.
- [A simulation](states.md#a-simulation): draft, saved or discarded.
- [Enums of the MR tables](states.md#enums-of-the-mr-tables).

## Topics

| File | Covers | Main code |
| --- | --- | --- |
| [states.md](states.md) | Every state machine and enum, with diagrams and transition tables | `apps/server/src/db/schema.ts`, `packages/core/src/domain.ts` |
| [engine.md](engine.md) | Run data and settings, the bucket budget, pool edits, the orders planned each morning (buy, target, cut-loss stop, forced exit), ages, partial fills, stale and cancelled orders, the morning pipeline and its unconfirmed-orders line | `packages/strategies/src/mean-reversion.ts`, `packages/core/src/fills.ts`, `apps/server/src/pipeline/day.ts` |
| [booking.md](booking.md) | Booking a fill: the state and the ledger, buys into a new or a held bucket, sell attribution by order type, retiring an emptied bucket's legs, manual fills, seeding, future-dated fills, the booking notices | `apps/server/src/domain/booking.ts`, `apps/server/src/domain/sell-attribute.ts`, `apps/server/src/domain/retire-legs.ts` |
| [edits.md](edits.md) | Changing the fill history: editing and deleting a fill, recalculating a run, applying or dismissing a correction, orders never reopened | `apps/server/src/domain/recompute.ts`, `apps/server/src/domain/corrections.ts` |
| [capture.md](capture.md) | Screenshot fills: the split by ticker, re-sent screenshots, duplicates and conflicts, correction proposals, the pending row and its flags, confirm and reject, Telegram Yes / No, the MR side of vision review | `apps/server/src/domain/booking.ts`, `apps/server/src/domain/capture-dedup.ts`, `apps/server/src/domain/confirm-pending.ts` |
| [sim.md](sim.md) | The simulator: inputs, the replay, the daily-bar fill model, the forced exit at the end, drafts and their sweep, its tables | `apps/server/src/sim/sim.ts`, `apps/server/src/http/routes/sim.ts` |
| [web.md](web.md) | Addresses, the runs list, the New run and Edit run dialogs, the run page and its tabs but Pending, the simulator pages, error wording | `apps/web/src/pages/RunDetail.tsx`, `apps/web/src/components/` |
| [web-pending.md](web-pending.md) | The Pending tab and page, a pending row, confirm and reject with their prompts, the corrections list, upload result lines | `apps/web/src/components/forms/PendingTable.tsx` |
| [telegram.md](telegram.md) | The digest and its notices, the morning warnings, order and booking notices, the screenshot reply, Yes / No, `/status` and `/orders` | `packages/telegram/src/digest.ts`, `apps/server/src/wire/capture.ts` |
| [api.md](api.md) | Every route an MR page calls, with its success answer and its errors in order | `apps/server/src/http/routes/runs.ts`, `apps/server/src/http/routes/fills.ts` |

Shared parts (status and locks, capture, photo queue, jobs, Vision review, notices, web shell): `docs/agentic_dev/shared/`.

## Design record
- Base design (O-03's MR half): `docs/superpowers/specs/2026-11-10-strategy-tracker-design.md`. A spec below has its plan of the same date and name in `docs/superpowers/plans/`, except: `capture-auto-split` has none, `buy-next-bucket`'s is `docs/superpowers/plans/2026-11-14-buy-next-bucket-selection.md`, `pending-vision-review`'s `docs/superpowers/plans/2026-11-17-pending-vision-review.md`. Plans with no spec: `docs/superpowers/plans/2026-11-18-sell-attribution.md`, `docs/superpowers/plans/2026-11-22-fill-attribution-2.md`, `docs/superpowers/plans/2026-11-24-bucket-numbering.md`.
- Engine and orders: `docs/superpowers/specs/2026-11-11-buy-sell-gap-design.md`, `docs/superpowers/specs/2026-11-11-cancel-reason-design.md`, `docs/superpowers/specs/2026-11-11-planned-orders-age-cancel-design.md`, `docs/superpowers/specs/2026-11-11-run-lifecycle-bulk-status-design.md`, `docs/superpowers/specs/2026-11-14-buy-next-bucket-design.md`, `docs/superpowers/specs/2026-11-14-partial-sell-history-design.md`, `docs/superpowers/specs/2026-11-16-cut-loss-and-sim-drafts-design.md`, `docs/superpowers/specs/2026-11-23-digest-data-error-and-orders-ticker-design.md`, `docs/superpowers/specs/2026-11-24-mr-table-split-design.md`.
- Booking and edits: `docs/superpowers/specs/2026-11-12-auto-fee-prefill-design.md`, `docs/superpowers/specs/2026-11-12-manual-fill-ticker-design.md`, `docs/superpowers/specs/2026-11-13-fill-edit-delete-design.md`, `docs/superpowers/specs/2026-11-14-bucket-last-fill-delete-design.md`, `docs/superpowers/specs/2026-11-14-recalc-followups-design.md`, `docs/superpowers/specs/2026-11-23-emptied-bucket-legs-and-test-split-design.md`, `docs/superpowers/specs/2026-11-23-order-type-attribution-and-future-dated-fills-design.md`, `docs/superpowers/specs/2026-11-25-buy-add-to-bucket-design.md`.
- Screenshots: `docs/superpowers/specs/2026-11-11-capture-auto-split-design.md`, `docs/superpowers/specs/2026-11-15-capture-dedup-design.md`, `docs/superpowers/specs/2026-11-15-capture-conflict-and-trade-date-design.md`, `docs/superpowers/specs/2026-11-15-capture-reupload-design.md`, `docs/superpowers/specs/2026-11-15-capture-followups-design.md`, `docs/superpowers/specs/2026-11-15-trade-date-edit-and-capture-design.md`, `docs/superpowers/specs/2026-11-15-fill-corrections-design.md`, `docs/superpowers/specs/2026-11-15-fill-corrections-followups-design.md`, `docs/superpowers/specs/2026-11-16-pending-vision-review-design.md` (followups `docs/superpowers/followups/2026-11-17-pending-vision-review-followups.md`).
- Rulings: `docs/superpowers/decisions/2026-11-22-followup-issues.md`. Notice and shared web specs: [the shared index](../../shared/README.md).
