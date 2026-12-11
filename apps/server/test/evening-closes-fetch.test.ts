import { describe, test, expect } from 'bun:test'
import { fetchClose } from '../src/pipeline/close'
import { setup } from './vr-day-fixture'

describe('fetchClose with an expected date', () => {
  const deps = async (date: string) => {
    const s = await setup({ fetchLastClose: async () => ({ date, close: 530_000n }) }, { vr: null })
    return s
  }

  test('a close dated the expected date is stored and returned', async () => {
    const s = await deps('2026-11-24')
    expect(await fetchClose(s.deps, 'X', '2026-11-24', '2026-11-24')).toEqual({ close: 530_000n, closeDate: '2026-11-24' })
    expect(s.persisted).toEqual([['X', '2026-11-24', 530_000n]])
  })

  test('a close dated otherwise is not stored and returns null', async () => {
    const s = await deps('2026-11-23')
    expect(await fetchClose(s.deps, 'X', '2026-11-24', '2026-11-24')).toBeNull()
    expect(s.persisted).toEqual([])
  })

  test('without the argument the previous trading day is expected, as before', async () => {
    const s = await deps('2026-11-23')
    expect(await fetchClose(s.deps, 'X', '2026-11-24')).toEqual({ close: 530_000n, closeDate: '2026-11-23' })
    expect(s.persisted).toEqual([['X', '2026-11-23', 530_000n]])
    const t = await deps('2026-11-24')
    expect(await fetchClose(t.deps, 'X', '2026-11-24')).toBeNull()
  })
})
