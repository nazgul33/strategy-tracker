import { describe, expect, test } from 'bun:test'
import { t } from '../src/i18n'


describe('the closes line texts', () => {
  test('the English texts are the spec\'s, filled in', () => {
    expect(t('closes-missing-evening', 'en', { date: '2027-05-05', tickers: 'CLHT, CLPA' })).toBe(
      '⚠️ Closes of 2027-05-05 not stored after the 19:00 New York try: CLHT, CLPA. The next trading morning\'s jobs try again.',
    )
    expect(t('closes-missing-morning', 'en', { list: 'CLPA 2027-05-11; CLGA 2027-05-05, 2027-05-06' })).toBe(
      '⚠️ Closes still missing after the 07:30 New York check: CLPA 2027-05-11; CLGA 2027-05-05, 2027-05-06. The next jobs try again.',
    )
    expect(t('closes-gave-up', 'en', { ticker: 'CLHT', date: '2027-05-04' })).toBe(
      '⚠️ CLHT: no close since 2027-05-04; no more alerts until one arrives. The app keeps asking.',
    )
    expect(t('closes-gave-up-new', 'en', { ticker: 'CLHT', date: '2026-11-14' })).toBe(
      '⚠️ CLHT: no close stored since its run was created on 2026-11-14; no more alerts until one arrives. The app keeps asking.',
    )
  })
})
