import { describe, test, expect, beforeAll, spyOn } from 'bun:test'
import { MarketDataError, type OHLCBar } from '@st/market-data'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import { makeCachedBarReader } from '../src/market/bars'
import { seedPriceHistory } from './price-seed'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('cached bar reader on the real repos', () => {
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    const db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  const week = ['2026-01-05', '2026-01-06', '2026-01-07', '2026-01-08', '2026-01-09']
  const mk = (date: string): OHLCBar => ({ date, open: 10_000n, high: 12_000n, low: 9_000n, close: 11_000n })

  test('a second read over the same range makes zero upstream calls; today is never stored', async () => {
    const ticker = 'BR' + Date.now()
    const ranges: [string, string][] = []
    const upstream = async (_t: string, from: string, to: string) => {
      ranges.push([from, to])
      const out = week.filter((d) => d >= from && d <= to).map(mk)
      if (out.length === 0) throw new MarketDataError('no-data')
      return { bars: out, splits: [] }
    }
    const read = makeCachedBarReader({ upstream, repos, today: () => '2026-01-09' })

    const first = await read(ticker, '2026-01-05', '2026-01-09')
    expect(first.map((b) => b.date)).toEqual(week)
    expect(ranges).toEqual([['2026-01-09', '2026-01-09'], ['2026-01-05', '2026-01-08']])

    ranges.length = 0
    const second = await read(ticker.toLowerCase(), '2026-01-05', '2026-01-08')
    expect(ranges).toEqual([])
    expect(second).toEqual(week.slice(0, 4).map(mk))

    expect(await repos.barCoverageRepo.list(ticker)).toEqual([{ fromDate: '2026-01-05', toDate: '2026-01-08' }])
    const rows = await repos.priceHistoryRepo.listForTicker(ticker)
    expect(rows.map((r) => r.tradeDate)).toEqual(week.slice(0, 4))
  })
})

describeIf('insertMissingCloses, latestDate and the changed-close log on the real repos', () => {
  let db: Awaited<ReturnType<typeof getDb>>
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
  })
  const bar = (tradeDate: string, close: bigint) => ({ ticker: '', tradeDate, open: close, high: close + 100n, low: close - 100n, close })

  test('insertMissingCloses inserts the missing rows only, reports them once and never changes a stored row', async () => {
    const T = 'BF' + Date.now()
    const hook: [string, string[]][] = []
    const { priceHistoryRepo } = getRepos(db, { onDailyChanged: (t, d) => { hook.push([t, d]) } })
    await seedPriceHistory(db, [{ ticker: T, tradeDate: '2027-05-04', close: 100_000n }])

    const inserted = await priceHistoryRepo.insertMissingCloses(T.toLowerCase(), [
      { date: '2027-05-05', close: 105_000n, high: null },
      { date: '2027-05-04', close: 999_000n, high: 999_900n },
      { date: '2027-05-03', close: 95_000n, high: 95_500n },
    ])
    expect(inserted).toEqual(['2027-05-03', '2027-05-05'])
    expect(hook).toEqual([[T, ['2027-05-03', '2027-05-05']]])
    const rows = await priceHistoryRepo.listForTicker(T)
    expect(rows.map((r) => [r.tradeDate, r.close, r.high, r.open])).toEqual([
      ['2027-05-03', 95_000n, 95_500n, null],
      ['2027-05-04', 100_000n, null, null],
      ['2027-05-05', 105_000n, null, null],
    ])

    hook.length = 0
    expect(await priceHistoryRepo.insertMissingCloses(T, [{ date: '2027-05-03', close: 1n, high: null }])).toEqual([])
    expect(await priceHistoryRepo.insertMissingCloses(T, [])).toEqual([])
    expect(hook).toEqual([])
  })

  test('latestDate answers the newest stored date, null for none', async () => {
    const T = 'BL' + Date.now()
    const { priceHistoryRepo } = getRepos(db)
    expect(await priceHistoryRepo.latestDate(T)).toBeNull()
    await seedPriceHistory(db, [{ ticker: T, tradeDate: '2027-05-05', close: 1n }, { ticker: T, tradeDate: '2027-05-03', close: 1n }])
    expect(await priceHistoryRepo.latestDate(T.toLowerCase())).toBe('2027-05-05')
  })

  test('latestClose answers the newest stored date with its close, null for none', async () => {
    const T = 'BK' + Date.now()
    const { priceHistoryRepo } = getRepos(db)
    expect(await priceHistoryRepo.latestClose(T)).toBeNull()
    await seedPriceHistory(db, [{ ticker: T, tradeDate: '2027-05-05', close: 7n }, { ticker: T, tradeDate: '2027-05-03', close: 3n }])
    expect(await priceHistoryRepo.latestClose(T.toLowerCase())).toEqual({ tradeDate: '2027-05-05', close: 7n })
  })

  test('a changed close logs one line with both values and the writer; an equal close, a new row, a high-only change and insertMissingCloses log none', async () => {
    const T = 'BC' + Date.now()
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      for (const hooked of [false, true]) {
        const t = hooked ? T + 'H' : T
        const { priceHistoryRepo } = getRepos(db, hooked ? { onDailyChanged: () => {} } : {})
        await priceHistoryRepo.upsertClose({ ticker: t, tradeDate: '2027-05-05', close: 110_000n, high: 115_000n })
        await priceHistoryRepo.upsertClose({ ticker: t, tradeDate: '2027-05-05', close: 110_000n, high: 115_000n })
        await priceHistoryRepo.upsertClose({ ticker: t, tradeDate: '2027-05-05', close: 110_000n, high: 116_000n })
        await priceHistoryRepo.insertMissingCloses(t, [{ date: '2027-05-05', close: 1n, high: null }, { date: '2027-05-06', close: 2n, high: null }])
        await seedPriceHistory(db, [{ ticker: t, tradeDate: '2027-05-07', close: 1n }, { ticker: t, tradeDate: '2027-05-07', close: 2n }])
        expect(log.mock.calls).toEqual([])

        await priceHistoryRepo.upsertClose({ ticker: t, tradeDate: '2027-05-05', close: 112_300n })
        expect(log.mock.calls).toEqual([[`[closes] changed ${t} 2027-05-05 11.0000 -> 11.2300 (close)`]])
        log.mockClear()

        const ours = { ...bar('2027-05-05', 112_300n), ticker: t }
        await priceHistoryRepo.upsertBars([ours, { ...bar('2027-05-08', 5_000n), ticker: t }])
        expect(log.mock.calls).toEqual([])
        await priceHistoryRepo.upsertBars([{ ...ours, close: 113_000n }])
        expect(log.mock.calls).toEqual([[`[closes] changed ${t} 2027-05-05 11.2300 -> 11.3000 (bars)`]])
        log.mockClear()
      }
    } finally { log.mockRestore() }
  })
})
