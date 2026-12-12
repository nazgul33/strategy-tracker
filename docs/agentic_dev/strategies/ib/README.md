# Infinite Buying (IB): agent index

Scope: the Infinite Buying strategy (the V4.0 method): the glossary, its topics, state machines and its feature history.

Infinite Buying spends a cycle's pool on one ticker over N turns. At 04:30 New York each trading day the app sends the orders on Telegram; the owner places them.
A cycle ends when a sale leaves no share; the next opens on the reserve. Nothing of a run's position is stored: shares, average, cash, T and mode are replayed from fills, corrections, holds, stored closes and recorded splits.
Fills are typed in, read from screenshots (waiting until confirmed) or assumed from the close and candles until the day is settled.
A recorded split is assumed until the run answers it; a split the calendar expects, a pair or a split that breaks the books blocks the plan.
IB tables carry the `ib_` prefix; the simulator's are `ib_sim_`.

## State machines
- [Run status](states.md#run-status): `active`, `paused` (held for a split or not), `closed`.
- [Cycle](states.md#cycle): open, looks ended and waiting, ended by a write or with no funds, next opened.
- [Mode](states.md#mode): `first-buy`, `first-half`, `second-half`, `reverse`, `held`, `cycle-ended`.
- [Day](states.md#day): order day, not counted yet, early, assumed, flagged, settled, undone.
- [Plan blocked](states-plan.md#plan-blocked): the nine `blocked` values in `planView`'s order.
- [Reference price](states-plan.md#reference-price): provisional, final, replaced before 09:30.
- [Split and answer](states-more.md#a-recorded-split-and-the-runs-answer): assumed, answered, denied, taken back, locked.
- [Pair](states-more.md#an-owners-split-and-its-pair): owner's row, pair, merged, kept apart, removed.
- [Hold](states-more.md#hold): `owner`, `no-data`, `split-suspected` (`closes`, `missing`, `premarket`), released.
- [Waiting row](states-more.md#waiting-screenshot-row): `pending`, `confirmed`, `rejected`; its six labels.
- [Settle record](states-more.md#settle-record): undoable, blocked, locked, undone.

## Topics
| File | Covers | Main code |
| --- | --- | --- |
| [glossary.md](glossary.md) | The terms: N, T, cycle, order day, assumed day, settle, hold, block, answer, pair | `apps/server/src/domain/ib/view.ts` |
| [states.md](states.md) | Run, cycle, mode, day | `apps/server/src/domain/ib/view.ts` |
| [states-plan.md](states-plan.md) | Plan blocked, reference price | `apps/server/src/domain/ib/view-plan.ts` |
| [states-more.md](states-more.md) | Split and answer, pair, hold, waiting row, settle record | `apps/server/src/db/schema-ib.ts` |
| [closed-run.md](closed-run.md) | A closed run as a record | `apps/server/src/domain/ib/closed.ts` |
| [engine.md](engine.md) | Replay, split closes, T and K, budget, reverse mode, orders, engine version, fee rate | `packages/strategies/src/ib/` |
| [day-log.md](day-log.md) | `ib_day_logs`: row kinds, sent rows, reads, check | `apps/server/src/domain/ib/day-log.ts` |
| [reverse.md](reverse.md) | Reverse threshold and price trigger: stores, schedule, save, Take back | `apps/server/src/domain/ib/reverse-change.ts` |
| [reverse-settings.md](reverse-settings.md) | Reverse settings check, `reverseFrom`, modal, web fields | `apps/server/src/domain/ib/settings-check.ts` |
| [morning.md](morning.md) | The 04:30 job's passes, skipped days, the replan | `apps/server/src/pipeline/ib-day.ts` |
| [morning-resend.md](morning-resend.md) | Changed orders, "Resend", the order day | `apps/server/src/domain/ib/resend.ts` |
| [reference.md](reference.md) | The reference price, its store, provisional orders, "Try fetching the current price" | `apps/server/src/wire/ib-premarket.ts` |
| [telegram.md](telegram.md) | Orders, the screenshot reply, `httpNotify` | `packages/telegram/src/ib.ts` |
| [telegram-gained.md](telegram-gained.md) | Orders sent again after gained candles | `apps/server/src/wire/ib-after-candles.ts` |
| [telegram-days.md](telegram-days.md) | Skipped-day, unsent, job-error, paused messages, `/status`, `/orders` | `apps/server/src/pipeline/ib-day-skip.ts` |
| [telegram-take-profit.md](telegram-take-profit.md) | The take-profit line and its withdrawal | `apps/server/src/wire/ib-take-profit-notice.ts` |
| [telegram-buttons.md](telegram-buttons.md) | Assumed splits and days in a message, the buttons | `apps/server/src/wire/ib-actions.ts` |
| [assumed.md](assumed.md) | Assumed days, flags, fit, early days | `apps/server/src/domain/ib/assumed.ts` |
| [assumed-candles.md](assumed-candles.md) | Candle take-profit, candle guard, orders as judged | `apps/server/src/domain/ib/day-judgement.ts` |
| [settles.md](settles.md) | "Filled as assumed", "Edit and book", `ib_settles`, the Undo, a fill's place | `apps/server/src/domain/ib/settle.ts` |
| [writes.md](writes.md) | `checkWrite`, check order, cycle lock, early sale, cash | `apps/server/src/domain/ib/entry.ts` |
| [writes-ends.md](writes-ends.md) | Writes that end a cycle | `apps/server/src/domain/ib/cycle-end.ts` |
| [splits.md](splits.md) | Assumed splits, answers, mismatches, end-morning correction | `apps/server/src/domain/ib/splits.ts` |
| [split-owner.md](split-owner.md) | The owner's split: entry, replace, locks, other runs, removal | `apps/server/src/domain/ib/owner-split.ts` |
| [split-fix-shares.md](split-fix-shares.md) | "Fix shares and price": ratio, figures, cash | `apps/web/src/components/ib/IbManualDialog.tsx` |
| [split-pairs.md](split-pairs.md) | Split pairs, automatic merge, owner's decision | `apps/server/src/domain/ib/split-merge-run.ts` |
| [split-holds.md](split-holds.md) | Split holds, split block, pre-market jump, fractional notice | `apps/server/src/domain/ib/split-hold.ts` |
| [split-expected.md](split-expected.md) | A calendar split, 04:30 waits | `apps/server/src/domain/ib/expected-split.ts` |
| [split-after.md](split-after.md) | After a recorded split: sender, corrected ratio | `apps/server/src/wire/ib-after-split.ts` |
| [capture.md](capture.md) | Screenshot intake, bounds, reply, matching, labels, marks, loose fills | `apps/server/src/domain/ib/capture.ts` |
| [pending.md](pending.md) | Waiting-row routes, confirm, reject, the counts | `apps/server/src/domain/ib/pending-all.ts` |
| [pending-all.md](pending-all.md) | "Confirm all" | `apps/server/src/domain/ib/pending-all.ts` |
| [vision-review.md](vision-review.md) | Read values, frozen records, kept screenshots, sweep, keep question | `apps/server/src/domain/ib/pending-review.ts` |
| [cycle-view.md](cycle-view.md) | Cycle routes, a day's fields, the Cycles tab | `apps/server/src/domain/ib/cycle-days.ts` |
| [sim.md](sim.md) | The simulator: day, figures, tables, routes | `apps/server/src/sim/` |
| [sim-web.md](sim-web.md) | The simulator pages: form, popup, result | `apps/web/src/pages/IbSim.tsx` |
| [web.md](web.md) | Runs list, run page, Orders, Corrections tab, banners, IB Pending page | `apps/web/src/pages/IbRun.tsx` |
| [web-index.md](web-index.md) | Every IB web component and its rule | `apps/web/src/components/ib/` |
| [web-entries.md](web-entries.md) | Fills tab, fill warnings, cycle-end question | `apps/web/src/components/ib/IbFillDialog.tsx` |
| [web-pending.md](web-pending.md) | The Pending tab: assumed days, settles, waiting rows | `apps/web/src/components/ib/IbPendingPanel.tsx` |
| [web-confirm.md](web-confirm.md) | The confirm step the banners and Corrections tab share | `apps/web/src/components/ib/useConfirmAction.ts` |
| [api.md](api.md) | Common rules; runs, settings, cycles, log, fills, corrections, settles, owner's split | `apps/server/src/http/routes/ib-entries.ts` |
| [api-more.md](api-more.md) | Waiting-row, kept-screenshot, sim routes; shared routes | `apps/server/src/http/routes/ib-pending.ts` |
| [history.md](history.md) | Each feature's spec, plan, followups | none |

## Design record
[history.md](history.md): the method spec (`docs/superpowers/specs/2026-11-28-ib-v4-method.md`, section 11: the rules as decided) and each built feature's spec, plan and followups.
