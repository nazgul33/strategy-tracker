import { describe, test, expect } from 'bun:test'
import { readdirSync } from 'node:fs'
import { CATALOG, bucketNo, isMsgKey, t } from '../src/i18n'

const placeholders = (value: string): string[] => [...new Set([...value.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!))].sort()

describe('telegram catalog', () => {
  test('bucketNo turns the stored 0-based index into the number shown to the operator', () => {
    expect(bucketNo(0)).toBe(1)
    expect(bucketNo(9)).toBe(10)
  })

  test('t takes only catalog keys, and still answers an unknown code with itself at run time', () => {
    // @ts-expect-error 'sell-capped' is not a catalog key any more
    expect(t('sell-capped', 'en')).toBe('sell-capped')
  })

  test('t answers a name the catalog object inherits with itself too', () => {
    // @ts-expect-error 'toString' is an inherited name, not a catalog key
    expect(t('toString', 'ko')).toBe('toString')
    // @ts-expect-error 'constructor' is an inherited name, not a catalog key
    expect(t('constructor', 'en', { n: 1 })).toBe('constructor')
  })

  test('isMsgKey answers true only for an own key of the catalog', () => {
    expect(isMsgKey('header')).toBe(true)
    expect(isMsgKey('reason-split')).toBe(true)
    expect(isMsgKey('sell-capped')).toBe(false)
    expect(isMsgKey('no-such-key')).toBe(false)
    expect(isMsgKey('toString')).toBe(false)
    expect(isMsgKey('constructor')).toBe(false)
    expect(isMsgKey('')).toBe(false)
  })

  test('every area catalog is in the shared one, and no key is in two of them', async () => {
    const src = new URL('../src/', import.meta.url)
    let keys = 0
    for (const file of readdirSync(src).filter((f) => f.startsWith('i18n-'))) {
      for (const area of Object.values(await import(new URL(file, src).href))) keys += Object.keys(area as object).length
    }
    expect(keys).toBe(Object.keys(CATALOG).length)
  })

  test('every entry has non-empty en and ko text', () => {
    const empty = Object.entries(CATALOG)
      .filter(([, e]) => e.en.trim() === '' || e.ko.trim() === '')
      .map(([key]) => key)
    expect(empty).toEqual([])
  })

  test('en and ko interpolate the same {placeholder} set for every key', () => {
    const drift = Object.entries(CATALOG)
      .filter(([, e]) => JSON.stringify(placeholders(e.en)) !== JSON.stringify(placeholders(e.ko)))
      .map(([key, e]) => `${key}: en ${JSON.stringify(placeholders(e.en))} vs ko ${JSON.stringify(placeholders(e.ko))}`)
    expect(drift).toEqual([])
  })
})
