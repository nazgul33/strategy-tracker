import { describe, expect, test } from 'bun:test'
import { judgeDay } from '../src/domain/ib/day-judgement'
import { ordersOf } from '../src/domain/ib/sent-orders'
import { runIbMorning } from '../src/pipeline/ib-day'
import { IB_PREV, IB_TODAY, ibDaySetup, ibFill, silence } from './ib-day-fixture'

/** 04:30:00 New York on IB_TODAY (winter: 09:30:00 UTC). */
const AT_0430 = Date.parse(`${IB_TODAY}T09:30:00Z`) / 1000

describe('the sent row of the 04:30 pass is stamped with the job\'s clock', () => {
  test('a pass at 04:30:00 writes a row whose moment is 04:30:00, so the 04:00 candle belongs to no row', async () => {
    const restore = silence()
    try {
      const s = await ibDaySetup({ now: () => new Date(AT_0430 * 1000 + 250) })
      await s.f.repos.priceHistoryRepo.upsertMany([{ ticker: s.ticker, tradeDate: IB_PREV, close: 100_000n }])
      await ibFill(s.f, s.runId, 'buy', 10, 100_000n, IB_PREV)
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 })
      const [row] = await s.f.repos.ibDayLogRepo.listSent(s.runId, IB_TODAY)
      expect(row!.sentAt).toBe(AT_0430)

      // A pre-market spike in the 04:00 candle, before the orders existed, reaches the take-profit: it is nobody's, so nothing is seen.
      const orders = ordersOf(row!.ordersJson)!
      const tp = orders.find((o) => o.kind === 'take-profit')!
      const startAt = AT_0430 - 1800
      const bars = [{ startAt, tradeDate: IB_TODAY, session: 'pre' as const, high: tp.price! + 1_000n, close: tp.price! }]
      const judged = judgeDay({ date: IB_TODAY, rows: [{ id: row!.id, sentAt: row!.sentAt, cycleSeq: row!.cycleSeq, orders, delivery: null }], bars, stored: undefined, priceSplits: [], ticker: 'TQQQ', before: null })
      expect(judged.judgement).toEqual({ order: tp, outcome: 'uncertain', place: null, seen: null })
    } finally {
      restore()
    }
  })
})
