import { describe, expect, test } from 'bun:test'
import { defaultIbSettings } from '@st/strategies/infinite-buying'
import { withRunLock } from '../src/domain/run-lock'
import { TICKER_LOCK_TRIES, withTickerLocks } from '../src/domain/ib/ticker-locks'
import type { IbRunRow } from '../src/domain/ib/repo-types'
import { makeIbFakes } from './ib-fakes'

// The locks are promise chains: a macrotask turn lets every queued step that can run, run.
const tick = () => new Promise<void>((r) => setImmediate(r))

const newRun = (ticker: string, name: string) => ({ ...defaultIbSettings(ticker, 2_000_000), ticker, name, costPpm: 0, startDate: '2026-11-01' })

/** The fakes' run repository, with `onList` called before each list answers (a test adds runs there). */
function counted(onList: (n: number) => Promise<void> = async () => {}) {
  const f = makeIbFakes()
  const real = f.repos.ibRunRepo.list
  let lists = 0
  const ibRunRepo = { list: async () => { await onList(++lists); return real() } }
  return { f, repos: { ibRunRepo }, lists: () => lists }
}

describe('withTickerLocks', () => {
  test('fn gets the runs on the ticker, lower case and spaces matched', async () => {
    const { f, repos } = counted()
    const a = await f.repos.ibRunRepo.create(newRun(' tqqq ', 'A'))
    const b = await f.repos.ibRunRepo.create(newRun('TQQQ', 'B'))
    await f.repos.ibRunRepo.create(newRun('SOXL', 'C'))
    const seen = await withTickerLocks('TQQQ', [], repos, async (runs) => runs.map((r) => r.id))
    expect(seen).toEqual([a, b])
  })

  test('every run on the ticker and every extra id is locked while fn runs', async () => {
    const { f, repos } = counted()
    const a = await f.repos.ibRunRepo.create(newRun('TQQQ', 'A'))
    const events: string[] = []
    let open!: () => void
    const gate = new Promise<void>((r) => { open = r })
    const inside: Promise<void>[] = []
    const held = withTickerLocks('TQQQ', [900], repos, async () => {
      events.push('fn')
      // taken from inside fn: queued behind fn's own hold of both locks
      inside.push(withRunLock(a, async () => { events.push('inside a') }), withRunLock(900, async () => { events.push('inside extra') }))
      await gate
      events.push('done')
    })
    await tick()
    expect(events).toEqual(['fn'])
    const waiters = [withRunLock(a, async () => { events.push('a') }), withRunLock(900, async () => { events.push('extra') })]
    await tick()
    expect(events).toEqual(['fn'])
    open()
    await Promise.all([held, ...inside, ...waiters])
    expect(events.slice(0, 2)).toEqual(['fn', 'done'])
    expect(events.slice(2).sort()).toEqual(['a', 'extra', 'inside a', 'inside extra'])
  })

  test('the locks are let go when fn throws', async () => {
    const { f, repos } = counted()
    const a = await f.repos.ibRunRepo.create(newRun('TQQQ', 'A'))
    await expect(withTickerLocks('TQQQ', [], repos, async () => { throw new Error('boom') })).rejects.toThrow('boom')
    expect(await withRunLock(a, async () => 'free')).toBe('free')
  })

  test('a run that appears between the two lists: the second try locks it too', async () => {
    let added = false
    const ctx = counted(async (n) => {
      if (n === 2 && !added) { added = true; await ctx.f.repos.ibRunRepo.create(newRun('tqqq', 'B')) }
    })
    const a = await ctx.f.repos.ibRunRepo.create(newRun('TQQQ', 'A'))
    let calls = 0
    let inside: IbRunRow[] = []
    await withTickerLocks('TQQQ', [], ctx.repos, async (runs) => { calls++; inside = runs })
    expect(calls).toBe(1)
    expect(inside.map((r) => r.id)).toEqual([a, a + 1])
    expect(ctx.lists()).toBe(4)
  })

  test('a list that keeps growing: ib-try-again after 3 tries, fn never runs', async () => {
    let n = 0
    const ctx = counted(async () => { await ctx.f.repos.ibRunRepo.create(newRun('TQQQ', `G${n++}`)) })
    let ran = false
    await expect(withTickerLocks('TQQQ', [], ctx.repos, async () => { ran = true })).rejects.toMatchObject({ kind: 'ib-try-again' })
    expect(ran).toBe(false)
    expect(TICKER_LOCK_TRIES).toBe(3)
    expect(ctx.lists()).toBe(2 * TICKER_LOCK_TRIES)
  })
})
