import { describe, expect, test } from 'bun:test'
import { judgeDay } from '../src/domain/ib/day-judgement'
import { storedDaysOf } from '../src/domain/ib/day-plan'
import { runIbMorning } from '../src/pipeline/ib-day'
import { IB_PREV, IB_TODAY, ibDaySetup, ibFill, silence } from './ib-day-fixture'

/** 04:30:00 New York on IB_TODAY (winter: 09:30:00 UTC). */
const AT_0430 = Date.parse(`${IB_TODAY}T09:30:00Z`) / 1000

describe('the sent row and the parts of the 04:30 pass are stamped with the job\'s clock', () => {
  test('a pass at 04:30:00 writes a row whose moment is 04:30:00, so the 04:00 candle belongs to no row', async () => {
    const restore = silence()
    try {
      const s = await ibDaySetup({ now: () => new Date(AT_0430 * 1000 + 250) })
      await s.f.repos.priceHistoryRepo.upsertMany([{ ticker: s.ticker, tradeDate: IB_PREV, close: 100_000n }])
      await ibFill(s.f, s.runId, 'buy', 10, 100_000n, IB_PREV)
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 })
      const [row] = await s.f.repos.ibDayLogRepo.listForDate(s.runId, IB_TODAY)
      expect(row!.at).toBe(AT_0430)
      const [day] = storedDaysOf(await s.f.repos.ibDayPlanRepo.forDates(s.runId, [IB_TODAY]))
      expect([day!.limit!.fixedAt, day!.close!.fixedAt]).toEqual([AT_0430, AT_0430])

      // A pre-market spike in the 04:00 candle, before the orders existed, reaches the take-profit: it is nobody's, so nothing is seen.
      const orders = day!.orders!
      const tp = orders.find((o) => o.kind === 'take-profit')!
      const startAt = AT_0430 - 1800
      const bars = [{ startAt, tradeDate: IB_TODAY, session: 'pre' as const, high: tp.price! + 1_000n, close: tp.price! }]
      const judged = judgeDay({ date: IB_TODAY, day: day!, bars, stored: undefined, priceSplits: [], ticker: 'TQQQ', before: null })
      expect(judged.judgement).toEqual({ order: tp, outcome: 'uncertain', place: null, seen: null })
    } finally {
      restore()
    }
  })
})
