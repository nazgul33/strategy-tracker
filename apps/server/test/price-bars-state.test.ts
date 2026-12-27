import { describe, expect, test } from 'bun:test'
import { FAILING_AFTER_RUNS, barState, barWhy } from '../src/wire/price-bars-notice'

const LAST = '2026-12-15'
// with no `failStreak` unless a test gives one, which reads as 0
const row = (newestTradeDate30m: string | null, o: { backfilled30m?: boolean; held?: boolean; failStreak?: number } = {}) =>
  ({ backfilled30m: o.backfilled30m ?? true, held: o.held ?? false, newestTradeDate30m, ...(o.failStreak === undefined ? {} : { failStreak: o.failStreak }) })

describe('barState, the six states in the order they are tested', () => {
  test('not-collected comes first: a ticker that the job does not collect now, whatever else is true of it', () => {
    expect(barState(row('2026-12-15', { held: true }), LAST, 'terms-changed', false)).toBe('not-collected')
    expect(barState(row(null, { backfilled30m: false }), LAST, 'failed', false)).toBe('not-collected')
    expect(barState(row('2026-11-01'), LAST, undefined, false)).toBe('not-collected')
  })

  test('terms-changed is the persisted hold, before every state below it, also for a ticker that is stale or has no candle', () => {
    expect(barState(row('2026-12-15', { held: true }), LAST, undefined, true)).toBe('terms-changed')
    expect(barState(row('2026-11-01', { held: true }), LAST, 'stored', true)).toBe('terms-changed')
    expect(barState(row(null, { held: true, backfilled30m: false }), LAST, 'failed', true)).toBe('terms-changed')
  })

  test('an outcome of terms-changed with no hold is not terms-changed: the state is the hold', () => {
    expect(barState(row('2026-12-15'), LAST, 'terms-changed', true)).toBe('ok')
  })

  test('no-candles: no 30-minute candle at all and the newest run did not store, whatever the backfill mark is', () => {
    for (const outcome of ['failed', 'split-pending', 'splits-changed', 'terms-changed', 'gap'] as const) {
      expect(barState(row(null, { backfilled30m: false }), LAST, outcome, true)).toBe('no-candles')
    }
    expect(barState(row(null), LAST, 'failed', true)).toBe('no-candles')
  })

  test('a ticker with no candle whose outcome was stored (nothing written) or no-data is no-candles, marked or not; with no outcome it is backfilling', () => {
    expect(barState(row(null, { backfilled30m: false }), LAST, 'stored', true)).toBe('no-candles')
    expect(barState(row(null), LAST, 'stored', true)).toBe('no-candles')
    expect(barState(row(null), LAST, 'no-data', true)).toBe('no-candles')
    expect(barState(row(null, { backfilled30m: false }), LAST, undefined, true)).toBe('backfilling')
  })

  test('a ticker with no candle, its backfill marked and no outcome known (after a restart, before any run) is backfilling, never ok', () => {
    expect(barState(row(null), LAST, undefined, true)).toBe('backfilling')
  })

  test('behind: candles whose newest day is before the last finished trading day, whatever the backfill mark is (a stale ticker that lost its mark is behind, not backfilling)', () => {
    expect(barState(row('2026-12-14'), LAST, 'stored', true)).toBe('behind')
    expect(barState(row('2026-12-01', { backfilled30m: false }), LAST, 'failed', true)).toBe('behind')
    expect(barState(row('2026-12-01', { backfilled30m: false }), LAST, undefined, true)).toBe('behind')
    expect(barState(row('2026-12-14', { backfilled30m: false }), LAST, 'gap', true)).toBe('behind')
  })

  test('backfilling: candles up to date and the 30-minute backfill not marked', () => {
    expect(barState(row('2026-12-15', { backfilled30m: false }), LAST, 'stored', true)).toBe('backfilling')
    expect(barState(row('2026-12-16', { backfilled30m: false }), LAST, undefined, true)).toBe('backfilling')
  })

  test('ok from the last finished day on, the other held outcomes of the run not changing it', () => {
    expect(barState(row('2026-12-15'), LAST, 'stored', true)).toBe('ok')
    expect(barState(row('2026-12-16'), LAST, undefined, true)).toBe('ok')
    expect(barState(row('2026-12-15'), LAST, 'split-pending', true)).toBe('ok')
    expect(barState(row('2026-12-15'), LAST, 'failed', true)).toBe('ok')
  })
})

describe('barState, failing', () => {
  test('a streak of 3 is ok, 4 is failing, for a ticker with candles that is not behind', () => {
    expect(FAILING_AFTER_RUNS).toBe(4)
    expect(barState(row('2026-12-15', { failStreak: 3 }), LAST, 'failed', true)).toBe('ok')
    expect(barState(row('2026-12-15', { failStreak: 4 }), LAST, 'failed', true)).toBe('failing')
    expect(barState(row('2026-12-16', { failStreak: 12 }), LAST, 'no-data', true)).toBe('failing')
  })

  test('behind, no-candles, terms-changed and not-collected win over failing; failing comes before the unmarked backfilling', () => {
    expect(barState(row('2026-12-14', { failStreak: 9 }), LAST, 'failed', true)).toBe('behind')
    expect(barState(row(null, { failStreak: 9 }), LAST, 'failed', true)).toBe('no-candles')
    expect(barState(row('2026-12-15', { held: true, failStreak: 9 }), LAST, 'failed', true)).toBe('terms-changed')
    expect(barState(row('2026-12-15', { failStreak: 9 }), LAST, 'failed', false)).toBe('not-collected')
    expect(barState(row('2026-12-15', { held: true, failStreak: 9 }), LAST, 'failed', false)).toBe('not-collected')
    expect(barState(row('2026-12-15', { backfilled30m: false, failStreak: 4 }), LAST, 'failed', true)).toBe('failing')
    expect(barState(row('2026-12-15', { backfilled30m: false, failStreak: 3 }), LAST, 'failed', true)).toBe('backfilling')
  })
})

describe('barWhy, the reason a ticker is behind or has no candle', () => {
  test('behind and no-candles name the reason of the newest run\'s outcome', () => {
    for (const state of ['behind', 'no-candles'] as const) {
      expect(barWhy(state, 'no-data')).toBe('unknown-symbol')
      expect(barWhy(state, 'failed')).toBe('request-failed')
      expect(barWhy(state, 'stored')).toBe('nothing-new')
      for (const outcome of ['gap', 'split-pending', 'splits-changed', 'terms-changed'] as const) expect(barWhy(state, outcome)).toBe('catching-up')
    }
  })

  test('barWhy answers failing as behind', () => {
    expect(barWhy('failing', 'failed')).toBe('request-failed')
    expect(barWhy('failing', 'no-data')).toBe('unknown-symbol')
    expect(barWhy('failing', undefined)).toBeNull()
  })

  test('no reason in the other four states, and none when the outcome is not known or not one of the six', () => {
    for (const state of ['ok', 'backfilling', 'terms-changed', 'not-collected'] as const) expect(barWhy(state, 'failed')).toBeNull()
    expect(barWhy('behind', undefined)).toBeNull()
    expect(barWhy('no-candles', undefined)).toBeNull()
    expect(barWhy('behind', 'surprise' as never)).toBeNull()
  })
})
