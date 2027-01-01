import { describe, expect, it } from 'bun:test'
import { feeCents } from '@st/core/money'
import { ibBooks, ibReplay, type IbFill } from '@st/strategies/infinite-buying'
import { ASSUMED_FILL_ID_BASE, assumption, isSettled, type IbAssumedDayRow } from '../src/domain/ib/assumed'
import { bookedSliceOf } from '../src/domain/ib/load'
import { checkLog } from '../src/domain/ib/log-check'
import { loadIbDetail } from '../src/domain/ib/runs'
import { sliceOf } from '../src/domain/ib/slice'
import { A_COST_PPM, A_DAY, A_NEXT, DAY_ORDERS, assumedOf, assumedSetup, latestCycle, order } from './ib-assumed-fixture'
import { storedDayOfOrders } from './ib-fakes'
import { nyNow } from './ny-now-fixture'
import { priceAtLastClose } from './ib-day-fixture'

// 12 shares at $31.02 with a fee of 0.07%: 26 cents.
const BUY_FEE = 26
const assumedBuy: IbFill = { id: ASSUMED_FILL_ID_BASE, side: 'buy', shares: 12, price: 310_200n, feeCents: BUY_FEE, filledOn: A_DAY, place: 'close' }

/** The day of the brief: sent on 12-07, closed at $31.02 with a high of $31.80. */
async function daySetup() {
  const s = await assumedSetup()
  await s.sent(A_DAY, DAY_ORDERS)
  await s.close(A_DAY, 310_200n, 318_000n)
  return s
}

describe('assumption', () => {
  it('assumes the day from its sent orders and close', async () => {
    const s = await daySetup()
    const a = assumedOf(await s.partsAt(A_NEXT))
    expect(feeCents(310_200n, 12, A_COST_PPM)).toBe(BUY_FEE)
    const rows: IbAssumedDayRow[] = [
      { order: DAY_ORDERS[0]!, outcome: 'filled', fillPrice: 310_200n, feeCents: BUY_FEE, place: 'close', seen: null, highReached: false },
      { order: DAY_ORDERS[1]!, outcome: 'not-filled', fillPrice: null, feeCents: null, place: null, seen: null, highReached: false },
      { order: DAY_ORDERS[2]!, outcome: 'not-filled', fillPrice: null, feeCents: null, place: null, seen: null, highReached: false },
      { order: DAY_ORDERS[3]!, outcome: 'uncertain', fillPrice: null, feeCents: null, place: null, seen: null, highReached: false },
    ]
    expect(a).toEqual({
      notCountedYet: null, early: [], closePending: null, takeProfitBookedOn: false,
      days: [{ date: A_DAY, close: 310_200n, high: 318_000n, flag: null, open: true, rows, fills: [assumedBuy], book: rows }],
    })
  })

  it('sliceOf carries the assumed fill and bookedSliceOf does not', async () => {
    const s = await daySetup()
    const booked = await s.fill('buy', 100, 315_000n, '2026-12-01')
    const p = await s.partsAt(A_NEXT)
    const bookedFill: IbFill = { id: booked, side: 'buy', shares: 100, price: 315_000n, feeCents: 0, filledOn: '2026-12-01', place: 'close' }
    expect(bookedSliceOf(p, latestCycle(p)).fills).toEqual([bookedFill])
    expect(sliceOf(p, latestCycle(p)).fills).toEqual([bookedFill, assumedBuy])
    // Everything else of the slice is the booked slice's.
    expect({ ...sliceOf(p, latestCycle(p)), fills: [] }).toEqual({ ...bookedSliceOf(p, latestCycle(p)), fills: [] })
  })

  it('the books on the next morning count it; the books on its own morning do not', async () => {
    const s = await daySetup()
    const next = await s.partsAt(A_NEXT)
    const slice = sliceOf(next, latestCycle(next))
    expect(ibReplay({ ...slice, target: A_NEXT }).books).toMatchObject({ shares: 12, avg: 310_200n, cashCents: 1_000_000 - 37_224 - BUY_FEE, feesCents: BUY_FEE })
    expect(ibReplay({ ...slice, target: A_DAY }).books).toMatchObject({ shares: 0, cashCents: 1_000_000 })
    // A reader whose order day is still the day itself has no assumed fill at all.
    const own = await s.partsAt(A_DAY)
    expect(sliceOf(own, latestCycle(own)).fills).toEqual([])
  })

  it('the run detail and the log check read the books with the assumed fill', async () => {
    const s = await daySetup()
    priceAtLastClose(s.f)
    const run = (await s.f.repos.ibRunRepo.get(s.runId))!
    const detail = await loadIbDetail(run, { repos: s.f.repos, now: nyNow(A_NEXT, '05:00') })
    expect(detail.books).toMatchObject({ shares: 12, avg: 310_200n, cashCents: 1_000_000 - 37_224 - BUY_FEE })
    expect(detail.plan).toMatchObject({ date: A_NEXT, blocked: null, kind: 'first-half', shares: 12, avg: 310_200n, cashCents: 1_000_000 - 37_224 - BUY_FEE })
    expect(detail.plan.orders.length).toBeGreaterThan(0)
    // A row logged for 12-08, checked a day later: that morning is replayed with the fill assumed for 12-07.
    const logId = await s.sent(A_NEXT, [])
    const row = (await s.f.repos.ibDayLogRepo.get(s.runId, logId))!
    expect(checkLog(row, await s.partsAt('2026-12-09')).now).toMatchObject({ date: A_NEXT, shares: 12, avg: 310_200n })
  })

  it('a day with nothing assumed filled is not open', async () => {
    const s = await assumedSetup()
    await s.sent(A_DAY, DAY_ORDERS)
    await s.close(A_DAY, 320_000n, 330_000n)
    const a = assumedOf(await s.partsAt(A_NEXT))
    expect(a.days).toHaveLength(1)
    expect(a.days[0]).toMatchObject({ date: A_DAY, flag: null, open: false, fills: [] })
    expect(a.days[0]!.rows.map((r) => r.outcome)).toEqual(['not-filled', 'not-filled', 'not-filled', 'uncertain'])
  })

  it('a mark settles the day', async () => {
    const s = await daySetup()
    expect(isSettled(await s.partsAt(A_NEXT), A_DAY)).toBe(false)
    await s.mark(A_DAY)
    const p = await s.partsAt(A_NEXT)
    expect(isSettled(p, A_DAY)).toBe(true)
    expect(assumedOf(p)).toEqual({ days: [], notCountedYet: null, early: [], closePending: null, takeProfitBookedOn: false })
    expect(sliceOf(p, latestCycle(p)).fills).toEqual([])
  })

  it('a booked fill that is not a take-profit fill settles the day', async () => {
    for (const kind of ['main', null] as const) {
      const s = await daySetup()
      const id = await s.fill('buy', 5, 311_000n, A_DAY, kind)
      const p = await s.partsAt(A_NEXT)
      expect(isSettled(p, A_DAY)).toBe(true)
      expect(assumedOf(p).days).toEqual([])
      expect(sliceOf(p, latestCycle(p)).fills.map((f) => f.id)).toEqual([id])
    }
  })

  it('a booked take-profit fill leaves the day assumed and takes the take-profit order out', async () => {
    const s = await assumedSetup()
    await s.fill('buy', 100, 315_000n, '2026-12-01')
    await s.sent(A_DAY, DAY_ORDERS)
    // The high reached the take-profit price of $36.20.
    await s.close(A_DAY, 310_200n, 365_000n)
    const unbooked = assumedOf(await s.partsAt(A_NEXT)).days[0]!
    expect(unbooked.rows[3]).toMatchObject({ outcome: 'filled', fillPrice: 362_000n })
    expect(unbooked.fills.map((f) => [f.side, f.shares, f.price])).toEqual([['sell', 75, 362_000n], ['buy', 12, 310_200n]])

    await s.fill('sell', 75, 362_500n, A_DAY, 'take-profit')
    const p = await s.partsAt(A_NEXT)
    expect(isSettled(p, A_DAY)).toBe(false)
    const day = assumedOf(p).days[0]!
    expect(day.rows.map((r) => r.outcome)).toEqual(['filled', 'not-filled', 'not-filled', 'booked'])
    expect(day.rows[3]).toEqual({ order: DAY_ORDERS[3]!, outcome: 'booked', fillPrice: null, feeCents: null, place: null, seen: null, highReached: false })
    expect(day.fills).toEqual([assumedBuy])
    expect(day.open).toBe(true)
    const slice = sliceOf(p, latestCycle(p))
    expect(ibBooks(slice.cycle, slice.fills, slice.corrections).shares).toBe(100 - 75 + 12)
  })

  it('a day before assume_from is not assumed; a null assume_from assumes nothing', async () => {
    const s = await daySetup()
    await s.sent(A_NEXT, [order('buy', 'loc', 'main', 314_000n, 7)])
    await s.close(A_NEXT, 311_000n)
    s.f.ib.runs[0]!.assumeFrom = A_NEXT
    const p = await s.partsAt('2026-12-09')
    expect([isSettled(p, A_DAY), isSettled(p, A_NEXT)]).toEqual([true, false])
    expect(assumedOf(p).days.map((d) => d.date)).toEqual([A_NEXT])
    s.f.ib.runs[0]!.assumeFrom = null
    const none = await s.partsAt('2026-12-09')
    expect([isSettled(none, A_DAY), isSettled(none, A_NEXT)]).toEqual([true, true])
    expect(assumedOf(none)).toEqual({ days: [], notCountedYet: null, early: [], closePending: null, takeProfitBookedOn: false })
  })

  it('today is not assumed before the order day moves on', async () => {
    const s = await daySetup()
    expect(assumedOf(await s.partsAt(A_DAY))).toEqual({ days: [], notCountedYet: null, early: [], closePending: null, takeProfitBookedOn: false })
  })

  it('the newest finished day without a close is not counted yet', async () => {
    const s = await assumedSetup()
    await s.sent('2026-12-04', [order('buy', 'loc', 'main', 314_000n, 3)])
    await s.close('2026-12-04', 312_000n)
    await s.sent(A_DAY, DAY_ORDERS)
    const a = assumedOf(await s.partsAt(A_NEXT))
    expect(a.notCountedYet).toBe(A_DAY)
    expect(a.days.map((d) => [d.date, d.flag])).toEqual([['2026-12-04', null]])
    // Also a day that cannot be read: nothing is said about it before its close is in.
    const t = await assumedSetup()
    await t.sent('2026-12-04', [order('buy', 'loc', 'main', 314_000n, 3)])
    await t.close('2026-12-04', 312_000n)
    await t.sent(A_DAY, 'not json')
    expect(assumedOf(await t.partsAt(A_NEXT))).toMatchObject({ notCountedYet: A_DAY, days: [{ date: '2026-12-04' }] })
  })

  it('a day of an earlier cycle is never assumed', async () => {
    const s = await assumedSetup()
    await s.sent('2026-12-04', [order('buy', 'loc', 'main', 314_000n, 3)])
    await s.close('2026-12-04', 312_000n)
    await s.sent(A_DAY, DAY_ORDERS, { cycleSeq: 2 })
    await s.close(A_DAY, 310_200n, 318_000n)
    expect(assumedOf(await s.partsAt(A_NEXT)).days.map((d) => d.date)).toEqual(['2026-12-04', A_DAY])
    const first = (await s.f.repos.ibCycleRepo.latest(s.runId))!
    await s.f.repos.ibCycleRepo.open({ ...first, seq: 2, startDate: A_DAY })
    const p = await s.partsAt(A_NEXT)
    expect(assumedOf(p).days.map((d) => d.date)).toEqual([A_DAY])
    // Nothing is assumed for the cycle that is not the latest, and a sent row from before the latest cycle's start is not read.
    expect(assumption(p, p.cycles[0]!)).toEqual({ days: [], notCountedYet: null, early: [], closePending: null, takeProfitBookedOn: false })
    expect(sliceOf(p, p.cycles[0]!)).toEqual(bookedSliceOf(p, p.cycles[0]!))
    const earlier = storedDayOfOrders('2026-12-04', [order('buy', 'loc', 'main', 314_000n, 3)], 2)
    expect(assumedOf({ ...p, plans: [earlier, ...p.plans] }).days.map((d) => d.date)).toEqual([A_DAY])
  })

  it('a stored day is final: a later sent row does not replace its orders', async () => {
    const s = await daySetup()
    const before = assumedOf(await s.partsAt(A_NEXT)).days[0]!
    await s.sent(A_DAY, [order('buy', 'loc', 'main', 314_000n, 5)])
    const day = assumedOf(await s.partsAt(A_NEXT)).days[0]!
    expect(day).toEqual(before)
    expect(day.fills.map((f) => f.shares)).not.toContain(5)
  })

  it('a paused or skipped day has nothing to assume', async () => {
    const s = await assumedSetup()
    const log = (tradeDate: string, kind: 'paused' | 'skipped' | 'provisional') => s.f.repos.ibDayLogRepo.insert({
      runId: s.runId, tradeDate, kind, engineVersion: 3, explainJson: '[]', stateJson: '{"cycleSeq":1}',
      ordersJson: JSON.stringify([{ side: 'buy', type: 'loc', kind: 'main', price: '314000', shares: 12, remarks: [] }]),
    })
    await log('2026-12-03', 'provisional')
    await log('2026-12-04', 'paused')
    await log(A_DAY, 'skipped')
    await s.close('2026-12-03', 310_000n)
    await s.close('2026-12-04', 310_100n)
    expect(assumedOf(await s.partsAt(A_NEXT))).toEqual({ days: [], notCountedYet: null, early: [], closePending: null, takeProfitBookedOn: false })
    // A morning with no orders is a day with nothing assumed filled.
    await s.sent('2026-12-04', [])
    expect(assumedOf(await s.partsAt(A_NEXT))).toEqual({
      days: [{ date: '2026-12-04', close: 310_100n, high: null, flag: null, rows: [], fills: [], open: false, book: [] }], notCountedYet: null, early: [],
      closePending: null, takeProfitBookedOn: false,
    })
  })

  it('within a day a filled limit order\'s fill comes before the close fills; the rows stay in sent order', async () => {
    // 100 shares held at $31.50. The high reaches the take-profit price of $36.20 during the day; the close of $31.02 fills the buy.
    const held = async () => {
      const s = await assumedSetup()
      await s.fill('buy', 100, 315_000n, '2026-12-01')
      await s.sent(A_DAY, DAY_ORDERS)
      await s.close(A_DAY, 310_200n, 365_000n)
      return s
    }
    const tpFee = feeCents(362_000n, 75, A_COST_PPM)
    const all = await held()
    const p = await all.partsAt(A_NEXT)
    const day = assumedOf(p).days[0]!
    expect(day.rows.map((r) => [r.order, r.outcome])).toEqual([
      [DAY_ORDERS[0]!, 'filled'], [DAY_ORDERS[1]!, 'not-filled'], [DAY_ORDERS[2]!, 'not-filled'], [DAY_ORDERS[3]!, 'filled'],
    ])
    expect(day.fills).toEqual([
      { id: ASSUMED_FILL_ID_BASE, side: 'sell', shares: 75, price: 362_000n, feeCents: tpFee, filledOn: A_DAY, place: 'before-close' },
      { ...assumedBuy, id: ASSUMED_FILL_ID_BASE + 1 },
    ])
    const slice = sliceOf(p, latestCycle(p))
    const assumedBooks = ibBooks(slice.cycle, slice.fills, slice.corrections)
    // The 25 shares left at $31.50 and the 12 bought at $31.02.
    expect(assumedBooks).toMatchObject({ shares: 37, avg: 313_443n })
    // The same day with the take-profit sell booked at the assumed price and fee, the buy still assumed: the same books.
    const booked = await held()
    await booked.fill('sell', 75, 362_000n, A_DAY, 'take-profit', tpFee)
    const q = await booked.partsAt(A_NEXT)
    expect(assumedOf(q).days[0]!.fills).toEqual([assumedBuy])
    const mixed = sliceOf(q, latestCycle(q))
    expect(ibBooks(mixed.cycle, mixed.fills, mixed.corrections)).toEqual(assumedBooks)
  })

  it('a day with only close fills keeps the orders\' order, and so does each group of a mixed day; the rows read close orders, then limit orders', async () => {
    const s = await assumedSetup()
    await s.fill('buy', 100, 315_000n, '2026-12-01')
    const closeOnly = [order('buy', 'loc', 'main', 314_000n, 12), order('sell', 'moc', 'reverse-sell', null, 10), order('sell', 'loc', 'quarter', 300_000n, 25)]
    await s.sent('2026-12-04', closeOnly)
    await s.close('2026-12-04', 310_200n, 318_000n)
    // Two limit sells among the close orders: the limit fills first, each group in the order given.
    const mixed = [
      order('buy', 'loc', 'main', 314_000n, 5), order('sell', 'limit', 'take-profit', 316_000n, 20), order('sell', 'moc', 'reverse-sell', null, 7),
      order('sell', 'limit', 'take-profit', 315_000n, 30),
    ]
    await s.sent(A_DAY, mixed)
    await s.close(A_DAY, 310_200n, 318_000n)
    const days = assumedOf(await s.partsAt(A_NEXT)).days
    expect(days.map((d) => d.flag)).toEqual([null, null])
    expect(days[0]!.fills.map((f) => [f.id - ASSUMED_FILL_ID_BASE, f.side, f.shares, f.price])).toEqual([
      [0, 'buy', 12, 310_200n], [1, 'sell', 10, 310_200n], [2, 'sell', 25, 310_200n],
    ])
    expect(days[1]!.fills.map((f) => [f.id - ASSUMED_FILL_ID_BASE, f.side, f.shares, f.price])).toEqual([
      [3, 'sell', 20, 316_000n], [4, 'sell', 30, 315_000n], [5, 'buy', 5, 310_200n], [6, 'sell', 7, 310_200n],
    ])
    expect(days[1]!.rows.map((r) => r.order)).toEqual([mixed[0]!, mixed[2]!, mixed[1]!, mixed[3]!])
  })

  it('assumed fill ids sort after a booked fill of the same day', async () => {
    const s = await assumedSetup()
    await s.fill('buy', 100, 315_000n, '2026-12-01')
    await s.sent(A_DAY, DAY_ORDERS)
    await s.close(A_DAY, 310_200n, 318_000n)
    await s.sent(A_NEXT, [order('sell', 'moc', 'quarter', null, 25)])
    await s.close(A_NEXT, 312_000n)
    const booked = await s.fill('sell', 75, 362_500n, A_DAY, 'take-profit')
    const p = await s.partsAt('2026-12-09')
    const days = assumedOf(p).days
    // The ids count up over the whole assumption.
    expect(days.map((d) => d.fills.map((f) => f.id))).toEqual([[ASSUMED_FILL_ID_BASE], [ASSUMED_FILL_ID_BASE + 1]])
    expect(booked).toBeLessThan(ASSUMED_FILL_ID_BASE)
    const sameDay = sliceOf(p, latestCycle(p)).fills.filter((f) => f.filledOn === A_DAY).sort((a, b) => a.id - b.id)
    expect(sameDay.map((f) => [f.id, f.side])).toEqual([[booked, 'sell'], [ASSUMED_FILL_ID_BASE, 'buy']])
  })
})
