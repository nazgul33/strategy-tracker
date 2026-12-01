import { describe, test, expect } from 'bun:test'
import { isIbEdited } from '../src/domain/ib/pending-review'

type Row = Parameters<typeof isIbEdited>[0]

const row = (over: Partial<Row> = {}): Row => ({
  side: 'buy', shares: 12, price: 310_200n, fee: null, filledOn: '2026-12-01',
  detectedSide: 'buy', detectedShares: 12, detectedPrice: 310_200n, detectedFee: null, detectedFilledOn: '2026-12-01',
  detectedAt: '2026-12-01 10:00:00',
  ...over,
})

describe('isIbEdited', () => {
  test('a row from before the snapshot (detectedAt null) is never edited, whatever differs', () => {
    expect(isIbEdited(row({ detectedAt: null, detectedSide: null, detectedShares: null, detectedPrice: null, detectedFilledOn: null }))).toBe(false)
    expect(isIbEdited(row({ detectedAt: null, shares: 99, price: 1n, side: 'sell', filledOn: '2026-11-30', fee: 5 }))).toBe(false)
  })

  test('a row with nothing changed is not edited', () => {
    expect(isIbEdited(row())).toBe(false)
  })

  test('a changed side is an edit', () => {
    expect(isIbEdited(row({ side: 'sell' }))).toBe(true)
  })

  test('changed shares are an edit', () => {
    expect(isIbEdited(row({ shares: 13 }))).toBe(true)
  })

  test('a changed price is an edit', () => {
    expect(isIbEdited(row({ price: 310_300n }))).toBe(true)
  })

  test('a changed date is an edit', () => {
    expect(isIbEdited(row({ filledOn: '2026-11-30' }))).toBe(true)
  })

  test('a fee that was read and is cleared is an edit', () => {
    expect(isIbEdited(row({ detectedFee: 12, fee: null }))).toBe(true)
  })

  test('a fee that was not read and is typed is an edit', () => {
    expect(isIbEdited(row({ detectedFee: null, fee: 12 }))).toBe(true)
  })

  test('a fee that was not read and stays empty is not an edit', () => {
    expect(isIbEdited(row({ detectedFee: null, fee: null }))).toBe(false)
  })

  test('a fee that was read and is kept is not an edit', () => {
    expect(isIbEdited(row({ detectedFee: 12, fee: 12 }))).toBe(false)
  })
})
