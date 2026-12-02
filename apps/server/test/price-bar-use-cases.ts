import { test, expect } from 'bun:test'
import type { ISODate } from '@st/core'
import type { BarSize } from '@st/market-data/intraday'
import type { PriceBarRepo } from '../src/domain/repo-types'

export interface UseCaseSetup {
  repo: PriceBarRepo
  seedBar(ticker: string, size: BarSize, tradeDate: ISODate): Promise<void>
  /** Maps a label of a case to the ticker it uses; a shared database gives each label a ticker of its own. Default: the label. */
  name?: (label: string) => string
}

/**
 * The cases of the use dates, the sim source and the two deleters, written once for the in-memory fake and the real repository.
 * `make` is called once a test.
 */
export function useCases(make: () => Promise<UseCaseSetup>): void {
  const rowOf = async (repo: PriceBarRepo, ticker: string) => (await repo.status()).find((r) => r.ticker === ticker)

  test('useForSim on a new ticker makes a sim row', async () => {
    const { repo, name = (l) => l } = await make()
    const t = name('NEW')
    expect(await repo.tickers.useForSim(t, '2027-03-01')).toBe('made')
    const row = await rowOf(repo, t)
    expect(row).toMatchObject({ source: 'sim', simUsedOn: '2027-03-01', usedOn: null, removalToldOn: null, backfilled30m: false })
  })

  test('useForSim on an existing row keeps its source, stamps the day and clears the telling', async () => {
    const { repo, name = (l) => l } = await make()
    const t = name('QQQ')
    await repo.tickers.ensure(t, 'owner')
    await repo.tickers.setUse(t, { removalToldOn: '2027-02-20' })
    expect((await rowOf(repo, t))?.removalToldOn).toBe('2027-02-20')
    expect(await repo.tickers.useForSim(t.toLowerCase(), '2027-03-01')).toBe('existed')
    expect(await rowOf(repo, t)).toMatchObject({ source: 'owner', simUsedOn: '2027-03-01', removalToldOn: null })
  })

  test('a second useForSim on the same day answers existed and changes nothing', async () => {
    const { repo, name = (l) => l } = await make()
    const t = name('NEW')
    expect(await repo.tickers.useForSim(t, '2027-03-01')).toBe('made')
    const before = await rowOf(repo, t)
    expect(await repo.tickers.useForSim(t, '2027-03-01')).toBe('existed')
    expect(await rowOf(repo, t)).toEqual(before!)
  })

  test('two useForSim calls at once leave one row and do not throw', async () => {
    const { repo, name = (l) => l } = await make()
    const t = name('NEW')
    const answers = await Promise.all([repo.tickers.useForSim(t, '2027-03-01'), repo.tickers.useForSim(t, '2027-03-01')])
    expect([...answers].sort()).toEqual(['existed', 'made'])
    expect((await repo.status()).filter((r) => r.ticker === t)).toHaveLength(1)
  })

  test('simTickers lists the rows used on or after the day, ascending, whatever their source', async () => {
    const { repo, name = (l) => l } = await make()
    const [a, b, c, d] = ['A', 'B', 'C', 'D'].map(name) as [string, string, string, string]
    await repo.tickers.useForSim(a, '2027-01-01')
    await repo.tickers.useForSim(b, '2027-01-02')
    await repo.tickers.ensure(c, 'owner')
    await repo.tickers.useForSim(c, '2027-01-03')
    await repo.tickers.ensure(d, 'run')
    const mine = new Set([a, b, c, d])
    expect((await repo.tickers.simTickers('2027-01-02')).filter((t) => mine.has(t))).toEqual([b, c].sort())
  })

  test('setUse writes what it is given and leaves the rest', async () => {
    const { repo, name = (l) => l } = await make()
    const t = name('USE')
    await repo.tickers.ensure(t, 'run')
    await repo.tickers.setUse(t, { usedOn: '2027-03-01' })
    expect(await rowOf(repo, t)).toMatchObject({ usedOn: '2027-03-01', removalToldOn: null })
    await repo.tickers.setUse(t, { removalToldOn: '2027-03-05' })
    expect(await rowOf(repo, t)).toMatchObject({ usedOn: '2027-03-01', removalToldOn: '2027-03-05' })
    await repo.tickers.setUse(t, { removalToldOn: null })
    expect(await rowOf(repo, t)).toMatchObject({ usedOn: '2027-03-01', removalToldOn: null })
  })

  test('dropIfEmpty removes a row with no candle and keeps one that has a candle', async () => {
    const { repo, seedBar, name = (l) => l } = await make()
    const t = name('EMPTY')
    await repo.tickers.ensure(t, 'sim')
    expect(await repo.tickers.dropIfEmpty(t)).toBe(true)
    expect(await rowOf(repo, t)).toBeUndefined()
    await repo.tickers.ensure(t, 'sim')
    await seedBar(t, '30m', '2027-03-01')
    expect(await repo.tickers.dropIfEmpty(t)).toBe(false)
    expect(await rowOf(repo, t)).toBeDefined()
  })

  test('remove deletes the candles of both sizes and the row, and nothing of another ticker', async () => {
    const { repo, seedBar, name = (l) => l } = await make()
    const [x, y] = ['X', 'Y'].map(name) as [string, string]
    for (const t of [x, y]) {
      await repo.tickers.ensure(t, 'sim')
      await seedBar(t, '30m', '2027-03-01')
      await seedBar(t, '1h', '2027-03-01')
    }
    expect(await repo.remove(x.toLowerCase())).toBe(true)
    expect(await repo.newestStart(x, '30m')).toBeNull()
    expect(await repo.newestStart(x, '1h')).toBeNull()
    expect(await rowOf(repo, x)).toBeUndefined()
    expect(await repo.newestStart(y, '30m')).not.toBeNull()
    expect(await repo.newestStart(y, '1h')).not.toBeNull()
    expect(await rowOf(repo, y)).toMatchObject({ count30m: 1, count1h: 1 })
    expect(await repo.remove(x)).toBe(false)
  })

  test('remove with the dates the caller read deletes and answers true', async () => {
    const { repo, seedBar, name = (l) => l } = await make()
    const t = name('EXPECT')
    await repo.tickers.ensure(t, 'sim')
    await repo.tickers.setUse(t, { usedOn: '2027-01-01', removalToldOn: '2027-02-20' })
    await seedBar(t, '30m', '2027-03-01')
    const read = (await rowOf(repo, t))!
    const expectDates = { simUsedOn: read.simUsedOn, usedOn: read.usedOn, removalToldOn: read.removalToldOn }
    expect(expectDates).toEqual({ simUsedOn: null, usedOn: '2027-01-01', removalToldOn: '2027-02-20' })
    expect(await repo.remove(t, expectDates)).toBe(true)
    expect(await repo.newestStart(t, '30m')).toBeNull()
    expect(await rowOf(repo, t)).toBeUndefined()
  })

  test('remove with dates that are stale (a simulation used the ticker since) deletes neither candle nor row', async () => {
    const { repo, seedBar, name = (l) => l } = await make()
    const t = name('STALE')
    await repo.tickers.ensure(t, 'sim')
    await repo.tickers.setUse(t, { usedOn: '2027-01-01', removalToldOn: '2027-02-20' })
    await seedBar(t, '30m', '2027-03-01')
    const read = (await rowOf(repo, t))!
    const expectDates = { simUsedOn: read.simUsedOn, usedOn: read.usedOn, removalToldOn: read.removalToldOn }
    await repo.tickers.useForSim(t, '2027-03-01')
    expect(await repo.remove(t, expectDates)).toBe(false)
    expect(await repo.newestStart(t, '30m')).not.toBeNull()
    expect(await rowOf(repo, t)).toMatchObject({ simUsedOn: '2027-03-01', removalToldOn: null, count30m: 1 })
  })

  test('status carries the time of the 30-minute mark', async () => {
    const { repo, name = (l) => l } = await make()
    const t = name('MARK')
    await repo.tickers.ensure(t, 'sim')
    expect((await rowOf(repo, t))?.backfilled30mAt).toBeNull()
    await repo.tickers.markBackfilled(t, '30m')
    const mark = (await rowOf(repo, t))?.backfilled30mAt
    expect(typeof mark).toBe('number')
    expect(await rowOf(repo, t)).toMatchObject({ backfilled30m: true })
  })
}
