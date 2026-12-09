import { describe, test, expect } from 'bun:test'
import { count, ibRun, morning, mrRun, PREV, storeCloses, vrRun, type S } from './day-close-catchup-fixture'

// Today 2026-11-24: prev 11-23, the window 11-17 to 11-23 (11-17, 18, 19, 20, 23), the reach 11-10 on.
const WINDOW = ['2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', PREV]
const REACH = ['2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13', '2026-11-16', ...WINDOW]

// The morning's own plan fetches TSLA and TQQQ once each; a second request is the catch-up's.
const both = (days: string[]) => async (s: S) => { await storeCloses(s, 'TSLA', days); await storeCloses(s, 'TQQQ', days) }

describe('the morning close catch-up: what is missing', () => {
  test('an active ticker with prev stored and nothing missing is not fetched', async () => {
    const { s } = await morning({ extra: both(REACH) })
    expect(count(s, 'TSLA')).toBe(1)
    expect(count(s, 'TQQQ')).toBe(1)
  })

  test('an active ticker with a hole in the window is fetched; a hole older than the window is not looked for', async () => {
    const hole = await morning({ extra: async (s) => { await both(REACH.filter((d) => d !== '2026-11-18'))(s) } })
    expect(count(hole.s, 'TSLA')).toBe(2)
    const old = await morning({ extra: both(REACH.filter((d) => d !== '2026-11-12')) })
    expect(count(old.s, 'TSLA')).toBe(1)
  })

  test('a new ticker whose first close is inside the window has no hole before it', async () => {
    const { s } = await morning({ extra: both(['2026-11-19', '2026-11-20', PREV]) })
    expect(count(s, 'TSLA')).toBe(1)
    const later = await morning({ extra: both(['2026-11-19', PREV]) })
    expect(count(later.s, 'TSLA')).toBe(2)
  })

  test('a closed-only ticker is fetched the morning after its close day and while its close day is missing in the window, never once it is stored and not prev', async () => {
    const a = await morning({ extra: async (s) => { await ibRun(s, 'CLSA', 'C1', 'closed', PREV); await storeCloses(s, 'CLSA', [PREV]) } })
    expect(count(a.s, 'CLSA')).toBe(1)
    const b = await morning({ extra: async (s) => { await ibRun(s, 'CLSB', 'C2', 'closed', '2026-11-19'); await storeCloses(s, 'CLSB', ['2026-11-19']) } })
    expect(count(b.s, 'CLSB')).toBe(0)
    const c = await morning({ extra: async (s) => { await ibRun(s, 'CLSC', 'C3', 'closed', '2026-11-19') } })
    expect(count(c.s, 'CLSC')).toBe(1)
  })

  test('a closed-only ticker whose close day is outside the window is not fetched', async () => {
    const { s } = await morning({ extra: async (s) => { await ibRun(s, 'CLSD', 'C1', 'closed', '2026-11-13') } })
    expect(count(s, 'CLSD')).toBe(0)
  })

  test('a paused ticker that also carries a closed IB run\'s close day of prev is fetched once', async () => {
    const { s } = await morning({ extra: async (s) => { await mrRun(s, 'SOXL', 'P1', 'paused'); await ibRun(s, 'SOXL', 'C1', 'closed', PREV) } })
    expect(count(s, 'SOXL')).toBe(1)
  })

  test('one request per ticker per morning', async () => {
    const { s } = await morning({
      extra: async (s) => {
        await mrRun(s, 'SOXL', 'P1', 'paused'); await vrRun(s, 'SOXL', 'P2', 'paused')
        await ibRun(s, 'SOXL', 'C1', 'closed', PREV); await ibRun(s, 'SOXL', 'C2', 'closed', '2026-11-19')
      },
    })
    expect(count(s, 'SOXL')).toBe(1)
  })
})
