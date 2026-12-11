import { afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { eq } from 'drizzle-orm'
import { applyMigrations, getDb } from '../src/db/client'
import type { Db } from '../src/db/db-type'
import { getRepos } from '../src/db/repos'
import * as s from '../src/db/schema'
import { seedPriceHistory, recordSplit } from './price-seed'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

const TICKER = 'G7CHG'
const D1 = '2026-11-02'
const D2 = '2026-11-03'
const bar = (tradeDate: string, close: bigint, high = close + 10n) => ({ ticker: 'g7chg', tradeDate, open: close, high, low: close - 10n, close })

describeIf('the daily writers report the dates whose close or high changed (real repos)', () => {
  let db: Db
  beforeAll(async () => {
    db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
  })
  let calls: [string, string[]][]
  let hook: (ticker: string, dates: string[]) => void
  const repos = () => getRepos(db, { onDailyChanged: (ticker, dates) => hook(ticker, dates) })
  let errors: ReturnType<typeof spyOn<typeof console, 'error'>>
  let log: ReturnType<typeof spyOn<typeof console, 'log'>>
  beforeEach(async () => {
    calls = []
    hook = (ticker, dates) => { calls.push([ticker, dates]) }
    errors = spyOn(console, 'error').mockImplementation(() => {})
    log = spyOn(console, 'log').mockImplementation(() => {}) // the changed closes log `[closes] changed` lines
    await db.delete(s.priceHistory).where(eq(s.priceHistory.ticker, TICKER))
  })
  afterEach(async () => {
    errors.mockRestore()
    log.mockRestore()
    await db.delete(s.priceHistory).where(eq(s.priceHistory.ticker, TICKER))
  })

  test('upsertClose reports a new row, a changed close and a changed high, and nothing for the same figures or a missing high', async () => {
    const { priceHistoryRepo } = repos()
    await priceHistoryRepo.upsertClose({ ticker: 'g7chg', tradeDate: D1, close: 100n, high: 110n })
    expect(calls).toEqual([[TICKER, [D1]]])
    calls.length = 0

    await priceHistoryRepo.upsertClose({ ticker: 'g7chg', tradeDate: D1, close: 100n, high: 110n })
    expect(calls).toEqual([])

    await priceHistoryRepo.upsertClose({ ticker: 'g7chg', tradeDate: D1, close: 101n, high: 110n })
    expect(calls).toEqual([[TICKER, [D1]]])
    calls.length = 0

    await priceHistoryRepo.upsertClose({ ticker: 'g7chg', tradeDate: D1, close: 101n, high: 111n })
    expect(calls).toEqual([[TICKER, [D1]]])
    calls.length = 0

    await priceHistoryRepo.upsertClose({ ticker: 'g7chg', tradeDate: D1, close: 101n })
    await priceHistoryRepo.upsertClose({ ticker: 'g7chg', tradeDate: D1, close: 101n, high: null })
    expect(calls).toEqual([])
    expect((await priceHistoryRepo.listForTicker(TICKER)).map((r) => [r.close, r.high])).toEqual([[101n, 111n]])
  })

  test('upsertBars reports per date, and the split refresh and upsertMany report nothing', async () => {
    const r = repos()
    await r.priceHistoryRepo.upsertBars([bar(D1, 100n), bar(D2, 200n)])
    expect(calls).toEqual([[TICKER, [D1, D2]]])
    calls.length = 0

    await r.priceHistoryRepo.upsertBars([bar(D1, 100n), bar(D2, 201n)])
    expect(calls).toEqual([[TICKER, [D2]]])
    calls.length = 0

    await r.priceHistoryRepo.upsertBars([bar(D1, 100n), bar(D2, 201n)])
    // the bar of D1 differs in its low only: open and low are not compared
    await r.priceHistoryRepo.upsertBars([{ ...bar(D1, 100n), low: 1n }])
    expect(calls).toEqual([])

    await recordSplit(db, { ticker: TICKER, effectiveOn: '2026-11-04', numerator: 2, denominator: 1 }, [bar(D1, 50n)])
    await seedPriceHistory(db, [{ ticker: TICKER, tradeDate: D1, close: 1n }])
    expect(calls).toEqual([])
    expect((await r.priceHistoryRepo.listForTicker(TICKER)).map((x) => [x.tradeDate, x.close])).toEqual([[D1, 1n], [D2, 201n]])
    await db.delete(s.priceSplits).where(eq(s.priceSplits.ticker, TICKER))
  })

  test('a hook that throws: the write is stored and resolves; the ticker is told upper case', async () => {
    hook = (ticker) => { calls.push([ticker, []]); throw new Error('hook down') }
    const { priceHistoryRepo } = repos()
    await priceHistoryRepo.upsertClose({ ticker: 'g7chg', tradeDate: D1, close: 100n, high: 110n })
    expect(calls).toEqual([[TICKER, []]])
    expect((await priceHistoryRepo.listForTicker('g7chg')).map((r) => r.close)).toEqual([100n])
    expect(errors.mock.calls.some((c) => c[0] === '[ib-after-closes] hook failed:')).toBe(true)
  })

  test('with no hook the writers write as before', async () => {
    const { priceHistoryRepo } = getRepos(db)
    await priceHistoryRepo.upsertClose({ ticker: 'g7chg', tradeDate: D1, close: 100n })
    await priceHistoryRepo.upsertBars([bar(D2, 200n)])
    expect((await priceHistoryRepo.listForTicker(TICKER)).map((r) => r.close)).toEqual([100n, 200n])
  })
})
