import { describe, test, expect } from 'bun:test'
import { retryDeadlocks } from '../src/db/retry-deadlocks'
import { deadlockBackoffMs } from '../src/db/retry-deadlocks'

const deadlock = (n: number) => Object.assign(new Error(`deadlock ${n}`), { errno: 1213 })

// a run that fails with a deadlock `fails` times, then answers
function flaky(fails: number, answer: string) {
  let calls = 0
  return {
    run: async () => {
      calls++
      if (calls <= fails) throw deadlock(calls)
      return answer
    },
    calls: () => calls,
  }
}

describe('retryDeadlocks', () => {
  const setup = () => {
    const slept: number[] = []
    return { slept, sleep: async (ms: number) => { slept.push(ms) }, random: () => 0.5 }
  }

  test('four deadlocks and then a value resolve the value, sleeping the backoff of each attempt', async () => {
    const { slept, sleep, random } = setup()
    const f = flaky(4, 'done')
    expect(await retryDeadlocks(f.run, sleep, random)).toBe('done')
    expect(f.calls()).toBe(5)
    expect(slept).toEqual([1, 2, 3, 4].map((a) => deadlockBackoffMs(a, random)))
  })

  test('a fifth deadlock rejects with the fifth error, after four sleeps', async () => {
    const { slept, sleep, random } = setup()
    const f = flaky(10, 'never')
    await expect(retryDeadlocks(f.run, sleep, random)).rejects.toThrow('deadlock 5')
    expect(f.calls()).toBe(5)
    expect(slept).toHaveLength(4)
  })

  test('a deadlock wrapped as the cause (as drizzle does) is retried too', async () => {
    const { slept, sleep, random } = setup()
    let calls = 0
    const out = await retryDeadlocks(async () => {
      if (++calls === 1) throw Object.assign(new Error('Failed query'), { cause: { errno: 1213 } })
      return 7
    }, sleep, random)
    expect(out).toBe(7)
    expect(slept).toHaveLength(1)
  })

  test('another error rejects at once and never sleeps', async () => {
    const { slept, sleep, random } = setup()
    let calls = 0
    await expect(retryDeadlocks(async () => { calls++; throw new Error('boom') }, sleep, random)).rejects.toThrow('boom')
    expect(calls).toBe(1)
    expect(slept).toEqual([])
  })
})
