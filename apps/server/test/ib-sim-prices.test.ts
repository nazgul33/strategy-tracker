import { expect, test } from 'bun:test'
import type { ISODate } from '@st/core'
import type { SimBar } from '../src/domain/repo-types'
import { candleDays, dayBarsOf, NO_CANDLES, nyInstant, sentMoment, simReferencePrice } from '../src/sim/ib-sim-prices'

const at = (iso: string): number => Date.parse(iso) / 1000

function bar(size: '30m' | '1h', iso: string, o: Partial<SimBar> = {}): SimBar {
  return { size, startAt: at(iso), tradeDate: iso.slice(0, 10) as ISODate, session: 'pre', open: 100_000n, high: 130_000n, close: 110_000n, ...o }
}

test('a day with both sizes uses its 30-minute candles; a day with 1-hour candles only uses those; candles come back by start', () => {
  const days = candleDays([
    bar('30m', '2027-01-05T15:00:00Z', { session: 'regular' }),
    bar('1h', '2027-01-05T09:00:00Z'),
    bar('30m', '2027-01-05T09:00:00Z'),
    bar('1h', '2027-01-04T09:00:00Z'),
    bar('1h', '2027-01-04T08:00:00Z'),
  ])
  const both = days.get('2027-01-05')!
  expect(both.size).toBe('30m')
  expect(both.bars.map((b) => b.startAt)).toEqual([at('2027-01-05T09:00:00Z'), at('2027-01-05T15:00:00Z')])
  expect(both.bars.every((b) => b.size === '30m')).toBe(true)
  const hourly = days.get('2027-01-04')!
  expect(hourly.size).toBe('1h')
  expect(hourly.bars.map((b) => b.startAt)).toEqual([at('2027-01-04T08:00:00Z'), at('2027-01-04T09:00:00Z')])
  expect(days.size).toBe(2)
  expect(NO_CANDLES).toEqual({ size: 'none', bars: [] })
})

test('a 30-minute day stands on the close of its 04:00 pre-market candle', () => {
  const day = (b: SimBar) => candleDays([b]).get('2027-01-05')!
  expect(simReferencePrice('2027-01-05', day(bar('30m', '2027-01-05T09:00:00Z', { open: 120_000n, close: 123_400n })))).toBe(123_400n)
  expect(simReferencePrice('2027-01-05', day(bar('30m', '2027-01-05T09:00:00Z', { open: 120_000n, close: 0n })))).toBeNull()
  expect(simReferencePrice('2027-01-05', day(bar('30m', '2027-01-05T09:30:00Z', { close: 123_400n })))).toBeNull()
})

test('a 1-hour day stands on the open of its 04:00 pre-market candle', () => {
  const day = (b: SimBar) => candleDays([b]).get('2027-01-05')!
  expect(simReferencePrice('2027-01-05', day(bar('1h', '2027-01-05T09:00:00Z', { open: 120_000n, close: 125_000n })))).toBe(120_000n)
  expect(simReferencePrice('2027-01-05', day(bar('1h', '2027-01-05T09:00:00Z', { open: 0n, close: 125_000n })))).toBeNull()
  expect(simReferencePrice('2027-01-05', NO_CANDLES)).toBeNull()
})

test('the orders exist at 04:30 New York, at 04:00 on a 1-hour day', () => {
  expect(sentMoment('2027-01-05', '30m')).toBe(at('2027-01-05T09:30:00Z'))
  expect(sentMoment('2027-01-05', '1h')).toBe(at('2027-01-05T09:00:00Z'))
  expect(sentMoment('2027-01-05', 'none')).toBe(at('2027-01-05T09:30:00Z'))
  expect(sentMoment('2027-07-06', '30m')).toBe(at('2027-07-06T08:30:00Z'))
  expect(nyInstant('2027-03-15', '09:30')).toBe(at('2027-03-15T13:30:00Z'))
  expect(nyInstant('2027-03-12', '09:30')).toBe(at('2027-03-12T14:30:00Z'))
})

test('nyInstant throws for a time that does not exist', () => {
  expect(() => nyInstant('2027-03-14', '02:30')).toThrow()
})

test('the candles are handed to the judgement as day bars', () => {
  expect(dayBarsOf([bar('30m', '2027-01-05T09:00:00Z', { high: 131_000n, close: 111_000n, session: 'pre' })])).toEqual([
    { startAt: at('2027-01-05T09:00:00Z'), tradeDate: '2027-01-05', session: 'pre', high: 131_000n, close: 111_000n },
  ])
})
