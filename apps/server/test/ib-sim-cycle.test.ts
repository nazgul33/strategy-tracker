import { expect, test } from 'bun:test'
import { INFINITE_BUYING } from '@st/strategies/infinite-buying'
import type { ISODate } from '@st/core'
import { endsOnAssumption, nextCycleAt } from '../src/domain/ib/cycles'
import type { IbParts } from '../src/domain/ib/load'
import type { IbCycleRow, IbFillRow, IbRunRow } from '../src/domain/ib/repo-types'
import { cycleOn } from '../src/sim/ib-sim-day'
import type { SimState } from '../src/sim/ib-sim-types'
import { COST_PPM, days, simSettings } from './ib-sim-fixture'

const D1: ISODate = '2027-03-01'
const [D2, D3] = days(D1, 2) as [ISODate, ISODate]

const run: IbRunRow = {
  id: 0, strategyKey: INFINITE_BUYING, ticker: 'SIMQ', name: 'sim', costPpm: COST_PPM, status: 'active', createdAt: '', ...simSettings(), holdReason: null, assumeFrom: D1, closedOn: null,
}
const cycle1: IbCycleRow = {
  id: 1, runId: 0, seq: 1, startDate: D1, poolCents: 100_000, surplusCents: 0, splits: 20, volatilityPpm: 100_000, costPpm: COST_PPM, openFillId: 0, createdAt: '',
}
const fill = (id: number, side: 'buy' | 'sell', shares: number, price: bigint, filledOn: ISODate): IbFillRow =>
  ({ id, runId: 0, side, shares, price, fee: 0, filledOn, source: 'assumed', orderKind: side === 'buy' ? 'main' : 'take-profit', orderPrice: null, dayPart: 'close', createdAt: '' })

const stateOf = (fills: IbFillRow[]): SimState =>
  ({ run, cycles: [cycle1], fills, closes: [], candles: new Map(), nextFillId: fills.length + 1, nextSentId: 1 })

test('cycleOn opens the next cycle with nextCycleAt and replays it', () => {
  const s = stateOf([fill(1, 'buy', 10, 100_000n, D1), fill(2, 'sell', 10, 120_000n, D2)])
  const at = cycleOn(s, D3)
  if (at === 'no-funds') throw new Error('expected a cycle')
  expect(at.cycle.seq).toBe(2)
  expect(at.cycle.id).toBe(2)
  expect(at.cycle.startDate).toBe(D3)
  expect(at.cycle.poolCents).toBe(100_000)
  expect(at.cycle.surplusCents).toBe(2_000)
  expect(at.cycle.openFillId).toBe(2)
  expect(at.morning.kind).toBe('first-buy')
  expect(s.cycles).toHaveLength(2)
  expect(s.cycles[1]).toEqual(at.cycle)
})

test('cycleOn answers no-funds when the ended cycle cannot fund one share a split', () => {
  const s = stateOf([fill(1, 'buy', 100, 100_000n, D1), fill(2, 'sell', 100, 1n, D2)])
  expect(cycleOn(s, D3)).toBe('no-funds')
  expect(s.cycles).toHaveLength(1)
})

test('nextCycleAt answers waiting while the end rests on an open assumed day, and the next cycle otherwise', () => {
  const parts = (fills: IbFillRow[], sent: IbParts['sent']): IbParts => ({
    run, cycles: [cycle1], fills, corrections: [], holds: [], closes: [{ date: D1, close: 99_000n, high: 99_000n }], priceSplits: [],
    sent, settled: [], assumeBefore: D2, bars: [],
  })
  const buyOrder = { side: 'buy' as const, type: 'loc' as const, kind: 'main' as const, price: 100_000n, shares: 5, remarks: [] }
  const sentD1: IbParts['sent'] = [{ tradeDate: D1, cycleSeq: 1, orders: [buyOrder], rows: [{ id: 1, sentAt: 0, cycleSeq: 1, orders: [buyOrder], delivery: null }] }]
  const open = parts([], sentD1)
  expect(endsOnAssumption(open, cycle1, D2)).toBe(true)
  expect(nextCycleAt(open, cycle1, D2)).toEqual({ waiting: true })
  const booked = parts([fill(1, 'buy', 10, 100_000n, D1), fill(2, 'sell', 10, 120_000n, D1)], [])
  const r = nextCycleAt(booked, cycle1, D2)
  expect(r.waiting).toBe(false)
  if (r.waiting) return
  expect(r.next).toEqual({
    runId: 0, seq: 2, startDate: D2, poolCents: 100_000, surplusCents: 2_000, splits: 20, volatilityPpm: 100_000, costPpm: COST_PPM, openFillId: 2,
  })
})
