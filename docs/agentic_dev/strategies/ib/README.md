# Infinite Buying (IB): agent index

Scope: the Infinite Buying strategy (the V4.0 method): glossary, topics, state machines, feature history.

Infinite Buying spends a cycle's pool on one ticker over N turns. At 04:30 New York each trading day the app sends each active run's orders on Telegram (none while its plan is blocked); the owner places them.
A cycle ends when a sale or a correction leaves no share; the next opens on a reserve of at least N cents, never on an end that rests on an assumption. Nothing of a run's position is stored: shares, average, cash, T and mode are replayed from fills (booked and assumed), corrections, holds, stored closes and recorded splits.
Fills are typed in, read from screenshots (waiting until confirmed) or assumed from the close and candles until the day is settled.
A recorded split is assumed until the run answers it; a reported split not yet recorded, a split the calendar expects, a pair or a split that breaks the books blocks the plan.
IB tables carry the `ib_` prefix; the simulator's are `ib_sim_`.

## State machines
- [Run status](states.md#run-status): `active`, `paused` (held for a split or not), `closed`.
- [Cycle](states.md#cycle): open, looks ended and waiting, ended by an accepted write or with no funds, next opened.
- [Mode](states.md#mode): `first-buy`, `first-half`, `second-half`, `reverse`, `held`, `cycle-ended`.
- [Day](states.md#day): order day, not counted yet, an early take-profit, assumed, flagged, settled, a settle undone.
- [Plan blocked](states-plan.md#plan-blocked): the ten `blocked` values in `planView`'s order.
- [Reference price](states-plan.md#reference-price): no price (no orders), final, or final with orders that differ from the sent ones.
- [Split and answer](states-more.md#a-recorded-split-and-the-runs-answer): assumed, answered, denied, taken back, locked.
- [Pair](states-more.md#an-owners-split-and-its-pair): owner's row, pair, merged, kept apart, removed.
- [Hold](states-more.md#hold): `owner`, `no-data`, `split-suspected` (`closes`, `missing`, `premarket`), released.
- [Waiting row](states-more.md#waiting-screenshot-row): `pending`, `confirmed`, `rejected`; its six labels.
- [Settle record](states-more.md#settle-record): undoable, blocked, locked, undone.

## Topics
| File | Covers | Main code |
| --- | --- | --- |
| [glossary.md](glossary.md) | The terms | `apps/server/src/domain/ib/view.ts` |
| [states.md](states.md) | Run, cycle, mode, day | `apps/server/src/domain/ib/view.ts` |
| [states-plan.md](states-plan.md) | Plan blocked | `apps/server/src/domain/ib/view-plan.ts` |
| [states-more.md](states-more.md) | Split, pair, hold, row, settle | `apps/server/src/db/schema-ib.ts` |
| [closed-run.md](closed-run.md) | A closed run | `apps/server/src/domain/ib/closed.ts` |
| [engine.md](engine.md) | Replay, T, budget, orders | `packages/strategies/src/ib/` |
| [day-log.md](day-log.md) | `ib_day_logs` | `apps/server/src/domain/ib/day-log.ts` |
| [day-plan.md](day-plan.md) | Stored day orders, "Resend", books-changed notice | `apps/server/src/db/repos-ib-plan.ts` |
| [day-cancel.md](day-cancel.md) | A day's voided orders: the mark, the cancel message, its repeat, the cancels still owed | `apps/server/src/wire/ib-day-cancel.ts` |
| [second-list.md](second-list.md) | The new list after a split voided a day | `apps/server/src/domain/ib/fix-day.ts` |
| [reverse.md](reverse.md) | Reverse threshold | `apps/server/src/domain/ib/reverse-change.ts` |
| [reverse-settings.md](reverse-settings.md) | Reverse settings | `apps/server/src/domain/ib/settings-check.ts` |
| [morning.md](morning.md) | The 04:30 job | `apps/server/src/pipeline/ib-day.ts` |
| [market-closed.md](market-closed.md) | Closed answer, "market is open" | `apps/server/src/pipeline/ib-market-closed.ts` |
| [reference.md](reference.md) | The reference price | `apps/server/src/wire/split-jump.ts` |
| [telegram.md](telegram.md) | Orders, reply | `packages/telegram/src/ib.ts` |
| [telegram-gained.md](telegram-gained.md) | The notice after gained candles or closes | `apps/server/src/wire/ib-after-candles.ts` |
| [telegram-days.md](telegram-days.md) | Day messages | `apps/server/src/pipeline/ib-day-skip.ts` |
| [telegram-take-profit.md](telegram-take-profit.md) | The take-profit line | `apps/server/src/wire/ib-take-profit-notice.ts` |
| [telegram-buttons.md](telegram-buttons.md) | The buttons | `apps/server/src/wire/ib-actions.ts` |
| [assumed.md](assumed.md) | Assumed days, flags | `apps/server/src/domain/ib/assumed.ts` |
| [assumed-candles.md](assumed-candles.md) | Candle take-profit | `apps/server/src/domain/ib/day-judgement.ts` |
| [settles.md](settles.md) | Settles, the Undo | `apps/server/src/domain/ib/settle.ts` |
| [writes.md](writes.md) | `checkWrite`, lock, cash | `apps/server/src/domain/ib/entry.ts` |
| [writes-ends.md](writes-ends.md) | Writes that end a cycle | `apps/server/src/domain/ib/cycle-end.ts` |
| [splits.md](splits.md) | Assumed splits, answers | `apps/server/src/domain/ib/splits.ts` |
| [split-owner.md](split-owner.md) | The owner's split | `apps/server/src/domain/ib/owner-split.ts` |
| [split-fix-shares.md](split-fix-shares.md) | "Fix shares and price" | `apps/web/src/components/ib/IbManualDialog.tsx` |
| [split-pairs.md](split-pairs.md) | Pairs and merge | `apps/server/src/domain/ib/split-merge-run.ts` |
| [split-holds.md](split-holds.md) | Holds and block | `apps/server/src/domain/ib/split-hold.ts` |
| [split-expected.md](split-expected.md) | A calendar split | `apps/server/src/domain/ib/expected-split.ts` |
| [split-after.md](split-after.md) | After a recorded split | `apps/server/src/wire/ib-after-split.ts` |
| [capture.md](capture.md) | Screenshot intake | `apps/server/src/domain/ib/capture.ts` |
| [pending.md](pending.md) | Waiting-row routes | `apps/server/src/domain/ib/pending.ts` |
| [confirm-checked.md](confirm-checked.md) | Confirm checked: the view of waiting rows and assumed days | `apps/server/src/domain/ib/pending-view.ts` |
| [vision-review.md](vision-review.md) | Read values, kept shots | `apps/server/src/domain/ib/pending-review.ts` |
| [cycle-view.md](cycle-view.md) | Cycle routes | `apps/server/src/domain/ib/cycle-days.ts` |
| [sim.md](sim.md) | The simulator | `apps/server/src/sim/` |
| [sim-web.md](sim-web.md) | The simulator pages | `apps/web/src/pages/IbSim.tsx` |
| [web.md](web.md) | Runs list, run page | `apps/web/src/pages/IbRun.tsx` |
| [web-orders.md](web-orders.md) | The Orders card, voided days | `apps/web/src/components/ib/IbOrdersPanel.tsx` |
| [web-split-banner.md](web-split-banner.md) | The open-split banner | `apps/web/src/components/ib/IbHoldBanner.tsx` |
| [web-index.md](web-index.md) | Every web component | `apps/web/src/components/ib/` |
| [web-entries.md](web-entries.md) | Fills tab, warnings | `apps/web/src/components/ib/IbFillDialog.tsx` |
| [web-pending.md](web-pending.md) | The Pending tab | `apps/web/src/components/ib/IbPendingPanel.tsx` |
| [web-confirm.md](web-confirm.md) | The confirm step | `apps/web/src/components/ib/useConfirmAction.ts` |
| [api.md](api.md) | Run, fill, correction, settle routes | `apps/server/src/http/routes/ib-entries.ts` |
| [api-more.md](api-more.md) | Splits, waiting rows, shots, sims, open day | `apps/server/src/http/routes/ib-pending.ts` |
| [history.md](history.md) | Feature record | none |

## Design record
[history.md](history.md): the method spec (`docs/superpowers/specs/2026-11-28-ib-v4-method.md`, section 11: the rules as decided) and each built feature's spec, plan and followups.
