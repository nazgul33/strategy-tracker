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
// The pending editor runs every row. VR and IB call the same functions of domain/fill-fields.ts, so each runs only the rows marked shared,
// which show the wiring and the order of the checks.
type Row = [want: string, body: unknown, shared?: 'shared']
const ROWS: Row[] = [
  ['invalid-side', at({ side: 'hold' }), 'shared'], ['invalid-side', at({ side: undefined })], ['invalid-side', null],
  ['invalid-shares', at({ shares: 0 })], ['invalid-shares', at({ shares: 1.5 })], ['invalid-shares', at({ shares: '3' })],
  ['invalid-shares', at({ shares: 2 ** 31 })], ['ok', at({ shares: 2 ** 31 - 1 })],
  ['invalid-price', at({ price: '0' })], ['invalid-price', at({ price: 12 })], ['invalid-price', at({ price: 'abc' })],
  ['invalid-price', at({ price: '1.23456' })], ['invalid-price', at({ price: undefined })],
  ['ok', at({ price: '0.0001' })], ['ok', at({ price: '900719925474.0991' })], ['invalid-price', at({ price: '900719925474.0992' })],
  ['invalid-fee', at({ fee: '-0.01' })], ['invalid-fee', at({ fee: 'x' })], ['invalid-fee', at({ fee: 3 })],
  ['invalid-fee', at({ fee: '21474836.48' })], ['ok', at({ fee: '21474836.47' })],
  ['invalid-date', at({ filledOn: '2026-02-30' }), 'shared'], ['invalid-date', at({ filledOn: 20261111 })],
  ['invalid-date', at({ filledOn: undefined })], ['ok', at({ filledOn: '1970-01-01' })], ['invalid-date', at({ filledOn: '1969-12-31' })],
  ['invalid-shares', at({ shares: 0, price: '0', fee: 'x', filledOn: 'x' }), 'shared'],
  ['invalid-price', at({ price: '0', fee: 'x', filledOn: 'x' }), 'shared'],
  ['invalid-fee', at({ fee: 'x', filledOn: 'x' }), 'shared'],
]

describe('the three fill parsers', () => {
  test.each(Object.entries(parsers))('%s: every body gets its code', (name, parse) => {
    const rows = ROWS.filter(([, , shared]) => name === 'pending' || shared)
    expect(rows.map(([, body]) => [JSON.stringify(body), codeOf(parse, body)])).toEqual(rows.map(([want, body]) => [JSON.stringify(body), want]))
  })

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
