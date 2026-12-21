import { describe, expect, test } from 'bun:test'
import { defaultRegistry } from '@st/brokers'

import en from '../../web/src/i18n/en.json'
import ko from '../../web/src/i18n/ko.json'

describe('the broker registry and the web catalogs', () => {
  test('every registry label key and platform name is in both web catalogs', () => {
    const keys: string[] = []
    for (const p of defaultRegistry().list()) {
      keys.push(`platform.${p.info.id}`)
      for (const field of p.info.credentials) keys.push(field.labelKey)
    }
    expect(keys.length).toBeGreaterThan(2)
    for (const [name, catalog] of [['en', en], ['ko', ko]] as const) {
      const missing = keys.filter((k) => typeof (catalog as Record<string, unknown>)[k] !== 'string')
      expect(missing, `${name} catalog`).toEqual([])
    }
  })
})
