import { describe, it, expect } from 'bun:test'
import { makePriceBarFakes } from './price-bar-fakes'
import { candle } from './price-bar-fixture'

// the cases of db-price-bars-hold.test.ts, against the fake
describe('price bar holds and restart (fakes)', () => {
  const holdOf = async (repo: ReturnType<typeof makePriceBarFakes>['priceBarRepo'], ticker: string) => (await repo.status()).find((r) => r.ticker === ticker)

  it('hold stores the figures and status answers them with the time of the hold', async () => {
    const { priceBarRepo } = makePriceBarFakes(() => 1_800_000_000_000)
    await priceBarRepo.tickers.hold('aaa', { compared: 120, differed: 118, factorPpm: 500_000, through: null })
    expect(await holdOf(priceBarRepo, 'AAA')).toMatchObject({ held: true, hold: { at: 1_800_000_000_000, compared: 120, differed: 118, factorPpm: 500_000 } })
  })

  it('a second hold keeps the time and replaces the figures; a hold with no evidence keeps the figures', async () => {
    let clock = 1_000
    const { priceBarRepo } = makePriceBarFakes(() => clock)
    await priceBarRepo.tickers.hold('AAA', { compared: 120, differed: 118, factorPpm: 500_000, through: null })
    clock = 9_000
    await priceBarRepo.tickers.hold('aaa', { compared: 90, differed: 60, factorPpm: 1_800_000, through: null })
    expect((await holdOf(priceBarRepo, 'AAA'))!.hold).toEqual({ at: 1_000, compared: 90, differed: 60, factorPpm: 1_800_000 })
    await priceBarRepo.tickers.hold('AAA')
    expect((await holdOf(priceBarRepo, 'AAA'))!.hold).toEqual({ at: 1_000, compared: 90, differed: 60, factorPpm: 1_800_000 })
  })

  it('release clears the time and the figures; a hold with no evidence after it has null figures; a ticker that is not held answers hold null', async () => {
    const { priceBarRepo } = makePriceBarFakes()
    await priceBarRepo.tickers.ensure('BBB', 'owner')
    expect(await holdOf(priceBarRepo, 'BBB')).toMatchObject({ held: false, hold: null })
    await priceBarRepo.tickers.hold('BBB', { compared: 1, differed: 1, factorPpm: null, through: null })
    await priceBarRepo.tickers.release('bbb')
    expect(await holdOf(priceBarRepo, 'BBB')).toMatchObject({ held: false, hold: null })
    await priceBarRepo.tickers.hold('BBB')
    expect((await holdOf(priceBarRepo, 'BBB'))!.hold).toMatchObject({ compared: null, differed: null, factorPpm: null })
  })

  it('lastRegularCloses answers the close of the last regular candle of each of the newest dates that have one, newest first', async () => {
    const { priceBarRepo } = makePriceBarFakes()
    const dates = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-07', '2026-12-08', '2026-12-09']
    const all = dates.flatMap((d, k) => [
      candle(d, -3, { session: 'pre', close: 7n }), candle(d, 0, { close: BigInt(1000 + k) }), candle(d, 1, { close: BigInt(2000 + k) }),
      candle(d, 12, { close: BigInt(3000 + k) }), candle(d, 13, { session: 'post', close: 9n }),
    ])
    all.push(candle('2026-12-10', -3, { session: 'pre', close: 5n }))
    await priceBarRepo.store('AAA', '30m', all, '2026-12-20', '')
    await priceBarRepo.store('AAA', '1h', dates.concat('2026-12-10').map((d) => candle(d, 0, { close: 4n })), '2026-12-20', '')
    expect(await priceBarRepo.lastRegularCloses('aaa', 5)).toEqual([
      { tradeDate: '2026-12-09', close: 3006n }, { tradeDate: '2026-12-08', close: 3005n }, { tradeDate: '2026-12-07', close: 3004n },
      { tradeDate: '2026-12-04', close: 3003n }, { tradeDate: '2026-12-03', close: 3002n },
    ])
    expect(await priceBarRepo.lastRegularCloses('AAA', 100)).toHaveLength(7)
    expect(await priceBarRepo.lastRegularCloses('ZZZ', 5)).toEqual([])
  })

  it('restart deletes the held ticker\'s candles of both sizes and clears the hold and both marks, and touches no other ticker', async () => {
    const { priceBarRepo, rows } = makePriceBarFakes()
    for (const t of ['AAA', 'BBB']) {
      await priceBarRepo.tickers.ensure(t, 'owner')
      await priceBarRepo.tickers.markBackfilled(t, '30m')
      await priceBarRepo.tickers.markBackfilled(t, '1h')
      await priceBarRepo.store(t, '30m', [candle('2026-12-14', 0), candle('2026-12-14', 1)], '2026-12-14', '')
      await priceBarRepo.store(t, '1h', [candle('2026-12-14', 0)], '2026-12-14', '')
      await priceBarRepo.tickers.hold(t, { compared: 120, differed: 118, factorPpm: 500_000, through: null })
    }
    expect(await priceBarRepo.restart('aaa', '2026-12-14')).toBe('restarted')
    expect(rows.filter((r) => r.ticker === 'AAA')).toEqual([])
    expect(rows.filter((r) => r.ticker === 'BBB')).toHaveLength(3)
    expect(await priceBarRepo.tickers.get('AAA')).toEqual({ backfilled30m: false, backfilled1h: false, backfilled30mAt: null, held: false, heldThrough: null, askedAt: null, restartedOn: '2026-12-14' })
    expect(await holdOf(priceBarRepo, 'AAA')).toMatchObject({ source: 'owner', count30m: 0, count1h: 0, held: false, hold: null })
    expect(await priceBarRepo.tickers.get('BBB')).toMatchObject({ backfilled30m: true, backfilled1h: true, held: true })
  })

  it('restart of a ticker that is not held answers not-held and loses nothing; an unknown ticker answers not-found', async () => {
    const { priceBarRepo, rows } = makePriceBarFakes()
    await priceBarRepo.tickers.ensure('AAA', 'run')
    await priceBarRepo.tickers.markBackfilled('AAA', '30m')
    await priceBarRepo.store('AAA', '30m', [candle('2026-12-14', 0)], '2026-12-14', '')
    expect(await priceBarRepo.restart('AAA', '2026-12-14')).toBe('not-held')
    expect(rows).toHaveLength(1)
    expect(await priceBarRepo.tickers.get('AAA')).toMatchObject({ backfilled30m: true })
    expect(await priceBarRepo.restart('ZZZ', '2026-12-14')).toBe('not-found')
  })

  it('hold keeps the later of the days it kept, a null day leaves the stored one, and release and restart clear it', async () => {
    const { priceBarRepo } = makePriceBarFakes()
    const figures = { compared: 10, differed: 10, factorPpm: 500_000 }
    const through = async () => (await priceBarRepo.tickers.get('AAA'))?.heldThrough
    await priceBarRepo.tickers.hold('AAA', { ...figures, through: '2026-12-10' })
    expect(await through()).toBe('2026-12-10')
    await priceBarRepo.tickers.hold('AAA', { ...figures, through: '2026-12-08' })
    expect(await through()).toBe('2026-12-10')
    await priceBarRepo.tickers.hold('AAA', { ...figures, through: null })
    expect(await through()).toBe('2026-12-10')
    await priceBarRepo.tickers.hold('AAA')
    expect(await through()).toBe('2026-12-10')
    await priceBarRepo.tickers.hold('AAA', { ...figures, through: '2026-12-14' })
    expect(await through()).toBe('2026-12-14')
    await priceBarRepo.tickers.release('AAA')
    expect(await through()).toBeNull()
    await priceBarRepo.tickers.hold('AAA', { ...figures, through: '2026-12-09' })
    expect(await through()).toBe('2026-12-09')
    expect(await priceBarRepo.restart('AAA', '2026-12-14')).toBe('restarted')
    expect(await through()).toBeNull()
  })

  it('lastRegularCloses with through answers the newest dates on or before it', async () => {
    const { priceBarRepo } = makePriceBarFakes()
    const dates = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-07', '2026-12-08', '2026-12-09']
    await priceBarRepo.store('AAA', '30m', dates.map((d, k) => candle(d, 0, { close: BigInt(1000 + k) })), '2026-12-20', '')
    expect((await priceBarRepo.lastRegularCloses('AAA', 3, '2026-12-04')).map((r) => r.tradeDate)).toEqual(['2026-12-04', '2026-12-03', '2026-12-02'])
    expect((await priceBarRepo.lastRegularCloses('AAA', 3, '2026-12-05')).map((r) => r.tradeDate)).toEqual(['2026-12-04', '2026-12-03', '2026-12-02'])
    expect(await priceBarRepo.lastRegularCloses('AAA', 3, '2026-11-30')).toEqual([])
    expect(await priceBarRepo.lastRegularCloses('AAA', 2)).toHaveLength(2)
  })

  it('restart keeps its day and nothing clears it; a provider\'s split dated on or before it adjusts none of the ticker\'s candles, one dated after it does, as the real repository does', async () => {
    const { priceBarRepo, priceSplitRepo, rows, tickerRows } = makePriceBarFakes()
    const [a, b] = ['AAA', 'BBB']
    for (const t of [a, b]) {
      await priceBarRepo.tickers.hold(t)
      await priceBarRepo.restart(t, t === a ? '2026-12-15' : '2026-12-14')
      await priceBarRepo.store(t, '30m', [candle('2026-12-14', 0)], '2026-12-16', '')
      await priceBarRepo.store(t, '1h', [candle('2026-12-14', 0)], '2026-12-16', '')
    }
    await priceBarRepo.tickers.hold(a)
    await priceBarRepo.tickers.release(a)
    expect(tickerRows.get(a)!.restartedOn).toBe('2026-12-15')
    const split = (ticker: string) => ({ ticker, effectiveOn: '2026-12-15', numerator: 2, denominator: 1 })
    expect(await priceSplitRepo.record(split(a), [], null)).toBe('recorded')
    expect(await priceSplitRepo.record(split(b), [], null)).toBe('recorded')
    expect(rows.filter((r) => r.ticker === a).map((r) => r.close)).toEqual([200_000n, 200_000n])
    expect(rows.filter((r) => r.ticker === b).map((r) => r.close)).toEqual([100_000n, 100_000n])
    expect(rows.filter((r) => r.ticker === b).map((r) => r.volume)).toEqual([2_000n, 2_000n])
  })
})
