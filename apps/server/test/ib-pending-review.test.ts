import { describe, test, expect } from 'bun:test'
import { isIbEdited } from '../src/domain/ib/pending-review'
import type { CaptureReadRow } from '../src/domain/vision-records-types'

type Values = Parameters<typeof isIbEdited>[1]

const values = (over: Partial<Values> = {}): Values => ({ side: 'buy', shares: 12, price: 310_200n, fee: null, filledOn: '2026-12-01', ...over })
const read = (over: Partial<CaptureReadRow> = {}): CaptureReadRow => ({
  id: 5, visionCallId: 1, captureId: 7, position: 0, side: 'buy', ticker: 'TQQQ', shares: 12, price: 310_200n, fee: null, filledOn: '2026-12-01', orderType: null, orderPrice: null,
  orderPriceRead: false, orderedShares: null, orderTime: null, disposition: 'row', pendingStrategy: 'ib', pendingId: 3, correctionId: null, cites: null, setAsideUntil: null,
  legacy: false, sampleExpected: false, createdAt: '2026-12-01 10:00:00', ...over,
})

describe('isIbEdited: a waiting row against its read', () => {
  test('a row with no read (from before reads were recorded) is never edited, whatever differs', () => {
    expect(isIbEdited(undefined, values({ shares: 99, price: 1n, side: 'sell', filledOn: '2026-11-30', fee: 5 }))).toBe(false)
  })

  test('a row with nothing changed is not edited', () => {
    expect(isIbEdited(read(), values())).toBe(false)
  })

  test('a changed side, shares, price or date is an edit', () => {
    expect(isIbEdited(read(), values({ side: 'sell' }))).toBe(true)
    expect(isIbEdited(read(), values({ shares: 13 }))).toBe(true)
    expect(isIbEdited(read(), values({ price: 310_300n }))).toBe(true)
    expect(isIbEdited(read(), values({ filledOn: '2026-11-30' }))).toBe(true)
  })

  test('a row that arrived without a date and keeps the day the intake gave it is not edited', () => {
    expect(isIbEdited(read({ filledOn: null }), values({ filledOn: '2026-12-01' }))).toBe(false)
    expect(isIbEdited(read({ filledOn: null }), values({ filledOn: '2026-12-01', shares: 13 }))).toBe(true)
  })

  test('a fee that was read and is cleared is an edit', () => {
    expect(isIbEdited(read({ fee: 12 }), values({ fee: null }))).toBe(true)
  })

  test('a fee that was not read and is typed is an edit', () => {
    expect(isIbEdited(read({ fee: null }), values({ fee: 12 }))).toBe(true)
  })

  test('a fee that was not read and stays empty is not an edit', () => {
    expect(isIbEdited(read({ fee: null }), values({ fee: null }))).toBe(false)
  })

  test('a fee that was read and is kept is not an edit', () => {
    expect(isIbEdited(read({ fee: 12 }), values({ fee: 12 }))).toBe(false)
  })
})
