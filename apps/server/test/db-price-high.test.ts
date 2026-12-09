import { describe, test, expect, beforeAll, beforeEach, afterEach, spyOn } from 'bun:test'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

const DAY = '2026-12-15'

describeIf('upsertClose on the real repos', () => {
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    const db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  // These tests overwrite closes on purpose; the `[closes] changed` lines are kept off the output.
  let log: ReturnType<typeof spyOn<typeof console, 'log'>>
  beforeEach(() => { log = spyOn(console, 'log').mockImplementation(() => {}) })
  afterEach(() => { log.mockRestore() })

  let seq = 0
  // A ticker no other test wrote, with a reader of its stored rows.
  function setup() {
    const ticker = 'PH' + `${Date.now()}${seq++}`.slice(-10)
    const { priceHistoryRepo } = repos
    const rows = () => priceHistoryRepo.listForTicker(ticker)
    const row = async (tradeDate: string) => {
      const r = (await rows()).find((x) => x.tradeDate === tradeDate)
      return r ? { open: r.open, high: r.high, low: r.low, close: r.close } : undefined
    }
    return { ticker, priceHistoryRepo, rows, row }
  }

  test('upsertClose stores the high with the close', async () => {
    const { ticker, priceHistoryRepo, rows, row } = setup()

    await priceHistoryRepo.upsertClose({ ticker: ticker.toLowerCase(), tradeDate: DAY, close: 1_000_000n, high: 1_050_000n })
    await priceHistoryRepo.upsertClose({ ticker, tradeDate: '2026-12-16', close: 1_010_000n })
    await priceHistoryRepo.upsertClose({ ticker, tradeDate: '2026-12-17', close: 1_020_000n, high: null })

    expect(await row(DAY)).toEqual({ open: null, high: 1_050_000n, low: null, close: 1_000_000n })
    expect(await row('2026-12-16')).toEqual({ open: null, high: null, low: null, close: 1_010_000n })
    expect(await row('2026-12-17')).toEqual({ open: null, high: null, low: null, close: 1_020_000n })
    expect((await rows()).map((r) => [r.ticker, r.tradeDate, r.close])).toEqual([
      [ticker, DAY, 1_000_000n], [ticker, '2026-12-16', 1_010_000n], [ticker, '2026-12-17', 1_020_000n],
    ])
  })

  test('a later close without a high keeps the stored high', async () => {
    const { ticker, priceHistoryRepo, rows, row } = setup()
    await priceHistoryRepo.upsertClose({ ticker, tradeDate: DAY, close: 1_000_000n, high: 1_050_000n })

    await priceHistoryRepo.upsertClose({ ticker, tradeDate: DAY, close: 1_001_000n })
    expect(await row(DAY)).toEqual({ open: null, high: 1_050_000n, low: null, close: 1_001_000n })

    await priceHistoryRepo.upsertClose({ ticker, tradeDate: DAY, close: 1_002_000n, high: null })
    expect(await row(DAY)).toEqual({ open: null, high: 1_050_000n, low: null, close: 1_002_000n })
    expect(await rows()).toHaveLength(1)
  })

  test('a later close with a high replaces it', async () => {
    const { ticker, priceHistoryRepo, rows, row } = setup()
    await priceHistoryRepo.upsertClose({ ticker, tradeDate: DAY, close: 1_000_000n, high: 1_050_000n })

    await priceHistoryRepo.upsertClose({ ticker, tradeDate: DAY, close: 1_001_000n, high: 1_060_000n })

    expect(await row(DAY)).toEqual({ open: null, high: 1_060_000n, low: null, close: 1_001_000n })
    expect(await rows()).toHaveLength(1)
  })

  test('it leaves open and low alone on a full bar', async () => {
    const { ticker, priceHistoryRepo, rows, row } = setup()
    await priceHistoryRepo.upsertBars([{ ticker, tradeDate: DAY, open: 990_000n, high: 1_050_000n, low: 980_000n, close: 1_000_000n }])

    await priceHistoryRepo.upsertClose({ ticker, tradeDate: DAY, close: 1_001_000n })
    expect(await row(DAY)).toEqual({ open: 990_000n, high: 1_050_000n, low: 980_000n, close: 1_001_000n })

    await priceHistoryRepo.upsertClose({ ticker, tradeDate: DAY, close: 1_002_000n, high: 1_060_000n })
    expect(await row(DAY)).toEqual({ open: 990_000n, high: 1_060_000n, low: 980_000n, close: 1_002_000n })
    expect(await rows()).toHaveLength(1)
    expect(await priceHistoryRepo.listBars(ticker, DAY, DAY)).toEqual([{ tradeDate: DAY, open: 990_000n, high: 1_060_000n, low: 980_000n, close: 1_002_000n }])
  })
})
