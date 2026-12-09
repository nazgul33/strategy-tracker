import { describe, expect, it, spyOn } from 'bun:test'
import type { ISODate } from '@st/core'
import { candlesAgree, closeBefore, DROP_LOG_LIMIT, logCandleDrop, type CheckedBar, type PriorClose } from '../src/domain/ib/candle-check'
import { nyAt } from './ib-candles-fixture'

const DATE = '2027-10-19' // a 16:00 day in summer time (offset 4)
const HALF = '2026-11-27' // a 13:00 day in winter time (offset 5)
const C = 1_000_000n

const at = (day: string, hhmm: string, session: CheckedBar['session'], high: bigint, close: bigint, offset: number): CheckedBar =>
  ({ startAt: nyAt(day, hhmm, offset), session, high, close })
const bar = (hhmm: string, session: CheckedBar['session'], high: bigint, close: bigint = C): CheckedBar => at(DATE, hhmm, session, high, close, 4)
const half = (hhmm: string, session: CheckedBar['session'], high: bigint, close: bigint = C): CheckedBar => at(HALF, hhmm, session, high, close, 5)
const agree = (bars: CheckedBar[], o: { close?: bigint | null; high?: bigint | null; before?: PriorClose | null; date?: ISODate } = {}) =>
  candlesAgree({ date: o.date ?? DATE, bars, close: o.close === undefined ? C : o.close, high: o.high === undefined ? null : o.high, before: o.before ?? null })

describe('candlesAgree: A, the regular candles\' highest high against the stored high', () => {
  it('A: the regular high at H × 1.02 passes, one myriadth more drops', () => {
    expect(agree([bar('10:00', 'regular', 1_020_000n)], { high: 1_000_000n })).toBeNull()
    expect(agree([bar('10:00', 'regular', 1_020_001n)], { high: 1_000_000n })).toEqual({ reason: 'high', stored: 1_000_000n, candle: 1_020_001n })
  })

  it('A is one-sided and reads regular candles only', () => {
    expect(agree([bar('10:00', 'regular', 950_000n)], { high: 1_000_000n })).toBeNull()
    expect(agree([bar('04:00', 'pre', 2_000_000n), bar('17:00', 'post', 2_000_000n)], { high: 1_000_000n })).toBeNull()
  })
})

describe('candlesAgree: B, the last regular candle\'s close against the stored close', () => {
  it('B: the last regular candle within 2% passes, one myriadth more drops', () => {
    for (const c of [1_020_000n, 980_000n]) expect(agree([bar('15:30', 'regular', c, c)])).toBeNull()
    expect(agree([bar('15:30', 'regular', 1_020_001n, 1_020_001n)])).toEqual({ reason: 'close', stored: C, candle: 1_020_001n })
    expect(agree([bar('15:30', 'regular', C, 979_999n)])).toEqual({ reason: 'close', stored: C, candle: 979_999n })
  })

  it('B is not tested without the last half hour, nor on an earlier one', () => {
    expect(agree([bar('15:00', 'regular', 1_030_000n, 1_030_000n)])).toBeNull()
  })

  it('B on a half day reads the 12:30 candle', () => {
    expect(agree([half('12:30', 'regular', 1_030_000n, 1_030_000n)], { date: HALF })).toEqual({ reason: 'close', stored: C, candle: 1_030_000n })
    expect(agree([half('12:30', 'regular', C, C), half('12:00', 'regular', 1_030_000n, 1_030_000n)], { date: HALF })).toBeNull()
  })
})

describe('candlesAgree: C, a change of terms', () => {
  it('C: a candle close 1.4 times C either way drops, as differs', () => {
    expect(agree([bar('04:00', 'pre', 1_400_000n, 1_400_000n)])).toEqual({ reason: 'terms', stored: C, candle: 1_400_000n })
    expect(agree([bar('04:00', 'pre', 1_399_999n, 1_399_999n)])).toBeNull()
    expect(agree([bar('04:00', 'pre', 714_285n, 714_285n)])).toEqual({ reason: 'terms', stored: C, candle: 714_285n })
    expect(agree([bar('04:00', 'pre', 714_286n, 714_286n)])).toBeNull()
  })

  it('the first failing test is the reason: high before close before terms', () => {
    const bars = [bar('04:00', 'pre', 3_000_000n, 3_000_000n), bar('15:30', 'regular', 3_000_000n, 3_000_000n)]
    expect(agree(bars, { high: 1_000_000n })).toMatchObject({ reason: 'high' })
    expect(agree(bars)).toMatchObject({ reason: 'close' })
    expect(agree([bars[0]!])).toMatchObject({ reason: 'terms' })
  })

  it('no stored close: before only; no previous close: used', () => {
    const before: PriorClose = { date: '2027-10-18', close: C }
    expect(agree([bar('10:00', 'regular', 1_400_000n, 1_400_000n)], { close: null, before })).toEqual({ reason: 'before', date: '2027-10-18', stored: C, candle: 1_400_000n })
    expect(agree([bar('10:00', 'regular', 1_300_000n, 1_300_000n)], { close: null, before })).toBeNull()
    expect(agree([bar('10:00', 'regular', 1_400_000n, 1_400_000n)], { close: null, before: null })).toBeNull()
  })
})

describe('closeBefore', () => {
  it('skips the day itself and a later day, reads across a holiday', () => {
    const closes = [{ date: '2026-11-25', close: 1n }, { date: '2026-11-27', close: 2n }, { date: '2026-11-30', close: 3n }]
    expect(closeBefore(closes, '2026-11-27')).toEqual({ date: '2026-11-25', close: 1n })
    expect(closeBefore(closes, '2026-11-30')).toEqual({ date: '2026-11-27', close: 2n })
    expect(closeBefore(closes, '2026-11-25')).toBeNull()
  })
})

describe('logCandleDrop', () => {
  const spy = () => spyOn(console, 'log').mockImplementation(() => {})

  it('the log line, once per ticker, date and reason', () => {
    const log = spy()
    try {
      logCandleDrop('IBXX', DATE, { reason: 'close', stored: 100_000n, candle: 1_000_000n })
      expect(log.mock.calls).toEqual([['[ib-candles] dropped IBXX 2027-10-19 (close): stored close 10.0000, last regular candle 100.0000; judged without candles']])
      logCandleDrop('IBXX', DATE, { reason: 'close', stored: 100_000n, candle: 1_000_000n })
      expect(log.mock.calls.length).toBe(1)
      logCandleDrop('IBXX', DATE, { reason: 'terms', stored: 100_000n, candle: 1_000_000n })
      expect(log.mock.calls.length).toBe(2)
      expect(log.mock.calls[1]).toEqual(['[ib-candles] dropped IBXX 2027-10-19 (terms): stored close 10.0000, a candle\'s close 100.0000; judged without candles'])
    } finally {
      log.mockRestore()
    }
  })

  it('the other two lines', () => {
    const log = spy()
    try {
      logCandleDrop('IBXY', DATE, { reason: 'high', stored: 521_000n, candle: 5_210_000n })
      logCandleDrop('IBXY', DATE, { reason: 'before', date: '2027-10-18', stored: 480_000n, candle: 4_800_000n })
      expect(log.mock.calls).toEqual([
        ['[ib-candles] dropped IBXY 2027-10-19 (high): stored high 52.1000, regular candles\' high 521.0000; judged without candles'],
        ['[ib-candles] dropped IBXY 2027-10-19 (before): previous close of 2027-10-18 48.0000, a candle\'s close 480.0000; judged without candles'],
      ])
    } finally {
      log.mockRestore()
    }
  })

  it('the memory empties at 1,000 keys', () => {
    const log = spy()
    try {
      const drop = { reason: 'terms', stored: 100_000n, candle: 1_000_000n } as const
      // Whatever keys other files have added, 1,000 distinct keys after the first one push the memory past its limit, so the first is forgotten.
      logCandleDrop('IBMEM0', DATE, drop)
      logCandleDrop('IBMEM0', DATE, drop)
      expect(log.mock.calls.length).toBe(1)
      for (let n = 1; n <= DROP_LOG_LIMIT; n++) logCandleDrop(`IBMEM${n}`, DATE, drop)
      expect(log.mock.calls.length).toBe(1 + DROP_LOG_LIMIT)
      logCandleDrop('IBMEM0', DATE, drop)
      expect(log.mock.calls.length).toBe(2 + DROP_LOG_LIMIT)
    } finally {
      log.mockRestore()
    }
  })
})
