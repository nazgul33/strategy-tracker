# Infinite Buying (IB): agent index

Scope: the Infinite Buying strategy (the V4.0 method): states, the engine, T and replay, reverse mode, the 04:30 job, assumed fills, settles and writes, splits, screenshot intake, the cycle view, the simulator, the web pages, Telegram, the routes and the feature history.

Infinite Buying spends a cycle's pool on one ticker over N turns. Every trading day at 04:30 New York the app sends the day's orders on Telegram and the owner places them at the broker.
A cycle ends when a sale leaves no share; the next opens on the reserve. Nothing of a run's position is stored: shares, average, cash, T and the mode are replayed from fills, corrections, holds, stored closes and recorded splits.
Fills are typed in, read from screenshots (they wait until confirmed) or assumed from the day's close and candles until the owner settles the day.
A recorded split is assumed until the run answers it; a split the calendar expects, a pair or a split that breaks the books blocks the plan.
IB tables carry the `ib_` prefix; the simulator's are `ib_sim_`.

## Glossary
- **N**: the splits (20, 30 or 40), frozen per cycle. **T**: the turns used, an exact running figure of the cycle's fills ([T](engine.md#t-is-a-running-figure-of-the-cycles-fills)).
- **Cycle**: an `ib_cycles` row frozen when it opens; only the latest takes writes, an ended one is locked ([lock](writes.md#the-lock-beginwrite-and-landing)).
- **Order day**: today on a trading day before 16:00 New York, else the next trading day ([clock](morning.md#the-order-day-and-the-new-york-clock)).
- **Assumed day**: a day of the latest cycle before the order day (not the day not counted yet), orders sent, not settled: its fills are assumed and counted ([day](assumed.md#an-assumed-day)).
- **Settle**: "Filled as assumed" or "Edit and book", recorded in `ib_settles` ([settles](settles.md), [Undo](settles.md#undo-the-latest-settle)).
- **Early day**: the order day or the day not counted yet whose take-profit alone is assumed from a candle ([early](assumed.md#the-day-itself-early-take-profits)).
- **Hold**: an `ib_holds` row covering mornings; a split hold pauses the run ([holds](split-holds.md)).
- **Block**: the plan's `blocked` value: no orders while set ([blocked](states.md#plan-blocked)).
- **Answer**: a run's `split`, `manual` or `none` correction dated a split's day ([answers](splits.md#answering-a-split)).
- **Pair**: an owner's and a provider's split of one ratio within three trading days ([pairs](splits.md#pairs-the-same-split-twice)).
- **Provisional**: a plan on the last close, no reference stored yet ([provisional](morning.md#a-provisional-plan)).
- **Reference price**: the day's pre-market price, else the 04:00 candle's close, stored once per ticker and day ([reference](morning.md#the-reference-price-of-a-day-storereference)).

## State machines
- [Run status](states.md#run-status): `active`, `paused` (held for a split or not), `closed`.
- [Cycle](states.md#cycle): open, looks ended and waiting, ended by an accepted write, ended with no funds, next opened.
- [Mode](states.md#mode): `first-buy`, `first-half`, `second-half`, `reverse`, `held`, `cycle-ended`.
- [Day](states.md#day): order day, not counted yet, early take-profit, assumed, flagged, settled, settle undone.
- [Plan blocked](states.md#plan-blocked): the eight `blocked` values in the order `planView` checks them.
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
| [states-more.md](states-more.md) | Split and answer, pair, hold, waiting row, settle record | `apps/server/src/db/schema-ib.ts` |
| [engine.md](engine.md) | Replay, closes through splits, T and K, budget, reverse entry, stay, exit and orders, engine version, fee rate | `packages/strategies/src/ib/` |
| [day-log.md](day-log.md) | `ib_day_logs`: row kinds, sent rows, reads, the log check | `apps/server/src/domain/ib/day-log.ts` |
| [reverse.md](reverse.md) | Reverse threshold and price trigger: stores, schedule, save, check, `reverseFrom`, Take back, web | `apps/server/src/domain/ib/reverse-change.ts` |
| [morning.md](morning.md) | The 04:30 job's passes, the order day, the reference price, provisional orders and their replacement, changed orders, "Resend", "Try fetching the current price" | `apps/server/src/pipeline/ib-day.ts` |
| [telegram.md](telegram.md) | Every message by key, the take-profit line, gained days, `/status`, `/orders`, the screenshot reply | `packages/telegram/src/ib.ts` |
| [telegram-buttons.md](telegram-buttons.md) | Assumed splits and days in a message, the buttons and each press | `apps/server/src/wire/ib-actions.ts` |
| [assumed.md](assumed.md) | Assumed days, flags and the fit, take-profit by candles, early days, a fill's place | `apps/server/src/domain/ib/assumed.ts` |
| [settles.md](settles.md) | "Filled as assumed", "Edit and book", `ib_settles`, the Undo | `apps/server/src/domain/ib/settle.ts` |
| [writes.md](writes.md) | `checkWrite`, check order, the cycle lock, cycle ends, the early sale, cash and "fix shares and price" | `apps/server/src/domain/ib/entry.ts` |
| [splits.md](splits.md) | Assumed splits, answers, mismatches, the owner's split, ticker locks, pairs and merges | `apps/server/src/domain/ib/owner-split.ts` |
| [split-holds.md](split-holds.md) | Split holds, the plan's split block, the pre-market jump, the fractional notice | `apps/server/src/domain/ib/split-hold.ts` |
| [split-expected.md](split-expected.md) | A split the calendar expects, the 04:30 job's waits, what follows a recorded split | `apps/server/src/wire/ib-after-split.ts` |
| [capture.md](capture.md) | Screenshot intake, bounds, the reply, matching, labels, marks, loose fills | `apps/server/src/domain/ib/capture.ts` |
| [pending.md](pending.md) | Waiting-row routes, confirm, reject, "Confirm all", the counts | `apps/server/src/domain/ib/pending-all.ts` |
| [vision-review.md](vision-review.md) | Read values, frozen records, kept screenshots, the sweep, `#/ib/vision-review`, the keep question | `apps/server/src/domain/ib/pending-review.ts` |
| [cycle-view.md](cycle-view.md) | Cycle routes, a day's fields and Close, the shared tables, the Cycles tab | `apps/server/src/domain/ib/cycle-days.ts`, `apps/web/src/components/ib/cycles/` |
| [sim.md](sim.md) | The simulator: a sim day, figures, `ib_sim_` tables, routes, pages, popup | `apps/server/src/sim/`, `apps/web/src/components/ib/sim/` |
| [web.md](web.md) | Runs list, run page, summary, Orders panel, Corrections tab, banners, IB Pending page, component index | `apps/web/src/pages/IbRun.tsx`, `apps/web/src/components/ib/` |
| [web-entries.md](web-entries.md) | Fills tab and fill dialog warnings, cycle-end question, the Pending tab | `apps/web/src/components/ib/IbPendingPanel.tsx`, `apps/web/src/components/ib/IbFillDialog.tsx` |
| [api.md](api.md) | Every `/api/ib` route, its answer and its errors in order | `apps/server/src/http/routes/` |
| [history.md](history.md) | Each built feature with its spec, plan and followups file | `docs/superpowers/specs/` |

## Design record
[history.md](history.md) lists every built feature with its spec, plan and followups file (deploy notes, departures from the design, known limits). The method is `docs/superpowers/specs/2026-11-28-ib-v4-method.md` (section 11: the rules as decided); the core design is `docs/superpowers/specs/2026-11-28-ib-core-design.md`.
