import { describe, test, expect } from 'bun:test'
import { renderIbOrders, type IbOrdersView } from '../src/ib'

const VIEW: IbOrdersView = {
  runId: 200001, name: 'Soxl', ticker: 'SOXL', date: '2026-12-08', provisional: false, cycleSeq: 2,
  kind: 'second-half', reverseDay: 0, reverseEnteredOn: null, reverseReason: null,
  t: '11.000', splits: 20, starPpm: -18_000, starPrice: 331_000n,
  ref: { price: 311_000n, source: 'premarket' }, lastClose: 310_200n,
  shares: 112, avg: 337_000n, cashCents: 513_120,
  orders: [{ side: 'buy', type: 'loc', kind: 'main', price: 331_000n, shares: 3, remarks: [] }],
  warnings: [], assumedSplits: [], assumedDays: [],
}
const lines = (v: IbOrdersView, lang: 'en' | 'ko' = 'en') => renderIbOrders(v, lang).join('\n').split('\n')

describe('orders that replace the ones sent earlier today', () => {
  test('the line comes right after the head line', () => {
    const out = lines({ ...VIEW, replacesSent: true })
    expect(out[0]).toContain('Soxl  SOXL')
    expect(out[1]).toBe('These replace the orders sent earlier today.')
    expect(out[2]).toBe('Mode: second half')
    expect(lines({ ...VIEW, replacesSent: true }, 'ko')[1]).toBe('이 주문은 오늘 앞서 보낸 주문을 대체합니다.')
  })

  test('it stands before the assumed-split lines and the assumed days', () => {
    const split = { effectiveOn: '2026-12-08', ratioNum: 2, ratioDen: 1, source: 'provider' as const, sharesBefore: 56, avgBefore: 674_000n, shares: 112, avg: 337_000n }
    const day = {
      date: '2026-12-07', close: 310_200n, high: null, flag: 'no-close' as const, rows: [],
    }
    const out = lines({ ...VIEW, replacesSent: true, assumedSplits: [split], assumedDays: [day] })
    expect(out[1]).toBe('These replace the orders sent earlier today.')
    expect(out[2]).toContain('The provider reports a 2-for-1 split')
  })

  test('the reason line comes right after the replace line when replacesProvisional is set', () => {
    const out = lines({ ...VIEW, replacesSent: true, replacesProvisional: true })
    expect(out[1]).toBe('These replace the orders sent earlier today.')
    expect(out[2]).toBe('The earlier orders used the last close because no pre-market price was available; these use the pre-market price.')
    expect(out[3]).toBe('Mode: second half')
    expect(lines({ ...VIEW, replacesSent: true, replacesProvisional: true }, 'ko')[2]).toBe('앞서 보낸 주문은 프리마켓 가격이 없어 직전 종가로 계산했고, 이 주문은 프리마켓 가격으로 계산했습니다.')
  })

  test('without replacesProvisional there is no reason line', () => {
    expect(lines({ ...VIEW, replacesSent: true })[2]).toBe('Mode: second half')
    expect(lines({ ...VIEW, replacesSent: true, replacesProvisional: false }).join('\n')).not.toContain('pre-market price was available')
    expect(lines({ ...VIEW, replacesProvisional: true }).join('\n')).not.toContain('pre-market price was available')
  })

  test('without the flag, or with it false, there is no such line', () => {
    expect(lines(VIEW).join('\n')).not.toContain('replace')
    expect(lines({ ...VIEW, replacesSent: false }).join('\n')).not.toContain('replace')
    expect(lines({ ...VIEW, replacesSent: false }, 'ko').join('\n')).not.toContain('대체')
  })
})
