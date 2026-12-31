import { describe, expect, it } from 'bun:test'
import type { IbOrder } from '@st/strategies/infinite-buying'
import { assumedDayViews, assumedExplain, warnDays, type IbAssumedRowView } from '../src/domain/ib/assumed-views'
import { A_DAY, A_NEXT, DAY_ORDERS, assumedOf, assumedSetup, latestCycle, order } from './ib-assumed-fixture'

const THU = '2026-12-03'
const FRI = '2026-12-04'
const WED = '2026-12-09'
const BUY = order('buy', 'loc', 'main', 314_000n, 12)
// 12 shares at $31.02 with a fee of 0.07%.
const BUY_FEE = 26

const row = (o: IbOrder, outcome: IbAssumedRowView['outcome'], fillPrice: bigint | null = null, feeCents: number | null = null): IbAssumedRowView =>
  ({ side: o.side, type: o.type, kind: o.kind, price: o.price, shares: o.shares, remarks: o.remarks, outcome, fillPrice, feeCents, place: outcome === 'filled' ? (o.type === 'limit' ? 'before-close' : 'close') : null, seen: null, highReached: false })

/** The explanation of the days a reader of `orderDay` is shown. */
async function explained(s: Awaited<ReturnType<typeof assumedSetup>>, orderDay = A_NEXT) {
  return assumedExplain(assumedDayViews(assumedOf(await s.partsAt(orderDay)), orderDay))
}

describe('assumedDayViews', () => {
  it('lists the open days and yesterday, oldest first, and leaves out an older day with nothing assumed filled', async () => {
    const s = await assumedSetup()
    // Thursday fills its buy; Friday and Monday close above every buy and below every sell.
    await s.sent(THU, [BUY])
    await s.close(THU, 310_200n)
    await s.sent(FRI, DAY_ORDERS)
    await s.close(FRI, 320_000n, 330_000n)
    await s.sent(A_DAY, [BUY])
    await s.close(A_DAY, 320_000n)
    const a = assumedOf(await s.partsAt(A_NEXT))
    expect(a.days.map((d) => [d.date, d.open])).toEqual([[THU, true], [FRI, false], [A_DAY, false]])
    expect(assumedDayViews(a, A_NEXT)).toEqual([
      { date: THU, close: 310_200n, high: null, flag: null, open: true, rows: [row(BUY, 'filled', 310_200n, BUY_FEE)], book: [row(BUY, 'filled', 310_200n, BUY_FEE)] },
      { date: A_DAY, close: 320_000n, high: null, flag: null, open: false, rows: [row(BUY, 'not-filled')], book: [row(BUY, 'not-filled')] },
    ])
    // Read for an order day whose yesterday is not an assumed day, only the open day is left.
    expect(assumedDayViews(a, WED).map((d) => d.date)).toEqual([THU])
    // A yesterday that is open is listed once.
    await s.close(A_DAY, 310_000n)
    const open = assumedDayViews(assumedOf(await s.partsAt(A_NEXT)), A_NEXT)
    expect(open.map((d) => [d.date, d.open])).toEqual([[THU, true], [A_DAY, true]])
  })

  it('a row is the order next to its outcome, in the order sent', async () => {
    const s = await assumedSetup()
    await s.fill('buy', 100, 315_000n, '2026-12-01')
    await s.sent(A_DAY, DAY_ORDERS)
    await s.close(A_DAY, 310_200n, 318_000n)
    const a = assumedOf(await s.partsAt(A_NEXT))
    const [day] = assumedDayViews(a, A_NEXT)
    const rows = [
      row(DAY_ORDERS[0]!, 'filled', 310_200n, BUY_FEE), row(DAY_ORDERS[1]!, 'not-filled'), row(DAY_ORDERS[2]!, 'not-filled'),
      row(DAY_ORDERS[3]!, 'uncertain'),
    ]
    expect(day).toEqual({ date: A_DAY, close: 310_200n, high: 318_000n, flag: null, open: true, rows, book: rows })
    // The view shares no array with the assumption it was built from.
    const source = a.days[0]!.rows[0]!.order.remarks
    expect(day!.rows[0]!.remarks).toEqual(source)
    expect(day!.rows[0]!.remarks).not.toBe(source)
  })

  it('a flagged day is listed with its flag; a misfit day keeps its rows', async () => {
    const s = await assumedSetup()
    await s.sent(THU, 'not json')
    await s.close(THU, 312_000n)
    await s.sent(FRI, [BUY])
    // 20 shares are held and Monday's close sells 25.
    await s.fill('buy', 20, 315_000n, '2026-12-01')
    const sell = order('sell', 'moc', 'quarter', null, 25)
    await s.sent(A_DAY, [sell])
    await s.close(A_DAY, 310_200n)
    expect(assumedDayViews(assumedOf(await s.partsAt(A_NEXT)), A_NEXT)).toEqual([
      { date: THU, close: 312_000n, high: null, flag: 'bad-log', open: true, rows: [], book: [] },
      { date: FRI, close: null, high: null, flag: 'no-close', open: true, rows: [], book: [row(BUY, 'uncertain')] },
      { date: A_DAY, close: 310_200n, high: null, flag: 'misfit', open: true, rows: [row(sell, 'filled', 310_200n, 54)], book: [row(sell, 'filled', 310_200n, 54)] },
    ])
  })

  it('nothing is listed for a run that assumes nothing', async () => {
    const s = await assumedSetup()
    await s.sent(A_DAY, [BUY])
    await s.close(A_DAY, 310_200n)
    s.f.ib.runs[0]!.assumeFrom = null
    expect(assumedDayViews(assumedOf(await s.partsAt(A_NEXT)), A_NEXT)).toEqual([])
    expect(await explained(s)).toEqual([])
  })
})

describe('assumedExplain', () => {
  it('the explanation has one day step, one step per filled row and one per uncertain row, with the numbers', async () => {
    const s = await assumedSetup()
    await s.fill('buy', 100, 315_000n, '2026-12-01')
    await s.sent(A_DAY, DAY_ORDERS)
    await s.close(A_DAY, 310_200n, 318_000n)
    expect(await explained(s)).toEqual([
      { code: 'assumed-day', params: { date: A_DAY, close: '31.02', high: '31.80', filled: 1, notFilled: 2, uncertain: 1, notPlaced: 0, flag: '' } },
      { code: 'assumed-fill', params: { date: A_DAY, side: 'buy', type: 'loc', kind: 'main', shares: 12, price: '31.40', fillPrice: '31.02', place: 'close', seen: '', at: '', session: '' } },
      { code: 'assumed-uncertain', params: { date: A_DAY, kind: 'take-profit', shares: 75, price: '36.20', high: '31.80' } },
    ])
  })

  it('a market order has no price, a day without a stored high has no high, and an order outside the range was not placed', async () => {
    const s = await assumedSetup()
    await s.fill('buy', 100, 315_000n, '2026-12-01')
    const orders = [
      order('buy', 'loc', 'ladder', 200_000n, 3, ['below-range']), order('sell', 'limit', 'take-profit', 362_000n, 75),
      order('sell', 'moc', 'reverse-sell', null, 10),
    ]
    await s.sent(A_DAY, orders)
    await s.close(A_DAY, 310_200n)
    // The steps follow the rows of the stored day: the close orders (the filled market sell) before the limit one (the uncertain sell).
    expect(await explained(s)).toEqual([
      { code: 'assumed-day', params: { date: A_DAY, close: '31.02', high: '', filled: 1, notFilled: 0, uncertain: 1, notPlaced: 1, flag: '' } },
      { code: 'assumed-fill', params: { date: A_DAY, side: 'sell', type: 'moc', kind: 'reverse-sell', shares: 10, price: '', fillPrice: '31.02', place: 'close', seen: '', at: '', session: '' } },
      { code: 'assumed-uncertain', params: { date: A_DAY, kind: 'take-profit', shares: 75, price: '36.20', high: '' } },
    ])
  })

  it('a booked take-profit row counts in none of the numbers and has no step', async () => {
    const s = await assumedSetup()
    await s.fill('buy', 100, 315_000n, '2026-12-01')
    await s.sent(A_DAY, DAY_ORDERS)
    await s.close(A_DAY, 310_200n, 318_000n)
    await s.fill('sell', 75, 362_500n, A_DAY, 'take-profit')
    expect(await explained(s)).toEqual([
      { code: 'assumed-day', params: { date: A_DAY, close: '31.02', high: '31.80', filled: 1, notFilled: 2, uncertain: 0, notPlaced: 0, flag: '' } },
      { code: 'assumed-fill', params: { date: A_DAY, side: 'buy', type: 'loc', kind: 'main', shares: 12, price: '31.40', fillPrice: '31.02', place: 'close', seen: '', at: '', session: '' } },
    ])
  })

  it('a flagged day has its day step only, with the flag and no count; each day is explained in turn', async () => {
    const s = await assumedSetup()
    await s.fill('buy', 20, 315_000n, '2026-12-01')
    await s.sent(THU, [BUY])
    await s.close(THU, 310_200n)
    await s.sent(FRI, [BUY])
    // Monday's close sells more than the 32 shares held: the day does not fit, and its filled row is not explained.
    await s.sent(A_DAY, [order('sell', 'moc', 'quarter', null, 40)])
    await s.close(A_DAY, 311_000n, 319_000n)
    const none = { filled: 0, notFilled: 0, uncertain: 0, notPlaced: 0 }
    expect(await explained(s)).toEqual([
      { code: 'assumed-day', params: { date: THU, close: '31.02', high: '', filled: 1, notFilled: 0, uncertain: 0, notPlaced: 0, flag: '' } },
      { code: 'assumed-fill', params: { date: THU, side: 'buy', type: 'loc', kind: 'main', shares: 12, price: '31.40', fillPrice: '31.02', place: 'close', seen: '', at: '', session: '' } },
      { code: 'assumed-day', params: { date: FRI, close: '', high: '', ...none, flag: 'no-close' } },
      { code: 'assumed-day', params: { date: A_DAY, close: '31.10', high: '31.90', ...none, flag: 'misfit' } },
    ])
  })
})

describe('warnDays', () => {
  const read = async (s: Awaited<ReturnType<typeof assumedSetup>>, orderDay: string, today: string) => {
    const p = await s.partsAt(orderDay)
    return warnDays(p, latestCycle(p), assumedOf(p), today)
  }

  it('warnDays lists today with a null count before its close is in', async () => {
    const s = await assumedSetup()
    await s.sent(THU, [BUY])
    await s.close(THU, 310_200n)
    await s.sent(FRI, DAY_ORDERS)
    await s.close(FRI, 320_000n, 330_000n)
    await s.sent(A_NEXT, [BUY])
    // Tuesday morning: today's orders are out and nothing can be said about them yet.
    expect(await read(s, A_NEXT, A_NEXT)).toEqual([
      { date: THU, assumedFills: 1 }, { date: FRI, assumedFills: 0 }, { date: A_NEXT, assumedFills: null },
    ])
    // After the session the order day is Wednesday; Tuesday waits for its close, then counts its fill.
    expect((await read(s, WED, A_NEXT)).at(-1)).toEqual({ date: A_NEXT, assumedFills: null })
    await s.close(A_NEXT, 310_200n)
    expect((await read(s, WED, A_NEXT)).at(-1)).toEqual({ date: A_NEXT, assumedFills: 1 })
  })

  it('a flagged day counts no fill; a settled day and a day with nothing sent are left out', async () => {
    const s = await assumedSetup()
    await s.fill('buy', 20, 315_000n, '2026-12-01')
    await s.sent('2026-12-02', 'not json')
    await s.close('2026-12-02', 312_000n)
    await s.sent(THU, [BUY])
    await s.close(THU, 310_200n)
    await s.mark(THU)
    await s.close(FRI, 311_000n)
    // Monday is settled by a booked fill, Tuesday is a misfit, and a take-profit fill leaves Wednesday unsettled.
    await s.sent(A_DAY, [BUY])
    await s.close(A_DAY, 310_200n)
    await s.fill('buy', 5, 310_000n, A_DAY, 'main')
    await s.sent(A_NEXT, [order('sell', 'moc', 'quarter', null, 40)])
    await s.close(A_NEXT, 310_200n)
    await s.sent(WED, [BUY])
    await s.fill('sell', 5, 362_000n, WED, 'take-profit')
    expect(await read(s, WED, WED)).toEqual([
      { date: '2026-12-02', assumedFills: 0 }, { date: A_NEXT, assumedFills: 0 }, { date: WED, assumedFills: null },
    ])
  })

  it('a run that assumes nothing, or only from a later day, has no such days before it', async () => {
    const s = await assumedSetup()
    await s.sent(A_DAY, [BUY])
    await s.close(A_DAY, 310_200n)
    await s.sent(A_NEXT, [BUY])
    s.f.ib.runs[0]!.assumeFrom = A_NEXT
    expect(await read(s, A_NEXT, A_NEXT)).toEqual([{ date: A_NEXT, assumedFills: null }])
    s.f.ib.runs[0]!.assumeFrom = null
    expect(await read(s, A_NEXT, A_NEXT)).toEqual([])
  })

  it('an earlier cycle has none', async () => {
    const s = await assumedSetup()
    const first = (await s.f.repos.ibCycleRepo.latest(s.runId))!
    await s.f.repos.ibCycleRepo.open({ ...first, seq: 2, startDate: A_DAY })
    await s.sent(A_DAY, [BUY], { cycleSeq: 2 })
    await s.close(A_DAY, 310_200n)
    const p = await s.partsAt(A_NEXT)
    expect(warnDays(p, p.cycles[0]!, assumedOf(p), A_NEXT)).toEqual([])
    expect(warnDays(p, p.cycles[1]!, assumedOf(p), A_NEXT)).toEqual([{ date: A_DAY, assumedFills: 1 }])
  })
})
