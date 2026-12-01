import { describe, expect, test } from 'bun:test'
import { CATALOG, t } from '../src/i18n'
import { SPLIT_CALENDAR_CATALOG } from '../src/i18n-split-calendar'

const placeholders = (text: string): string[] => [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!))].sort()

describe('the split calendar notice texts', () => {
  test('the English texts are the ones the design words', () => {
    expect(t('calendar-split', 'en', { ticker: 'SOXL', numerator: 1, denominator: 15, date: '2026-12-20', runs: 'No run is on this ticker.' })).toBe(
      'Split calendar: SOXL 1-for-15 on 2026-12-20. No run is on this ticker.',
    )
    expect(t('calendar-split-unread', 'en', { ticker: 'AAA', date: '2026-12-20', text: 'odd', runs: 'Runs on this ticker: #1 A.' })).toBe(
      'Split calendar: AAA lists a split on 2026-12-20 whose ratio could not be read ("odd"). Runs on this ticker: #1 A.',
    )
    expect(t('calendar-split-gone', 'en', { ticker: 'AAA', date: '2026-12-20' })).toBe(
      'Split calendar: the split of AAA listed for 2026-12-20 is no longer on the list.',
    )
    expect(t('calendar-runs', 'en', { list: '#1 A, #2 B' })).toBe('Runs on this ticker: #1 A, #2 B.')
    expect(t('calendar-no-run', 'en')).toBe('No run is on this ticker.')
  })

  test('the Korean texts fill every placeholder', () => {
    const params = { ticker: 'SOXL', numerator: 1, denominator: 15, date: '2026-12-20', text: 'odd', runs: 'RUNS', list: 'LIST' }
    for (const key of Object.keys(SPLIT_CALENDAR_CATALOG)) {
      const ko = t(key, 'ko', params)
      expect(ko).not.toContain('{')
      expect(ko).toMatch(/[가-힣]/)
    }
    expect(t('calendar-split', 'ko', params)).toContain('SOXL')
    expect(t('calendar-split-unread', 'ko', params)).toContain('"odd"')
  })

  test('both languages have every key with the same placeholders, and the catalog joins the shared one', () => {
    expect(Object.keys(SPLIT_CALENDAR_CATALOG).sort()).toEqual(['calendar-no-run', 'calendar-runs', 'calendar-split', 'calendar-split-gone', 'calendar-split-unread'])
    for (const [key, entry] of Object.entries(SPLIT_CALENDAR_CATALOG)) {
      expect(CATALOG[key]).toBe(entry)
      expect(placeholders(entry.ko)).toEqual(placeholders(entry.en))
    }
  })
})
