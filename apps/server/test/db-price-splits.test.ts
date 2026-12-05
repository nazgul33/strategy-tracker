import { describe, test, expect, beforeAll } from 'bun:test'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import type { BarRow } from '../src/db/repos-bars'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('price split repository on the real repos', () => {
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    const db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  let seq = 0
  const freshTicker = () => 'PS' + `${Date.now()}${seq++}`.slice(-10)

  // A fresh ticker with closes on 2026-12-14 and 2026-12-15; the split and the bars are handed in with the ticker in lower case.
  async function seeded() {
    const ticker = freshTicker()
    const { priceSplitRepo, priceHistoryRepo, ibRefPriceRepo } = repos
    await priceHistoryRepo.upsertMany([{ ticker, tradeDate: '2026-12-14', close: 300_000n }, { ticker, tradeDate: '2026-12-15', close: 152_000n }])
    const split = { ticker: ticker.toLowerCase(), effectiveOn: '2026-12-15', numerator: 2, denominator: 1 }
    const ref = { ticker, tradeDate: '2026-12-15', price: 300_000n, source: 'last-close' as const }
    const bar = (tradeDate: string, close: bigint): BarRow => ({ ticker: ticker.toLowerCase(), tradeDate, open: close, high: close, low: close, close })
    const closeOn = async (day: string) => (await priceHistoryRepo.listForTicker(ticker)).find((r) => r.tradeDate === day)?.close
    return { ticker, split, ref, bar, closeOn, priceSplitRepo, priceHistoryRepo, ibRefPriceRepo }
  }

  test('records a split with its bars and rewrites the last-close reference price', async () => {
    const { ticker, split, ref, bar, closeOn, priceSplitRepo, ibRefPriceRepo } = await seeded()
    await ibRefPriceRepo.insertIfAbsent(ref)

    expect(await priceSplitRepo.record(split, [bar('2026-12-14', 150_000n)], { tradeDate: '2026-12-15', price: 150_000n })).toBe('recorded')

    const rows = await priceSplitRepo.listForTicker(ticker)
    expect(rows).toMatchObject([{ ticker, effectiveOn: '2026-12-15', numerator: 2, denominator: 1, source: 'provider' }])
    expect(rows[0]!.recordedAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
    // the same instant as epoch milliseconds, read by the database whatever its time zone
    expect(Math.abs(rows[0]!.recordedAtMs! - Date.now())).toBeLessThan(60_000)
    expect(await closeOn('2026-12-14')).toBe(150_000n)
    expect(await closeOn('2026-12-15')).toBe(152_000n)
    expect(await ibRefPriceRepo.get(ticker, '2026-12-15')).toEqual({ ...ref, price: 150_000n })
  })

  test('leaves a premarket reference price alone', async () => {
    const { ticker, split, ref, bar, priceSplitRepo, ibRefPriceRepo } = await seeded()
    const premarket = { ...ref, price: 151_000n, source: 'premarket' as const }
    await ibRefPriceRepo.insertIfAbsent(premarket)

    expect(await priceSplitRepo.record(split, [bar('2026-12-14', 150_000n)], { tradeDate: '2026-12-15', price: 150_000n })).toBe('recorded')

    expect(await ibRefPriceRepo.get(ticker, '2026-12-15')).toEqual(premarket)
  })

  test('a second record of the same split writes nothing and answers exists', async () => {
    const { ticker, split, ref, bar, closeOn, priceSplitRepo, priceHistoryRepo, ibRefPriceRepo } = await seeded()
    await ibRefPriceRepo.insertIfAbsent(ref)
    await priceSplitRepo.record(split, [bar('2026-12-14', 150_000n)], { tradeDate: '2026-12-15', price: 150_000n })

    const again = await priceSplitRepo.record(
      { ...split, numerator: 4 }, [bar('2026-12-11', 70_000n), bar('2026-12-14', 75_000n)], { tradeDate: '2026-12-15', price: 75_000n },
    )

    expect(again).toBe('exists')
    expect(await priceSplitRepo.listForTicker(ticker)).toMatchObject([{ numerator: 2, denominator: 1, source: 'provider' }])
    expect((await priceHistoryRepo.listForTicker(ticker)).map((r) => r.tradeDate)).toEqual(['2026-12-14', '2026-12-15'])
    expect(await closeOn('2026-12-14')).toBe(150_000n)
    expect((await ibRefPriceRepo.get(ticker, '2026-12-15'))?.price).toBe(150_000n)
  })

  test('the same split recorded twice at once: one records, the other answers exists and writes nothing', async () => {
    for (let round = 0; round < 5; round++) {
      const { ticker, split, ref, bar, closeOn, priceSplitRepo, ibRefPriceRepo } = await seeded()
      await ibRefPriceRepo.insertIfAbsent(ref)
      const prices = [150_000n, 75_000n]

      const outcomes = await Promise.all(prices.map((p) => priceSplitRepo.record(split, [bar('2026-12-14', p)], { tradeDate: '2026-12-15', price: p })))

      expect([...outcomes].sort()).toEqual(['exists', 'recorded'])
      const winner = prices[outcomes.indexOf('recorded')]!
      expect(await priceSplitRepo.listForTicker(ticker)).toHaveLength(1)
      expect(await closeOn('2026-12-14')).toBe(winner)
      expect((await ibRefPriceRepo.get(ticker, '2026-12-15'))?.price).toBe(winner)
    }
  })

  test('recordOwner stores an owner row and touches no price; a second one for the day answers false', async () => {
    const { ticker, split, ref, closeOn, priceSplitRepo, ibRefPriceRepo } = await seeded()
    await ibRefPriceRepo.insertIfAbsent(ref)

    expect(await priceSplitRepo.recordOwner(split)).toEqual({ recorded: true, correctionId: null })

    expect(await priceSplitRepo.listForTicker(ticker.toLowerCase())).toMatchObject([{ ticker, effectiveOn: '2026-12-15', numerator: 2, denominator: 1, source: 'owner' }])
    expect(await closeOn('2026-12-14')).toBe(300_000n)
    expect(await ibRefPriceRepo.get(ticker, '2026-12-15')).toEqual(ref)

    expect(await priceSplitRepo.recordOwner({ ...split, numerator: 3 })).toEqual({ recorded: false, correctionId: null })
    expect(await priceSplitRepo.listForTicker(ticker)).toMatchObject([{ numerator: 2, denominator: 1, source: 'owner' }])

    const later = { ...split, effectiveOn: '2027-01-20' }
    await priceSplitRepo.record(later, [], null)
    expect(await priceSplitRepo.recordOwner(later)).toEqual({ recorded: false, correctionId: null })
    expect((await priceSplitRepo.listForTicker(ticker)).map((r) => r.source)).toEqual(['owner', 'provider'])
  })

  test('record replaces an owner row: provider ratio and source, bars written, answers replaced-owner', async () => {
    const { ticker, split, ref, bar, closeOn, priceSplitRepo, ibRefPriceRepo } = await seeded()
    await ibRefPriceRepo.insertIfAbsent(ref)
    await priceSplitRepo.recordOwner({ ...split, numerator: 3, denominator: 2 })

    expect(await priceSplitRepo.record(split, [bar('2026-12-14', 150_000n)], null)).toBe('replaced-owner')

    expect(await priceSplitRepo.listForTicker(ticker)).toMatchObject([{ ticker, effectiveOn: '2026-12-15', numerator: 2, denominator: 1, source: 'provider' }])
    expect(await closeOn('2026-12-14')).toBe(150_000n)
    // no reference price was handed in, so the stored one stays
    expect(await ibRefPriceRepo.get(ticker, '2026-12-15')).toEqual(ref)
  })

  test('removeOwner deletes an owner row and refuses a provider row', async () => {
    const { ticker, split, priceSplitRepo } = await seeded()
    await priceSplitRepo.recordOwner({ ...split, effectiveOn: '2027-01-20' })
    await priceSplitRepo.record(split, [], null)
    expect((await priceSplitRepo.listForTicker(ticker)).map((r) => r.effectiveOn)).toEqual(['2026-12-15', '2027-01-20'])

    expect(await priceSplitRepo.removeOwner(ticker.toLowerCase(), '2027-01-20')).toBe(true)
    expect(await priceSplitRepo.removeOwner(ticker, '2027-01-20')).toBe(false)
    expect(await priceSplitRepo.removeOwner(ticker, '2026-12-15')).toBe(false)

    expect(await priceSplitRepo.listForTicker(ticker)).toMatchObject([{ effectiveOn: '2026-12-15', source: 'provider' }])
  })

  test('oldestDate is the first stored day, null for none', async () => {
    const { ticker, priceHistoryRepo } = await seeded()

    expect(await priceHistoryRepo.oldestDate(ticker.toLowerCase())).toBe('2026-12-14')
    expect(await priceHistoryRepo.oldestDate(freshTicker())).toBeNull()
  })

  test('upserts 1,200 bars in one record call', async () => {
    const { ticker, split, bar, closeOn, priceSplitRepo, priceHistoryRepo } = await seeded()
    const day = (i: number) => new Date(Date.UTC(2023, 0, 1) + i * 86_400_000).toISOString().slice(0, 10)
    const bars = Array.from({ length: 1_200 }, (_, i) => bar(day(i), BigInt(10_000 + i)))

    expect(await priceSplitRepo.record(split, [...bars, bar('2026-12-14', 150_000n)], null)).toBe('recorded')

    const stored = await priceHistoryRepo.listForTicker(ticker)
    expect(stored).toHaveLength(1_202)
    expect(stored[0]).toMatchObject({ tradeDate: day(0), open: 10_000n, high: 10_000n, low: 10_000n, close: 10_000n })
    expect(stored[1_199]).toMatchObject({ tradeDate: day(1_199), close: 11_199n })
    expect(await closeOn('2026-12-14')).toBe(150_000n)
  })
})
