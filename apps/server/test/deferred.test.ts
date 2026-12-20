import { describe, expect, test } from 'bun:test'
import { deferred, tick, turn } from './deferred'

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
})
