import { describe, test, expect } from 'bun:test'
import { renderIbOrdersBlock } from '../src/ib'
import { t } from '../src/i18n'

const v = {
  runId: 200001, ticker: 'SOXL', date: '2026-12-08',
  orders: [{ side: 'sell' as const, type: 'limit' as const, kind: 'take-profit' as const, price: 119_300n, shares: 24, remarks: [] }],
}
const ASSUMED = { why: 'assumed' as const, shares: 74, price: 115_000n, at: '2026-12-08T15:00:00.000Z', session: 'regular' as const }

describe('renderIbOrdersBlock with the take-profit of the day', () => {
  test('ends with the early line when given, in both languages', () => {
    const en = renderIbOrdersBlock({ ...v, early: ASSUMED }, 'en').split('\n')
    expect(en.slice(0, 3)).toEqual(['IB run #200001 SOXL', 'Orders for 2026-12-08:', 'Sell 24 sh @ $11.93 (limit, take-profit)'])
    expect(en.at(-1)).toBe(
      "Today's take-profit (74 @ $11.50) is already assumed filled: the price was reached in the half hour from 10:00 New York (regular session). Place the take-profit below only if that order did not fill.",
    )
    expect(en).toHaveLength(4)
    const ko = renderIbOrdersBlock({ ...v, early: ASSUMED }, 'ko').split('\n')
    expect(ko.at(-1)).toContain('74주 @ $11.50')
    expect(ko.at(-1)).toContain('10:00')
    expect(ko.at(-1)).not.toContain('{')
    expect(renderIbOrdersBlock({ ...v, early: { why: 'booked' } }, 'en').split('\n').at(-1)).toBe(t('ib-orders-early-booked', 'en'))
    expect(renderIbOrdersBlock({ ...v, early: { why: 'booked' } }, 'ko').split('\n').at(-1)).toBe(t('ib-orders-early-booked', 'ko'))
  })

  test('booked with its shares ends the block with the part line', () => {
    expect(renderIbOrdersBlock({ ...v, early: { why: 'booked', shares: 3 } }, 'en').split('\n').at(-1)).toBe(t('ib-orders-early-booked-part', 'en', { shares: 3, left: 21 }))
  })

  test('a misfit entry ends the block with the misfit line: English whole, Korean without a placeholder', () => {
    const misfit = { why: 'misfit' as const, shares: 10, price: 521_000n, at: '2026-12-08T15:00:00.000Z', session: 'regular' as const }
    expect(renderIbOrdersBlock({ ...v, early: misfit }, 'en').split('\n').at(-1)).toBe(
      "Today's take-profit price ($52.10) was reached in the half hour from 10:00 New York (regular session), but the run's fills do not hold with that sale, so it is not counted. If it filled, book it on the run's page; place the take-profit below only if that order did not fill.",
    )
    const ko = renderIbOrdersBlock({ ...v, early: misfit }, 'ko').split('\n').at(-1)!
    expect(ko).not.toContain('{')
    expect(ko).toContain('$52.10')
    expect(ko).toContain('10:00')
  })

  test('without it the block is as before', () => {
    expect(renderIbOrdersBlock({ ...v, early: undefined }, 'en')).toBe(renderIbOrdersBlock(v, 'en'))
    expect(renderIbOrdersBlock(v, 'en').split('\n')).toHaveLength(3)
  })
})
