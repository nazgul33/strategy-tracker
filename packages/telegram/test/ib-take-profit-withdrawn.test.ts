import { describe, expect, test } from 'bun:test'
import { renderIbTakeProfitWithdrawn } from '../src/ib-take-profit'

const view = { name: 'Run A', ticker: 'IBTQ', price: 521_000n, date: '2026-12-03', today: true }

describe('the withdrawn take-profit line', () => {
  test('today: the price no longer shows reached, nothing is assumed sold today', () => {
    expect(renderIbTakeProfitWithdrawn(view, 'en')).toBe(
      'Run A (IBTQ): corrected price data no longer shows today\'s take-profit price $52.10 reached. The earlier line about it no longer holds: nothing is assumed sold today. If the order filled, book it on the run\'s page.',
    )
  })

  test('a past day names its date, and nothing is assumed sold that day', () => {
    expect(renderIbTakeProfitWithdrawn({ ...view, today: false }, 'en')).toBe(
      'Run A (IBTQ): corrected price data no longer shows the take-profit price $52.10 of 2026-12-03 reached. The earlier line about it no longer holds: nothing is assumed sold that day. If the order filled, book it on the run\'s page.',
    )
  })

  test('the Korean texts fill every placeholder', () => {
    for (const today of [true, false]) {
      const ko = renderIbTakeProfitWithdrawn({ ...view, today }, 'ko')
      expect(ko).not.toContain('{')
      expect(ko).toContain('Run A (IBTQ)')
      expect(ko).toContain('$52.10')
      expect(ko).toMatch(/[가-힣]/)
      expect(ko.includes('2026-12-03')).toBe(!today)
    }
  })
})
