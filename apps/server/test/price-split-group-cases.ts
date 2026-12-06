import { describe, test, expect } from 'bun:test'
import type { BarRow } from '../src/db/repos-bars'
import type { PriceSplitPendingRepo, PriceSplitRepo } from '../src/domain/repo-types'

/** What the cases need of a store: the two split repositories and a way to seed and read the stored prices, candles and reference prices of a fresh ticker. */
export interface SplitGroupHarness {
  priceSplitRepo: PriceSplitRepo
  priceSplitPendingRepo: PriceSplitPendingRepo
  /** A ticker no other test uses. */
  ticker(): string
  seedCloses(ticker: string, rows: readonly (readonly [string, bigint])[]): Promise<void>
  closes(ticker: string): Promise<[string, bigint][]>
  /** One 30-minute candle of the day, written under the ticker's recorded provider splits. */
  seedCandle(ticker: string, day: string, close: bigint): Promise<void>
  candleCloses(ticker: string): Promise<bigint[]>
  /** A `last-close` reference price. */
  seedRef(ticker: string, day: string, price: bigint): Promise<void>
  refPrice(ticker: string, day: string): Promise<bigint | undefined>
}

const split = (ticker: string, effectiveOn: string, numerator: number, denominator: number) => ({ ticker: ticker.toLowerCase(), effectiveOn, numerator, denominator })
const bar = (ticker: string, tradeDate: string, close: bigint): BarRow => ({ ticker: ticker.toLowerCase(), tradeDate, open: close, high: close, low: close, close })
/** A bound older than every stored day: the cases that are not about the bound adjust every stored day before a split. */
const ALL_DAYS = '2000-01-01'
const pending = (ticker: string, effectiveOn: string) => ({ ticker, effectiveOn, numerator: 2, denominator: 1, quiet: false })

/**
 * `recordGroup` and the single-row `record` written once for the in-memory fake and the real repositories. `make` is called once a test;
 * every test works on a fresh ticker, the splits and bars handed in with it in lower case. `concurrent`: the case that needs two connections.
 */
export function splitGroupCases(name: string, make: () => Promise<SplitGroupHarness>, opts: { concurrent: boolean }): void {
  describe(name, () => {
    test('a group of two writes both rows, adjusts a stored day the bars leave out and overwrites the ones they carry', async () => {
      const h = await make()
      const t = h.ticker()
      await h.seedCloses(t, [['2026-12-01', 300_000n], ['2026-12-02', 300_000n], ['2026-12-14', 300_000n]])

      const out = await h.priceSplitRepo.recordGroup(
        t, [split(t, '2026-12-15', 2, 1), split(t, '2026-12-10', 3, 1)], [bar(t, '2026-12-02', 40_000n), bar(t, '2026-12-14', 150_000n)], [], ALL_DAYS,
      )

      expect(out).toEqual([
        { effectiveOn: '2026-12-10', outcome: 'recorded', amendedFrom: null, adjusted: 2 },
        { effectiveOn: '2026-12-15', outcome: 'recorded', amendedFrom: null, adjusted: 3 },
      ])
      expect((await h.priceSplitRepo.listForTicker(t)).map((r) => [r.effectiveOn, r.numerator, r.denominator, r.source])).toEqual([
        ['2026-12-10', 3, 1, 'provider'], ['2026-12-15', 2, 1, 'provider'],
      ])
      expect(await h.closes(t)).toEqual([['2026-12-01', 50_000n], ['2026-12-02', 40_000n], ['2026-12-14', 150_000n]])
    })

    test('an amendment multiplies prices and candles before the day by old over new and keeps the provider’s values of the days the bars carry', async () => {
      const h = await make()
      const t = h.ticker()
      await h.priceSplitRepo.recordGroup(t, [split(t, '2026-12-15', 2, 1)], [], [], ALL_DAYS)
      await h.seedCloses(t, [['2026-12-11', 300_000n], ['2026-12-14', 300_000n]])
      await h.seedCandle(t, '2026-12-14', 300_000n)

      const out = await h.priceSplitRepo.recordGroup(t, [split(t, '2026-12-15', 3, 1)], [bar(t, '2026-12-14', 100_000n)], [], ALL_DAYS)

      expect(out).toEqual([{ effectiveOn: '2026-12-15', outcome: 'amended', amendedFrom: { numerator: 2, denominator: 1 }, adjusted: 2 }])
      expect(await h.priceSplitRepo.listForTicker(t)).toMatchObject([{ effectiveOn: '2026-12-15', numerator: 3, denominator: 1, source: 'provider' }])
      expect(await h.closes(t)).toEqual([['2026-12-11', 200_000n], ['2026-12-14', 100_000n]])
      expect(await h.candleCloses(t)).toEqual([200_000n])
    })

    test('a stored day older than the bound is left as it is, a day inside it is adjusted', async () => {
      const h = await make()
      const t = h.ticker()
      // 12-01 was stored after the read the bound comes from, already on the provider's basis; 12-05 and 12-14 are inside it
      await h.seedCloses(t, [['2026-12-01', 300_000n], ['2026-12-05', 300_000n], ['2026-12-14', 300_000n]])

      const out = await h.priceSplitRepo.recordGroup(t, [split(t, '2026-12-15', 3, 1)], [], [], '2026-12-05')

      expect(out).toEqual([{ effectiveOn: '2026-12-15', outcome: 'recorded', amendedFrom: null, adjusted: 2 }])
      expect(await h.closes(t)).toEqual([['2026-12-01', 300_000n], ['2026-12-05', 100_000n], ['2026-12-14', 100_000n]])
    })

    test('a bound on the split’s own day adjusts no stored day, and an amendment keeps the bound too', async () => {
      const h = await make()
      const t = h.ticker()
      await h.seedCloses(t, [['2026-12-01', 300_000n], ['2026-12-14', 300_000n]])

      const first = await h.priceSplitRepo.recordGroup(t, [split(t, '2026-12-15', 2, 1)], [], [], '2026-12-15')
      expect(first).toEqual([{ effectiveOn: '2026-12-15', outcome: 'recorded', amendedFrom: null, adjusted: 0 }])
      expect(await h.closes(t)).toEqual([['2026-12-01', 300_000n], ['2026-12-14', 300_000n]])

      const amended = await h.priceSplitRepo.recordGroup(t, [split(t, '2026-12-15', 3, 1)], [], [], '2026-12-10')
      expect(amended).toEqual([{ effectiveOn: '2026-12-15', outcome: 'amended', amendedFrom: { numerator: 2, denominator: 1 }, adjusted: 1 }])
      expect(await h.closes(t)).toEqual([['2026-12-01', 300_000n], ['2026-12-14', 200_000n]])
    })

    test('a provider’s row replacing an owner’s clears kept_apart', async () => {
      const h = await make()
      const t = h.ticker()
      await h.priceSplitRepo.recordOwner(split(t, '2026-12-15', 2, 1))
      expect(await h.priceSplitRepo.keepApart(t, '2026-12-15')).toBe(true)
      expect(await h.priceSplitRepo.listForTicker(t)).toMatchObject([{ source: 'owner', keptApart: true }])

      const out = await h.priceSplitRepo.recordGroup(t, [split(t, '2026-12-15', 2, 1)], [], [], ALL_DAYS)

      expect(out).toEqual([{ effectiveOn: '2026-12-15', outcome: 'replaced-owner', amendedFrom: null, adjusted: 0 }])
      expect(await h.priceSplitRepo.listForTicker(t)).toMatchObject([{ source: 'provider', keptApart: false }])
    })

    test('record over an owner’s kept-apart row clears kept_apart and adjusts no stored price', async () => {
      const h = await make()
      const t = h.ticker()
      await h.seedCloses(t, [['2026-12-01', 300_000n]])
      await h.priceSplitRepo.recordOwner(split(t, '2026-12-15', 2, 1))
      await h.priceSplitRepo.keepApart(t, '2026-12-15')

      expect(await h.priceSplitRepo.record(split(t, '2026-12-15', 2, 1), [], null)).toBe('replaced-owner')

      expect(await h.priceSplitRepo.listForTicker(t)).toMatchObject([{ source: 'provider', keptApart: false }])
      expect(await h.closes(t)).toEqual([['2026-12-01', 300_000n]])
    })

    test('a member whose ticker has spaces around it adjusts the prices and candles of the normalized ticker', async () => {
      const h = await make()
      const t = h.ticker()
      await h.seedCloses(t, [['2026-12-01', 300_000n]])
      await h.seedCandle(t, '2026-12-01', 300_000n)
      const spaced = { ...split(t, '2026-12-10', 3, 1), ticker: ` ${t.toLowerCase()} ` }

      const out = await h.priceSplitRepo.recordGroup(t, [spaced], [], [], ALL_DAYS)

      expect(out).toEqual([{ effectiveOn: '2026-12-10', outcome: 'recorded', amendedFrom: null, adjusted: 1 }])
      expect(await h.priceSplitRepo.listForTicker(t)).toMatchObject([{ ticker: t, effectiveOn: '2026-12-10' }])
      expect(await h.closes(t)).toEqual([['2026-12-01', 100_000n]])
      expect(await h.candleCloses(t)).toEqual([100_000n])
    })

    test('record of a split whose ticker has spaces around it adjusts the candles of the normalized ticker', async () => {
      const h = await make()
      const t = h.ticker()
      await h.seedCandle(t, '2026-12-01', 300_000n)

      expect(await h.priceSplitRepo.record({ ...split(t, '2026-12-10', 3, 1), ticker: ` ${t.toLowerCase()} ` }, [], null)).toBe('recorded')

      expect(await h.candleCloses(t)).toEqual([100_000n])
    })

    test('the pending rows of the written days are deleted in the transaction, an exists day’s too', async () => {
      const h = await make()
      const t = h.ticker()
      await h.priceSplitRepo.record(split(t, '2026-12-15', 2, 1), [], null)
      await h.priceSplitPendingRepo.put([pending(t, '2026-12-10'), pending(t, '2026-12-15'), pending(t, '2026-12-20')])

      const out = await h.priceSplitRepo.recordGroup(t, [split(t, '2026-12-10', 3, 1), split(t, '2026-12-15', 2, 1)], [], [], ALL_DAYS)

      expect(out.map((w) => w.outcome)).toEqual(['recorded', 'exists'])
      expect((await h.priceSplitPendingRepo.list(t)).map((r) => r.effectiveOn)).toEqual(['2026-12-20'])
    })

    test('a member that cannot be written rolls back every row, price, candle and pending row of the group', async () => {
      const h = await make()
      const t = h.ticker()
      await h.seedCloses(t, [['2026-12-01', 300_000n]])
      await h.seedCandle(t, '2026-12-01', 300_000n)
      await h.priceSplitPendingRepo.put([pending(t, '2026-12-10'), pending(t, '2026-12-15')])

      await expect(h.priceSplitRepo.recordGroup(t, [split(t, '2026-12-10', 3, 1), split(t, '2026-12-15', 2, 0)], [bar(t, '2026-12-01', 1n)], [], ALL_DAYS)).rejects.toThrow()

      expect(await h.priceSplitRepo.listForTicker(t)).toEqual([])
      expect(await h.closes(t)).toEqual([['2026-12-01', 300_000n]])
      expect(await h.candleCloses(t)).toEqual([300_000n])
      expect((await h.priceSplitPendingRepo.list(t)).map((r) => r.effectiveOn)).toEqual(['2026-12-10', '2026-12-15'])
    })

    test('a group whose members all exist writes no bar', async () => {
      const h = await make()
      const t = h.ticker()
      await h.seedCloses(t, [['2026-12-01', 300_000n]])
      await h.priceSplitRepo.recordGroup(t, [split(t, '2026-12-10', 3, 1)], [], [], ALL_DAYS)

      const out = await h.priceSplitRepo.recordGroup(t, [split(t, '2026-12-10', 3, 1)], [bar(t, '2026-12-01', 777_000n), bar(t, '2026-12-05', 777_000n)], [], ALL_DAYS)

      expect(out).toEqual([{ effectiveOn: '2026-12-10', outcome: 'exists', amendedFrom: null, adjusted: 0 }])
      expect(await h.closes(t)).toEqual([['2026-12-01', 100_000n]])
    })

    test('the last-close reference price of a written day is rewritten from the refs, an exists day’s and a day outside the group are not', async () => {
      const h = await make()
      const t = h.ticker()
      await h.seedRef(t, '2026-12-10', 300_000n)
      await h.seedRef(t, '2026-12-20', 250_000n)

      await h.priceSplitRepo.recordGroup(t, [split(t, '2026-12-10', 2, 1)], [], [{ tradeDate: '2026-12-10', price: 150_000n }, { tradeDate: '2026-12-20', price: 1n }], ALL_DAYS)
      expect(await h.refPrice(t, '2026-12-10')).toBe(150_000n)
      expect(await h.refPrice(t, '2026-12-20')).toBe(250_000n)

      await h.priceSplitRepo.recordGroup(t, [split(t, '2026-12-10', 2, 1)], [], [{ tradeDate: '2026-12-10', price: 1n }], ALL_DAYS)
      expect(await h.refPrice(t, '2026-12-10')).toBe(150_000n)
    })

    if (opts.concurrent) {
      test('two recordGroup calls of the same split at once: one recorded, one exists, the closes adjusted once', async () => {
        const h = await make()
        const t = h.ticker()
        await h.seedCloses(t, [['2026-12-01', 300_000n]])

        const outs = await Promise.all([
          h.priceSplitRepo.recordGroup(t, [split(t, '2026-12-10', 3, 1)], [], [], ALL_DAYS),
          h.priceSplitRepo.recordGroup(t, [split(t, '2026-12-10', 3, 1)], [], [], ALL_DAYS),
        ])

        expect(outs.map((o) => o[0]!.outcome).sort()).toEqual(['exists', 'recorded'])
        expect(await h.closes(t)).toEqual([['2026-12-01', 100_000n]])
      })
    }
  })
}
