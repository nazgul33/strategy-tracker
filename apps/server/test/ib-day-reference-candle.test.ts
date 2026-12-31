import { describe, expect, test } from 'bun:test'
import { runIbMorning } from '../src/pipeline/ib-day'
import { IB_TODAY, ibDaySetup, silence } from './ib-day-fixture'
import { waiting } from './ib-expected-split-fixture'
import { nyInstant } from '../src/sim/ib-sim-prices'

type Fakes = Awaited<ReturnType<typeof ibDaySetup>>['f']

/** The 04:00 candle of TQQQ on IB_TODAY (winter: 04:00 New York is 09:00 UTC), as the collector's run at 04:33 stores it. */
function storeCandle(f: Fakes, close: bigint, start = `${IB_TODAY}T09:00:00Z`): void {
  const startAt = Date.parse(start) / 1000
  f.bars.rows.push({ startAt, endAt: startAt + 1800, tradeDate: IB_TODAY, session: 'pre', open: close, high: close, low: close, close, volume: 0n, ticker: 'TQQQ', barSize: '30m' })
}

describe('the IB 04:30 job and the day\'s candles', () => {
  test('the 05:00 pass of a run the 04:30 pass could not serve sends its orders on the candle\'s price, which the message names the pre-market price', async () => {
    const restore = silence()
    try {
      const s = await ibDaySetup({}, { premarket: null, close: 'throw' })
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 0, paused: 0, skipped: 1, waiting: 0, failed: 0 })
      expect(s.f.ib.refs).toEqual([])
      storeCandle(s.f, 505_000n)
      await s.f.repos.priceHistoryRepo.upsertMany([{ ticker: 'TQQQ', tradeDate: '2026-12-07', close: 100_000n }])
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 })
      expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 505_000n, source: 'premarket', pricedAt: nyInstant(IB_TODAY, '04:30') }])
      expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['skipped', 'morning'])
      expect(JSON.parse(s.f.ib.logs[1]!.stateJson)).toMatchObject({ provisional: false, ref: { price: '505000', source: 'premarket' } })
      expect(s.sent).toHaveLength(2)
      expect(s.sent[1]).toContain('(pre-market price)')
      expect(s.sent[1]).not.toContain('the last close')
    } finally {
      restore()
    }
  })

  test('a candle still running at the pass is no price of today: nothing stored, the run is skipped', async () => {
    const restore = silence()
    try {
      const s = await ibDaySetup({ now: () => new Date(`${IB_TODAY}T09:35:00Z`) }, { premarket: null })
      await s.f.repos.priceHistoryRepo.upsertMany([{ ticker: 'TQQQ', tradeDate: '2026-12-07', close: 100_000n }])
      storeCandle(s.f, 505_000n, `${IB_TODAY}T09:30:00Z`)
      expect(await runIbMorning(s.deps, { kind: 'early' })).toMatchObject({ sent: 0, skipped: 1 })
      expect(s.f.ib.refs).toEqual([])
      expect(s.f.ib.logs.map((l) => [l.kind, JSON.parse(l.stateJson).blocked])).toEqual([['skipped', 'no-price']])
    } finally {
      restore()
    }
  })

  test('a waiting pass of a split morning stores the candle\'s close as premarket, and never the last close', async () => {
    const restore = silence()
    try {
      const s = await waiting({ premarket: null })
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 0, paused: 0, skipped: 1, waiting: 0, failed: 0 })
      expect(s.f.ib.refs).toEqual([])
      storeCandle(s.f, 505_000n)
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 0, paused: 0, skipped: 0, waiting: 1, failed: 0 })
      expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 505_000n, source: 'premarket', pricedAt: nyInstant(IB_TODAY, '04:30') }])
      expect(s.sent).toHaveLength(1) // the first pass's skip message only
    } finally {
      restore()
    }
  })
})
