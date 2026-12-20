import { describe, expect, test } from 'bun:test'
import { t } from '../src/i18n'
import { CLOSES_CATALOG } from '../src/i18n-closes'
import { catalogEntry } from './catalog-entry'

const placeholders = (text: string): string[] => [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!))].sort()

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

  test('the Korean texts are the spec\'s, filled in', () => {
    expect(t('closes-missing-evening', 'ko', { date: '2027-05-05', tickers: 'CLHT' })).toBe(
      '⚠️ 뉴욕 시간 19:00 시도 후에도 2027-05-05 종가를 저장하지 못했습니다: CLHT. 다음 거래일 아침 작업에서 다시 시도합니다.',
    )
    expect(t('closes-missing-morning', 'ko', { list: 'CLHT 2027-05-05' })).toBe(
      '⚠️ 뉴욕 시간 07:30 확인 후에도 종가가 없습니다: CLHT 2027-05-05. 다음 작업에서 다시 시도합니다.',
    )
    expect(t('closes-gave-up', 'ko', { ticker: 'CLHT', date: '2027-05-04' })).toBe(
      '⚠️ CLHT: 2027-05-04 이후 종가가 없습니다. 종가가 들어올 때까지 더 알리지 않으며, 조회는 계속합니다.',
    )
    expect(t('closes-gave-up-new', 'ko', { ticker: 'CLHT', date: '2026-11-14' })).toBe(
      '⚠️ CLHT: 런을 만든 2026-11-14 이후 저장된 종가가 없습니다. 종가가 들어올 때까지 더 알리지 않으며, 조회는 계속합니다.',
    )
  })

  test('the four keys exist in en and ko with the same placeholders', () => {
    expect(Object.keys(CLOSES_CATALOG).sort()).toEqual(['closes-gave-up', 'closes-gave-up-new', 'closes-missing-evening', 'closes-missing-morning'])
    for (const [key, entry] of Object.entries(CLOSES_CATALOG)) {
      expect(catalogEntry(key)).toBe(entry)
      expect(placeholders(entry.ko)).toEqual(placeholders(entry.en))
    }
    expect(placeholders(CLOSES_CATALOG['closes-missing-evening']!.en)).toEqual(['date', 'tickers'])
    expect(placeholders(CLOSES_CATALOG['closes-missing-morning']!.en)).toEqual(['list'])
    expect(placeholders(CLOSES_CATALOG['closes-gave-up']!.en)).toEqual(['date', 'ticker'])
    expect(placeholders(CLOSES_CATALOG['closes-gave-up-new']!.en)).toEqual(['date', 'ticker'])
  })
})
