import { describe, expect, test } from 'bun:test'
import { t, type MsgKey } from '../src/i18n'
import { SPLIT_CALENDAR_CATALOG } from '../src/i18n-split-calendar'
import { catalogEntry, catalogKeys } from './catalog-entry'

const placeholders = (text: string): string[] => [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!))].sort()

describe('the split calendar notice texts', () => {
  test('the English texts are the ones the design words', () => {
    expect(t('calendar-split', 'en', { ticker: 'SOXL', numerator: 1, denominator: 15, date: '2026-12-20', runs: 'No active or paused run trades it.' })).toBe(
      'Split calendar: SOXL 1-for-15 on 2026-12-20. No active or paused run trades it.',
    )
    expect(t('calendar-split-unread', 'en', { ticker: 'AAA', date: '2026-12-20', text: 'odd', runs: 'Runs on this ticker: #1 A.' })).toBe(
      'Split calendar: AAA lists a split on 2026-12-20 whose ratio could not be read ("odd"). Runs on this ticker: #1 A.',
    )
    expect(t('calendar-split-gone', 'en', { ticker: 'AAA', date: '2026-12-20' })).toBe(
      'Split calendar: the split of AAA listed for 2026-12-20 is no longer on the list.',
    )
    expect(t('calendar-gone-sent', 'en', { list: '#3 Ib' })).toBe('The orders of #3 Ib that had not gone out yet today were sent.')
    expect(t('calendar-runs', 'en', { list: '#1 A, #2 B' })).toBe('Runs on this ticker: #1 A, #2 B.')
  })

  test('the three decision texts end by saying where to decide, in both languages', () => {
    const params = { ticker: 'SOXL', ratio: '1-for-15', calendarRatio: '1-for-15', recordedRatio: '1-for-16', date: '2026-12-20' }
    expect(t('decision-prices-changed', 'en', params)).toBe(
      'Price candles for SOXL are not being stored: the provider\'s prices changed and neither a reported split nor the split calendar explains it. Decide on the Settings page ("Needs your decision").',
    )
    expect(t('decision-not-seen', 'en', params)).toBe(
      'The split calendar listed SOXL 1-for-15 for 2026-12-20; the price provider shows neither a report nor a price change. Decide on the Settings page ("Needs your decision").',
    )
    expect(t('decision-ratios-differ', 'en', params)).toBe(
      'SOXL: the split calendar lists 1-for-15 for 2026-12-20; the price provider reported 1-for-16, which is what is recorded. Decide on the Settings page ("Needs your decision").',
    )
    expect(t('decision-not-seen-restarted', 'en', { ...params, restarted: '2026-12-04' })).toBe(
      'The split calendar listed SOXL 1-for-15 for 2026-12-20; the price provider has not reported it, and this ticker\'s candles were started again on 2026-12-04 after its prices changed. Decide on the Settings page ("Needs your decision").',
    )
    expect(t('decision-not-seen-restarted', 'ko', { ...params, restarted: '2026-12-04' })).toBe(
      '분할 일정에 SOXL의 분할(1-for-15)이 2026-12-20로 올라 있었지만, 가격 제공처는 이를 보고하지 않았고, 이 종목의 캔들은 가격이 바뀐 뒤 2026-12-04에 다시 시작되었습니다. 설정 페이지의 "결정이 필요한 항목"에서 결정하세요.',
    )
    const decisionKeys: MsgKey[] = ['decision-prices-changed', 'decision-not-seen', 'decision-ratios-differ']
    for (const key of decisionKeys) {
      const ko = t(key, 'ko', params)
      expect(ko).toContain('SOXL')
      expect(ko.endsWith('설정 페이지의 "결정이 필요한 항목"에서 결정하세요.')).toBe(true)
      expect(ko).not.toContain('{')
    }
    expect(t('decision-ratios-differ', 'ko', params)).toContain('보고')
  })

  test('the ratio words and the "not on the split calendar" line', () => {
    expect(t('ratio-split', 'en', { num: 2, den: 1 })).toBe('2-for-1')
    expect(t('ratio-split', 'ko', { num: 2, den: 1 })).toBe('2대 1')
    expect(t('ratio-unread', 'en', { text: '5 : x' })).toBe('a split ("5 : x")')
    expect(t('ratio-unread', 'ko', { text: '5 : x' })).toContain('"5 : x"')
    expect(t('split-recorded-not-on-calendar', 'en')).toBe('This split is not on the split calendar.')
    expect(t('split-recorded-not-on-calendar', 'ko')).toMatch(/[가-힣]/)
  })

  test('the refusal question and its end, in both languages', () => {
    const params = { missing: 6, listed: 10, examples: 'T4 2026-12-20 and 1 more', date: '2026-12-16' }
    expect(t('calendar-refusal-question', 'en', params)).toBe(
      '⚠️ Split calendar: the newest list lacks 6 of the 10 upcoming splits it listed before, for example T4 2026-12-20 and 1 more. A list that drops most of its splits at once is usually broken, so the app refuses it and stores nothing from it; the stored splits stay as they were, and Infinite Buying runs still wait on them. Accept the new list (it is read again now and used as it is: the missing splits count as not listed, and turn gone if still missing at the next read), or keep refusing (until the missing splits are listed again).',
    )
    expect(t('calendar-refusal-question', 'ko', params)).toContain('(빠진 수: 6, 이전 목록: 10)')
    expect(t('calendar-refusal-more', 'en', { n: 7 })).toBe('and 7 more')
    expect(t('calendar-refusal-more', 'ko', { n: 7 })).toBe('외 7')
    expect(t('calendar-refusal-accept', 'en')).toBe('Accept the new list')
    expect(t('calendar-refusal-keep', 'ko')).toBe('계속 거부')
    expect(t('calendar-refusal-ended', 'en', params)).toBe(
      'Split calendar: the splits that went missing on 2026-12-16 are listed again; the list is read as usual and no answer is needed any more.',
    )
    expect(t('calendar-refusal-applied', 'en')).toBe('Split calendar: the new list you accepted is applied.')
  })

  test('the Korean texts fill every placeholder', () => {
    const params = { ticker: 'SOXL', numerator: 1, denominator: 15, date: '2026-12-20', text: 'odd', runs: 'RUNS', list: 'LIST' }
    for (const key of catalogKeys(SPLIT_CALENDAR_CATALOG)) {
      const ko = t(key, 'ko', params)
      expect(ko).not.toContain('{')
      expect(ko).toMatch(/[가-힣]/)
    }
    expect(t('calendar-split', 'ko', params)).toContain('SOXL')
    expect(t('calendar-split-unread', 'ko', params)).toContain('"odd"')
  })

  test('both languages have every key with the same placeholders, and the catalog joins the shared one', () => {
    expect(Object.keys(SPLIT_CALENDAR_CATALOG).sort()).toEqual([
      'calendar-gone-sent',
      'calendar-refusal-accept', 'calendar-refusal-accepted', 'calendar-refusal-accepted-later', 'calendar-refusal-applied', 'calendar-refusal-ended',
      'calendar-refusal-failed', 'calendar-refusal-keep', 'calendar-refusal-kept', 'calendar-refusal-more', 'calendar-refusal-question', 'calendar-refusal-stale',
      'calendar-refusal-stale-newer', 'calendar-refusal-stale-none',
      'calendar-runs', 'calendar-split', 'calendar-split-gone', 'calendar-split-unread',
      'decision-not-seen', 'decision-not-seen-restarted', 'decision-prices-changed', 'decision-ratios-differ', 'ratio-split', 'ratio-unread', 'split-recorded-not-on-calendar',
    ])
    for (const [key, entry] of Object.entries(SPLIT_CALENDAR_CATALOG)) {
      expect(catalogEntry(key)).toBe(entry)
      expect(placeholders(entry.ko)).toEqual(placeholders(entry.en))
    }
  })
})
