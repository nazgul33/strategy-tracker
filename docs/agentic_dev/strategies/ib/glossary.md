# IB: Glossary
Scope: the terms of Infinite Buying (N, T, cycle, order day, assumed day, settle, early day, hold, block, answer, pair, provisional, reference price), each with the topic that owns its rule.
Read with: [states.md](states.md), [engine.md](engine.md), [assumed.md](assumed.md), [splits.md](splits.md).
Main code: `apps/server/src/domain/ib/view.ts`, `packages/strategies/src/ib/`

## The terms
- **N**: the splits (20, 30 or 40), frozen per cycle. **T**: the turns used, an exact running figure of the cycle's fills ([T](engine.md#t-is-a-running-figure-of-the-cycles-fills)).
- **Cycle**: an `ib_cycles` row frozen when it opens, except its fee rate, which a settings save rewrites on the latest cycle; only the latest takes writes, an ended one is locked ([lock](writes.md#the-lock-beginwrite-and-landing)).
- **Order day**: today on a trading day before its close, else the next trading day ([clock](morning-resend.md#the-order-day-and-the-new-york-clock)).
- **Assumed day**: a day of the latest cycle before the order day (not the day not counted yet), orders sent, not settled: its assumed fills count, a flagged one's none ([day](assumed.md#an-assumed-day)).
- **Settle**: "Filled as assumed" or "Edit and book", recorded in `ib_settles` ([settles](settles.md), [Undo](settles.md#undo-the-latest-settle)).
- **Early day**: the order day, a `no-close` day or the day not counted yet whose take-profit alone is assumed from a candle ([early](assumed.md#the-day-itself-early-take-profits)).
- **Hold**: an `ib_holds` row covering mornings; a split hold pauses the run ([holds](split-holds.md)).
- **Block**: the plan's `blocked` value: no orders while set ([blocked](states-plan.md#plan-blocked)).
- **Answer**: a run's `split`, `manual` or `none` correction dated a split's day ([answers](splits.md#answering-a-split)).
- **Pair**: an owner's and a provider's split of one ratio within three trading days ([pairs](split-pairs.md#pairs-the-same-split-twice)).
- **Provisional**: a plan on the last close, no reference stored yet ([provisional](reference.md#a-provisional-plan)).
- **Reference price**: the day's pre-market price, else the 04:00 candle's close, stored once per ticker and day ([who stores it, who only reads it](reference.md#who-stores-the-reference-and-readings-that-never-store)).
