import { describe, expect, test } from 'bun:test'
import { withRunLock, withRunLocks } from '../src/domain/run-lock'

// The locks are promise chains: a macrotask turn lets every queued step that can run, run.
const tick = () => new Promise<void>((r) => setImmediate(r))

function gate() {
  let open!: () => void
  const wait = new Promise<void>((r) => { open = r })
  return { wait, open }
}

describe('withRunLocks', () => {
  test('every lock is held inside fn: a taker of each id queued from inside fn has not run when fn returns', async () => {
    const ran: number[] = []
    const queued: Promise<void>[] = []
    await withRunLocks([5, 3], async () => {
      for (const id of [3, 5]) queued.push(withRunLock(id, async () => { ran.push(id) }))
      await tick()
      expect(ran).toEqual([])
    })
    await Promise.all(queued)
    expect(ran.sort()).toEqual([3, 5])
  })

  test('withRunLocks holds every lock while fn runs: a withRunLock of each id waits until fn returns', async () => {
    const g = gate()
    const events: string[] = []
    const held = withRunLocks([5, 3], async () => { events.push('start'); await g.wait; events.push('end') })
    await tick()
    const a = withRunLock(3, async () => { events.push('lock 3') })
    const b = withRunLock(5, async () => { events.push('lock 5') })
    await tick()
    expect(events).toEqual(['start'])
    g.open()
    await Promise.all([held, a, b])
    expect(events.slice(0, 2)).toEqual(['start', 'end'])
    expect(events.slice(2).sort()).toEqual(['lock 3', 'lock 5'])
  })

  test('two callers with crossing ids both finish', async () => {
    const g1 = gate()
    const g2 = gate()
    const events: string[] = []
    const one = withRunLocks([1, 2], async () => { events.push('one'); await g1.wait })
    const two = withRunLocks([2, 1], async () => { events.push('two'); await g2.wait })
    await tick()
    expect(events).toEqual(['one'])
    g1.open()
    await tick()
    expect(events).toEqual(['one', 'two'])
    g2.open()
    await Promise.all([one, two])
  })

  test('a repeated id is taken once', async () => {
    expect(await withRunLocks([4, 4], async () => 'done')).toBe('done')
  })

  test('an empty list runs fn at once', async () => {
    let ran = false
    const p = withRunLocks([], async () => { ran = true; return 7 })
    expect(ran).toBe(true)
    expect(await p).toBe(7)
  })

  test('the locks are let go when fn throws, and the error is the caller\'s', async () => {
    await expect(withRunLocks([8, 9], async () => { throw new Error('boom') })).rejects.toThrow('boom')
    expect(await withRunLock(8, async () => 'free 8')).toBe('free 8')
    expect(await withRunLock(9, async () => 'free 9')).toBe('free 9')
  })
})
