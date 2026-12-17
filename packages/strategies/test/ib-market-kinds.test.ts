import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { IB_MARKET_KINDS, ibPlan } from '@st/strategies/infinite-buying'
import type { IbMorning } from '@st/strategies/infinite-buying'

const SRC = join(import.meta.dir, '../src/ib')
const market: readonly string[] = IB_MARKET_KINDS

describe('IB_MARKET_KINDS', () => {
  test('every market order (type moc) the engine builds has a kind in the list', () => {
    const built = readdirSync(SRC).filter((f) => f.endsWith('.ts')).flatMap((f) =>
      [...readFileSync(join(SRC, f), 'utf8').matchAll(/order\(\s*'(?:buy|sell)',\s*'moc',\s*'([a-z-]+)'/g)].map((m) => m[1]!))
    expect(built.length).toBeGreaterThan(0)
    for (const kind of built) expect(market).toContain(kind)
  })

  test("reverse day 1's MOC sell is of a market kind", () => {
    const m: IbMorning = {
      date: '2026-12-08', kind: 'reverse', t: { num: 3950n, den: 100n }, mode: 'reverse', reverseDay: 1,
      reverseEnteredOn: '2026-12-08', reverseReason: 't', reverseOnPrice: false, lastClose: 486_200n, prevCloses: [486_200n], warnings: [],
      books: { shares: 190, avg: 600_000n, cashCents: 217_788, feesCents: 0, realizedCents: 0, buys: 1, sells: 0, t: { num: 0n, den: 1n } },
    }
    const shaping = { takeProfitPpm: 150_000, takeProfitType: 'normal', acceptancePpm: 300_000, firstBigPpm: 100_000, midBigPpm: 150_000, ladderCoverPpm: 300_000, ladderMaxRows: 30 } as const
    const plan = ibPlan(m, { cycle: { startDate: '2026-12-07', poolCents: 2_274_000, surplusCents: 0, splits: 40, volatilityPpm: 200_000, costPpm: 0 }, ref: { price: 400_000n, source: 'premarket' }, shaping, costPpm: 0 })
    const moc = plan.orders.filter((o) => o.type === 'moc')
    expect(moc.length).toBeGreaterThan(0)
    for (const o of moc) expect(market).toContain(o.kind)
  })
})
