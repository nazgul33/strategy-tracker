# Mean reversion (MR): agent index

Scope: the mean-reversion strategy: its runs, buckets, orders and fills, the engine, booking, screenshot fills, the simulator, the web pages, Telegram and the routes.

## Topics

| File | Covers | Main code |
| --- | --- | --- |
| [engine.md](engine.md) | Run data and settings, the bucket budget, pool edits, the orders planned each morning (buy, target, cut-loss stop, forced exit), ages, partial fills, stale and cancelled orders, the morning pipeline and its unconfirmed-orders line | `packages/strategies/src/mean-reversion.ts`, `packages/core/src/fills.ts`, `apps/server/src/pipeline/day.ts` |
| [booking.md](booking.md) | Booking a fill: the state and the ledger, buys into a new or a held bucket, sell attribution by order type, retiring an emptied bucket's legs, manual fills, seeding, future-dated fills, the booking notices | `apps/server/src/domain/booking.ts`, `apps/server/src/domain/sell-attribute.ts`, `apps/server/src/domain/retire-legs.ts` |
| [edits.md](edits.md) | Changing the fill history: editing and deleting a fill, recalculating a run, applying or dismissing a correction, orders never reopened | `apps/server/src/domain/recompute.ts`, `apps/server/src/domain/corrections.ts` |
| [capture.md](capture.md) | Screenshot fills: the split by ticker, re-sent screenshots, duplicates and conflicts, correction proposals, the pending row and its flags, confirm and reject, Telegram Yes / No, the MR side of vision review | `apps/server/src/domain/booking.ts`, `apps/server/src/domain/capture-dedup.ts`, `apps/server/src/domain/confirm-pending.ts` |
| [sim.md](sim.md) | The simulator: inputs, the replay, the daily-bar fill model, the forced exit at the end, drafts and their sweep, its tables | `apps/server/src/sim/sim.ts`, `apps/server/src/http/routes/sim.ts` |

## Design record
