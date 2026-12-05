# Infinite Buying (IB): agent index

Scope: the Infinite Buying strategy (the V4.0 method): its runs and cycles, the engine, T and replay, reverse mode, the 04:30 job, assumed fills, writes and cycle ends, splits, screenshot intake, the cycle view, the simulator, the web pages, Telegram, the routes and the feature history.

## Topics

| File | Covers | Main code |
| --- | --- | --- |
| [engine.md](engine.md) | What a run's position, T and mode are replayed from; a close read through splits (`ibCloseAt`); T and K; the daily budget; reverse mode entry, stay, exit and its orders; `IB_ENGINE_VERSION`; the cycle's fee rate. | `packages/strategies/src/ib/` |
| [day-log.md](day-log.md) | `ib_day_logs`: row kinds and `SENT_KINDS`, provisional versus `resend` rows, the reads of the log, a sent row's moment, `sentOrdersOf`, the log check and what is not checkable, closed cycles reading no `price_history`. | `apps/server/src/domain/ib/day-log.ts` |
| [reverse.md](reverse.md) | The reverse threshold and the price trigger: range, three stores and the cycle's schedule, the save and its change rows, the settings check, `reverseFrom`, Take back, the run detail's `reverse`, the simulator's values, the web fields and the modal's question. | `apps/server/src/domain/ib/reverse-change.ts` |
| [morning.md](morning.md) | The 04:30 job: its passes and their order, the pending set, how one run is served, skipped days and the replan; the day's reference price (`storeReference`) and its four storing paths; provisional plans and their replacement before 09:30 (`finalizeReference`, `replaceProvisional`); sending changed orders; "Resend" and "Try fetching the current price" (route and button). | `apps/server/src/pipeline/ib-day.ts` |
| [telegram.md](telegram.md) | Every IB Telegram message by catalog key: how messages go out and their broadcast kinds, `ib_day_notices` marks, the orders message line by line, the early take-profit, provisional and replace lines, skipped-day, split hold, fraction and merge messages, job errors, the take-profit line, orders sent again after gained candles, `/status`, `/orders` and the screenshot reply. | `packages/telegram/src/ib.ts` |
| [telegram-buttons.md](telegram-buttons.md) | The assumed splits and assumed days an IB message explains, the buttons under it and their callback data (`ib:s:`, `ib:f:`, `ib:fc:`, `ib:sc:`, `ib:x:`), and what each press answers (split press, "Filled as assumed", the cycle-end warning and the blocked reply). | `apps/server/src/wire/ib-actions.ts` |
| [assumed.md](assumed.md) | Assumed days, what a close implies for each order, flags and the fit, the candles read, the take-profit judged by candles, orders as judged, the day itself (early take-profits), a fill's place in its day | `apps/server/src/domain/ib/assumed.ts` |
| [settles.md](settles.md) | "Filled as assumed" and "Edit and book", the settle record (`ib_settles`), orders sent after a settle, the Undo, `lastSettle` and `settledByFills` | `apps/server/src/domain/ib/settle.ts` |
| [writes.md](writes.md) | `checkWrite` and `ib-settle-first`, the order of a write's checks, the lock of an ended cycle, a write that ends a cycle (409, 422, `IbClosing`), the early sale that stops counting, cash and "fix shares and price" corrections, no cycle opens on an assumption | `apps/server/src/domain/ib/entry.ts` |
| [splits.md](splits.md) | Assumed splits and the owner's answers (split, fix shares and price, no split) and their take-back, ratio mismatches, the owner's split (entry, replace, ticker locks, other runs, removal), pairs of an owner's and a provider's split and their merge | `apps/server/src/domain/ib/owner-split.ts` |
| [split-holds.md](split-holds.md) | Split holds (triggers, the answers that cover them, the splits that explain them, release, view), the plan's split block (merge, books, jump), the pre-market jump hold and the fractional notice | `apps/server/src/domain/ib/split-hold.ts` |
| [split-expected.md](split-expected.md) | Runs blocked by a split the calendar expects, how the 04:30 job waits on the split blocks, and what follows a recorded split (`makeIbAfterSplit`) | `apps/server/src/wire/ib-after-split.ts` |
| [capture.md](capture.md) | Screenshot intake: the waiting rows it writes, the bounds of the vision read, the reply, matching against booked/waiting/rejected fills, the six labels, possible-duplicate marks and loose booked fills. | `apps/server/src/domain/ib/capture.ts` |
| [pending.md](pending.md) | The waiting-row routes (list, edit, confirm with `seen`, reject, "Confirm all" day by day), their refusals, what a confirm books, and the waiting counts. | `apps/server/src/domain/ib/pending-all.ts` |
| [vision-review.md](vision-review.md) | What a row remembers of the read, edited rows, frozen records, keeping and deleting screenshots, the start-up sweep, the IB Vision review routes and page, and the keep question. | `apps/server/src/domain/ib/pending-review.ts` |

## Design record
