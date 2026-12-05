import { describe, it, expect } from 'bun:test'
import type { BarRow } from '../src/db/repos-bars'
import { FAKE_CREATED_AT } from './booking-fakes'
import { makeRepos } from './day-fakes'
import { makeFakes } from './http-fakes'

const bar = (tradeDate: string, close: bigint): BarRow => ({ ticker: 'AAA', tradeDate, open: close, high: close, low: close, close })
const SPLIT = { ticker: 'aaa', effectiveOn: '2026-12-15', numerator: 2, denominator: 1 }
const REF = { ticker: 'AAA', tradeDate: '2026-12-15', price: 300_000n, source: 'last-close' as const }

async function seeded() {
  const f = makeFakes()
  const { priceSplitRepo, priceHistoryRepo, ibRefPriceRepo } = f.repos
  await priceHistoryRepo.upsertMany([{ ticker: 'AAA', tradeDate: '2026-12-14', close: 300_000n }, { ticker: 'AAA', tradeDate: '2026-12-15', close: 152_000n }])
  const closeOn = async (day: string) => (await priceHistoryRepo.listForTicker('AAA')).find((r) => r.tradeDate === day)?.close
  return { f, priceSplitRepo, priceHistoryRepo, ibRefPriceRepo, closeOn }
}

describe('price split repository (fakes)', () => {
  it('records a split with its bars and rewrites the last-close reference price', async () => {
    const { f, priceSplitRepo, ibRefPriceRepo, closeOn } = await seeded()
    await ibRefPriceRepo.insertIfAbsent(REF)

    expect(await priceSplitRepo.record(SPLIT, [bar('2026-12-14', 150_000n)], { tradeDate: '2026-12-15', price: 150_000n })).toBe('recorded')

    expect(await priceSplitRepo.listForTicker('AAA')).toEqual([
      { ticker: 'AAA', effectiveOn: '2026-12-15', numerator: 2, denominator: 1, source: 'provider', recordedAt: FAKE_CREATED_AT },
    ])
    expect(f.priceSplits).toHaveLength(1)
    expect(await closeOn('2026-12-14')).toBe(150_000n)
    expect(await closeOn('2026-12-15')).toBe(152_000n)
    expect(await ibRefPriceRepo.get('AAA', '2026-12-15')).toEqual({ ...REF, price: 150_000n })
  })

  it('leaves a premarket reference price alone', async () => {
    const { priceSplitRepo, ibRefPriceRepo } = await seeded()
    const premarket = { ...REF, price: 151_000n, source: 'premarket' as const }
    await ibRefPriceRepo.insertIfAbsent(premarket)

    expect(await priceSplitRepo.record(SPLIT, [bar('2026-12-14', 150_000n)], { tradeDate: '2026-12-15', price: 150_000n })).toBe('recorded')

    expect(await ibRefPriceRepo.get('AAA', '2026-12-15')).toEqual(premarket)
  })

  it('a second record of the same split writes nothing and answers exists', async () => {
    const { priceSplitRepo, priceHistoryRepo, ibRefPriceRepo, closeOn } = await seeded()
    await ibRefPriceRepo.insertIfAbsent(REF)
    await priceSplitRepo.record(SPLIT, [bar('2026-12-14', 150_000n)], { tradeDate: '2026-12-15', price: 150_000n })

    const again = await priceSplitRepo.record(
      { ...SPLIT, numerator: 4 }, [bar('2026-12-11', 70_000n), bar('2026-12-14', 75_000n)], { tradeDate: '2026-12-15', price: 75_000n },
    )

    expect(again).toBe('exists')
    expect(await priceSplitRepo.listForTicker('AAA')).toMatchObject([{ numerator: 2, denominator: 1, source: 'provider' }])
    expect((await priceHistoryRepo.listForTicker('AAA')).map((r) => r.tradeDate)).toEqual(['2026-12-14', '2026-12-15'])
    expect(await closeOn('2026-12-14')).toBe(150_000n)
    expect((await ibRefPriceRepo.get('AAA', '2026-12-15'))?.price).toBe(150_000n)
  })

  it('recordOwner stores an owner row and touches no price; a second one for the day answers false', async () => {
    const { priceSplitRepo, ibRefPriceRepo, closeOn } = await seeded()
    await ibRefPriceRepo.insertIfAbsent(REF)

    expect(await priceSplitRepo.recordOwner(SPLIT)).toEqual({ recorded: true, correctionId: null })

    expect(await priceSplitRepo.listForTicker('aaa')).toEqual([
      { ticker: 'AAA', effectiveOn: '2026-12-15', numerator: 2, denominator: 1, source: 'owner', recordedAt: FAKE_CREATED_AT },
    ])
    expect(await closeOn('2026-12-14')).toBe(300_000n)
    expect(await ibRefPriceRepo.get('AAA', '2026-12-15')).toEqual(REF)

    expect(await priceSplitRepo.recordOwner({ ...SPLIT, numerator: 3 })).toEqual({ recorded: false, correctionId: null })
    expect(await priceSplitRepo.listForTicker('AAA')).toMatchObject([{ numerator: 2, denominator: 1, source: 'owner' }])

    const later = { ...SPLIT, effectiveOn: '2027-01-20' }
    await priceSplitRepo.record(later, [], null)
    expect(await priceSplitRepo.recordOwner(later)).toEqual({ recorded: false, correctionId: null })
    expect((await priceSplitRepo.listForTicker('AAA')).map((r) => r.source)).toEqual(['owner', 'provider'])
  })

  it('record replaces an owner row: provider ratio and source, bars written, answers replaced-owner', async () => {
    const { priceSplitRepo, ibRefPriceRepo, closeOn } = await seeded()
    await ibRefPriceRepo.insertIfAbsent(REF)
    await priceSplitRepo.recordOwner({ ...SPLIT, numerator: 3, denominator: 2 })

    expect(await priceSplitRepo.record(SPLIT, [bar('2026-12-14', 150_000n)], null)).toBe('replaced-owner')

    expect(await priceSplitRepo.listForTicker('AAA')).toMatchObject([{ ticker: 'AAA', effectiveOn: '2026-12-15', numerator: 2, denominator: 1, source: 'provider' }])
    expect(await closeOn('2026-12-14')).toBe(150_000n)
    // no reference price was handed in, so the stored one stays
    expect(await ibRefPriceRepo.get('AAA', '2026-12-15')).toEqual(REF)
  })

  it('removeOwner deletes an owner row and refuses a provider row', async () => {
    const { priceSplitRepo } = await seeded()
    const owners = { ...SPLIT, effectiveOn: '2027-01-20' }
    await priceSplitRepo.recordOwner(owners)
    await priceSplitRepo.record(SPLIT, [], null)
    expect((await priceSplitRepo.listForTicker('AAA')).map((r) => r.effectiveOn)).toEqual(['2026-12-15', '2027-01-20'])

    expect(await priceSplitRepo.removeOwner('aaa', '2027-01-20')).toBe(true)
    expect(await priceSplitRepo.removeOwner('AAA', '2027-01-20')).toBe(false)
    expect(await priceSplitRepo.removeOwner('AAA', '2026-12-15')).toBe(false)

    expect(await priceSplitRepo.listForTicker('AAA')).toMatchObject([{ effectiveOn: '2026-12-15', source: 'provider' }])
  })

  it('oldestDate is the first stored day, null for none', async () => {
    const { priceHistoryRepo } = await seeded()
    await priceHistoryRepo.upsertMany([{ ticker: 'AAB', tradeDate: '2026-12-01', close: 1n }])

    expect(await priceHistoryRepo.oldestDate('aaa')).toBe('2026-12-14')
    expect(await priceHistoryRepo.oldestDate('ZZZ')).toBeNull()
  })

  it('the morning fakes carry the same repository over their own stores', async () => {
    const d = makeRepos()
    d.priceHistory.push({ ticker: 'AAA', tradeDate: '2026-12-14', close: 300_000n })
    d.ib.refs.push({ ...REF })

    expect(await d.repos.priceSplitRepo.record(SPLIT, [bar('2026-12-14', 150_000n)], { tradeDate: '2026-12-15', price: 150_000n })).toBe('recorded')

    expect(d.priceSplits).toMatchObject([{ ticker: 'AAA', effectiveOn: '2026-12-15', source: 'provider' }])
    expect(d.priceHistory).toMatchObject([{ ticker: 'AAA', tradeDate: '2026-12-14', close: 150_000n }])
    expect(d.ib.refs).toEqual([{ ...REF, price: 150_000n }])
    expect(await d.repos.priceHistoryRepo.oldestDate('AAA')).toBe('2026-12-14')
  })
})
