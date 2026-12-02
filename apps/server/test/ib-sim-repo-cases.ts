import { test, expect } from 'bun:test'
import type { ISODate } from '@st/core'
import { defaultIbSettings } from '@st/strategies/infinite-buying'
import type { IbSimCycleRecord, IbSimDayRecord, IbSimHead, IbSimRepo } from '../src/sim/ib-sim-types'

const BIG_PRICE = 9_007_199_254_740_991n
const BIG_CENTS = 90_000_000_000

export const dateAt = (n: number): ISODate => new Date(Date.UTC(2027, 0, 1) + n * 86_400_000).toISOString().slice(0, 10)

export function simHead(over: Partial<IbSimHead> = {}): IbSimHead {
  return {
    ticker: 'TQQQ', from: '2027-01-01', to: '2027-06-30', firstDay: '2027-01-04', lastDay: '2027-06-29',
    settings: defaultIbSettings('TQQQ', 1_000_000), costPpm: 250, engineVersion: 4,
    figures: {
      endValueCents: 1_050_000, resultCents: 50_000, cycles: 2, cyclesEnded: 1, days: 3, deepestLossCents: -12_345, deepestLossOn: '2027-02-01',
      reverseDays: 1, feesCents: 321, first30mDay: null,
    },
    stopReason: null, stoppedOn: null, ...over,
  }
}

export function simCycle(seq: number, over: Partial<IbSimCycleRecord> = {}): IbSimCycleRecord {
  return {
    seq, startDate: dateAt(seq), endDate: seq === 1 ? dateAt(30) : null, days: 3, poolCents: 1_000_000, surplusCents: 0, splits: 40,
    volatilityPpm: 150_000, costPpm: 250, highestT: '12.5', reverseDays: 0, feesCents: 100, resultCents: 25_000, ended: seq === 1, ...over,
  }
}

export function simDay(cycleSeq: number, n: number, over: Partial<IbSimDayRecord> = {}): IbSimDayRecord {
  return {
    date: dateAt(n), cycleSeq, kind: 'first-half', reverseDay: 0, t: '3.5', refPrice: 123_400n, refSource: 'premarket', candles: '30m', close: 124_000n,
    filled: { bought: 4, sold: 0, takeProfit: { outcome: 'filled', shares: 9, place: 'before-close', seen: { by: 'candle', at: '2027-01-05T15:00:00.000Z', session: 'regular' } } },
    shares: 12, avg: 120_000n, cashCents: 500_000, flag: null,
    stateJson: `{"day":${n}}`, ordersJson: `[{"n":${n}}]`, explainJson: '[]', assumedJson: `{"date":"${dateAt(n)}"}`, assumedExplainJson: '[]', ...over,
  }
}

const light = (d: IbSimDayRecord) => {
  const { stateJson: _s, ordersJson: _o, explainJson: _e, assumedJson: _a, assumedExplainJson: _x, ...rest } = d
  return rest
}

/** The cases of the simulation store, written once for the in-memory fake and the real repository. `make` is called once a test. */
export function simRepoCases(make: () => Promise<IbSimRepo>): void {
  test('insert then get, cycles, days and day give back what was stored, bigints and nulls included', async () => {
    const repo = await make()
    const head = simHead({
      stopReason: 'no-funds', stoppedOn: '2027-06-29',
      figures: { ...simHead().figures, deepestLossCents: null, deepestLossOn: null, first30mDay: '2027-03-01', endValueCents: BIG_CENTS },
    })
    const cycles = [simCycle(1, { poolCents: BIG_CENTS, endDate: null, ended: false }), simCycle(2)]
    const days = [
      simDay(1, 3, { refPrice: BIG_PRICE, avg: BIG_PRICE, cashCents: BIG_CENTS, close: BIG_PRICE }),
      simDay(1, 4, { refPrice: null, refSource: null, close: null, avg: null, candles: 'none', flag: 'no-close', assumedJson: null, filled: { bought: 0, sold: 0, takeProfit: null }, kind: 'cycle-ended' }),
      simDay(2, 5, { filled: { bought: 1, sold: 2, takeProfit: { outcome: 'uncertain' } }, candles: '1h', refSource: 'last-close', flag: 'misfit' }),
    ]
    const id = await repo.insert(head, cycles, days)
    expect(id).toBeGreaterThan(0)
    expect(await repo.get(id)).toEqual({ ...head, id, createdAt: expect.any(String) })
    expect(await repo.cycles(id)).toEqual(cycles)
    const first = await repo.days(id, 1, { offset: 0, limit: 10 })
    expect(first).toEqual({ days: [light(days[0]!), light(days[1]!)], total: 2 })
    expect(typeof first.days[0]!.refPrice).toBe('bigint')
    expect((await repo.days(id, 2, { offset: 0, limit: 10 })).days).toEqual([light(days[2]!)])
    for (const d of days) expect(await repo.day(id, d.date)).toEqual(d)
  })

  test('days of a cycle are that cycle\'s only, ascending, and carry no state, orders or explanation', async () => {
    const repo = await make()
    const id = await repo.insert(simHead(), [simCycle(1), simCycle(2)], [simDay(2, 9), simDay(1, 5), simDay(1, 3), simDay(2, 8)])
    const one = await repo.days(id, 1, { offset: 0, limit: 10 })
    expect(one.days.map((d) => d.date)).toEqual([dateAt(3), dateAt(5)])
    expect(one.total).toBe(2)
    expect((await repo.days(id, 2, { offset: 0, limit: 10 })).days.map((d) => d.date)).toEqual([dateAt(8), dateAt(9)])
    const keys = Object.keys(one.days[0]!)
    for (const k of ['stateJson', 'ordersJson', 'explainJson', 'assumedJson', 'assumedExplainJson']) expect(keys).not.toContain(k)
    expect(keys).toContain('filled')
  })

  test('days are paged: offset 0 limit 10 of a 23-day cycle gives the first 10 and total 23; offset 20 gives the last 3; offset 30 gives none and total 23', async () => {
    const repo = await make()
    const id = await repo.insert(simHead(), [simCycle(1)], Array.from({ length: 23 }, (_, i) => simDay(1, i)))
    const page = (offset: number) => repo.days(id, 1, { offset, limit: 10 })
    const a = await page(0)
    expect(a.days.map((d) => d.date)).toEqual(Array.from({ length: 10 }, (_, i) => dateAt(i)))
    expect(a.total).toBe(23)
    const b = await page(20)
    expect(b.days.map((d) => d.date)).toEqual([dateAt(20), dateAt(21), dateAt(22)])
    expect(b.total).toBe(23)
    expect(await page(30)).toEqual({ days: [], total: 23 })
  })

  test('list is newest first with the pool and the result', async () => {
    const repo = await make()
    const a = await repo.insert(simHead({ ticker: 'AAA' }), [], [])
    const b = await repo.insert(simHead({ ticker: 'BBB', settings: defaultIbSettings('BBB', 2_000_000), figures: { ...simHead().figures, resultCents: -7 } }), [], [])
    const rows = (await repo.list()).filter((r) => r.id === a || r.id === b)
    expect(rows.map((r) => r.id)).toEqual([b, a])
    expect(rows[0]).toEqual({ id: b, ticker: 'BBB', from: '2027-01-01', to: '2027-06-30', poolCents: 2_000_000, resultCents: -7, createdAt: expect.any(String) })
    expect(rows[1]!.poolCents).toBe(1_000_000)
  })

  test('an unknown id or date answers null and empty lists', async () => {
    const repo = await make()
    const id = await repo.insert(simHead(), [simCycle(1)], [simDay(1, 3)])
    expect(await repo.get(id + 1000)).toBeNull()
    expect(await repo.cycles(id + 1000)).toEqual([])
    expect(await repo.days(id + 1000, 1, { offset: 0, limit: 10 })).toEqual({ days: [], total: 0 })
    expect(await repo.days(id, 7, { offset: 0, limit: 10 })).toEqual({ days: [], total: 0 })
    expect(await repo.day(id, dateAt(99))).toBeNull()
    expect(await repo.day(id + 1000, dateAt(3))).toBeNull()
  })

  test('remove deletes the sim, its cycles and its days and answers true once, then false', async () => {
    const repo = await make()
    const keep = await repo.insert(simHead(), [simCycle(1)], [simDay(1, 3)])
    const id = await repo.insert(simHead(), [simCycle(1)], [simDay(1, 3), simDay(1, 4)])
    expect(await repo.remove(id)).toBe(true)
    expect(await repo.get(id)).toBeNull()
    expect(await repo.cycles(id)).toEqual([])
    expect(await repo.days(id, 1, { offset: 0, limit: 10 })).toEqual({ days: [], total: 0 })
    expect(await repo.day(id, dateAt(3))).toBeNull()
    expect(await repo.remove(id)).toBe(false)
    expect((await repo.days(keep, 1, { offset: 0, limit: 10 })).total).toBe(1)
    expect(await repo.cycles(keep)).toHaveLength(1)
  })

  test('600 days are stored and read back', async () => {
    const repo = await make()
    const days = Array.from({ length: 600 }, (_, i) => simDay(1, i, { stateJson: `{"i":${i}}` }))
    const id = await repo.insert(simHead(), [simCycle(1, { days: 600 })], days)
    const back = await repo.days(id, 1, { offset: 0, limit: 1000 })
    expect(back.total).toBe(600)
    expect(back.days).toHaveLength(600)
    expect(back.days[599]!.date).toBe(dateAt(599))
    expect(await repo.day(id, dateAt(599))).toEqual(days[599]!)
  })
}
