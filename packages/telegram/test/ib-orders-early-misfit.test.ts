import { describe, expect, test } from 'bun:test'
import { renderIbOrders, type IbOrdersEarly, type IbOrdersView } from '../src/ib'

const VIEW: IbOrdersView = {
  runId: 200001, name: 'Soxl', ticker: 'SOXL', date: '2026-12-03', provisional: false, cycleSeq: 2,
  kind: 'second-half', reverseDay: 0, reverseEnteredOn: null, reverseReason: null,
  t: '11.000', splits: 20, starPpm: -18_000, starPrice: 331_000n,
  ref: { price: 311_000n, source: 'premarket' }, lastClose: 310_200n,
  shares: 98, avg: 337_000n, cashCents: 513_120,
  orders: [{ side: 'sell', type: 'limit', kind: 'take-profit', price: 119_300n, shares: 24, remarks: [] }],
  warnings: [], assumedSplits: [], assumedDays: [],
}
const MISFIT: IbOrdersEarly = { why: 'misfit', shares: 10, price: 521_000n, at: '2026-12-03T15:00:00.000Z', session: 'regular' }
const EN =
  "Today's take-profit price ($52.10) was reached in the half hour from 10:00 New York (regular session), but the run's fills do not hold with that sale, so it is not counted. If it filled, book it on the run's page; place the take-profit below only if that order did not fill."

describe('an orders message whose take-profit price was reached but does not fit the books (misfit)', () => {
  test('one line right after the head, in English', () => {
    const out = renderIbOrders({ ...VIEW, early: MISFIT }, 'en').join('\n').split('\n')
    expect(out[1]).toBe(EN)
    expect(out[2]).toBe('Mode: second half')
  })

  test('the Korean line has no placeholder left and names the price, the time and the session', () => {
    const ko = renderIbOrders({ ...VIEW, early: MISFIT }, 'ko').join('\n').split('\n')[1]!
    expect(ko).not.toContain('{')
    expect(ko).toContain('$52.10')
    expect(ko).toContain('10:00')
    expect(ko).toContain('정규장')
  })

})
