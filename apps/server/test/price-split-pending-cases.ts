import { describe, test, expect } from 'bun:test'
import type { NewPendingSplit, PriceSplitPendingRepo } from '../src/domain/repo-types'

/** `tick` lets the store's clock move on: the real one stamps whole seconds, the fake's milliseconds. */
export interface SplitPendingHarness {
  priceSplitPendingRepo: PriceSplitPendingRepo
  ticker(): string
  tick(): Promise<void>
}

const row = (ticker: string, effectiveOn: string, over: Partial<NewPendingSplit> = {}): NewPendingSplit =>
  ({ ticker, effectiveOn, numerator: 2, denominator: 1, quiet: false, ...over })

/** `price_split_pending`'s repository written once for the in-memory fake and the real one; every test works on fresh tickers. */
export function splitPendingCases(name: string, make: () => Promise<SplitPendingHarness>): void {
  describe(name, () => {
    test('put inserts; a second put keeps first_seen_at and quiet and takes the new ratio and last_tried_at', async () => {
      const h = await make()
      const t = h.ticker()
      const repo = h.priceSplitPendingRepo
      await repo.put([row(t, '2026-12-10', { quiet: true })])
      const [first] = await repo.list(t)
      expect(first).toMatchObject({ ticker: t, effectiveOn: '2026-12-10', numerator: 2, denominator: 1, quiet: true })
      expect(Math.abs(first!.firstSeenAtMs - Date.now())).toBeLessThan(60_000)

      await h.tick()
      await repo.put([row(t, '2026-12-10', { numerator: 3, denominator: 2, quiet: false })])

      const rows = await repo.list(t)
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ numerator: 3, denominator: 2, quiet: true, firstSeenAtMs: first!.firstSeenAtMs })
      expect(rows[0]!.lastTriedAtMs).toBeGreaterThan(first!.lastTriedAtMs)
    })

    test('put of no rows writes nothing; list is ascending by day', async () => {
      const h = await make()
      const t = h.ticker()
      await h.priceSplitPendingRepo.put([])
      expect(await h.priceSplitPendingRepo.list(t)).toEqual([])
      await h.priceSplitPendingRepo.put([row(t, '2026-12-15'), row(t, '2026-12-10')])
      expect((await h.priceSplitPendingRepo.list(t)).map((r) => r.effectiveOn)).toEqual(['2026-12-10', '2026-12-15'])
    })

    test('tried sets last_tried_at; remove deletes the days; tickers lists every ticker with a row', async () => {
      const h = await make()
      const [a, b] = [h.ticker(), h.ticker()]
      const repo = h.priceSplitPendingRepo
      await repo.put([row(a, '2026-12-10'), row(a, '2026-12-15'), row(b, '2026-12-10')])
      const before = await repo.list(a)
      await h.tick()

      await repo.tried(a, ['2026-12-10'])
      await repo.tried(a, [])

      const after = await repo.list(a)
      expect(after[0]!.lastTriedAtMs).toBeGreaterThan(before[0]!.lastTriedAtMs)
      expect(after[1]!.lastTriedAtMs).toBe(before[1]!.lastTriedAtMs)
      expect(after.map((r) => r.firstSeenAtMs)).toEqual(before.map((r) => r.firstSeenAtMs))
      expect(await repo.tickers()).toEqual(expect.arrayContaining([a, b]))

      await repo.remove(a, ['2026-12-10'])
      await repo.remove(a, [])
      expect((await repo.list(a)).map((r) => r.effectiveOn)).toEqual(['2026-12-15'])
      await repo.remove(a, ['2026-12-15'])
      expect(await repo.list(a)).toEqual([])
      expect(await repo.tickers()).not.toContain(a)
      expect(await repo.tickers()).toContain(b)
    })

    test('the ticker is normalized: put of " aaa " is listed by "AAA"', async () => {
      const h = await make()
      const t = h.ticker()
      const repo = h.priceSplitPendingRepo
      await repo.put([row(` ${t.toLowerCase()} `, '2026-12-10')])
      expect(await repo.list(t)).toMatchObject([{ ticker: t, effectiveOn: '2026-12-10' }])
      expect(await repo.list(` ${t.toLowerCase()} `)).toHaveLength(1)
      await repo.tried(t.toLowerCase(), ['2026-12-10'])
      await repo.remove(` ${t.toLowerCase()} `, ['2026-12-10'])
      expect(await repo.list(t)).toEqual([])
    })
  })
}
