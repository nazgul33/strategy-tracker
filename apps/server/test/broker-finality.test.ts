import { test, expect } from 'bun:test'
import { expiresAt, finalityOf, reservationFinality } from '../src/domain/broker/finality'

type O = Parameters<typeof finalityOf>[0]
const o = (over: Partial<O> = {}): O => ({ status: 'open', shares: 10, filledShares: 0, type: 'limit', tradeDate: '2026-12-18', ...over })
const at = (iso: string) => Date.parse(iso)

test('a fully filled order is final filled; 0 of 0 is not final', () => {
  expect(finalityOf(o({ filledShares: 10 }), at('2026-12-18T15:00:00Z'))).toEqual({ final: true, status: 'filled' })
  expect(finalityOf(o({ status: 'filled', filledShares: 10 }), at('2026-12-18T15:00:00Z'))).toEqual({ final: true, status: 'filled' })
  expect(finalityOf(o({ shares: 0, filledShares: 0 }), at('2026-12-18T15:00:00Z'))).toEqual({ final: false })
})

test('Meritz cancelled or refused is final', () => {
  expect(finalityOf(o({ status: 'cancelled', filledShares: 4 }), at('2026-12-18T15:00:00Z'))).toEqual({ final: true, status: 'cancelled' })
  expect(finalityOf(o({ status: 'refused' }), at('2026-12-18T15:00:00Z'))).toEqual({ final: true, status: 'refused' })
})

test('a LOC expires at the close plus 20 minutes', () => {
  expect(finalityOf(o({ type: 'loc' }), at('2026-12-18T21:19:59Z'))).toEqual({ final: false })
  expect(finalityOf(o({ type: 'loc' }), at('2026-12-18T21:20:00Z'))).toEqual({ final: true, status: 'expired' })
  for (const type of ['moc', 'loo', 'moo'] as const) expect(finalityOf(o({ type }), at('2026-12-18T21:20:00Z'))).toEqual({ final: true, status: 'expired' })
})

test('a limit order expires at 20:00 New York', () => {
  expect(finalityOf(o({ type: 'limit' }), at('2026-12-18T21:20:00Z'))).toEqual({ final: false })
  expect(finalityOf(o({ type: 'market' }), at('2026-12-18T21:20:00Z'))).toEqual({ final: false })
  expect(finalityOf(o({ type: 'limit' }), at('2026-12-19T00:59:59Z'))).toEqual({ final: false })
  expect(finalityOf(o({ type: 'limit' }), at('2026-12-19T01:00:00Z'))).toEqual({ final: true, status: 'expired' })
  expect(finalityOf(o({ type: 'other' }), at('2026-12-19T01:00:00Z'))).toEqual({ final: true, status: 'expired' })
})

test('on the early close day a LOC expires at 13:20 New York', () => {
  const eve = o({ type: 'loc', tradeDate: '2026-12-24' })
  expect(finalityOf(eve, at('2026-12-24T18:19:59Z'))).toEqual({ final: false })
  expect(finalityOf(eve, at('2026-12-24T18:20:00Z'))).toEqual({ final: true, status: 'expired' })
  expect(expiresAt('loc', '2026-12-24')).toBe('13:20')
  expect(expiresAt('loc', '2026-12-18')).toBe('16:20')
  expect(expiresAt('limit', '2026-12-18')).toBe('20:00')
})

test("an order dated before today's New York day is expired", () => {
  expect(finalityOf(o({ type: 'limit', filledShares: 4, status: 'partly', tradeDate: '2026-12-17' }), at('2026-12-18T14:00:00Z'))).toEqual({ final: true, status: 'expired' })
  expect(finalityOf(o({ type: 'limit', tradeDate: '2026-12-17' }), at('2026-12-18T05:00:00Z'))).toEqual({ final: true, status: 'expired' })
})

test('a reservation ends when cancelled, filled or past its last day', () => {
  const r = { status: 'open' as const, shares: 10, filledShares: 0, endsOn: '2026-12-31' }
  expect(reservationFinality(r, '2026-12-18')).toEqual({ final: false })
  expect(reservationFinality({ ...r, status: 'cancelled' }, '2026-12-18')).toEqual({ final: true, status: 'cancelled' })
  expect(reservationFinality({ ...r, filledShares: 10 }, '2026-12-18')).toEqual({ final: true, status: 'filled' })
  expect(reservationFinality(r, '2026-12-31')).toEqual({ final: false })
  expect(reservationFinality(r, '2027-01-04')).toEqual({ final: true, status: 'expired' })
  expect(reservationFinality({ ...r, endsOn: null }, '2027-01-04')).toEqual({ final: false })
})
