import { describe, test, expect } from 'bun:test'
import { renderIbOrders, type IbOrdersView } from '../src/ib'

const VIEW: IbOrdersView = {
  runId: 200001, name: 'Soxl', ticker: 'SOXL', date: '2026-12-08', provisional: false, cycleSeq: 2,
  kind: 'second-half', reverseDay: 0, reverseEnteredOn: null, reverseReason: null,
  t: '11.000', splits: 20, starPpm: -18_000, starPrice: 331_000n,
  ref: { price: 311_000n, source: 'premarket' }, lastClose: 310_200n,
  shares: 98, avg: 337_000n, cashCents: 513_120,
  orders: [{ side: 'sell', type: 'limit', kind: 'take-profit', price: 119_300n, shares: 24, remarks: [] }],
  warnings: [], assumedSplits: [], assumedDays: [],
}
const ASSUMED = { why: 'assumed' as const, shares: 74, price: 115_000n, at: '2026-12-08T15:00:00.000Z', session: 'regular' as const }
const lines = (v: IbOrdersView, lang: 'en' | 'ko' = 'en') => renderIbOrders(v, lang).join('\n').split('\n')

describe('an orders message whose take-profit of the day is already assumed or booked', () => {
  test('assumed: one line right after the head, in English', () => {
    const out = lines({ ...VIEW, early: ASSUMED })
    expect(out[0]).toContain('Soxl  SOXL')
    expect(out[1]).toBe(
      "Today's take-profit (74 @ $11.50) is already assumed filled: the price was reached in the half hour from 10:00 New York (regular session). Place the take-profit below only if that order did not fill.",
    )
    expect(out[2]).toBe('Mode: second half')
  })

  test('assumed: Korean says the same with the same figures', () => {
    const out = lines({ ...VIEW, early: ASSUMED }, 'ko')
    expect(out[1]).toContain('74')
    expect(out[1]).toContain('$11.50')
    expect(out[1]).toContain('10:00')
    expect(out[1]).toContain('정규장')
    expect(out[1]).not.toContain('{')
  })

  test('booked with its shares: the part line, the all line, and the plain line without a take-profit order', () => {
    expect(lines({ ...VIEW, early: { why: 'booked', shares: 10 } })[1]).toBe(
      "Today's take-profit already has booked take-profit fills for 10 shares. Place the take-profit below only for the 14 shares that order did not sell.",
    )
    const ALL = "Today's take-profit already has booked take-profit fills for 24 shares, all the shares that order was for. Do not place the take-profit below."
    expect(lines({ ...VIEW, early: { why: 'booked', shares: 24 } })[1]).toBe(ALL)
    expect(lines({ ...VIEW, early: { why: 'booked', shares: 30 } })[1]).toBe(ALL.replace('for 24 shares', 'for 30 shares'))
    expect(lines({ ...VIEW, orders: [], early: { why: 'booked', shares: 10 } })[1]).toBe("Today's take-profit already has a booked fill. Place the take-profit below only for shares that order did not sell.")
    const ko = lines({ ...VIEW, early: { why: 'booked', shares: 10 } }, 'ko')[1]!
    expect(ko).toContain('10주')
    expect(ko).toContain('14주')
    expect(ko).not.toContain('{')
  })

  test('booked: one line, in both languages', () => {
    expect(lines({ ...VIEW, early: { why: 'booked' } })[1]).toBe("Today's take-profit already has a booked fill. Place the take-profit below only for shares that order did not sell.")
    const ko = lines({ ...VIEW, early: { why: 'booked' } }, 'ko')[1]!
    expect(ko).not.toContain('{')
    expect(ko).not.toBe(lines({ ...VIEW, early: ASSUMED }, 'ko')[1]!)
  })

  test('the line stands after the replace line and before the assumed-split lines', () => {
    const split = { effectiveOn: '2026-12-08', ratioNum: 2, ratioDen: 1, source: 'provider' as const, sharesBefore: 49, avgBefore: 674_000n, shares: 98, avg: 337_000n }
    const out = lines({ ...VIEW, replacesSent: true, early: ASSUMED, assumedSplits: [split] })
    expect(out[1]).toBe('These replace the orders sent earlier today.')
    expect(out[2]).toContain("Today's take-profit (74 @ $11.50)")
    expect(out[3]).toContain('The provider reports a 2-for-1 split')
  })

  test('with no early entry there is no such line', () => {
    expect(lines(VIEW).join('\n')).not.toContain("Today's take-profit")
    expect(lines({ ...VIEW, early: undefined }).join('\n')).not.toContain("Today's take-profit")
    expect(lines(VIEW, 'ko')).toEqual(lines({ ...VIEW, early: undefined }, 'ko'))
  })
})
