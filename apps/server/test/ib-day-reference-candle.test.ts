import { describe, expect, test } from 'bun:test'
import { runIbMorning } from '../src/pipeline/ib-day'
import { IB_TODAY, ibDaySetup, silence } from './ib-day-fixture'
import { waiting } from './ib-expected-split-fixture'

type Fakes = Awaited<ReturnType<typeof ibDaySetup>>['f']

/** The 04:00 candle of TQQQ on IB_TODAY (winter: 04:00 New York is 09:00 UTC), as the collector's run at 04:33 stores it. */
function storeCandle(f: Fakes, close: bigint, start = `${IB_TODAY}T09:00:00Z`): void {
  const startAt = Date.parse(start) / 1000
  f.bars.rows.push({ startAt, endAt: startAt + 1800, tradeDate: IB_TODAY, session: 'pre', open: close, high: close, low: close, close, volume: 0n, ticker: 'TQQQ', barSize: '30m' })
}

describe('the IB 04:30 job and the 04:00 candle', () => {
  test('the 05:00 pass of a run the 04:30 pass could not serve sends its orders on the candle\'s price, which the message names the pre-market price', async () => {
    const restore = silence()
    try {
      const s = await ibDaySetup({}, { premarket: null, close: 'throw' })
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 0, paused: 0, skipped: 1, waiting: 0, failed: 0 })
      expect(s.f.ib.refs).toEqual([])
      storeCandle(s.f, 505_000n)
      await s.f.repos.priceHistoryRepo.upsertMany([{ ticker: 'TQQQ', tradeDate: '2026-12-07', close: 100_000n }])
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 })
      expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 505_000n, source: 'premarket' }])
      expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['skipped', 'morning'])
      expect(JSON.parse(s.f.ib.logs[1]!.stateJson)).toMatchObject({ provisional: false, ref: { price: '505000', source: 'premarket' } })
      expect(s.sent).toHaveLength(2)
      expect(s.sent[1]).toContain('(pre-market price)')
      expect(s.sent[1]).not.toContain('the last close')
    } finally {
      restore()
    }
  })

  test('the request\'s price is taken before the candle', async () => {
    const restore = silence()
    try {
      const s = await ibDaySetup({}, { premarket: 507_000n })
      await s.f.repos.priceHistoryRepo.upsertMany([{ ticker: 'TQQQ', tradeDate: '2026-12-07', close: 100_000n }])
      storeCandle(s.f, 505_000n)
      await runIbMorning(s.deps, { kind: 'early' })
      expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 507_000n, source: 'premarket' }])
    } finally {
      restore()
    }
  })

  test('the 04:30 pass with no request price and no candle is provisional on the last close and stores nothing', async () => {
    const restore = silence()
    try {
      const s = await ibDaySetup({}, { premarket: null })
      await s.f.repos.priceHistoryRepo.upsertMany([{ ticker: 'TQQQ', tradeDate: '2026-12-07', close: 100_000n }])
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 })
      expect(s.f.ib.refs).toEqual([])
      expect(s.sent[0]).toContain('Reference price: $10.00 (the last close, provisional)')
    } finally {
      restore()
    }
  })

  test('a candle that starts at 04:30 is not the 04:00 candle: provisional, nothing stored', async () => {
    const restore = silence()
    try {
      const s = await ibDaySetup({}, { premarket: null })
      await s.f.repos.priceHistoryRepo.upsertMany([{ ticker: 'TQQQ', tradeDate: '2026-12-07', close: 100_000n }])
      storeCandle(s.f, 505_000n, `${IB_TODAY}T09:30:00Z`)
      await runIbMorning(s.deps, { kind: 'early' })
      expect(s.f.ib.refs).toEqual([])
      expect(JSON.parse(s.f.ib.logs[0]!.stateJson).provisional).toBe(true)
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
      expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 505_000n, source: 'premarket' }])
      expect(s.sent).toHaveLength(1) // the first pass's skip message only
    } finally {
      restore()
    }
  })
})
