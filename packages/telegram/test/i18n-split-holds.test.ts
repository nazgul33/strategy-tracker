import { describe, expect, test } from 'bun:test'
import { CATALOG } from '../src/i18n'
import { SPLIT_HOLD_CATALOG } from '../src/i18n-split-holds'

const placeholders = (text: string): string[] => [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!))].sort()

describe('the split hold texts', () => {
  test('the two confirm errors are in the catalog, in both languages with the same placeholders', () => {
    expect(Object.keys(SPLIT_HOLD_CATALOG).sort()).toEqual(['confirm-err-split-answered', 'confirm-err-split-held'])
    for (const [key, entry] of Object.entries(SPLIT_HOLD_CATALOG)) {
      expect(CATALOG[key]).toBe(entry)
      expect(entry.en.length).toBeGreaterThan(0)
      expect(entry.ko.length).toBeGreaterThan(0)
      expect(placeholders(entry.ko)).toEqual(placeholders(entry.en))
    }
  })
})
