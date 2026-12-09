import { describe, test, expect, spyOn } from 'bun:test'
import type { CloseBar } from '@st/market-data'
import { t } from '@st/telegram/i18n'
import { catchUpCloses } from '../src/pipeline/close-catchup'
import { ibRun, mrRun, storeCloses, type S } from './day-close-catchup-fixture'
import { setup } from './vr-day-fixture'

type Answer = { date: string; bars?: string[] } | 'throw'

// A catch-up kit over the fakes: every ticker's provider answer is in `answers` (none: it fails), `fetched` lists the requests.
async function kit(extra: (s: S) => Promise<void>) {
  const s = await setup({}, { vr: null })
  const answers: Record<string, Answer> = {}
  const dated = (date: string): CloseBar => ({ date, close: 510_000n, high: null })
  s.deps.persistClose = async (tk, d, c) => {
    s.persisted.push([tk, d, c])
    await s.f.repos.priceHistoryRepo.upsertMany([{ ticker: tk, tradeDate: d, close: c }])
  }
  s.deps.persistMissingCloses = (tk, rows) => s.f.repos.priceHistoryRepo.insertMissingCloses(tk, rows)
  s.deps.latestStoredCloseDate = (tk) => s.f.repos.priceHistoryRepo.latestDate(tk)
  s.deps.storedCloseDates = async (tk, from) => (await s.f.repos.priceHistoryRepo.listForTicker(tk, from)).map((r) => r.tradeDate)
  s.deps.fetchLastClose = async (tk) => {
    s.fetched.push(tk)
    const a = answers[tk]
    if (a === undefined || a === 'throw') throw new Error('down')
    return { date: a.date, close: 520_000n, bars: (a.bars ?? [a.date]).map(dated) }
  }
  await extra(s)
  const morning = (today: string) => catchUpCloses(s.deps, today)
  return { s, answers, morning, count: (tk: string) => s.fetched.filter((x) => x === tk).length }
}

const list = (l: string) => t('closes-missing-morning', 'en', { list: l })
const quiet = () => spyOn(console, 'error').mockImplementation(() => {})
const DAYS = ['2027-05-03', '2027-05-04', '2027-05-05', '2027-05-06', '2027-05-07', '2027-05-10', '2027-05-11', '2027-05-12', '2027-05-13', '2027-05-14']
const clht = async (s: S) => { await mrRun(s, 'CLHT', 'H', 'paused'); await storeCloses(s, 'CLHT', DAYS.slice(0, 2)) }

describe('the 07:30 line', () => {
  test('one line naming a ticker whose prev stayed missing; an older hole is fetched but not named', async () => {
    const err = quiet()
    try {
      const { s, morning, count } = await kit(async (s) => {
        await mrRun(s, 'TSLA', 'A', 'paused'); await mrRun(s, 'SOXL', 'B', 'paused')
        await storeCloses(s, 'TSLA', ['2026-11-16', '2026-11-17', '2026-11-19', '2026-11-20', '2026-11-23'])
        await storeCloses(s, 'SOXL', ['2026-11-13', '2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20'])
      })
      await morning('2026-11-24')
      expect(s.sent).toEqual([list('SOXL 2026-11-23')])
      expect(count('TSLA')).toBe(1)
    } finally {
      err.mockRestore()
    }
  })

  test('a ticker halted for two sessions, then its close arrives: the next mornings name nothing for it, the older holes still fetched', async () => {
    const err = quiet()
    try {
      const { s, answers, morning, count } = await kit(async (s) => {
        await mrRun(s, 'HALT', 'H', 'paused')
        await storeCloses(s, 'HALT', ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19'])
      })
      await morning('2026-11-23')
      expect(s.sent).toEqual([list('HALT 2026-11-20')])
      await morning('2026-11-24')
      expect(s.sent).toEqual([list('HALT 2026-11-20'), list('HALT 2026-11-20, 2026-11-23')])
      answers.HALT = { date: '2026-11-24' }
      await morning('2026-11-25')
      answers.HALT = { date: '2026-11-25' }
      await morning('2026-11-27')
      expect(s.sent).toHaveLength(2)
      expect(count('HALT')).toBe(4)
      expect(s.f.priceHistory.filter((p) => p.ticker === 'HALT').map((p) => p.tradeDate)).toEqual(['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-24', '2026-11-25'])
    } finally {
      err.mockRestore()
    }
  })

  test('none when every fetch filled what was missing', async () => {
    const err = quiet()
    try {
      const { s, answers, morning } = await kit(async (s) => {
        await mrRun(s, 'SOXL', 'B', 'paused')
        await storeCloses(s, 'SOXL', ['2026-11-16', '2026-11-17', '2026-11-19', '2026-11-20'])
      })
      answers.SOXL = { date: '2026-11-23', bars: ['2026-11-18', '2026-11-23'] }
      await morning('2026-11-24')
      expect(s.sent).toEqual([])
      expect(s.persisted).toEqual([['SOXL', '2026-11-23', 520_000n]])
    } finally {
      err.mockRestore()
    }
  })

  test('a closed-only close day is named while in the window and not after, with no final line', async () => {
    const err = quiet()
    try {
      const { s, morning, count } = await kit(async (s) => { await ibRun(s, 'CLCL', 'C1', 'closed', '2026-11-19') })
      await morning('2026-11-24')
      expect(s.sent).toEqual([list('CLCL 2026-11-19')])
      expect(count('CLCL')).toBe(1)
      await morning('2026-11-30')
      expect(s.sent).toHaveLength(1)
      expect(count('CLCL')).toBe(1)
    } finally {
      err.mockRestore()
    }
  })

  test('a closed-only ticker whose close day the evening stored, then a failing fetch the morning after: no line and no request the next morning', async () => {
    const err = quiet()
    try {
      const { s, morning, count } = await kit(async (s) => {
        await ibRun(s, 'CLCL', 'C1', 'closed', '2026-11-23')
        await storeCloses(s, 'CLCL', ['2026-11-23'])
      })
      await morning('2026-11-24')
      expect(count('CLCL')).toBe(1)
      await morning('2026-11-25')
      expect(count('CLCL')).toBe(1)
      expect(s.sent).toEqual([])
    } finally {
      err.mockRestore()
    }
  })

  test('a ticker failing for good: named on five mornings, closes-gave-up with N once on the sixth, nothing after while still fetched every morning', async () => {
    const err = quiet()
    try {
      const { s, morning, count } = await kit(clht)
      const named = [
        ['2027-05-06', '2027-05-05'],
        ['2027-05-07', '2027-05-05, 2027-05-06'],
        ['2027-05-10', '2027-05-05, 2027-05-06, 2027-05-07'],
        ['2027-05-11', '2027-05-05, 2027-05-06, 2027-05-07, 2027-05-10'],
        ['2027-05-12', '2027-05-05, 2027-05-06, 2027-05-07, 2027-05-10, 2027-05-11'],
      ] as const
      for (const [i, [day, dates]] of named.entries()) {
        await morning(day)
        expect(s.sent).toHaveLength(i + 1)
        expect(s.sent.at(-1)).toBe(list(`CLHT ${dates}`))
      }
      const before = s.sent.length
      await morning('2027-05-13')
      const final = t('closes-gave-up', 'en', { ticker: 'CLHT', date: '2027-05-04' })
      expect(s.sent.slice(before)).toEqual([final])
      await morning('2027-05-13')
      expect(s.sent).toHaveLength(before + 1)
      s.deps.repos = { ...s.deps.repos }
      await morning('2027-05-14')
      expect(s.sent).toHaveLength(before + 1)
      expect(count('CLHT')).toBe(8)
    } finally {
      err.mockRestore()
    }
  })

  test('a ticker with no stored close gets closes-gave-up-new with its run\'s creation date', async () => {
    const err = quiet()
    try {
      const { s, morning } = await kit(async (s) => { await mrRun(s, 'CLNW', 'N', 'paused') })
      await morning('2026-11-23')
      expect(s.sent).toEqual([list('CLNW 2026-11-20')])
      await morning('2026-11-24')
      expect(s.sent.slice(1)).toEqual([t('closes-gave-up-new', 'en', { ticker: 'CLNW', date: '2026-11-14' })])
    } finally {
      err.mockRestore()
    }
  })

  test('a ticker whose latestStoredCloseDate fallback throws is left out of the line and gets no final line, with no log line of its own', async () => {
    const err = quiet()
    try {
      const { s, morning } = await kit(async (s) => { await mrRun(s, 'CLNW', 'N', 'paused') })
      s.deps.latestStoredCloseDate = async () => { throw new Error('db') }
      await morning('2026-11-24')
      expect(s.sent).toEqual([])
      expect(err.mock.calls).toEqual([['last close fetch failed:', 'CLNW', 'Error: down'], ['close catch-up stored nothing:', 'CLNW']])
    } finally {
      err.mockRestore()
    }
  })

  test('a stored-date read that works before the fetch and throws after it leaves the ticker out of the line, logged once as a failed catch-up', async () => {
    const err = quiet()
    try {
      const { s, morning, count } = await kit(clht)
      const read = s.deps.storedCloseDates!
      let reads = 0
      s.deps.storedCloseDates = async (tk, from) => { if (++reads === 2) throw new Error('db'); return read(tk, from) }
      await morning('2027-05-06')
      expect(count('CLHT')).toBe(1)
      expect(s.sent).toEqual([])
      expect(err.mock.calls.filter((c) => c[0] === 'close catch-up failed:')).toEqual([['close catch-up failed:', 'CLHT', 'Error: db']])
    } finally {
      err.mockRestore()
    }
  })

  test('a close that arrives, then a new failure, starts the count again', async () => {
    const err = quiet()
    try {
      const { s, answers, morning } = await kit(clht)
      answers.CLHT = { date: '2027-05-14', bars: DAYS }
      await morning('2027-05-17')
      expect(s.sent).toEqual([])
      expect(s.f.priceHistory.filter((p) => p.ticker === 'CLHT').map((p) => p.tradeDate)).toEqual(DAYS)
      answers.CLHT = 'throw'
      await morning('2027-05-18')
      expect(s.sent).toEqual([list('CLHT 2027-05-17')])
    } finally {
      err.mockRestore()
    }
  })
})
