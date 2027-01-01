import { describe, expect, it, spyOn } from 'bun:test'
import { feeCents } from '@st/core/money'
import { ASSUMED_FILL_ID_BASE, assumption } from '../src/domain/ib/assumed'
import { A_COST_PPM, A_START, A_TICKER, DAY_ORDERS, assumedOf, assumedRun, latestCycle, order } from './ib-assumed-fixture'
import { candlesKit, nyAt } from './ib-candles-fixture'
import { makeFakes } from './http-fakes'

// DAY_ORDERS: the main buy of 12 at 31.40 and a take-profit limit sell of 75 at 36.20. The day itself is Wednesday 2026-12-09.
const WED = '2026-12-09'
const THU = '2026-12-10'
const TP_PRICE = 362_000n
const REACHED = 363_000n
const TP = DAY_ORDERS[3]!

async function setup() {
  const f = makeFakes()
  const runId = await assumedRun(f)
  const k = candlesKit(f, runId, A_TICKER)
  await k.fill('buy', 100, 315_000n, A_START)
  return { f, runId, ...k }
}
type Setup = Awaited<ReturnType<typeof setup>>

/** The assumption as a reader of `orderDay` sees it. */
const earlyAt = async (s: Setup, orderDay = WED) => assumedOf(await s.partsAt(orderDay)).early

describe('the take-profit of the day itself, assumed from the candles', () => {
  it('a regular candle that reached the price: assumed, the order\'s shares at its price, before the close', async () => {
    const s = await setup()
    await s.sentAt(WED, '04:30', DAY_ORDERS)
    s.candle(WED, '10:00', 'regular', REACHED)
    const a = assumedOf(await s.partsAt(WED))
    expect(a.days).toEqual([])
    expect(a.notCountedYet).toBeNull()
    expect(a.early).toEqual([{
      date: WED, order: TP, seen: { by: 'candle', startAt: nyAt(WED, '10:00'), session: 'regular' }, place: 'before-close', why: 'assumed',
      fill: { id: ASSUMED_FILL_ID_BASE, side: 'sell', shares: 75, price: TP_PRICE, feeCents: feeCents(TP_PRICE, 75, A_COST_PPM), filledOn: WED, place: 'before-close' },
    }])
  })

  it('no candle that reached the price, and no candle of the day at all: nothing is early', async () => {
    const s = await setup()
    await s.sentAt(WED, '04:30', DAY_ORDERS)
    expect(await earlyAt(s)).toEqual([])
    s.candle(WED, '10:00', 'regular', TP_PRICE - 1n)
    expect(await earlyAt(s)).toEqual([])
  })

  it('a pre-market candle counts, the 04:00 candle before the row\'s moment does not', async () => {
    const s = await setup()
    await s.sentAt(WED, '04:30', DAY_ORDERS)
    s.candle(WED, '04:00', 'pre', REACHED)
    expect(await earlyAt(s)).toEqual([])
    s.candle(WED, '08:00', 'pre', REACHED)
    expect(await earlyAt(s)).toMatchObject([{ date: WED, why: 'assumed', place: 'before-close', seen: { by: 'candle', startAt: nyAt(WED, '08:00'), session: 'pre' } }])
  })

  it('after 16:00, with the close not stored (the day is not counted yet): a post candle makes it early, after the close', async () => {
    const s = await setup()
    await s.sentAt(WED, '04:30', DAY_ORDERS)
    s.candle(WED, '10:00', 'regular', TP_PRICE - 1n)
    s.candle(WED, '17:30', 'post', REACHED)
    const a = assumedOf(await s.partsAt(THU))
    expect(a.notCountedYet).toBe(WED)
    expect(a.days).toEqual([])
    expect(a.early).toMatchObject([{
      date: WED, why: 'assumed', place: 'after-close', seen: { by: 'candle', startAt: nyAt(WED, '17:30'), session: 'post' },
      fill: { side: 'sell', shares: 75, price: TP_PRICE, place: 'after-close', filledOn: WED },
    }])
  })

  it('once the close is stored the day is an ordinary assumed day and no longer early', async () => {
    const s = await setup()
    await s.sentAt(WED, '04:30', DAY_ORDERS)
    s.candle(WED, '10:00', 'regular', REACHED)
    await s.close(WED, 310_200n, 370_000n)
    const a = assumedOf(await s.partsAt(THU))
    expect(a.early).toEqual([])
    expect(a.notCountedYet).toBeNull()
    expect(a.days.map((d) => d.date)).toEqual([WED])
    expect(a.days[0]!.fills.map((f) => [f.side, f.shares, f.place])).toEqual([['sell', 75, 'before-close'], ['buy', 12, 'close']])
  })

  it('a take-profit of type LOC and a row with a range remark are never early', async () => {
    const s = await setup()
    await s.sentAt(WED, '04:30', [order('sell', 'loc', 'take-profit', TP_PRICE, 75)])
    s.candle(WED, '10:00', 'regular', REACHED)
    expect(await earlyAt(s)).toEqual([])
    // An old day, sent again with a limit take-profit marked above the range before the parts were stored.
    const old = await setup()
    await old.oldDayAt(WED, ['04:30', [order('sell', 'loc', 'take-profit', TP_PRICE, 75)]], ['11:00', [order('sell', 'limit', 'take-profit', TP_PRICE, 75, ['above-range'])]])
    // Inside the remarked order's window, which starts with its 11:00 row: only the remark leaves it out.
    old.candle(WED, '11:30', 'regular', REACHED)
    expect(await earlyAt(old)).toEqual([])
  })

  it('a typed take-profit fill dated that day: booked, nothing assumed; a fill of another kind settles the day', async () => {
    const s = await setup()
    await s.sentAt(WED, '04:30', DAY_ORDERS)
    s.candle(WED, '10:00', 'regular', REACHED)
    const typed = await s.fill('sell', 75, 362_500n, WED, 'take-profit')
    expect(await earlyAt(s)).toMatchObject([{ date: WED, why: 'booked', fill: null, place: 'before-close', order: TP }])
    await s.f.repos.ibFillRepo.deleteById(s.runId, typed)
    await s.fill('buy', 12, 314_000n, WED, 'main')
    expect(await earlyAt(s)).toEqual([])
  })

  it('a day settled by a mark, and a run that does not assume that day, have no early day', async () => {
    const s = await setup()
    await s.sentAt(WED, '04:30', DAY_ORDERS)
    s.candle(WED, '10:00', 'regular', REACHED)
    expect(await earlyAt(s)).toHaveLength(1)
    await s.mark(WED)
    expect(await earlyAt(s)).toEqual([])
    const t = await setup()
    await t.sentAt(WED, '04:30', DAY_ORDERS)
    t.candle(WED, '10:00', 'regular', REACHED)
    t.f.ib.runs.find((r) => r.id === t.runId)!.assumeFrom = THU
    expect(await earlyAt(t)).toEqual([])
    t.f.ib.runs.find((r) => r.id === t.runId)!.assumeFrom = null
    expect(await earlyAt(t)).toEqual([])
  })

  it('a row that cannot be read is never early', async () => {
    const s = await setup()
    await s.oldDayAt(WED, ['04:30', DAY_ORDERS], ['09:00', 'not json'])
    s.candle(WED, '10:00', 'regular', REACHED)
    expect(await earlyAt(s)).toEqual([])
  })

  it('a run with two cycles: only the latest has an early day, and only for orders sent for it', async () => {
    const sentFor = async (cycleSeq: number) => {
      const s = await setup()
      const first = s.f.ib.cycles[0]!
      const mark = (await s.f.repos.ibFillRepo.listForRun(s.runId)).at(-1)!.id
      await s.f.repos.ibCycleRepo.open({
        runId: s.runId, seq: 2, startDate: '2026-12-08', poolCents: 1_000_000, surplusCents: 0, splits: 20, volatilityPpm: first.volatilityPpm, costPpm: A_COST_PPM, openFillId: mark,
      })
      await s.fill('buy', 100, 315_000n, '2026-12-08')
      await s.sentAt(WED, '04:30', DAY_ORDERS, { cycleSeq })
      s.candle(WED, '10:00', 'regular', REACHED)
      return s
    }
    const s = await sentFor(1)
    expect(await earlyAt(s)).toEqual([])
    const p = await (await sentFor(2)).partsAt(WED)
    expect(p.cycles).toHaveLength(2)
    expect(assumedOf(p).early).toMatchObject([{ date: WED, why: 'assumed' }])
    expect(assumption(p, p.cycles[0]!).early).toEqual([])
    expect(latestCycle(p).seq).toBe(2)
  })

  it('an order day whose candle is 10× the previous close is not early; a 1.3× pre-market candle still is', async () => {
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      const s = await setup()
      await s.close('2026-12-08', 310_000n)
      await s.sentAt(WED, '04:30', DAY_ORDERS)
      s.candle(WED, '10:00', 'regular', 3_630_000n)
      expect(await earlyAt(s)).toEqual([])
      const t = await setup()
      await t.close('2026-12-08', 310_000n)
      await t.sentAt(WED, '04:30', DAY_ORDERS)
      t.candle(WED, '08:00', 'pre', 403_000n)
      expect(await earlyAt(t)).toMatchObject([{ date: WED, why: 'assumed', seen: { by: 'candle', session: 'pre' } }])
    } finally {
      log.mockRestore()
    }
  })

  it('a resend with the same orders keeps the take-profit\'s moment: a price reached before the resend was written is assumed', async () => {
    const s = await setup()
    await s.oldDayAt(WED, ['04:30', DAY_ORDERS], ['11:10', DAY_ORDERS])
    s.candle(WED, '10:00', 'regular', 355_000n)
    expect(await earlyAt(s)).toEqual([])
    s.candle(WED, '10:30', 'regular', REACHED)
    expect(await earlyAt(s)).toMatchObject([{ order: TP, fill: { price: TP_PRICE, shares: 75 }, seen: { startAt: nyAt(WED, '10:30') } }])
  })
})
