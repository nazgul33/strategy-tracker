import { describe, test, expect } from 'bun:test'
import { readdirSync } from 'node:fs'
import { CATALOG, bucketNo, isMsgKey, t } from '../src/i18n'

const placeholders = (value: string): string[] => [...new Set([...value.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!))].sort()

describe('telegram catalog', () => {
  test('bucketNo turns the stored 0-based index into the number shown to the operator', () => {
    expect(bucketNo(0)).toBe(1)
    expect(bucketNo(9)).toBe(10)
  })

  test('only an own key of the catalog is a message key, and t answers any other name with itself', () => {
    expect(isMsgKey('header')).toBe(true)
    expect(isMsgKey('reason-split')).toBe(true)
    for (const name of ['sell-capped', 'no-such-key', 'toString', 'constructor', '']) expect([name, isMsgKey(name)]).toEqual([name, false])
    // @ts-expect-error 'sell-capped' is not a catalog key any more
    expect(t('sell-capped', 'en')).toBe('sell-capped')
    // @ts-expect-error 'toString' is an inherited name, not a catalog key
    expect(t('toString', 'ko')).toBe('toString')
    // @ts-expect-error 'constructor' is an inherited name, not a catalog key
    expect(t('constructor', 'en', { n: 1 })).toBe('constructor')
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

  test('the lines about closes still missing after the 07:30 check name what is missing and since when', () => {
    expect(t('closes-missing-morning', 'en', { list: 'CLPA 2027-05-11' })).toBe('⚠️ Closes still missing after the 07:30 New York check: CLPA 2027-05-11. The next jobs try again.')
    expect(t('closes-gave-up', 'en', { ticker: 'CLHT', date: '2027-05-04' })).toBe('⚠️ CLHT: no close since 2027-05-04; no more alerts until one arrives. The app keeps asking.')
    expect(t('closes-gave-up-new', 'en', { ticker: 'CLHT', date: '2026-11-14' })).toBe('⚠️ CLHT: no close stored since its run was created on 2026-11-14; no more alerts until one arrives. The app keeps asking.')
  })

  test('the button named in the refusal of "Filled as assumed" is the button under the orders message', () => {
    for (const lang of ['en', 'ko'] as const) expect(t('ib-settled-with-later', lang, { name: 'Tq', ticker: 'TQQQ' })).toContain(`"${t('ib-btn-filled-assumed', lang)}"`)
  })
})
