import { describe, it, expect } from 'bun:test'
import type { OHLCBar, SplitEvent } from '@st/market-data'
import { defaultIbSettings, ibReplay } from '@st/strategies/infinite-buying'
import { loadIbParts } from '../src/domain/ib/load'
import { sliceOf } from '../src/domain/ib/slice'
import { recordKnownSplits } from '../src/market/known-splits'
import { makeSplitRecorder, type RecordSplits, type RecordSplitsOptions } from '../src/market/splits'
import { makeFakes } from './http-fakes'

const SPLIT_DAY = '2026-12-08'
const TODAY = '2026-12-10'
const SPLIT: SplitEvent = { date: SPLIT_DAY, numerator: 2, denominator: 1 }
// The closes as traded around a 2-for-1 split on the 8th: nothing stored is adjusted for it.
const TRADED: Record<string, bigint> = {
  '2026-12-01': 1_000_000n, '2026-12-02': 1_010_000n, '2026-12-03': 1_020_000n, '2026-12-04': 1_030_000n, '2026-12-07': 1_040_000n,
  '2026-12-08': 525_000n, '2026-12-09': 530_000n,
}
const halved = (date: string): bigint => (date < SPLIT_DAY ? TRADED[date]! / 2n : TRADED[date]!)

type Fakes = ReturnType<typeof makeFakes>

async function storeCloses(f: Fakes, ticker: string): Promise<void> {
  await f.repos.priceHistoryRepo.upsertMany(Object.entries(TRADED).map(([tradeDate, close]) => ({ ticker, tradeDate, close })))
}

/** An IB run from before splits were recorded: a split correction and no recorded split. */
async function runWithSplit(f: Fakes, name: string, ticker = 'TQQQ', ratio: [number, number] = [2, 1]): Promise<number> {
  const id = await f.repos.ibRunRepo.create({ ...defaultIbSettings(ticker, 200_000), ticker, name, costPpm: 0, startDate: '2026-12-01' })
  await f.repos.ibCorrectionRepo.insert({
    runId: id, kind: 'split', effectiveOn: SPLIT_DAY, ratioNum: ratio[0], ratioDen: ratio[1], shares: null, avgPrice: null, amountCents: null, note: null,
  })
  return id
}

// TQQQ's closes are stored as traded. The provider answers any ticker with the same days; once `provider.splits` holds
// the split, with the closes before it halved, as its adjusted prices are. `asked` lists the step's own requests; the
// recorder's refresh goes to the provider directly.
async function setup() {
  const f = makeFakes()
  await storeCloses(f, 'TQQQ')
  const provider = { splits: [] as SplitEvent[], fail: false }
  const answer = async (_ticker: string, from: string, to: string) => {
    if (provider.fail) throw new Error('provider down')
    const reports = provider.splits.some((s) => s.date === SPLIT_DAY)
    const bars: OHLCBar[] = Object.keys(TRADED).filter((d) => d >= from && d <= to).map((date) => {
      const close = reports ? halved(date) : TRADED[date]!
      return { date, open: close, high: close, low: close, close }
    })
    return { bars, splits: provider.splits.filter((s) => s.date >= from && s.date <= to) }
  }
  const asked: [string, string, string][] = []
  const fetchBars = async (ticker: string, from: string, to: string) => { asked.push([ticker, from, to]); return answer(ticker, from, to) }
  const record = makeSplitRecorder({ cycleStarts: async () => [], fetchBars: answer, repos: f.repos, today: () => TODAY })
  const recordOpts: (RecordSplitsOptions | undefined)[] = []
  const recordSplits: RecordSplits = (ticker, reported, opts) => { recordOpts.push(opts); return record(ticker, reported, opts) }
  const warned: string[] = []
  const step = () => recordKnownSplits({ repos: f.repos, fetchBars, recordSplits, today: () => TODAY, warn: (line) => { warned.push(line) } })
  const closes = async (ticker = 'TQQQ') => Object.fromEntries((await f.repos.priceHistoryRepo.listForTicker(ticker)).map((r) => [r.tradeDate, r.close]))
  return { f, provider, asked, warned, recordOpts, step, closes }
}

const OWNER_ROW = { ticker: 'TQQQ', effectiveOn: SPLIT_DAY, numerator: 2, denominator: 1, source: 'owner' }
const PROVIDER_ROW = { ...OWNER_ROW, source: 'provider' }

describe('recordKnownSplits', () => {
  it('hands the splits it asks the provider about as quiet', async () => {
    const s = await setup()
    await runWithSplit(s.f, 'ib')
    s.provider.splits = [SPLIT]

    await s.step()

    expect(s.recordOpts).toEqual([{ quiet: true }])
  })

  it('records the provider\'s split for a run that has the correction', async () => {
    const s = await setup()
    await runWithSplit(s.f, 'ib')
    s.provider.splits = [SPLIT]

    await s.step()

    expect(s.asked).toEqual([['TQQQ', '2026-12-01', '2026-12-09']])
    expect(s.f.priceSplits).toHaveLength(1)
    expect(s.f.priceSplits).toMatchObject([PROVIDER_ROW])
    // recorded together with the refresh of the stored prices
    expect(await s.closes()).toEqual(Object.fromEntries(Object.keys(TRADED).map((d) => [d, halved(d)])))
    expect(s.warned).toEqual([])

    await s.step()
    expect(s.asked).toHaveLength(1)
    expect(s.f.priceSplits).toHaveLength(1)
  })

  it('does nothing when every split correction has its record', async () => {
    const s = await setup()
    await runWithSplit(s.f, 'ib')
    await runWithSplit(s.f, 'lower-case', 'tqqq')
    await s.f.repos.ibRunRepo.create({ ...defaultIbSettings('SOXL', 200_000), ticker: 'SOXL', name: 'no corrections', costPpm: 0, startDate: '2026-12-01' })
    expect(await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: SPLIT_DAY, numerator: 3, denominator: 1 })).toEqual({ recorded: true, correctionId: null })
    s.provider.splits = [SPLIT]

    await s.step()

    expect(s.asked).toEqual([])
    expect(s.f.priceSplits).toMatchObject([{ ...OWNER_ROW, numerator: 3 }])
    expect(await s.closes()).toEqual(TRADED)
    expect(s.warned).toEqual([])
  })

  it('records the owner\'s split, with a warning, when the provider reports no split on that day', async () => {
    const s = await setup()
    const id = await runWithSplit(s.f, 'ib')

    await s.step()

    expect(s.asked).toEqual([['TQQQ', '2026-12-01', '2026-12-09']])
    expect(s.f.priceSplits).toHaveLength(1)
    expect(s.f.priceSplits).toMatchObject([OWNER_ROW])
    expect(await s.closes()).toEqual(TRADED)
    expect(s.warned).toHaveLength(1)
    for (const part of [`run ${id}`, 'TQQQ', SPLIT_DAY, 'reports no split']) expect(s.warned[0]).toContain(part)

    await s.step()
    expect(s.asked).toHaveLength(1)
    expect(s.warned).toHaveLength(1)
    expect(s.f.priceSplits).toHaveLength(1)
  })

  it('a failing fetch records the owner\'s split and does not throw', async () => {
    const s = await setup()
    const id = await runWithSplit(s.f, 'ib')
    s.provider.fail = true

    expect(await s.step()).toBeUndefined()

    expect(s.asked).toHaveLength(1)
    expect(s.f.priceSplits).toMatchObject([OWNER_ROW])
    expect(await s.closes()).toEqual(TRADED)
    expect(s.warned).toHaveLength(1)
    for (const part of [`run ${id}`, 'TQQQ', SPLIT_DAY, 'provider down']) expect(s.warned[0]).toContain(part)
  })

  it('the replay of such a run gives the same morning before and after the step', async () => {
    // What the engine gave before splits were recorded: a close dated before the split correction is divided by its
    // ratio for a morning on or after the split day, and read as stored for an earlier morning.
    const before = {
      '2026-12-07': { lastClose: 1_030_000n, prevCloses: [1_000_000n, 1_010_000n, 1_020_000n, 1_030_000n] },
      '2026-12-08': { lastClose: 520_000n, prevCloses: [500_000n, 505_000n, 510_000n, 515_000n, 520_000n] },
      '2026-12-09': { lastClose: 525_000n, prevCloses: [505_000n, 510_000n, 515_000n, 520_000n, 525_000n] },
    }
    for (const reported of [[], [SPLIT]]) {
      const s = await setup()
      const id = await runWithSplit(s.f, 'ib')
      await s.f.repos.ibFillRepo.insert({ runId: id, side: 'buy', shares: 10, price: 1_000_000n, fee: 0, filledOn: '2026-12-02', source: 'manual', orderKind: null, orderPrice: null })
      s.provider.splits = reported
      const run = (await s.f.repos.ibRunRepo.get(id))!
      const morning = async (target: string) => {
        const parts = await loadIbParts(run, s.f.repos, target)
        return ibReplay({ ...sliceOf(parts, parts.cycles[0]!), target })
      }
      // With no recorded split the correction converts no close: the split morning reads the close of the 7th as traded.
      const unrecorded = { '2026-12-07': await morning('2026-12-07'), '2026-12-08': await morning('2026-12-08'), '2026-12-09': await morning('2026-12-09') }
      expect(unrecorded['2026-12-08'].lastClose).toBe(1_040_000n)

      await s.step()

      expect(s.f.priceSplits).toMatchObject([reported.length > 0 ? PROVIDER_ROW : OWNER_ROW])
      for (const target of ['2026-12-07', '2026-12-08', '2026-12-09'] as const) {
        expect(await morning(target)).toEqual({ ...unrecorded[target], ...before[target] })
      }
      expect((await morning('2026-12-09')).books).toMatchObject({ shares: 20, avg: 500_000n })
    }
  })

  it('one fetch per ticker, whatever the number of runs', async () => {
    const s = await setup()
    await storeCloses(s.f, 'SOXL')
    const first = await runWithSplit(s.f, 'first')
    const closed = await runWithSplit(s.f, 'closed', 'tqqq')
    await s.f.repos.ibRunRepo.updateStatus(closed, 'closed', null)
    const other = await runWithSplit(s.f, 'other ticker', 'SOXL', [1, 4])

    await s.step()

    expect(s.asked.map(([ticker]) => ticker).sort()).toEqual(['SOXL', 'TQQQ'])
    expect(s.f.priceSplits).toHaveLength(2)
    expect(s.f.priceSplits).toMatchObject([OWNER_ROW, { ticker: 'SOXL', effectiveOn: SPLIT_DAY, numerator: 1, denominator: 4, source: 'owner' }])
    // one line for each correction, a closed run's included
    expect(s.warned).toHaveLength(3)
    for (const id of [first, closed, other]) expect(s.warned.filter((line) => line.includes(`run ${id} `))).toHaveLength(1)
  })

  it('a ticker with no stored price is not fetched: the owner\'s split is recorded at once', async () => {
    const s = await setup()
    const id = await runWithSplit(s.f, 'ib', 'SOXL')
    s.provider.splits = [SPLIT]

    await s.step()

    expect(s.asked).toEqual([])
    expect(s.f.priceSplits).toMatchObject([{ ...OWNER_ROW, ticker: 'SOXL' }])
    expect(s.warned).toHaveLength(1)
    for (const part of [`run ${id}`, 'SOXL', SPLIT_DAY]) expect(s.warned[0]).toContain(part)
  })

  it('the owner\'s split carries the correction\'s ratio in lowest terms, and a ratio of equal parts is warned about and not recorded', async () => {
    const s = await setup()
    await runWithSplit(s.f, 'ib', 'TQQQ', [4, 2])
    await storeCloses(s.f, 'SOXL')
    const equal = await runWithSplit(s.f, 'equal parts', 'SOXL', [3, 3])

    await s.step()

    expect(s.f.priceSplits).toHaveLength(1)
    expect(s.f.priceSplits).toMatchObject([OWNER_ROW])
    expect(s.warned).toHaveLength(2)
    const line = s.warned.find((l) => l.includes(`run ${equal} `))!
    for (const part of ['SOXL', SPLIT_DAY, '3:3']) expect(line).toContain(part)
  })

  it('does not throw when what is stored cannot be read or written', async () => {
    const unread = await setup()
    await runWithSplit(unread.f, 'ib')
    unread.f.repos.ibRunRepo.list = async () => { throw new Error('db down') }
    expect(await unread.step()).toBeUndefined()
    expect(unread.warned).toHaveLength(1)
    expect(unread.warned[0]).toContain('db down')
    expect(unread.f.priceSplits).toEqual([])

    // one ticker's failure does not stop the next
    const unwritten = await setup()
    await storeCloses(unwritten.f, 'SOXL')
    await runWithSplit(unwritten.f, 'ib')
    await runWithSplit(unwritten.f, 'other ticker', 'SOXL')
    const recordOwner = unwritten.f.repos.priceSplitRepo.recordOwner
    unwritten.f.repos.priceSplitRepo.recordOwner = async (split) => {
      if (split.ticker === 'TQQQ') throw new Error('db down')
      return recordOwner(split)
    }
    expect(await unwritten.step()).toBeUndefined()
    expect(unwritten.f.priceSplits).toMatchObject([{ ...OWNER_ROW, ticker: 'SOXL' }])
    expect(unwritten.warned.filter((l) => l.includes('TQQQ') && l.includes('db down'))).toHaveLength(1)
  })
})

it('main starts the step after the jobs and does not wait for it', async () => {
  const src = await Bun.file(new URL('../src/main.ts', import.meta.url)).text()
  const call = 'void recordKnownSplits({'
  expect(src).toContain(call)
  expect(src.indexOf(call)).toBeGreaterThan(src.indexOf('startJobs('))
  expect(src).not.toContain('await recordKnownSplits(')
})
