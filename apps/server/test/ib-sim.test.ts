import { expect, test } from 'bun:test'
import { nextTradingDay } from '@st/calendar'
import type { ISODate } from '@st/core'
import { roundDiv } from '@st/core/money'
import type { IbSettings } from '@st/strategies/infinite-buying'
import { ordersOf } from '../src/domain/ib/sent-orders'
import type { IbSimInput, IbSimPrices } from '../src/sim/ib-sim-types'
import { simulateIb } from '../src/sim/ib-sim'
import { nyInstant } from '../src/sim/ib-sim-prices'
import { bar, c1h, c30, COST_PPM, days, lead, simSettings } from './ib-sim-fixture'

const D1: ISODate = '2027-03-01'
const [D2, D3, D4] = days(D1, 3) as [ISODate, ISODate, ISODate]
const LEAD = lead(D1, 100_000n)

const input = (to: ISODate, settings: IbSettings = simSettings()): IbSimInput => ({ ticker: 'SIMQ', from: D1, to, settings, costPpm: COST_PPM })
const prices = (daily: IbSimPrices['daily'], candles: IbSimPrices['candles'] = []): IbSimPrices => ({ daily: [...LEAD, ...daily], candles })
const stateOf = (json: string): Record<string, any> => JSON.parse(json)
const cash = (pool: number, fills: { side: string; shares: number; price: bigint; fee: number }[]): number =>
  fills.reduce((c, f) => {
    const amount = Number(roundDiv(f.price * BigInt(f.shares), 100n))
    return f.side === 'buy' ? c - amount - f.fee : c + amount - f.fee
  }, pool)

test('day 1 buys at the close; its record holds the books of the next morning and the fills are assumed ones', () => {
  const r = simulateIb(input(D1), prices([bar(D1, 99_000n)]))
  expect(r.firstDay).toBe(D1)
  expect(r.lastDay).toBe(D1)
  expect(r.stop).toBeNull()
  expect(r.fills.length).toBeGreaterThan(0)
  const kinds = new Set(ordersOf(r.days[0]!.ordersJson)!.filter((o) => o.side === 'buy').map((o) => o.kind))
  for (const f of r.fills) {
    expect(f.source).toBe('assumed')
    expect(f.filledOn).toBe(D1)
    expect(f.side).toBe('buy')
    expect(kinds.has(f.orderKind as never)).toBe(true)
    expect(f.dayPart).toBe('close')
  }
  const day = r.days[0]!
  expect(day.kind).toBe('first-buy')
  expect(day.shares).toBe(r.fills.reduce((s, f) => s + f.shares, 0))
  expect(day.cashCents).toBe(cash(100_000, r.fills))
  expect(day.close).toBe(99_000n)
  expect(day.filled.bought).toBe(day.shares)
})

test('a day record holds what logRow writes for the plan', () => {
  const r = simulateIb(input(D2), prices([bar(D1, 99_000n), bar(D2, 98_000n)]))
  const day = r.days[1]!
  const state = stateOf(day.stateJson)
  expect(state.cycleSeq).toBe(1)
  expect(state.kind).toBe(day.kind)
  expect(state.t).toBe(day.t)
  expect(state.ref).toEqual({ price: day.refPrice!.toString(), source: 'provisional-close' })
  const orders = ordersOf(day.ordersJson)!
  expect(orders.length).toBeGreaterThan(0)
  expect(JSON.parse(day.explainJson).length).toBeGreaterThan(0)
  expect(stateOf(r.days[0]!.stateJson).orders).toBeUndefined()
})

test("a 30-minute day stands on the 04:00 candle close; its 04:00 candle is nobody's for the take-profit", () => {
  const candles = [
    c30(D2, '04:00', 'pre', { open: 98_000n, high: 300_000n, close: 98_000n }),
    c30(D2, '09:30', 'regular', { high: 99_000n, close: 98_500n }),
  ]
  const r = simulateIb(input(D2), prices([bar(D1, 99_000n), bar(D2, 98_500n, 100_000n)], candles))
  const day = r.days[1]!
  expect(day.refPrice).toBe(98_000n)
  expect(day.refSource).toBe('premarket')
  expect(day.candles).toBe('30m')
  expect(day.filled.takeProfit).toEqual({ outcome: 'uncertain' })
})

test("a 1-hour day stands on the 04:00 open and its 04:00 candle belongs to the day's orders", () => {
  const candles = [c1h(D2, '04:00', 'pre', { open: 97_000n, high: 300_000n, close: 97_500n })]
  const r = simulateIb(input(D2), prices([bar(D1, 99_000n), bar(D2, 97_500n, 100_000n)], candles))
  const day = r.days[1]!
  expect(day.refPrice).toBe(97_000n)
  expect(day.refSource).toBe('premarket')
  expect(day.candles).toBe('1h')
  expect(day.filled.takeProfit).toMatchObject({
    outcome: 'filled', place: 'before-close', seen: { by: 'candle', at: new Date(nyInstant(D2, '04:00') * 1000).toISOString(), session: 'pre' },
  })
})

test('a day with no candle stands on the last close, provisional, with no ref-fallback warning', () => {
  const r = simulateIb(input(D2), prices([bar(D1, 99_000n), bar(D2, 98_000n)]))
  const day = r.days[1]!
  expect(day.refSource).toBe('last-close')
  expect(day.refPrice).toBe(99_000n)
  expect(day.candles).toBe('none')
  expect(stateOf(day.stateJson).warnings).not.toContain('ref-fallback')
  expect(stateOf(day.stateJson).provisional).toBe(true)
})

test('a take-profit seen in a regular and in an after-hours candle is filled before and after the close', () => {
  const regular = simulateIb(input(D2), prices([bar(D1, 99_000n), bar(D2, 200_000n, 200_000n)], [c30(D2, '09:30', 'regular', { high: 200_000n, close: 190_000n })]))
  const tpRegular = regular.days[1]!.filled.takeProfit
  expect(tpRegular).toMatchObject({ outcome: 'filled', place: 'before-close', seen: { by: 'candle', session: 'regular' } })
  const post = simulateIb(input(D2), prices([bar(D1, 99_000n), bar(D2, 99_000n, 99_000n)], [c30(D2, '16:00', 'post', { high: 130_000n, close: 120_000n })]))
  const tpPost = post.days[1]!.filled.takeProfit
  expect(tpPost).toMatchObject({ outcome: 'filled', place: 'after-close', seen: { by: 'candle', session: 'post' } })
  const sells = post.fills.filter((f) => f.side === 'sell')
  expect(sells).toHaveLength(1)
  expect(sells[0]!.dayPart).toBe('after-close')
  expect(sells[0]!.orderKind).toBe('take-profit')
})

test('a trading day with no daily bar books nothing, the next morning has no orders, the day after trades again', () => {
  const r = simulateIb(input(D4), prices([bar(D1, 99_000n), bar(D3, 98_000n), bar(D4, 97_000n)]))
  expect(r.days.map((d) => d.date)).toEqual([D1, D2, D3, D4])
  const gap = r.days[1]!
  expect(gap.flag).toBe('no-close')
  expect(gap.close).toBeNull()
  expect(r.fills.some((f) => f.filledOn === D2)).toBe(false)
  expect(gap.assumedJson).toBeNull()
  const blocked = r.days[2]!
  expect(stateOf(blocked.stateJson).blocked).toBe('no-close')
  expect(blocked.ordersJson).toBe('[]')
  expect(blocked.refPrice).toBeNull()
  expect(r.days[3]!.ordersJson).not.toBe('[]')
})

test('a reverse-mode morning after a day with no daily bar carries the gap-closes warning in its state', () => {
  const ds = [D1, ...days(D1, 9)]
  const daily = ds.map((d, i) => bar(d, BigInt(99_000 - i * 500))).filter((_, i) => i !== 3)
  const r = simulateIb(input(ds[9]!, simSettings({ reverseAboveTenths: 10 })), prices(daily))
  const byDate = (d: ISODate) => stateOf(r.days.find((x) => x.date === d)!.stateJson)
  expect(byDate(ds[3]!).warnings).toEqual([])
  expect(byDate(ds[5]!)).toMatchObject({ mode: 'reverse', warnings: ['gap-closes'] })
})

test('the first day is the first trading day from `from` with a daily bar; no daily bar in the range throws not-enough-bars', () => {
  const r = simulateIb({ ...input(D3), from: '2027-02-27' }, prices([bar(D2, 99_000n), bar(D3, 98_000n)]))
  expect(r.firstDay).toBe(D2)
  expect(r.days[0]!.date).toBe(D2)
  let kind: unknown
  try {
    simulateIb(input(D3), prices([]))
  } catch (e) {
    kind = (e as { kind?: string }).kind
  }
  expect(kind).toBe('not-enough-bars')
})

const SELL_OUT = [c30(D2, '09:30', 'regular', { high: 200_000n, close: 190_000n })]
const sellOutDaily = [bar(D1, 99_000n), bar(D2, 200_000n, 300_000n), bar(D3, 200_000n)]

test('a sell-out ends the cycle; the next opens on the next trading day, its pool by compounding off and on', () => {
  for (const compounding of [false, true]) {
    const settings = simSettings({ compounding })
    const r = simulateIb(input(D3, settings), prices(sellOutDaily, SELL_OUT))
    expect(r.days[1]!.shares).toBe(0)
    expect(r.cycles.map((c) => c.seq)).toEqual([1, 2])
    const second = r.cycles[1]!
    expect(second.startDate).toBe(nextTradingDay(D2))
    expect(second.id).toBe(2)
    const reserve = cash(100_000, r.fills.filter((f) => f.filledOn <= D2))
    expect(reserve).toBeGreaterThan(100_000)
    expect(second.poolCents + second.surplusCents).toBe(reserve)
    expect(second.poolCents).toBe(compounding ? reserve : Math.min(settings.poolCents, reserve))
    expect(r.days.map((d) => d.cycleSeq)).toEqual([1, 1, 2])
    expect(r.days[2]!.kind).toBe('first-buy')
  }
})

test('the last cycle is left open at `to`: nothing is sold at the end', () => {
  const r = simulateIb(input(D3), prices([bar(D1, 99_000n), bar(D2, 98_000n), bar(D3, 97_000n)]))
  expect(r.cycles).toHaveLength(1)
  expect(r.fills.some((f) => f.side === 'sell')).toBe(false)
  expect(r.days.at(-1)!.shares).toBeGreaterThan(0)
  expect(r.stop).toBeNull()
})
