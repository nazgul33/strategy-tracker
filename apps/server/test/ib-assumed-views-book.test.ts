import { describe, expect, it } from 'bun:test'
import { feeCents } from '@st/core/money'
import { assumedDayViews, assumedForPlan } from '../src/domain/ib/assumed-views'
import { logRow } from '../src/domain/ib/day-log'
import { loadIbDetail } from '../src/domain/ib/runs'
import { A_COST_PPM, A_DAY, A_NEXT, A_START, A_TICKER, DAY_ORDERS, assumedOf, assumedSetup, order } from './ib-assumed-fixture'
import { candlesKit, nyAt } from './ib-candles-fixture'
import { nyNow } from './ny-now-fixture'

const FRI = '2026-12-04'
const WED = '2026-12-09'
const MOC_SELL = order('sell', 'moc', 'reverse-sell', null, 10)
const TP = DAY_ORDERS[3]!
const TP_FEE = feeCents(362_000n, 75, A_COST_PPM)
const SEEN = { by: 'candle', startAt: nyAt(FRI, '10:00'), session: 'regular' } as const

describe('book: every order of a day with its outcome', () => {
  it('book equals rows for an unflagged and a misfit day', async () => {
    const s = await assumedSetup()
    await s.fill('buy', 100, 315_000n, A_START)
    await s.sent(A_DAY, DAY_ORDERS)
    await s.close(A_DAY, 310_200n, 318_000n)
    const day = assumedOf(await s.partsAt(A_NEXT)).days[0]!
    expect(day.rows).toHaveLength(4)
    expect(day.book).toEqual(day.rows)

    const m = await assumedSetup()
    await m.fill('buy', 20, 315_000n, A_START)
    await m.sent(A_DAY, [order('sell', 'moc', 'quarter', null, 25)])
    await m.close(A_DAY, 310_200n)
    const misfit = assumedOf(await m.partsAt(A_NEXT)).days[0]!
    expect(misfit.flag).toBe('misfit')
    expect(misfit.rows).toHaveLength(1)
    expect(misfit.book).toEqual(misfit.rows)
    // The view carries the same list in its own form.
    const [view] = assumedDayViews(assumedOf(await m.partsAt(A_NEXT)), A_NEXT)
    expect(view!.book).toEqual(view!.rows)
  })

  it('a no-close day\'s book is judged with a null close: MOC filled with no price, LOC uncertain, a candle-seen take-profit filled', async () => {
    const s = await assumedSetup()
    const k = candlesKit(s.f, s.runId, A_TICKER)
    await s.fill('buy', 100, 315_000n, A_START)
    const sent = [MOC_SELL, DAY_ORDERS[0]!, TP]
    await k.sentAt(FRI, '04:30', sent)
    k.candle(FRI, '10:00', 'regular', 363_000n)
    await s.sent(A_DAY, [DAY_ORDERS[0]!])
    await s.close(A_DAY, 320_000n)
    const day = assumedOf(await s.partsAt(A_NEXT)).days[0]!
    expect(day).toMatchObject({ date: FRI, close: null, high: null, flag: 'no-close', rows: [], fills: [], open: true })
    expect(day.book).toEqual([
      { order: MOC_SELL, outcome: 'filled', fillPrice: null, feeCents: null, place: 'close', seen: null, highReached: false },
      { order: DAY_ORDERS[0]!, outcome: 'uncertain', fillPrice: null, feeCents: null, place: null, seen: null, highReached: false },
      { order: TP, outcome: 'filled', fillPrice: 362_000n, feeCents: TP_FEE, place: 'before-close', seen: SEEN, highReached: false },
    ])
  })

  it('a bad-log day lists none', async () => {
    const s = await assumedSetup()
    await s.sent(A_DAY, 'not json')
    await s.close(A_DAY, 310_200n)
    const day = assumedOf(await s.partsAt(A_NEXT)).days[0]!
    expect(day).toMatchObject({ flag: 'bad-log', rows: [], book: [] })
  })
})

describe('closePendingDay: the day not counted yet', () => {
  async function pendingSetup() {
    const s = await assumedSetup()
    const k = candlesKit(s.f, s.runId, A_TICKER)
    await s.fill('buy', 100, 315_000n, A_START)
    await k.sentAt(FRI, '04:30', [MOC_SELL, DAY_ORDERS[0]!, TP])
    k.candle(FRI, '10:00', 'regular', 363_000n)
    return { s, k }
  }

  it('MOC likely, LOC uncertain, the take-profit from the candles, a booked take-profit booked', async () => {
    const { s } = await pendingSetup()
    const a = assumedOf(await s.partsAt(A_DAY))
    expect(a.notCountedYet).toBe(FRI)
    expect(a.closePending).toEqual({
      date: FRI, close: null, high: null, flag: null, rows: [], fills: [], open: false,
      book: [
        { order: MOC_SELL, outcome: 'filled', fillPrice: null, feeCents: null, place: 'close', seen: null, highReached: false },
        { order: DAY_ORDERS[0]!, outcome: 'uncertain', fillPrice: null, feeCents: null, place: null, seen: null, highReached: false },
        { order: TP, outcome: 'filled', fillPrice: 362_000n, feeCents: TP_FEE, place: 'before-close', seen: SEEN, highReached: false },
      ],
    })
    const view = assumedForPlan(a, A_DAY).closePendingDay
    expect(view).toMatchObject({ date: FRI, close: null, high: null, flag: null, open: false, rows: [] })
    expect(view!.book.map((r) => [r.kind, r.outcome, r.fillPrice, r.seen])).toEqual([
      ['reverse-sell', 'filled', null, null], ['main', 'uncertain', null, null],
      ['take-profit', 'filled', 362_000n, { by: 'candle', at: new Date(nyAt(FRI, '10:00') * 1000).toISOString(), session: 'regular' }],
    ])

    await s.fill('sell', 75, 362_500n, FRI, 'take-profit')
    const booked = assumedOf(await s.partsAt(A_DAY)).closePending!
    expect(booked.book.map((r) => [r.order.kind, r.outcome])).toEqual([['reverse-sell', 'filled'], ['main', 'uncertain'], ['take-profit', 'booked']])
    expect(booked.book[2]).toMatchObject({ fillPrice: null, feeCents: null, place: null, seen: null, highReached: false })
  })

  it('there is none when no day waits for its close', async () => {
    const s = await assumedSetup()
    await s.sent(FRI, DAY_ORDERS)
    await s.close(FRI, 310_200n)
    const a = assumedOf(await s.partsAt(A_DAY))
    expect(a).toMatchObject({ notCountedYet: null, closePending: null, takeProfitBookedOn: false })
    expect(assumedForPlan(a, A_DAY)).toMatchObject({ closePendingDay: null, takeProfitBooked: false })
  })
})

describe('takeProfitBooked', () => {
  it('is true with a take-profit fill dated the order day, else false', async () => {
    const s = await assumedSetup()
    await s.fill('buy', 100, 315_000n, A_START)
    await s.sent(A_DAY, DAY_ORDERS)
    await s.close(A_DAY, 310_200n, 318_000n)
    const flag = async () => assumedForPlan(assumedOf(await s.partsAt(A_NEXT)), A_NEXT).takeProfitBooked
    expect(await flag()).toBe(false)
    // A take-profit fill of another day, and another kind of fill of the order day, are not it.
    await s.fill('sell', 10, 362_000n, A_DAY, 'take-profit')
    await s.fill('buy', 1, 310_000n, A_NEXT, 'main')
    expect(await flag()).toBe(false)
    await s.fill('sell', 75, 362_000n, A_NEXT, 'take-profit')
    expect(assumedOf(await s.partsAt(A_NEXT)).takeProfitBookedOn).toBe(true)
    expect(await flag()).toBe(true)
  })
})

describe('the logged state', () => {
  it('neither book nor closePendingDay is in logRow\'s state; takeProfitBooked and highReached are', async () => {
    const s = await assumedSetup()
    await s.fill('buy', 100, 315_000n, A_START)
    await s.sent(A_DAY, DAY_ORDERS)
    await s.close(A_DAY, 310_200n, 318_000n)
    await s.sent(A_NEXT, [order('buy', 'loc', 'main', 314_000n, 12)])
    const run = (await s.f.repos.ibRunRepo.get(s.runId))!
    const { plan } = await loadIbDetail(run, { repos: s.f.repos, now: nyNow(WED, '05:00') })
    expect(plan.closePendingDay).toMatchObject({ date: A_NEXT, flag: null, rows: [] })
    expect(plan.assumedDays[0]!.book).toHaveLength(4)
    const state = JSON.parse(logRow('morning', s.runId, 1, plan).stateJson)
    expect('closePendingDay' in state).toBe(false)
    expect('book' in state.assumedDays[0]).toBe(false)
    expect(state.takeProfitBooked).toBe(false)
    expect(state.assumedDays[0].rows[0].highReached).toBe(false)
  })
})
