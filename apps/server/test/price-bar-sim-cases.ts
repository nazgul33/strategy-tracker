import { test, expect } from 'bun:test'
import type { BarSize, IntradayBar } from '@st/market-data/intraday'
import type { PriceBarRepo, SimBar } from '../src/domain/repo-types'
import { candle, startOf } from './price-bar-fixture'

export interface SimBarsSetup {
  repo: PriceBarRepo
  /** Maps a label of a case to the ticker it uses; a shared database gives each label a ticker of its own. Default: the label. */
  name?: (label: string) => string
}

const put = (repo: PriceBarRepo, ticker: string, size: BarSize, bars: IntradayBar[]) => repo.store(ticker, size, bars, '2027-12-31', '')
const simBar = (size: BarSize, b: IntradayBar): SimBar => ({ size, startAt: b.startAt, tradeDate: b.tradeDate, session: b.session, open: b.open, high: b.high, close: b.close })

/** The cases of `simBars`, written once for the in-memory fake and the real repository. `make` is called once a test. */
export function simBarsCases(make: () => Promise<SimBarsSetup>): void {
  test('both sizes come back with their open, high, close, session and size', async () => {
    const { repo, name = (l) => l } = await make()
    const t = name('SIMBARS')
    const pre = candle('2027-03-01', -1, { session: 'pre', open: 150_000n, high: 155_000n, close: 152_000n })
    const reg = candle('2027-03-01', 0, { open: 201_000n, high: 212_000n, close: 203_000n })
    const hour = candle('2027-03-01', 2, { open: 204_000n, high: 220_000n, close: 218_000n })
    await put(repo, t, '30m', [pre, reg])
    await put(repo, t, '1h', [hour])
    expect(await repo.simBars(t, '2027-03-01', '2027-03-01')).toEqual([simBar('30m', pre), simBar('30m', reg), simBar('1h', hour)])
    expect(typeof (await repo.simBars(t, '2027-03-01', '2027-03-01'))[0]!.open).toBe('bigint')
  })

  test('the range is inclusive at both ends', async () => {
    const { repo, name = (l) => l } = await make()
    const t = name('RANGE')
    const days = ['2027-03-01', '2027-03-02', '2027-03-03', '2027-03-04']
    await put(repo, t, '30m', days.map((d) => candle(d, 0)))
    await put(repo, t, '1h', days.map((d) => candle(d, 0)))
    const got = await repo.simBars(t, '2027-03-02', '2027-03-03')
    expect(got.map((b) => b.tradeDate)).toEqual(['2027-03-02', '2027-03-02', '2027-03-03', '2027-03-03'])
    expect(await repo.simBars(t, '2027-03-05', '2027-03-09')).toEqual([])
    expect(await repo.simBars(t, '2027-03-03', '2027-03-02')).toEqual([])
  })

  test('another ticker\'s candles are left out', async () => {
    const { repo, name = (l) => l } = await make()
    const [a, b] = [name('TICKA'), name('TICKB')] as [string, string]
    await put(repo, a, '30m', [candle('2027-03-01', 0)])
    await put(repo, b, '30m', [candle('2027-03-01', 1, { close: 999n })])
    const got = await repo.simBars(a, '2027-03-01', '2027-03-01')
    expect(got).toHaveLength(1)
    expect(got[0]!.startAt).toBe(startOf('2027-03-01', 0))
  })

  test('a lower-case ticker reads the same rows', async () => {
    const { repo, name = (l) => l } = await make()
    const t = name('LOWER')
    await put(repo, t, '30m', [candle('2027-03-01', 0)])
    expect(await repo.simBars(t.toLowerCase(), '2027-03-01', '2027-03-01')).toEqual(await repo.simBars(t, '2027-03-01', '2027-03-01'))
    expect(await repo.simBars(t.toLowerCase(), '2027-03-01', '2027-03-01')).toHaveLength(1)
  })

  test('ascending start, 30m before 1h at one start', async () => {
    const { repo, name = (l) => l } = await make()
    const t = name('ORDER')
    await put(repo, t, '1h', [candle('2027-03-01', 0, { close: 1n }), candle('2027-03-02', 0, { close: 2n })])
    await put(repo, t, '30m', [candle('2027-03-02', 1), candle('2027-03-01', 0), candle('2027-03-02', 0)])
    const got = await repo.simBars(t, '2027-03-01', '2027-03-02')
    expect(got.map((b) => [b.startAt, b.size])).toEqual([
      [startOf('2027-03-01', 0), '30m'], [startOf('2027-03-01', 0), '1h'],
      [startOf('2027-03-02', 0), '30m'], [startOf('2027-03-02', 0), '1h'], [startOf('2027-03-02', 1), '30m'],
    ])
  })
}
