import { describe, expect, test } from 'bun:test'
import { barReady, oneBarTicker } from '../src/domain/bar-ready'

const LAST = '2027-02-26'
const TODAY = '2027-03-01'

type Row = NonNullable<Parameters<typeof barReady>[0]>
const row = (over: Partial<Row>): Row => ({ backfilled30m: true, backfilled30mAt: Date.parse('2027-02-20T15:00:00Z'), backfilled1h: true, newestTradeDate30m: LAST, held: false, ...over })

describe('barReady', () => {
  test('no row needs both steps', () => {
    expect(barReady(undefined, LAST, TODAY)).toEqual({ bars30m: 'needed', bars1h: 'needed', held: false })
  })

  test('marked and current: done', () => {
    expect(barReady(row({}), LAST, TODAY)).toEqual({ bars30m: 'done', bars1h: 'done', held: false })
    expect(barReady(row({ newestTradeDate30m: '2027-03-01' }), LAST, TODAY).bars30m).toBe('done')
  })

  test('behind, but marked on the New York day of today: done', () => {
    expect(barReady(row({ backfilled30mAt: Date.parse('2027-03-01T15:00:00Z'), newestTradeDate30m: '2027-02-20' }), LAST, TODAY).bars30m).toBe('done')
  })

  test('behind and marked on an earlier New York day: needed', () => {
    expect(barReady(row({ backfilled30mAt: Date.parse('2027-02-28T15:00:00Z'), newestTradeDate30m: '2027-02-20' }), LAST, TODAY).bars30m).toBe('needed')
  })

  test('a mark at 03:00 UTC is still the day before in New York', () => {
    expect(barReady(row({ backfilled30mAt: Date.parse('2027-03-01T03:00:00Z'), newestTradeDate30m: '2027-02-20' }), LAST, TODAY).bars30m).toBe('needed')
  })

  test('marked today with no candle at all: done', () => {
    expect(barReady(row({ backfilled30mAt: Date.parse('2027-03-01T15:00:00Z'), newestTradeDate30m: null }), LAST, TODAY).bars30m).toBe('done')
  })

  test('not marked: needed, whatever the newest candle', () => {
    expect(barReady(row({ backfilled30m: false, backfilled30mAt: null }), LAST, TODAY).bars30m).toBe('needed')
  })

  test('the 1-hour mark and the hold are reported as they are', () => {
    expect(barReady(row({ backfilled1h: false }), LAST, TODAY).bars1h).toBe('needed')
    expect(barReady(row({ held: true }), LAST, TODAY).held).toBe(true)
  })
})

describe('oneBarTicker', () => {
  test('one ticker, upper-cased', () => {
    expect(oneBarTicker('soxl')).toBe('SOXL')
    expect(oneBarTicker('BRK.B')).toBe('BRK.B')
  })

  test('anything else is null', () => {
    for (const bad of ['BRK/B', '', 'A B', 'A,B', 'A'.repeat(17), 42]) expect(oneBarTicker(bad)).toBeNull()
  })
})
