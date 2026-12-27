import { describe, expect, spyOn, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { IB_PREV, IB_TODAY, silence } from './ib-day-fixture'
import { FRI, bar, skippedForSplit, type Setup } from './ib-expected-split-fixture'

const kinds = (s: Setup) => s.f.ib.logs.map((l) => l.kind)
const refs = (s: Setup) => s.f.ib.refs

describe('after a split is recorded: the day\'s reference price', () => {
  test('none stored at 07:00 and a pre-market price available now: it is stored as premarket and the orders are sent once', async () => {
    const restore = silence()
    try {
      const { s, record, preCalls } = await skippedForSplit({ jobPremarket: null, afterPremarket: 505_000n })
      expect(refs(s)).toEqual([])
      await record()
      expect(refs(s)).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 505_000n, source: 'premarket' }])
      expect(preCalls).toEqual([['TQQQ', IB_TODAY]])
      expect(kinds(s)).toEqual(['skipped', 'resend'])
      expect(s.sent).toHaveLength(2)
      expect(s.sent[1]).toContain('(pre-market price)')
      expect(s.sent[1]).toContain('The provider reports a 2-for-1 split on 2026-12-08.')
    } finally {
      restore()
    }
  })

  test.each([['no price', null], ['a failing fetch', 'throw'], ['no fetch wired', undefined], ['a zero price', 0n]] as const)(
    'with %s nothing is stored and the orders go out provisional on the last close, on the new basis', async (_name, afterPremarket) => {
      const restore = silence()
      try {
        const { s, record } = await skippedForSplit({ jobPremarket: null, afterPremarket })
        await record()
        expect(refs(s)).toEqual([])
        expect(kinds(s)).toEqual(['skipped', 'resend'])
        expect(s.sent).toHaveLength(2)
        expect(s.sent[1]).toContain('Reference price: $50.00 (the last close, provisional)')
        expect(s.sent[1]).toContain(t('ib-provisional', 'en'))
      } finally {
        restore()
      }
    },
  )

  test.each([['no price', null], ['no fetch wired', undefined]] as const)(
    'with %s and the 04:00 candle stored, the candle\'s close is the reference (premarket), not the last close, and the orders are sent once', async (_name, afterPremarket) => {
      const restore = silence()
      try {
        const { s, record, preCalls } = await skippedForSplit({ jobPremarket: null, afterPremarket })
        const startAt = Date.parse(`${IB_TODAY}T09:00:00Z`) / 1000 // winter: 04:00 New York
        s.f.bars.rows.push({ startAt, endAt: startAt + 1800, tradeDate: IB_TODAY, session: 'pre', open: 507_000n, high: 507_000n, low: 507_000n, close: 507_000n, volume: 0n, ticker: 'TQQQ', barSize: '30m' })
        await record()
        expect(refs(s)).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 507_000n, source: 'premarket' }])
        expect(preCalls).toEqual(afterPremarket === undefined ? [] : [['TQQQ', IB_TODAY]])
        expect(kinds(s)).toEqual(['skipped', 'resend'])
        expect(s.sent).toHaveLength(2)
        expect(s.sent[1]).toContain('(pre-market price)')
      } finally {
        restore()
      }
    },
  )

  test('with neither a pre-market price nor a stored close of the previous trading day nothing is stored or sent (the plan has no close), and one line says there is no pre-market price', async () => {
    const error = spyOn(console, 'error').mockImplementation(() => {})
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      // the refresh leaves IB_PREV out and the close stored for it is gone
      const { s, record } = await skippedForSplit({ jobPremarket: null, afterPremarket: null, bars: [bar(FRI, 500_000n)] })
      s.f.priceHistory.splice(0, s.f.priceHistory.length, ...s.f.priceHistory.filter((r) => r.tradeDate !== IB_PREV))
      log.mockClear()
      await record()
      expect(refs(s)).toEqual([])
      expect(kinds(s)).toEqual(['skipped'])
      expect(s.sent).toHaveLength(1)
      const said = log.mock.calls.filter((c) => String(c[0]).includes('no pre-market price'))
      expect(said).toEqual([['ib orders after a recorded split: no pre-market price for the day, the plan is provisional:', { ticker: 'TQQQ', day: IB_TODAY }]])
      expect(error.mock.calls.filter((c) => String(c[0]).includes('ib orders after a recorded split failed'))).toEqual([])
    } finally {
      error.mockRestore()
      log.mockRestore()
    }
  })

  test('a reference already stored is left as it is, and no price is fetched', async () => {
    const restore = silence()
    try {
      const { s, record, preCalls } = await skippedForSplit({ afterPremarket: 999_000n })
      expect(refs(s)).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 505_000n, source: 'premarket' }])
      await record()
      expect(refs(s)).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 505_000n, source: 'premarket' }])
      expect(preCalls).toEqual([])
      expect(kinds(s)).toEqual(['skipped', 'resend'])
    } finally {
      restore()
    }
  })

  test('nothing is stored or fetched when no run on the ticker is left to send', async () => {
    const restore = silence()
    try {
      const { s, record, preCalls } = await skippedForSplit({ jobPremarket: null, afterPremarket: 505_000n })
      await s.f.repos.ibDayLogRepo.insert({ runId: s.runId, tradeDate: IB_TODAY, kind: 'resend', stateJson: '{"cycleSeq":1}', ordersJson: '[]', explainJson: '[]', engineVersion: 3 })
      await record()
      expect(refs(s)).toEqual([])
      expect(preCalls).toEqual([])
      expect(kinds(s)).toEqual(['skipped', 'resend'])
      expect(s.sent).toHaveLength(1)
    } finally {
      restore()
    }
  })

  test('two runs on the ticker: one reference row, one fetch, and each run\'s orders once', async () => {
    const restore = silence()
    try {
      const { s, second, after, record, preCalls } = await skippedForSplit({ jobPremarket: null, afterPremarket: 505_000n, secondRun: true })
      await record()
      expect(refs(s)).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 505_000n, source: 'premarket' }])
      expect(preCalls).toEqual([['TQQQ', IB_TODAY]])
      expect(s.f.ib.logs.filter((l) => l.kind === 'resend').map((l) => l.runId).sort()).toEqual([s.runId, second!].sort())
      expect(s.sent).toHaveLength(4)
      expect(s.sent.filter((t) => t.startsWith('Tq  TQQQ — Infinite Buying orders'))).toHaveLength(1)
      expect(s.sent.filter((t) => t.startsWith('T2  TQQQ — Infinite Buying orders'))).toHaveLength(1)

      await after({ ticker: 'TQQQ' })
      expect(s.sent).toHaveLength(4)
      expect(refs(s)).toHaveLength(1)
    } finally {
      restore()
    }
  })
})

describe('after a split is recorded: the clock', () => {
  const at = (time: string) => new Date(`${IB_TODAY}T${time}:00Z`) // winter: New York is UTC-5

  test('after the close nothing is stored or sent for today or the next trading day, and one line leaves the orders to the morning job', async () => {
    const log = spyOn(console, 'log').mockImplementation(() => {})
    const error = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const { s, record, preCalls } = await skippedForSplit({ jobPremarket: null, afterPremarket: 505_000n, at: at('21:30') }) // 16:30 New York
      log.mockClear()
      await record()
      expect(refs(s)).toEqual([])
      expect(preCalls).toEqual([])
      expect(kinds(s)).toEqual(['skipped'])
      expect(s.sent).toHaveLength(1)
      const said = log.mock.calls.filter((c) => String(c[0]).includes('left to the morning job'))
      expect(said).toEqual([["ib waiting orders: the day's close has passed or the order day is not today, the orders are left to the morning job:", { ticker: 'TQQQ', today: IB_TODAY, time: '16:30', orderDay: '2026-12-09' }]])
    } finally {
      log.mockRestore()
      error.mockRestore()
    }
  })

  test('the same record at 15:30 New York stores the reference for today and sends the orders once', async () => {
    const restore = silence()
    try {
      const { s, record } = await skippedForSplit({ jobPremarket: null, afterPremarket: 505_000n, at: at('20:30') })
      await record()
      expect(refs(s)).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 505_000n, source: 'premarket' }])
      expect(kinds(s)).toEqual(['skipped', 'resend'])
      expect(s.sent).toHaveLength(2)
    } finally {
      restore()
    }
  })

  test('a record on a later day than the skip (the newest row of today is not a split-expected skip) does nothing', async () => {
    const restore = silence()
    try {
      const { s, record, preCalls } = await skippedForSplit({ jobPremarket: null, afterPremarket: 505_000n })
      s.f.ib.logs[0]!.tradeDate = IB_PREV
      await record()
      expect(refs(s)).toEqual([])
      expect(preCalls).toEqual([])
      expect(kinds(s)).toEqual(['skipped'])
      expect(s.sent).toHaveLength(1)
    } finally {
      restore()
    }
  })
})

describe('after a split is recorded: a run still blocked', () => {
  test('a recorded split that does not answer the run\'s entry stores no reference and sends nothing when none was stored', async () => {
    const restore = silence()
    try {
      const { s, record, preCalls } = await skippedForSplit({ jobPremarket: null, afterPremarket: 505_000n })
      // an older entry the split of 12-08 does not answer (four trading days apart); the run starts before it
      s.f.ib.cycles[0]!.startDate = '2026-12-01'
      s.f.cal.seed([{ ticker: 'TQQQ', effectiveOn: '2026-12-02' }])
      await record()
      expect(refs(s)).toEqual([])
      expect(preCalls).toEqual([])
      expect(kinds(s)).toEqual(['skipped'])
      expect(s.sent).toHaveLength(1)
    } finally {
      restore()
    }
  })
})
