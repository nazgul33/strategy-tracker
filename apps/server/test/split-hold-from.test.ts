import { describe, test, expect } from 'bun:test'
import { ensureSplitHoldFrom } from '../src/wire/split-hold-from'
import { SPLIT_HOLD_FROM } from '../src/domain/repo-types'

const settings = (initial: Record<string, string>) => {
  const store = { ...initial }
  return {
    store,
    getAll: async () => ({ ...store }),
    set: async (k: string, v: string) => { store[k] = v },
  }
}

describe('ensureSplitHoldFrom', () => {
  test('the key is named splitHoldFrom', () => {
    expect(SPLIT_HOLD_FROM).toBe('splitHoldFrom')
  })

  test('an absent key is set to today', async () => {
    const s = settings({ digestLang: 'en' })
    await ensureSplitHoldFrom(s, '2026-12-10')
    expect(s.store.splitHoldFrom).toBe('2026-12-10')
  })

  test('a present key is left alone, even an empty one', async () => {
    const s = settings({ splitHoldFrom: '2026-11-01' })
    await ensureSplitHoldFrom(s, '2026-12-10')
    expect(s.store.splitHoldFrom).toBe('2026-11-01')
    const e = settings({ splitHoldFrom: '' })
    await ensureSplitHoldFrom(e, '2026-12-10')
    expect(e.store.splitHoldFrom).toBe('')
  })

  test('a failing read or write is logged and never thrown', async () => {
    const logged: unknown[][] = []
    const orig = console.error
    console.error = (...a: unknown[]) => { logged.push(a) }
    try {
      await ensureSplitHoldFrom({ getAll: async () => { throw new Error('db down') }, set: async () => {} }, '2026-12-10')
      await ensureSplitHoldFrom({ getAll: async () => ({}), set: async () => { throw new Error('db down') } }, '2026-12-10')
    } finally { console.error = orig }
    expect(logged).toHaveLength(2)
    expect(String(logged[0]![0])).toContain('splitHoldFrom')
  })
})
