# Infinite Buying (IB): agent index

Scope: the Infinite Buying strategy (the V4.0 method): the topics below, its state machines and its feature history.

Infinite Buying spends a cycle's pool on one ticker over N turns. At 04:30 New York each trading day the app sends the orders on Telegram; the owner places them.
A cycle ends when a sale leaves no share; the next opens on the reserve. Nothing of a run's position is stored: shares, average, cash, T and mode are replayed from fills, corrections, holds, stored closes and recorded splits.
Fills are typed in, read from screenshots (waiting until confirmed) or assumed from the close and candles until the day is settled.
A recorded split is assumed until the run answers it; a split the calendar expects, a pair or a split that breaks the books blocks the plan.
IB tables carry the `ib_` prefix; the simulator's are `ib_sim_`.

## Glossary
- **N**: the splits (20, 30 or 40), frozen per cycle. **T**: the turns used, an exact running figure of the cycle's fills ([T](engine.md#t-is-a-running-figure-of-the-cycles-fills)).
- **Cycle**: an `ib_cycles` row frozen when it opens, except its fee rate, which a settings save rewrites on the latest cycle; only the latest takes writes, an ended one is locked ([lock](writes.md#the-lock-beginwrite-and-landing)).
- **Order day**: today on a trading day before its close, else the next trading day ([clock](morning.md#the-order-day-and-the-new-york-clock)).
- **Assumed day**: a day of the latest cycle before the order day (not the day not counted yet), orders sent, not settled: its assumed fills count, a flagged one's none ([day](assumed.md#an-assumed-day)).
- **Settle**: "Filled as assumed" or "Edit and book", recorded in `ib_settles` ([settles](settles.md), [Undo](settles.md#undo-the-latest-settle)).
- **Early day**: the order day, a `no-close` day or the day not counted yet whose take-profit alone is assumed from a candle ([early](assumed.md#the-day-itself-early-take-profits)).
- **Hold**: an `ib_holds` row covering mornings; a split hold pauses the run ([holds](split-holds.md)).
- **Block**: the plan's `blocked` value: no orders while set ([blocked](states.md#plan-blocked)).
- **Answer**: a run's `split`, `manual` or `none` correction dated a split's day ([answers](splits.md#answering-a-split)).
- **Pair**: an owner's and a provider's split of one ratio within three trading days ([pairs](split-pairs.md#pairs-the-same-split-twice)).
- **Provisional**: a plan on the last close, no reference stored yet ([provisional](reference.md#a-provisional-plan)).
- **Reference price**: the day's pre-market price, else the 04:00 candle's close, stored once per ticker and day ([who stores it, who only reads it](reference.md#who-stores-the-reference-and-readings-that-never-store)).

## State machines
- [Run status](states.md#run-status): `active`, `paused` (held for a split or not), `closed`.
- [Cycle](states.md#cycle): open, looks ended and waiting, ended by a write or with no funds, next opened.
- [Mode](states.md#mode): `first-buy`, `first-half`, `second-half`, `reverse`, `held`, `cycle-ended`.
- [Day](states.md#day): order day, not counted yet, early, assumed, flagged, settled, undone.
- [Plan blocked](states.md#plan-blocked): the nine `blocked` values in `planView`'s order.
- [Reference price](states.md#reference-price): provisional, final, replaced before 09:30.
- [Split and answer](states-more.md#a-recorded-split-and-the-runs-answer): assumed, answered, denied, taken back, locked.
- [Pair](states-more.md#an-owners-split-and-its-pair): owner's row, pair, merged, kept apart, removed.
- [Hold](states-more.md#hold): `owner`, `no-data`, `split-suspected` (`closes`, `missing`, `premarket`), released.
- [Waiting row](states-more.md#waiting-screenshot-row): `pending`, `confirmed`, `rejected`; its six labels.
- [Settle record](states-more.md#settle-record): undoable, blocked, locked, undone.

## Topics
| File | Covers | Main code |
| --- | --- | --- |
| [states.md](states.md) | Run, cycle, mode, day, plan blocked, reference price | `apps/server/src/domain/ib/view.ts` |
| [states-more.md](states-more.md) | Split and answer, pair, hold, waiting row, settle record, closed run | `apps/server/src/db/schema-ib.ts` |
| [engine.md](engine.md) | Replay, closes through splits, T and K, budget, reverse mode, orders, engine version, fee rate | `packages/strategies/src/ib/` |
| [day-log.md](day-log.md) | `ib_day_logs`: row kinds, sent rows, reads, the log check | `apps/server/src/domain/ib/day-log.ts` |
| [reverse.md](reverse.md) | Reverse threshold and price trigger: stores, schedule, save, Take back, web | `apps/server/src/domain/ib/reverse-change.ts` |
| [morning.md](morning.md) | The 04:30 job's passes, skipped days, changed orders, "Resend", the order day | `apps/server/src/pipeline/ib-day.ts` |
| [reference.md](reference.md) | The reference price, who stores it, provisional orders and their replacement, "Try fetching the current price" | `apps/server/src/wire/ib-premarket.ts` |
| [telegram.md](telegram.md) | Orders, gained days, the screenshot reply | `packages/telegram/src/ib.ts` |
| [telegram-days.md](telegram-days.md) | Skipped-day, unsent and job-error messages, `/status`, `/orders` | `apps/server/src/pipeline/ib-day-skip.ts` |
| [telegram-buttons.md](telegram-buttons.md) | Assumed splits and days in a message, the buttons | `apps/server/src/wire/ib-actions.ts` |
| [assumed.md](assumed.md) | Assumed days, flags, fit, take-profit by candles, early days | `apps/server/src/domain/ib/assumed.ts` |
| [settles.md](settles.md) | "Filled as assumed", "Edit and book", `ib_settles`, the Undo, a fill's place | `apps/server/src/domain/ib/settle.ts` |
| [writes.md](writes.md) | `checkWrite`, check order, cycle lock, cycle ends, early sale, cash, fix shares and price | `apps/server/src/domain/ib/entry.ts` |
| [splits.md](splits.md) | Assumed splits, answers, mismatches, owner's split, ticker locks, removal | `apps/server/src/domain/ib/owner-split.ts` |
| [split-fix-shares.md](split-fix-shares.md) | "Fix shares and price": ratio, figures, cash | `apps/web/src/components/ib/IbManualDialog.tsx` |
| [split-pairs.md](split-pairs.md) | Owner's and provider's split pairs, automatic merge, owner's decision | `apps/server/src/domain/ib/split-merge-run.ts` |
| [split-holds.md](split-holds.md) | Split holds, the plan's split block, pre-market jump, fractional notice | `apps/server/src/domain/ib/split-hold.ts` |
| [split-expected.md](split-expected.md) | A split the calendar expects, 04:30 waits, what follows a recorded split | `apps/server/src/wire/ib-after-split.ts` |
| [capture.md](capture.md) | Screenshot intake, bounds, reply, matching, labels, marks, loose fills | `apps/server/src/domain/ib/capture.ts` |
| [pending.md](pending.md) | Waiting-row routes, confirm, reject, "Confirm all", the counts | `apps/server/src/domain/ib/pending-all.ts` |
| [vision-review.md](vision-review.md) | Read values, frozen records, kept screenshots, sweep, keep question | `apps/server/src/domain/ib/pending-review.ts` |
| [cycle-view.md](cycle-view.md) | Cycle routes, a day's fields, the Cycles tab | `apps/server/src/domain/ib/cycle-days.ts` |
| [sim.md](sim.md) | The simulator: a sim day, figures, tables, routes, pages | `apps/server/src/sim/` |
| [web.md](web.md) | Runs list, run page, Orders, Corrections tab, banners, IB Pending page | `apps/web/src/pages/IbRun.tsx` |
| [web-entries.md](web-entries.md) | Fills tab, fill warnings, cycle-end question, Pending tab | `apps/web/src/components/ib/IbFillDialog.tsx` |
| [web-confirm.md](web-confirm.md) | The confirm step the banners and Corrections tab share | `apps/web/src/components/ib/useConfirmAction.ts` |
| [api.md](api.md) | Common rules; runs, settings, cycles, log, fills, corrections, settles, owner's split | `apps/server/src/http/routes/ib-entries.ts` |
| [api-more.md](api-more.md) | Waiting-row, kept-screenshot, sim routes; shared routes | `apps/server/src/http/routes/ib-pending.ts` |
| [history.md](history.md) | Each built feature with its spec, plan and followups | none |

## Design record
[history.md](history.md): the method spec (`docs/superpowers/specs/2026-11-28-ib-v4-method.md`, section 11: the rules as decided) and each built feature's spec, plan and followups.
