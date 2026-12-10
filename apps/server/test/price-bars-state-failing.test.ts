import { describe, expect, test } from 'bun:test'
import { FAILING_AFTER_RUNS, barState, barWhy } from '../src/wire/price-bars-notice'

const LAST = '2026-12-15'
const row = (newestTradeDate30m: string | null, o: { backfilled30m?: boolean; held?: boolean; failStreak?: number } = {}) =>
  ({ backfilled30m: o.backfilled30m ?? true, held: o.held ?? false, newestTradeDate30m, failStreak: o.failStreak ?? 0 })

describe('barState, failing', () => {
  test('a streak of 3 is ok, 4 is failing, for a ticker with candles that is not behind', () => {
    expect(FAILING_AFTER_RUNS).toBe(4)
    expect(barState(row('2026-12-15', { failStreak: 3 }), LAST, 'failed', true)).toBe('ok')
    expect(barState(row('2026-12-15', { failStreak: 4 }), LAST, 'failed', true)).toBe('failing')
    expect(barState(row('2026-12-16', { failStreak: 12 }), LAST, 'no-data', true)).toBe('failing')
  })

  test('behind wins over failing, and no candle with a streak is no-candles', () => {
    expect(barState(row('2026-12-14', { failStreak: 9 }), LAST, 'failed', true)).toBe('behind')
    expect(barState(row(null, { failStreak: 9 }), LAST, 'failed', true)).toBe('no-candles')
  })

  test('terms-changed and not-collected win over failing', () => {
    expect(barState(row('2026-12-15', { held: true, failStreak: 9 }), LAST, 'failed', true)).toBe('terms-changed')
    expect(barState(row('2026-12-15', { failStreak: 9 }), LAST, 'failed', false)).toBe('not-collected')
    expect(barState(row('2026-12-15', { held: true, failStreak: 9 }), LAST, 'failed', false)).toBe('not-collected')
  })

  test('failing comes before the unmarked backfilling', () => {
    expect(barState(row('2026-12-15', { backfilled30m: false, failStreak: 4 }), LAST, 'failed', true)).toBe('failing')
    expect(barState(row('2026-12-15', { backfilled30m: false, failStreak: 3 }), LAST, 'failed', true)).toBe('backfilling')
  })

  test('a row with no streak (a caller that does not know it) reads as 0', () => {
    expect(barState({ backfilled30m: true, held: false, newestTradeDate30m: '2026-12-15' }, LAST, 'failed', true)).toBe('ok')
  })

  test('barWhy answers failing as behind', () => {
    expect(barWhy('failing', 'failed')).toBe('request-failed')
    expect(barWhy('failing', 'no-data')).toBe('unknown-symbol')
    expect(barWhy('failing', undefined)).toBeNull()
  })
})
