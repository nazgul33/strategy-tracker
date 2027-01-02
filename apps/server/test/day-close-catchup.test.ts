import { describe, test, expect, spyOn } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { count, ibRun, morning, mrRun, PREV, stored, vrRun, type S } from './day-close-catchup-fixture'

describe('the morning close catch-up', () => {
  test('a paused run of every strategy gets its last close stored; a closed run with no close date is never fetched', async () => {
    const { s } = await morning({
      extra: async (s) => {
        await mrRun(s, 'SOXL', 'P1', 'paused'); await vrRun(s, 'NVDA', 'P2', 'paused'); await ibRun(s, 'AMD', 'P4', 'paused')
        await mrRun(s, 'CLSD', 'C1', 'closed'); await vrRun(s, 'CLSV', 'C2', 'closed'); await ibRun(s, 'CLSI', 'C3', 'closed')
      },
    })
    for (const ticker of ['SOXL', 'NVDA', 'AMD']) {
      const row: [string, string, bigint] = [ticker, PREV, 520_000n] // saved by the jump look and again by the catch-up
      expect([ticker, count(s, ticker), stored(s, ticker)]).toEqual([ticker, 2, [row, row]])
    }
    for (const ticker of ['CLSD', 'CLSV', 'CLSI']) expect([ticker, count(s, ticker)]).toEqual([ticker, 0])
  })

  test('a ticker the active runs just stored is not fetched a second time', async () => {
    const { s } = await morning()
    // the jump look's and the plan's; none of the catch-up's
    expect(count(s, 'TSLA')).toBe(2)
    expect(count(s, 'TQQQ')).toBe(2)
    expect(stored(s, 'TSLA')).toHaveLength(2)
    expect(stored(s, 'TQQQ')).toHaveLength(2)
  })

  test('an active run skipped as already planned today is caught up', async () => {
    const log = spyOn(console, 'log').mockImplementation(() => {})
    const err = spyOn(console, 'error').mockImplementation(() => {})
    let logged: unknown[] = []
    const { s } = await morning({
      extra: async (s) => {
        await s.f.repos.orderRepo.insertMany([{ runId: 1, tradeDate: '2026-11-24', kind: 'buy_loc', bucketIdx: 0, limitPrice: 100_000n, shares: 1, status: 'open' }])
        await s.f.repos.priceHistoryRepo.upsertMany([{ ticker: 'TSLA', tradeDate: '2026-11-20', close: 500_000n }])
        // The jump look, which runs first and would store the close itself, gets none.
        const fetchOk = s.deps.fetchLastClose
        let refused = false
        s.deps.fetchLastClose = async (tk) => {
          if (tk !== 'TSLA' || refused) return fetchOk(tk)
          refused = true
          s.fetched.push(tk)
          throw new Error('boom')
        }
      },
    }).finally(() => { logged = log.mock.calls.map((c) => c[0]); log.mockRestore(); err.mockRestore() })
    expect(logged).toEqual(['morning run skipped, already planned today:'])
    expect(count(s, 'TSLA')).toBe(2)
    expect(stored(s, 'TSLA')).toEqual([['TSLA', PREV, 520_000n]])
  })

  test('a failing fetch for a paused ticker changes neither the result nor the messages, and the other ticker is stored', async () => {
    const withPaused = async (s: S) => { await vrRun(s, 'NVDA', 'P2', 'paused') }
    const base = await morning({ extra: withPaused })
    const err = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const bad = await morning({ extra: async (s) => { await withPaused(s); await mrRun(s, 'BAD', 'P3', 'paused') } })
      expect(bad.result).toBe(base.result)
      expect(bad.result).toBe('sent')
      expect(bad.s.sent).toEqual([...base.s.sent, t('closes-gave-up-new', 'en', { ticker: 'BAD', date: '2026-11-14' })])
      expect(err).toHaveBeenCalledWith('last close fetch failed:', 'BAD', 'Error: boom')
      expect(bad.s.persisted).toContainEqual(['NVDA', PREV, 520_000n])
      expect(count(bad.s, 'BAD')).toBe(2)
    } finally {
      err.mockRestore()
    }
  })

  test('a paused ticker whose fetched close is two trading days old stores nothing and is logged once, changing nothing else', async () => {
    const paused = async (s: S) => { await mrRun(s, 'SOXL', 'P1', 'paused') }
    const err = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const base = await morning({ extra: paused })
      // a ticker the catch-up does store is not logged as stored nothing
      expect(err).not.toHaveBeenCalled()
      const stale = await morning({
        extra: async (s) => {
          await paused(s)
          const fetchOk = s.deps.fetchLastClose
          s.deps.fetchLastClose = async (tk) => (tk === 'SOXL' ? (s.fetched.push(tk), { date: '2026-11-20', close: 520_000n }) : fetchOk(tk))
        },
      })
      expect(count(stale.s, 'SOXL')).toBe(2)
      expect(stored(stale.s, 'SOXL')).toEqual([])
      const lines = err.mock.calls.filter((c) => c.includes('SOXL'))
      expect(lines).toEqual([['close catch-up stored nothing:', 'SOXL']])
      expect(err).toHaveBeenCalledTimes(1)
      expect(stale.result).toBe(base.result)
      expect(stale.s.sent).toEqual([...base.s.sent, t('closes-gave-up-new', 'en', { ticker: 'SOXL', date: '2026-11-14' })])
    } finally {
      err.mockRestore()
    }
  })

  test('a failing stored-date read is logged and changes nothing else', async () => {
    const paused = async (s: S) => { await mrRun(s, 'SOXL', 'P1', 'paused') }
    const without = await morning({ latest: 'absent', extra: paused })
    const err = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const thrown = await morning({ latest: 'throws', extra: paused })
      expect(thrown.result).toBe(without.result)
      expect(thrown.s.sent).toEqual(without.s.sent)
      expect(err).toHaveBeenCalledWith('close catch-up failed:', 'SOXL', 'Error: db')
      expect(err.mock.calls.filter((c) => c.includes('SOXL'))).toHaveLength(1)
      expect(count(thrown.s, 'SOXL')).toBe(1) // the jump look's
      expect(thrown.s.fetched).toEqual(without.s.fetched)
    } finally {
      err.mockRestore()
    }
  })

  test('a failing VR run list still lets the MR tickers be caught up', async () => {
    const err = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const { s, result } = await morning({
        extra: async (s) => {
          await mrRun(s, 'SOXL', 'P1', 'paused')
          s.f.repos.vrRunRepo.list = async () => { throw new Error('vr list down') }
        },
      })
      expect(result).toBe('sent')
      expect(count(s, 'SOXL')).toBe(2)
      expect(s.persisted).toContainEqual(['SOXL', PREV, 520_000n])
    } finally {
      err.mockRestore()
    }
  })

  test('nothing is fetched on a closed day, a weekend or a calendar conflict', async () => {
    for (const [opts, expected] of [[{ today: '2026-11-26' }, 'closed'], [{ today: '2026-11-28' }, 'weekend'], [{ cc: false }, 'conflict']] as const) {
      const { s, result } = await morning({ ...opts, extra: async (s) => { await mrRun(s, 'SOXL', 'P1', 'paused') } })
      expect([result, s.fetched]).toEqual([expected, []])
    }
  })

  test('without storedCloseDates or persistClose the catch-up fetches nothing for a paused ticker', async () => {
    const paused = async (s: S) => { await mrRun(s, 'SOXL', 'P1', 'paused') }
    const noRead = await morning({ latest: 'absent', extra: paused })
    // the one request left is the jump look's
    expect(count(noRead.s, 'SOXL')).toBe(1)
    expect(stored(noRead.s, 'SOXL')).toEqual([['SOXL', PREV, 520_000n]])
    const noWrite = await morning({ extra: async (s) => { await paused(s); delete s.deps.persistClose } })
    expect(count(noWrite.s, 'SOXL')).toBe(1)
  })

  test('a paused-only ticker already stored for the previous trading day is fetched again', async () => {
    const { s } = await morning({
      extra: async (s) => {
        await mrRun(s, 'SOXL', 'P1', 'paused')
        await s.f.repos.priceHistoryRepo.upsertMany([{ ticker: 'SOXL', tradeDate: PREV, close: 510_000n }])
      },
    })
    expect(count(s, 'SOXL')).toBe(2)
  })
})
