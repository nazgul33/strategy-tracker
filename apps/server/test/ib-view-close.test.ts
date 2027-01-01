import { describe, test, expect } from 'bun:test'
import { defaultIbSettings, ibReplay } from '@st/strategies/infinite-buying'
import type { IbCycleRow, IbRunRow } from '../src/domain/ib/repo-types'
import { sliceOf } from '../src/domain/ib/slice'
import { planView } from '../src/domain/ib/view'
import type { IbParts } from '../src/domain/ib/load'
import { NO_ASSUMED } from './ib-assumed-fixture'

const run: IbRunRow = {
  id: 1, strategyKey: 'infinite-buying', ticker: 'TQQQ', name: 'ib', costPpm: 0, status: 'active', pauseCause: null, createdAt: 'x',
  ...defaultIbSettings('TQQQ', 200_000), splits: 20, holdReason: null, assumeFrom: null, closedOn: null,
}
const cycle: IbCycleRow = {
  id: 1, runId: 1, seq: 1, startDate: '2026-12-07', poolCents: 200_000, surplusCents: 0, splits: 20, volatilityPpm: 150_000, costPpm: 0,
  openFillId: 0, createdAt: 'x',
}
const parts: IbParts = {
  run, cycles: [cycle], fills: [], corrections: [], holds: [], closes: [{ date: '2026-12-04', close: 100_000n, high: null }], priceSplits: [],
  plans: [], cancelled: [], settled: [], assumeBefore: '2026-12-07', bars: [],
}

describe('planView and a last close that is no price', () => {
  test('a last close of 0 or below is no close: blocked no-close with no orders, whatever the stored reference', () => {
    const m = ibReplay({ ...sliceOf(parts, cycle), target: '2026-12-07' })
    const stored = { ticker: 'TQQQ', tradeDate: '2026-12-07', price: 101_000n, source: 'premarket' as const, pricedAt: null }
    for (const lastClose of [0n, -1n]) {
      for (const storedRef of [null, stored]) {
        expect(planView({ run, cycle, morning: { ...m, lastClose }, storedRef, ...NO_ASSUMED })).toMatchObject({ blocked: 'no-close', orders: [] })
      }
    }
  })
})
