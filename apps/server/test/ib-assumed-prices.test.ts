import { describe, expect, it } from 'bun:test'
import { feeCents } from '@st/core/money'
import { ibBooks, type IbFill } from '@st/strategies/infinite-buying'
import { ASSUMED_FILL_ID_BASE } from '../src/domain/ib/assumed'
import type { IbParts } from '../src/domain/ib/load'
import { sliceOf } from '../src/domain/ib/slice'
import { A_COST_PPM, A_DAY, A_NEXT, A_TICKER, DAY_ORDERS, assumedOf, assumedSetup, latestCycle } from './ib-assumed-fixture'

// The buy of the fixture's day at its close of $31.02, in the shares of that day.
const assumedBuy: IbFill = { id: ASSUMED_FILL_ID_BASE, side: 'buy', shares: 12, price: 310_200n, feeCents: 26, filledOn: A_DAY }
const SPLIT_DAY = '2026-12-09'
const READ_ON = '2026-12-10'

const booksOf = (p: IbParts) => {
  const slice = sliceOf(p, latestCycle(p))
  return ibBooks(slice.cycle, slice.fills, slice.corrections)
}

describe('the prices an assumed day is read at', () => {
  it('the close and the high are read in the day\'s own share basis', async () => {
    const s = await assumedSetup()
    await s.sent(A_DAY, DAY_ORDERS)
    // A provider's 2-for-1 recorded for a later day: the stored figures of 12-07 are halved.
    await s.close(A_DAY, 155_100n, 159_000n)
    await s.f.repos.priceSplitRepo.record({ ticker: A_TICKER, effectiveOn: SPLIT_DAY, numerator: 2, denominator: 1 }, [])
    const p = await s.partsAt(READ_ON)
    expect(assumedOf(p).days[0]).toMatchObject({ date: A_DAY, close: 310_200n, high: 318_000n, flag: null, fills: [assumedBuy] })
    // The assumed split of 12-09 then doubles the 12 shares bought at the price of their own day.
    expect(booksOf(p)).toMatchObject({ shares: 24, avg: 155_100n })
  })

  it('a provider\'s split dated on the day itself leaves its close as stored', async () => {
    const s = await assumedSetup()
    await s.sent(A_DAY, DAY_ORDERS)
    // The stored figures of the split day are already in the new shares, as the orders sent that morning are.
    await s.close(A_DAY, 310_200n, 318_000n)
    await s.f.repos.priceSplitRepo.record({ ticker: A_TICKER, effectiveOn: A_DAY, numerator: 2, denominator: 1 }, [])
    const p = await s.partsAt(A_NEXT)
    expect(assumedOf(p).days[0]).toMatchObject({ date: A_DAY, close: 310_200n, high: 318_000n, flag: null, fills: [assumedBuy] })
    // The split of that morning comes before the day's fill: nothing was held, and the 12 shares are not doubled.
    expect(booksOf(p)).toMatchObject({ shares: 12, avg: 310_200n })
  })

  it('an owner\'s split dated after the day leaves its close as stored', async () => {
    const s = await assumedSetup()
    await s.sent(A_DAY, DAY_ORDERS)
    // No stored price changes for a split entered by hand: the figures of 12-07 are as traded.
    await s.close(A_DAY, 310_200n, 318_000n)
    expect(await s.f.repos.priceSplitRepo.recordOwner({ ticker: A_TICKER, effectiveOn: SPLIT_DAY, numerator: 2, denominator: 1 })).toEqual({ recorded: true, correctionId: null })
    const p = await s.partsAt(READ_ON)
    expect(assumedOf(p).days[0]).toMatchObject({ date: A_DAY, close: 310_200n, high: 318_000n, flag: null, fills: [assumedBuy] })
    expect(booksOf(p)).toMatchObject({ shares: 24, avg: 155_100n })
  })

  it('a provider\'s later split the run denies is still multiplied back', async () => {
    const s = await assumedSetup()
    await s.sent(A_DAY, DAY_ORDERS)
    await s.close(A_DAY, 155_100n, 159_000n)
    await s.f.repos.priceSplitRepo.record({ ticker: A_TICKER, effectiveOn: SPLIT_DAY, numerator: 2, denominator: 1 }, [])
    await s.f.repos.ibCorrectionRepo.insert({
      runId: s.runId, kind: 'none', effectiveOn: SPLIT_DAY, ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: null, note: null,
    })
    const p = await s.partsAt(READ_ON)
    // The stored figures are halved whatever the run says; for this run the split did not happen, so they are read doubled, as the replay reads them.
    expect(assumedOf(p).days[0]).toMatchObject({ date: A_DAY, close: 310_200n, high: 318_000n, flag: null, fills: [assumedBuy] })
    expect(booksOf(p)).toMatchObject({ shares: 12, avg: 310_200n })
  })

  it('a stored high below the close is no high: the limit sell is judged on the close', async () => {
    // The close is above the take-profit price of $36.20; the stored high of $36.00 is below both.
    const dayWith = async (high: bigint | null) => {
      const s = await assumedSetup()
      await s.fill('buy', 100, 315_000n, '2026-12-01')
      await s.sent(A_DAY, DAY_ORDERS)
      await s.close(A_DAY, 365_000n, high)
      return assumedOf(await s.partsAt(A_NEXT)).days[0]!
    }
    const day = await dayWith(360_000n)
    expect(day).toMatchObject({ close: 365_000n, high: null, flag: null })
    expect(day.rows[3]).toEqual({ order: DAY_ORDERS[3]!, outcome: 'filled', fillPrice: 362_000n, feeCents: feeCents(362_000n, 75, A_COST_PPM), place: 'before-close', seen: null, highReached: false })
    // As with no high stored at all; a high at or above the close is kept, and then it is the high that says the price was reached.
    expect(await dayWith(null)).toEqual(day)
    const kept = day.rows.map((r) => (r.order.kind === 'take-profit' ? { ...r, seen: { by: 'day-high' } } : r))
    expect(await dayWith(365_000n)).toMatchObject({ high: 365_000n, rows: kept })
  })
})
