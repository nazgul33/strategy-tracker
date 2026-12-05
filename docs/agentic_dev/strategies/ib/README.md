# Infinite Buying (IB): agent index

Scope: the Infinite Buying strategy (the V4.0 method): its runs and cycles, the engine, T and replay, reverse mode, the 04:30 job, assumed fills, writes and cycle ends, splits, screenshot intake, the cycle view, the simulator, the web pages, Telegram, the routes and the feature history.

## Topics

| File | Covers | Main code |
| --- | --- | --- |
| [engine.md](engine.md) | What a run's position, T and mode are replayed from; a close read through splits (`ibCloseAt`); T and K; the daily budget; reverse mode entry, stay, exit and its orders; `IB_ENGINE_VERSION`; the cycle's fee rate. | `packages/strategies/src/ib/` |
| [day-log.md](day-log.md) | `ib_day_logs`: row kinds and `SENT_KINDS`, provisional versus `resend` rows, the reads of the log, a sent row's moment, `sentOrdersOf`, the log check and what is not checkable, closed cycles reading no `price_history`. | `apps/server/src/domain/ib/day-log.ts` |
| [reverse.md](reverse.md) | The reverse threshold and the price trigger: range, three stores and the cycle's schedule, the save and its change rows, the settings check, `reverseFrom`, Take back, the run detail's `reverse`, the simulator's values, the web fields and the modal's question. | `apps/server/src/domain/ib/reverse-change.ts` |

## Design record
