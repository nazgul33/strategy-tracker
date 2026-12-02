import { describe, test, expect } from 'bun:test'
import { placeOfFill } from '../src/domain/ib/fill-place'

const tp = { orderKind: 'take-profit', takeProfitType: 'normal' as const }

describe('placeOfFill', () => {
  test('a take-profit fill of a normal take-profit is before the close, or after it with the box', () => {
    expect(placeOfFill({ ...tp, afterClose: false })).toBe('before-close')
    expect(placeOfFill({ ...tp, afterClose: true })).toBe('after-close')
  })
  test('a LOC take-profit fills at the close whatever the box', () => {
    expect(placeOfFill({ orderKind: 'take-profit', takeProfitType: 'loc', afterClose: false })).toBe('close')
    expect(placeOfFill({ orderKind: 'take-profit', takeProfitType: 'loc', afterClose: true })).toBe('close')
  })
  test('any other kind, or none, is at the close, with the box or without', () => {
    for (const orderKind of ['main', 'quarter', 'reverse-sell', null]) {
      expect(placeOfFill({ orderKind, takeProfitType: 'normal', afterClose: false })).toBe('close')
      expect(placeOfFill({ orderKind, takeProfitType: 'normal', afterClose: true })).toBe('close')
    }
  })
  test('the judged place wins when given and not null; null falls through', () => {
    expect(placeOfFill({ ...tp, afterClose: false, judged: 'after-close' })).toBe('after-close')
    expect(placeOfFill({ ...tp, afterClose: true, judged: 'before-close' })).toBe('before-close')
    expect(placeOfFill({ orderKind: 'main', takeProfitType: 'loc', afterClose: false, judged: 'before-close' })).toBe('before-close')
    expect(placeOfFill({ ...tp, afterClose: false, judged: null })).toBe('before-close')
    expect(placeOfFill({ ...tp, afterClose: true, judged: null })).toBe('after-close')
    expect(placeOfFill({ orderKind: 'main', takeProfitType: 'normal', afterClose: false, judged: null })).toBe('close')
  })
})
