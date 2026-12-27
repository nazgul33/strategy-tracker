import { describe, test, expect } from 'bun:test'
import { DomainError, type ISODate } from '@st/core'
import { parsePendingEdit } from '../src/domain/mr/pending-edit'
import { parseVrFillBody } from '../src/domain/vr/booking'
import { parseIbFill } from '../src/domain/ib/booking'

const BASE = { side: 'buy', shares: 10, price: '12.3456', fee: '0.25', filledOn: '2026-11-11' }
const { fee: _fee, ...NO_FEE } = BASE
const TODAY: ISODate = '2026-12-31'
const GOOD = { side: 'buy' as const, shares: 10, price: 123_456n, fee: 25, filledOn: '2026-11-11' }
const parsers = { pending: (b: unknown) => parsePendingEdit(b), vr: (b: unknown) => parseVrFillBody(b, 700), ib: (b: unknown) => parseIbFill(b, TODAY) }
/** The code a parse throws, or 'ok'. */
function codeOf(parse: (b: unknown) => unknown, body: unknown): string {
  try { parse(body); return 'ok' } catch (e) { if (e instanceof DomainError) return e.kind; throw e }
}
const at = (over: Record<string, unknown>) => ({ ...BASE, ...over })
// The pending editor runs every row. VR and IB call the same functions of domain/fill-fields.ts, so each runs only the rows that name it.
type Row = [want: string, body: unknown, also?: ('vr' | 'ib')[]]
const ROWS: Row[] = [
  ['invalid-side', at({ side: 'hold' }), ['vr', 'ib']], ['invalid-side', at({ side: undefined }), ['ib']], ['invalid-side', null],
  ['invalid-shares', at({ shares: 0 })], ['invalid-shares', at({ shares: 1.5 }), ['ib']], ['invalid-shares', at({ shares: '3' }), ['ib']],
  ['invalid-shares', at({ shares: 2 ** 31 }), ['ib']], ['ok', at({ shares: 2 ** 31 - 1 }), ['vr', 'ib']],
  ['invalid-price', at({ price: '0' })], ['invalid-price', at({ price: 12 }), ['ib']], ['invalid-price', at({ price: 'abc' }), ['ib']],
  ['invalid-price', at({ price: '1.23456' }), ['ib']], ['invalid-price', at({ price: undefined })],
  ['ok', at({ price: '0.0001' })], ['ok', at({ price: '900719925474.0991' })], ['invalid-price', at({ price: '900719925474.0992' }), ['ib']],
  ['invalid-fee', at({ fee: '-0.01' })], ['invalid-fee', at({ fee: 'x' }), ['ib']], ['invalid-fee', at({ fee: 3 }), ['ib']],
  ['invalid-fee', at({ fee: '21474836.48' }), ['ib']], ['ok', at({ fee: '21474836.47' })],
  ['invalid-date', at({ filledOn: '2026-02-30' }), ['vr', 'ib']], ['invalid-date', at({ filledOn: 20261111 })],
  ['invalid-date', at({ filledOn: undefined }), ['ib']], ['ok', at({ filledOn: '1970-01-01' })], ['invalid-date', at({ filledOn: '1969-12-31' }), ['ib']],
  ['invalid-shares', at({ shares: 0, price: '0', fee: 'x', filledOn: 'x' }), ['vr', 'ib']],
  ['invalid-price', at({ price: '0', fee: 'x', filledOn: 'x' }), ['vr', 'ib']],
  ['invalid-fee', at({ fee: 'x', filledOn: 'x' }), ['vr', 'ib']],
]

describe('the three fill parsers', () => {
  for (const [name, parse] of Object.entries(parsers)) {
    for (const [want, body, also] of ROWS) {
      if (name !== 'pending' && !also?.includes(name as 'vr' | 'ib')) continue
      test(`${name}: ${JSON.stringify(body)} -> ${want}`, () => expect(codeOf(parse, body)).toBe(want))
    }
  }

  test('pending edit: a missing, null or empty fee is null', () => {
    for (const body of [NO_FEE, { ...NO_FEE, fee: null }, { ...NO_FEE, fee: '' }]) expect(parsePendingEdit(body).fee).toBeNull()
    expect(parsePendingEdit(at({ orderKind: 'bogus', orderPrice: '-1' }))).toEqual(GOOD)
    expect(codeOf(parsers.pending, at({ fee: '', filledOn: 'x' }))).toBe('invalid-date')
  })

  test("VR: a missing or null fee is the run's automatic fee, an empty one invalid-fee; the order price", () => {
    for (const body of [NO_FEE, { ...NO_FEE, fee: null }]) expect(parseVrFillBody(body, 700).fee).toBe(9)
    expect(parseVrFillBody(BASE, 700)).toEqual(GOOD)
    expect('orderPrice' in parseVrFillBody(BASE, 700)).toBe(false)
    expect(parseVrFillBody(at({ orderPrice: null }), 700).orderPrice).toBeNull()
    expect([{ ...NO_FEE, fee: '' }, at({ fee: '', filledOn: 'x' }), { ...NO_FEE, shares: 2_000_000_000, price: '1000' },
      { ...NO_FEE, price: '900719925474.0992' }, at({ orderPrice: '-1' }), at({ filledOn: 'x', orderPrice: '-1' })].map((b) => codeOf(parsers.vr, b)))
      .toEqual(['invalid-fee', 'invalid-fee', 'invalid-fee', 'invalid-price', 'invalid-order-price', 'invalid-date'])
  })

  test('IB: a date before 1970-01-01 is invalid-date, still before the order kind (call L-k)', () => {
    expect(codeOf(parsers.ib, at({ filledOn: '1969-12-31', orderKind: 'bogus' }))).toBe('invalid-date')
  })

  test('IB: a missing or null fee is null, an empty one invalid-fee; the kind, the future date and the box', () => {
    for (const body of [NO_FEE, { ...NO_FEE, fee: null }]) expect(parseIbFill(body, TODAY).fee).toBeNull()
    expect(parseIbFill(BASE, TODAY)).toEqual({ ...GOOD, orderKind: null, afterClose: undefined })
    expect(parseIbFill(at({ orderKind: 'main', afterClose: true }), TODAY)).toMatchObject({ orderKind: 'main', afterClose: true })
    expect([{ ...NO_FEE, fee: '' }, at({ fee: '', filledOn: 'x' }), at({ orderKind: 'bogus' }), at({ filledOn: '2027-01-01' }), at({ afterClose: 'yes' }),
      at({ filledOn: 'x', orderKind: 'bogus' }), at({ filledOn: '2027-01-01', orderKind: 'bogus' }), at({ filledOn: '2027-01-01', afterClose: 'yes' })].map((b) => codeOf(parsers.ib, b)))
      .toEqual(['invalid-fee', 'invalid-fee', 'invalid-order-kind', 'fill-date-in-future', 'invalid-body', 'invalid-date', 'invalid-order-kind', 'fill-date-in-future'])
  })
})
