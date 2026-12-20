import { describe, expect, test } from 'bun:test'
import { SPLIT_HOLD_CATALOG } from '../src/i18n-split-holds'
import { catalogEntry } from './catalog-entry'

const placeholders = (text: string): string[] => [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!))].sort()

describe('the split hold texts', () => {
  test('every key is in the catalog, in both languages with the same placeholders', () => {
    expect(Object.keys(SPLIT_HOLD_CATALOG).sort()).toEqual([
      'calendar-held', 'confirm-err-split-answered', 'confirm-err-split-held', 'reason-split',
      'split-hold-already', 'split-hold-answered', 'split-hold-answered-auto-unknown', 'split-hold-answered-none', 'split-hold-answered-none-unknown', 'split-hold-auto-line', 'split-hold-btn-confirm', 'split-hold-btn-none',
      'split-hold-digest-line', 'split-hold-failed', 'split-hold-figures', 'split-hold-figures-changed', 'split-hold-fills-after', 'split-hold-question', 'split-hold-question-no-ratio', 'split-hold-ratio-needed', 'split-hold-ratio-unknown', 'split-hold-source-calendar',
      'split-hold-source-owner', 'split-hold-source-provider', 'split-hold-stale', 'split-hold-status-line',
      'split-hold-taken-back', 'split-notice-none-new',
      'split-recorded-answer-differs', 'split-recorded-answered', 'split-recorded-held', 'split-recorded-no-split',
    ])
    for (const [key, entry] of Object.entries(SPLIT_HOLD_CATALOG)) {
      expect(catalogEntry(key)).toBe(entry)
      expect(entry.en.length).toBeGreaterThan(0)
      expect(entry.ko.length).toBeGreaterThan(0)
      expect(placeholders(entry.ko)).toEqual(placeholders(entry.en))
    }
  })
})

describe('the split hold question text', () => {
  test('its placeholders are the ones the renderer fills', () => {
    expect(placeholders(SPLIT_HOLD_CATALOG['split-hold-question']!.en)).toEqual(['after', 'before', 'cash', 'date', 'denominator', 'id', 'name', 'numerator', 'source', 'strategy', 'ticker'])
  })

  test('the no-ratio question carries the same run line as the readable one', () => {
    const e = SPLIT_HOLD_CATALOG['split-hold-question-no-ratio']!
    expect(placeholders(e.en)).toEqual(['date', 'id', 'name', 'strategy', 'ticker'])
    const line = (text: string) => text.split('\n')[1]!
    expect(line(e.en)).toBe(line(SPLIT_HOLD_CATALOG['split-hold-question']!.en))
    expect(line(e.ko)).toBe(line(SPLIT_HOLD_CATALOG['split-hold-question']!.ko))
  })

  test('split-recorded-other is gone', () => {
    expect(catalogEntry('split-recorded-other')).toBeUndefined()
  })
})
