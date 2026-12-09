import { describe, expect, it } from 'bun:test'
import { ibBookIssue, ibBooks } from '@st/strategies/infinite-buying'
import { ASSUMED_FILL_ID_BASE, type IbAssumedFlag } from '../src/domain/ib/assumed'
import { bookedSliceOf } from '../src/domain/ib/load'
import { loadIbDetail } from '../src/domain/ib/runs'
import { sliceOf } from '../src/domain/ib/slice'
import { A_DAY, A_NEXT, assumedOf, assumedSetup, latestCycle, order } from './ib-assumed-fixture'
import { nyNow } from './ny-now-fixture'

type Setup = Awaited<ReturnType<typeof assumedSetup>>

const BUY = order('buy', 'loc', 'main', 314_000n, 12)
const sell = (shares: number) => [order('sell', 'moc', 'quarter', null, shares)]
const cash = (s: Setup, effectiveOn: string, amountCents: number) => s.f.repos.ibCorrectionRepo.insert({
  runId: s.runId, kind: 'cash', effectiveOn, amountCents, ratioNum: null, ratioDen: null, shares: null, avgPrice: null, note: null,
})

describe('an assumed day gives way to what is booked', () => {
  it('what is booked for a later day is a fact: an assumed day that contradicts it is a misfit', async () => {
    // A sell of 15 of the 20 shares held is assumed for 12-07; a sell of 10 is booked for 12-08, which the booked fills alone carry.
    const sold = await assumedSetup()
    await sold.fill('buy', 20, 315_000n, '2026-12-01')
    await sold.sent(A_DAY, sell(15))
    await sold.close(A_DAY, 310_200n)
    await sold.fill('sell', 10, 311_000n, A_NEXT)
    const soldRows = [{ order: sell(15)[0]!, outcome: 'filled' as const, fillPrice: 310_200n, feeCents: 33, place: 'close' as const, seen: null, highReached: false }]
    expect(assumedOf(await sold.partsAt('2026-12-09')).days).toEqual([{
      date: A_DAY, close: 310_200n, high: null, flag: 'misfit', open: true, fills: [], rows: soldRows, book: soldRows,
    }])
    // A buy is assumed for 12-07; all the cash but $100 is taken out on 12-08.
    const paid = await assumedSetup()
    await paid.sent(A_DAY, [BUY])
    await paid.close(A_DAY, 310_200n)
    await cash(paid, A_NEXT, -990_000)
    const paidRows = [{ order: BUY, outcome: 'filled' as const, fillPrice: 310_200n, feeCents: 26, place: 'close' as const, seen: null, highReached: false }]
    expect(assumedOf(await paid.partsAt('2026-12-09')).days).toEqual([{
      date: A_DAY, close: 310_200n, high: null, flag: 'misfit', open: true, fills: [], rows: paidRows, book: paidRows,
    }])
  })

  it('a close stored late does not put an assumed sell before a booked later sell', async () => {
    const s = await assumedSetup()
    await s.fill('buy', 20, 315_000n, '2026-12-01')
    await s.sent(A_DAY, sell(15))
    await s.fill('sell', 10, 311_000n, A_NEXT)
    expect(assumedOf(await s.partsAt('2026-12-09')).days).toMatchObject([{ date: A_DAY, flag: 'no-close', fills: [] }])
    await s.close(A_DAY, 310_200n)
    const p = await s.partsAt('2026-12-09')
    expect(assumedOf(p).days).toMatchObject([{ date: A_DAY, flag: 'misfit', fills: [], rows: [{ outcome: 'filled' }] }])
    const slice = sliceOf(p, latestCycle(p))
    expect(ibBookIssue(slice.cycle, slice.fills, slice.corrections)).toBeNull()
    // The run page shows the 10 shares the booked fills leave, not 20 - 15 - 10.
    const run = (await s.f.repos.ibRunRepo.get(s.runId))!
    const detail = await loadIbDetail(run, { repos: s.f.repos, now: nyNow('2026-12-09', '05:00') })
    expect(detail.books.shares).toBe(10)
    expect(detail.plan.shares).toBe(10)
  })

  it('the cause is flagged, not a later day', async () => {
    const s = await assumedSetup()
    await s.fill('buy', 20, 315_000n, '2026-12-01')
    // 12-04 would sell 15; the sell of 10 booked for 12-07 leaves no room for it. 12-08 sells 5 of the 10 that are left.
    await s.sent('2026-12-04', sell(15))
    await s.close('2026-12-04', 312_000n)
    await s.fill('sell', 10, 311_000n, A_DAY)
    await s.sent(A_NEXT, sell(5))
    await s.close(A_NEXT, 310_200n)
    const p = await s.partsAt('2026-12-09')
    expect(assumedOf(p).days.map((d) => [d.date, d.flag, d.fills.map((f) => [f.id, f.side, f.shares])])).toEqual([
      ['2026-12-04', 'misfit', []], [A_NEXT, null, [[ASSUMED_FILL_ID_BASE, 'sell', 5]]],
    ])
    const slice = sliceOf(p, latestCycle(p))
    expect(ibBooks(slice.cycle, slice.fills, slice.corrections).shares).toBe(5)
  })

  it('whenever the booked entries pass the books check, the books every reader gets pass it too', async () => {
    // Each story: assumed days on 12-04 and 12-07, and something booked around them that the booked entries alone carry.
    const stories: [string, (s: Setup) => Promise<unknown>, (IbAssumedFlag | null)[]][] = [
      ['a later booked sell leaves room for the first assumed sell only', async (s) => {
        await s.sent('2026-12-04', sell(8))
        await s.sent(A_DAY, sell(8))
        await s.fill('sell', 10, 311_000n, A_NEXT)
      }, [null, 'misfit']],
      ['a later booked sell leaves room for neither', async (s) => {
        await s.sent('2026-12-04', sell(15))
        await s.sent(A_DAY, sell(12))
        await s.fill('sell', 10, 311_000n, A_NEXT)
      }, ['misfit', 'misfit']],
      ['the first does not fit and the second does', async (s) => {
        await s.sent('2026-12-04', sell(15))
        await s.sent(A_DAY, sell(10))
        await s.fill('sell', 10, 311_000n, A_NEXT)
      }, ['misfit', null]],
      ['cash taken out later pays for the first assumed buy only', async (s) => {
        await s.sent('2026-12-04', [BUY])
        await s.sent(A_DAY, [BUY])
        await cash(s, A_NEXT, -890_000)
      }, [null, 'misfit']],
      ['cash taken out between the two days leaves neither buy paid', async (s) => {
        await s.sent('2026-12-04', [BUY])
        await cash(s, '2026-12-05', -930_000)
        await s.sent(A_DAY, [BUY])
      }, ['misfit', 'misfit']],
      ['nothing booked contradicts either day', async (s) => {
        await s.sent('2026-12-04', sell(5))
        await s.sent(A_DAY, [BUY])
      }, [null, null]],
    ]
    for (const [what, book, flags] of stories) {
      const s = await assumedSetup()
      await s.fill('buy', 20, 315_000n, '2026-12-01')
      await s.close('2026-12-04', 312_000n)
      await s.close(A_DAY, 310_200n)
      await book(s)
      const p = await s.partsAt('2026-12-09')
      const booked = bookedSliceOf(p, latestCycle(p))
      const shown = sliceOf(p, latestCycle(p))
      expect([what, ibBookIssue(booked.cycle, booked.fills, booked.corrections)]).toEqual([what, null])
      expect([what, assumedOf(p).days.map((d) => d.flag)]).toEqual([what, flags])
      expect([what, ibBookIssue(shown.cycle, shown.fills, shown.corrections)]).toEqual([what, null])
    }
  })
})
