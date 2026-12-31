# IB: Glossary
Scope: the terms of Infinite Buying (N, T, cycle, order day, assumed day, settle, early day, hold, block, answer, pair, provisional, reference price), each with the topic that owns its rule.
Read with: [states.md](states.md), [engine.md](engine.md), [assumed.md](assumed.md), [splits.md](splits.md).
Main code: `apps/server/src/domain/ib/view.ts`, `packages/strategies/src/ib/`

## The terms
- **N**: the splits (20, 30 or 40), frozen per cycle. **T**: the turns used, an exact running figure of the cycle's fills ([T](engine.md#t-is-a-running-figure-of-the-cycles-fills)).
- **Cycle**: an `ib_cycles` row frozen when it opens, except its fee rate, which a settings save rewrites on the latest cycle while it has not ended; only the latest takes writes, an ended one is locked ([lock](writes.md#the-lock-beginwrite-and-landing)).
- **Order day**: today on a trading day before its close, else the next trading day ([clock](day-plan.md#the-order-day-and-the-new-york-clock)).
- **Assumed day**: a day of the latest cycle before the order day (not the day not counted yet), a stored plan (a cancelled day has none), not settled: its assumed fills count, a flagged one's none ([day](assumed.md#an-assumed-day)).
- **Settle**: "Filled as assumed", "Edit and book" or a "Confirm checked" press, recorded in `ib_settles` ([settles](settles.md), [Undo](settles.md#undo-the-latest-settle)); a booked fill that is not a take-profit settles its day too.
- **Early day**: the order day, a `no-close` day or the day not counted yet whose candles show the take-profit reached, the only order judged; it is assumed filled unless a booked take-profit stands in or the sale does not fit the books ([early](assumed.md#the-day-itself-early-take-profits)).
- **Hold**: an `ib_holds` row covering mornings; a split hold pauses the run ([holds](split-holds.md)).
- **Block**: the plan's `blocked` value: no orders while set ([blocked](states-plan.md#plan-blocked)).
- **Answer**: a run's `split`, `manual` or `none` correction dated a split's day ([answers](splits.md#answering-a-split)).
- **Pair**: an owner's and a provider's split of one ratio within three trading days ([pairs](split-pairs.md#pairs-the-same-split-twice)).
- **Provisional**: a plan worked out on the last close; only the simulator, the log check and old rows have one ([no price, no plan](reference.md#no-price-of-today-no-plan)).
- **Reference price**: a price of the day (pre-market or regular session), else the close of the day's newest finished candle, stored once per ticker and day ([who stores it, who only reads it](reference.md#who-stores-the-reference-and-readings-that-never-store)).
- Code: `packages/strategies/src/ib/books.ts` (`tOf`, `ibBooks`), `apps/server/src/domain/ib/cycles.ts` (`nextCycle`), `apps/server/src/domain/ib/order-day.ts` (`orderDay`), `apps/server/src/domain/ib/assumed.ts` (`assumption`), `apps/server/src/domain/ib/assumed-early.ts` (`earlyDaysOf`), `apps/server/src/domain/ib/settle.ts` (`settleAsAssumed`, `settleByHand`), `apps/server/src/domain/ib/split-hold.ts` (`pauseForSplit`), `apps/server/src/domain/ib/plan-blocked.ts` (`blockedNow`), `apps/server/src/domain/ib/corrections.ts` (`addIbCorrection`), `apps/server/src/domain/ib/split-merge.ts` (`pairsOf`), `apps/server/src/domain/ib/reference-price.ts` (`storeReference`)
- Tests: `packages/strategies/test/ib-books-t.test.ts`, `packages/strategies/test/ib-replay.test.ts`, `apps/server/test/ib-assumed.test.ts`, `apps/server/test/db-ib-settle.test.ts`, `apps/server/test/ib-split-merge-pairs.test.ts`, `apps/server/test/ib-reference-candle.test.ts`
