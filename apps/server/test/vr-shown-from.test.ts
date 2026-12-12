import { describe, test, expect } from 'bun:test'
import { ensureVrShownFrom } from '../src/wire/vr-shown-from'
import { VR_SHOWN_FROM } from '../src/domain/vr/repo-types'

const settings = (initial: Record<string, string>) => {
  const store = { ...initial }
  return {
    store,
    getAll: async () => ({ ...store }),
    set: async (k: string, v: string) => { store[k] = v },
  }
}
const captures = (max: number) => ({ maxId: async () => max })

describe('ensureVrShownFrom', () => {
  test('the key is named vrShownFrom', () => {
    expect(VR_SHOWN_FROM).toBe('vrShownFrom')
  })

  test('an absent key is set to the highest capture id, 0 with none', async () => {
    const s = settings({ digestLang: 'en' })
    await ensureVrShownFrom(s, captures(42))
    expect(s.store.vrShownFrom).toBe('42')
    const e = settings({})
    await ensureVrShownFrom(e, captures(0))
    expect(e.store.vrShownFrom).toBe('0')
  })

  test('a present key is left alone, even an empty one', async () => {
    const s = settings({ vrShownFrom: '7' })
    await ensureVrShownFrom(s, captures(42))
    expect(s.store.vrShownFrom).toBe('7')
    const e = settings({ vrShownFrom: '' })
    await ensureVrShownFrom(e, captures(42))
    expect(e.store.vrShownFrom).toBe('')
  })

  test('a failing read or write is logged and never thrown', async () => {
    const logged: unknown[][] = []
    const orig = console.error
    console.error = (...a: unknown[]) => { logged.push(a) }
    try {
      await ensureVrShownFrom({ getAll: async () => { throw new Error('db down') }, set: async () => {} }, captures(1))
      await ensureVrShownFrom(settings({}), { maxId: async () => { throw new Error('db down') } })
      await ensureVrShownFrom({ getAll: async () => ({}), set: async () => { throw new Error('db down') } }, captures(1))
    } finally { console.error = orig }
    expect(logged).toHaveLength(3)
    expect(String(logged[0]![0])).toContain('vrShownFrom')
  })
})

test('main stores vrShownFrom before the boot sweeps, the bot and the HTTP server', async () => {
  const src = await Bun.file(new URL('../src/main.ts', import.meta.url)).text()
  const call = src.indexOf('await ensureVrShownFrom(repos.settingsRepo, repos.captureRepo)')
  expect(call).toBeGreaterThan(-1)
  for (const later of ['await runBootSweeps(', 'createBot(', 'Bun.serve(']) expect(call).toBeLessThan(src.indexOf(later))
})
