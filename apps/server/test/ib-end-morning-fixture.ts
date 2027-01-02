import { ibBooks } from '@st/strategies/infinite-buying'
import { bookedSliceOf, loadIbParts } from '../src/domain/ib/load'
import { detail, noBuy } from './ib-corrections-fixture'
import { seedClose, seedIbFill, type IbSetup } from './ib-http-fixture'

// Shared by ib-cycles-end-morning.test.ts and http-ib-corrections-end-morning.test.ts. M is the end morning, Tuesday 2026-12-08.
export const M = '2026-12-08'

/** The 1-for-10 split of M, with the price of that morning in its terms: a price on the old basis would read as a jump. */
async function recordReverse(s: IbSetup): Promise<void> {
  await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: M, numerator: 1, denominator: 10 })
  await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: M, price: 10_000_000n, source: 'premarket' })
}

/** Cycle 1 from 12-01 holds 9 shares at 100.00 (cash 1100.00 of 2000.00) and a 1-for-10 split is recorded for M: it rounds the 9 shares down to none. */
export async function nineShares() {
  const { s, id } = await noBuy()
  await seedIbFill(s, id, 'buy', 9, 1_000_000n, '2026-12-02')
  await seedClose(s, 'TQQQ', '2026-12-07', 1_000_000n)
  await recordReverse(s)
  return { s, id }
}

/** Cycle 1 bought 10 at 100.00 on 12-02 and sold 1 at 110.00 on 12-03 (cash 1110.00): the 1-for-10 split recorded for M takes the 9 left, the way a split ends a cycle. */
export async function splitTakesLast() {
  const { s, id } = await noBuy()
  await seedIbFill(s, id, 'buy', 10, 1_000_000n, '2026-12-02')
  await seedIbFill(s, id, 'sell', 1, 1_100_000n, '2026-12-03')
  await seedClose(s, 'TQQQ', '2026-12-07', 1_000_000n)
  await recordReverse(s)
  return { s, id }
}

/** Cycle 1 bought 9 on 12-02 and sold all 9 on 12-07 at 110.00: it held nothing before M, and a 1-for-10 split is recorded for M. */
export async function soldOutBeforeM() {
  const { s, id } = await noBuy()
  await seedIbFill(s, id, 'buy', 9, 1_000_000n, '2026-12-02')
  await seedIbFill(s, id, 'sell', 9, 1_100_000n, '2026-12-07')
  await seedClose(s, 'TQQQ', '2026-12-07', 1_100_000n)
  await recordReverse(s)
  return { s, id }
}

/** The run's parts as a read at the order day M loads them (the cycle after an end is open once a read or a write has run). */
export async function partsOf(s: IbSetup, id: number) {
  return loadIbParts((await s.f.repos.ibRunRepo.get(id))!, s.f.repos, M)
}

/** The books of cycle `seq` as its own slice holds them (`bookedSliceOf`), with every fill and correction of the slice. */
export async function booksOfCycle(s: IbSetup, id: number, seq: number) {
  const parts = await partsOf(s, id)
  const slice = bookedSliceOf(parts, parts.cycles.find((c) => c.seq === seq)!)
  return { books: ibBooks(slice.cycle, slice.fills, slice.corrections), corrections: slice.corrections.map((c) => c.id) }
}

/** A read of the run opens the cycle after an end: the reads of the detail do it. */
export const open = async (s: IbSetup, id: number) => { await detail(s, id) }
