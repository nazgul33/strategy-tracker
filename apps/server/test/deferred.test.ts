import { describe, expect, test } from 'bun:test'
import { deferred, never, tick, turn } from './deferred'

describe('the shared server test waits', () => {
  test('release settles the promise with the value it is given', async () => {
    const d = deferred<number>()
    d.release(7)
    expect(await d.promise).toBe(7)
  })

  test('turn() waits one macrotask turn: after an immediate queued before it, before a 5 ms tick', async () => {
    const order: string[] = []
    setImmediate(() => order.push('immediate'))
    const ticked = tick().then(() => { order.push('tick') })
    await turn()
    order.push('turn')
    await ticked
    expect(order).toEqual(['immediate', 'turn', 'tick'])
  })

  test('never(ms) answers "pending" after ms, so a race against it shows a step that has not finished', async () => {
    const { promise } = deferred()
    expect(await Promise.race([promise, never(10)])).toBe('pending')
    const { promise: done, release } = deferred<string>()
    release('done')
    expect(await Promise.race([done, never(10)])).toBe('done')
  })
})
