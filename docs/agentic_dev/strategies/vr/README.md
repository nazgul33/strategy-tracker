# Value Rebalancing (VR): agent index

Scope: the Value Rebalancing strategy: its runs, cycles and ladder, books, screenshot fills, the web pages, Telegram and the routes.

Value Rebalancing (Laoer's VR 5.0) keeps a target stock value V for one ticker. A run starts from cash: while it holds no share the morning job tells the owner how many shares to buy, and once it holds shares it opens two-week cycles, each with a new V, a band around it and a ladder of limit orders (buys below the band, sells above it) that the owner places at the broker himself. The books (shares, Pool) are computed from the fills and cash movements on every read, never stored. VR fills are typed in or arrive by screenshot (a Telegram photo or a web upload); screenshot fills wait on the run page's Pending tab until they are confirmed or rejected, and waiting fills hold the next cycle step. A run on a broker account takes no screenshots: its fills arrive from the broker as waiting rows. A VR run may share a ticker with a run of another strategy; VR tables carry the `vr_` prefix.

## Glossary
- **V**: the cycle's target stock value, in cents, fixed when the cycle opens.
- **E**: the stock value, shares × the last close.
- **Pool**: the run's cash: cash movements − buy cost − fees + sell proceeds + cash in lieu booked by a split answer (may go below 0).
- **G**, **formula**: the gradient (1 to 1000) and the next-V formula, `basic` or `skill`.
- **Band**: V ± the band percent (15% by default); its min and max are stored on the cycle.
- **Buy budget**: the opening Pool × the spend limit (50% by default): what the buy ladder may spend in a cycle.
- **Deposit per cycle**: a signed amount booked at every roll from cycle 2 on; negative is a withdrawal.
- **Cycle**: 14 calendar days from its scheduled start, anchored; **roll**: opening the next one on the due morning.
- **Lot**, **rung**: the shares per order and one limit order of the ladder; at most 30 rungs a side.
- **Buy instruction**: "buy floor(target ÷ last close) shares", sent while the run holds no share.
- **Waiting row**: a screenshot or broker fill in `vr_pending_fills` with status `pending`; **possible duplicate**: a waiting row with `dup_price` set.
- **Order price**: the price of the broker's order shown next to the fill (the rung price), used to tell rungs apart.
- **Hold**: the morning job leaves the books alone while rows or a parked Telegram photo wait.

## State machines
- [Run status](states.md#run-status): `active`, `paused`, `closed`; created active, closed is final.
- [The morning step](states.md#the-morning-step): no cycle or in cycle, with or without shares; buy instruction, cycle 1, roll, hold, missing close.
- [A ladder rung](states.md#a-ladder-rung): open, partly filled, filled, by the cycle's counted fills.
- [A waiting screenshot row](states.md#a-waiting-screenshot-row): `pending` to `confirmed` or `rejected`; `confirmed` is final, a `rejected` row can be restored to `pending`.
- [A VR screenshot](states.md#a-vr-screenshot): claimed, no rows, set aside, waiting, decided; a duplicate once it has a row.
- [Enums of the VR tables](states.md#enums-of-the-vr-tables): formula, source, side, cash kind, status.

## Topics
| File | Covers | Main code |
| --- | --- | --- |
| [states.md](states.md) | Every state machine and enum of a VR run, with diagrams and transition tables | `apps/server/src/db/schema-vr.ts`, `apps/server/src/pipeline/vr-day.ts` |
| [method.md](method.md) | Starting a run, settings, the morning job and its decision, cycle 1, rolls and the anchored schedule, next V, band, budget, deposits, lots, buy and sell rungs, what is left of the ladder, the buy instruction | `packages/strategies/src/value-rebalancing.ts`, `apps/server/src/pipeline/vr-day.ts`, `apps/server/src/domain/vr/view.ts` |
| [split-ladder.md](split-ladder.md) | A split stops the run: what goes out after an answer or a Resume, the fill rule, the ladder kept back and sent once | `apps/server/src/pipeline/vr-send-today.ts`, `apps/server/src/pipeline/vr-day.ts` |
| [books.md](books.md) | The computed books (shares, Pool, average cost, value, profit), fills, typing a fill and its checks, cash movements, the run lock, late and edited entries | `packages/strategies/src/value-rebalancing.ts` (`vrBooks`), `apps/server/src/domain/vr/view.ts` (`booksOf`), `apps/server/src/domain/vr/booking.ts` (the write checks) |
| [capture.md](capture.md) | Screenshot intake, the same screenshot again, matching by order identity, then by order price (drops, marks, twins), the screenshot's life, the hold on the next cycle step | `apps/server/src/domain/vr/capture.ts`, `apps/server/src/domain/vr/capture-identity.ts`, `apps/server/src/domain/vr/capture-match.ts`, `apps/server/src/domain/vr/pending.ts` |
| [capture-rows.md](capture-rows.md) | The waiting rows: the list and its marks, editing a row, confirming it, rejecting it, the decision each writes, the Rejected list and bringing one back | `apps/server/src/domain/vr/pending.ts`, `apps/server/src/domain/vr/pending-review.ts`, `apps/server/src/domain/vr/pending-dups.ts` |
| [capture-records.md](capture-records.md) | The reads an intake keeps, set-aside fills and bringing one back, how long a screenshot is stored | `apps/server/src/domain/vr/capture-reads.ts`, `apps/server/src/domain/vr/pending-set-aside.ts` |
| [capture-marks.md](capture-marks.md) | What a possible-duplicate mark cites (its kinds and columns, the list and an edit), and how an intake names the fills it dropped | `apps/server/src/domain/vr/capture-match.ts`, `apps/server/src/domain/vr/pending-dups.ts`, `apps/server/src/domain/vr/pending-remark.ts` |
| [confirm-checked.md](confirm-checked.md) | Confirm checked: the view of a run's waiting rows against its booked fills, group by group (day and side), its left and right sides and its route | `apps/server/src/domain/vr/pending-view.ts`, `apps/server/src/http/routes/vr-pending.ts` |
| [web.md](web.md) | Addresses, the runs list and New VR run dialog, the run page (summary, ladders, Fills, Cash, Cycles, Alerts tabs and dialogs), upload result lines, error wording | `apps/web/src/pages/VrRun.tsx`, `apps/web/src/components/vr/` |
| [web-pending.md](web-pending.md) | The Pending tab on the pending review (VR's cells and row links, the press and its words, the keep question, the Rejected and Set aside lists, editing a row) and the VR Pending page | `apps/web/src/components/vr/VrPendingPanel.tsx`, `apps/web/src/components/vr/vrReviewAdapter.tsx`, `apps/web/src/pages/VrPending.tsx` |
| [telegram.md](telegram.md) | The buy instruction and cycle messages, the hold and warning messages, the reply to a screenshot, `/status` and `/orders` | `packages/telegram/src/vr.ts`, `apps/server/src/wire/vr-status.ts` |
| [api.md](api.md) | Every `/api/vr` route with its success answer and its errors in order | `apps/server/src/http/routes/vr.ts`, `apps/server/src/http/routes/vr-entries.ts`, `apps/server/src/http/routes/vr-pending.ts` |
| [design-record.md](design-record.md) | The specs, plans and followups behind VR, and the shared changes that reach it | none |

Shared parts VR relies on: the screenshot routing, the Telegram photo queue and the strategy question (`docs/agentic_dev/shared/capture-and-bot.md`), the dashboard (`docs/agentic_dev/shared/dashboard.md`), run status and locks (`docs/agentic_dev/shared/runs-and-locks.md`), stored closes (`docs/agentic_dev/shared/prices-and-closes.md`) and the job schedule (`docs/agentic_dev/shared/jobs.md`).

## Design record
The specs, plans and followups: [design-record.md](design-record.md).
