import { describe, expect, test } from 'bun:test'
import type { IbDayKind, IbOrderKind, IbRemark, IbWarning } from '@st/strategies/infinite-buying'
import { t } from '../src/i18n'
import { word } from '../src/ib-words'
import { catalogEntry } from './catalog-entry'

// Record<Union, true>: a value the engine adds fails `bun run typecheck` here until it is listed, and this test until it is worded.
const KINDS: Record<IbOrderKind, true> = { main: true, average: true, ladder: true, quarter: true, 'take-profit': true, 'reverse-sell': true, 'reverse-buy': true }
const REMARKS: Record<IbRemark, true> = { 'above-range': true, 'below-range': true, 'forced-minimum': true, 'big-number': true }
const WARNINGS: Record<IbWarning, true> = { 'forced-minimum': true, 'no-cash': true, 'missing-close': true, 'short-closes': true, 'gap-closes': true }
const DAYS: Record<IbDayKind, true> = { 'first-buy': true, 'first-half': true, 'second-half': true, reverse: true, held: true, 'cycle-ended': true }

describe('the words of the engine', () => {
  test('every order kind, remark, warning and day kind has an en and a ko word', () => {
    const lists: [string, object][] = [['ib-kind', KINDS], ['ib-remark', REMARKS], ['ib-warn', WARNINGS], ['ib-day', DAYS]]
    for (const [prefix, values] of lists) {
      for (const value of Object.keys(values)) {
        expect(catalogEntry(`${prefix}-${value}`)?.en, `${prefix}-${value}`).toBeTruthy()
        expect(catalogEntry(`${prefix}-${value}`)?.ko, `${prefix}-${value}`).toBeTruthy()
      }
    }
  })
})

describe('word', () => {
  test('a value with a catalog word reads as that word, any other value as itself', () => {
    expect(word('ib-kind', 'main', 'en')).toBe('main row')
    expect(word('ib-kind', 'main', 'ko')).toBe(t('ib-kind-main', 'ko'))
    expect(word('ib-kind', 'mystery', 'en')).toBe('mystery')
    expect(word('ib-day', 'mystery', 'ko')).toBe('mystery')
    expect(word('ib-kind', '', 'en')).toBe('')
  })
})
