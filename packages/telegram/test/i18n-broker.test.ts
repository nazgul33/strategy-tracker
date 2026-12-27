import { describe, expect, test } from 'bun:test'
import { BROKER_CATALOG } from '../src/i18n-broker'
import { catalogEntry } from './catalog-entry'

const placeholders = (text: string): string[] => [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!))].sort()

describe('the broker texts', () => {
  test('the broker catalog has exactly these keys', () => {
    expect(Object.keys(BROKER_CATALOG).sort()).toEqual([
      'broker-fills-waiting', 'broker-fills-waiting-one', 'broker-key-missing', 'broker-late-fill', 'broker-photo-refused', 'broker-platform-meritz',
      'broker-read-again', 'broker-read-error', 'broker-read-failing', 'broker-read-failing-never', 'broker-read-gap', 'broker-read-login',
      'broker-read-parse', 'broker-read-refused', 'broker-read-secrets', 'broker-read-still', 'broker-read-unreachable',
      'broker-route-already-personal', 'broker-route-already-run', 'broker-route-btn-personal', 'broker-route-btn-run',
      'broker-route-failed', 'broker-route-personal', 'broker-route-question', 'broker-route-stale', 'broker-route-to-run',
      'broker-run-one', 'broker-runs', 'broker-side-buy', 'broker-side-sell',
    ])
  })

  test('every broker entry is non-empty in en and ko with equal placeholders', () => {
    for (const [key, entry] of Object.entries(BROKER_CATALOG)) {
      expect(catalogEntry(key)).toBe(entry)
      expect(entry.en.length).toBeGreaterThan(0)
      expect(entry.ko.length).toBeGreaterThan(0)
      expect(placeholders(entry.ko)).toEqual(placeholders(entry.en))
    }
  })
})
