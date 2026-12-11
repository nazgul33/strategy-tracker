# MR wave 1 (bucket ages, board, chart, trade dates, bucket selector): followups

Merged as PR #262 (squash `e5736fc`). The leftovers its reviews deferred are issue #263; the server, test and doc ones were built in the hygiene group of wave 2.
Agent docs: [the age rule](../../agentic_dev/strategies/mr/engine.md#ages-and-the-forced-exit), [the split answer's take-back](../../agentic_dev/shared/run-split-holds-answer.md#taking-an-answer-back).

## Known limits recorded, no action planned

- A seed, or a buy whose buy date is already past due (more than 20 trading days back), is stored `held` until the next morning or rebuild marks it `force_sell`. Every reader derives the age through `ageState`, so the run page, `/status`, the pending list and the booking's merge check already see `force_sell`; only the stored row lags.
- An MR take-back's restore is three writes under the run lock (the state, the ledger row and the cancel of today's open orders); only the answer path is one transaction. A crash between them leaves a difference Recalc repairs.
