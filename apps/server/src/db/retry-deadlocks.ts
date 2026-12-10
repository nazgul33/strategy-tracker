import { deadlockBackoffMs, isDeadlock } from './repos-bars'

// a split being recorded and a store or restart of the same ticker can lock each other once; the one rolled back tries again,
// five attempts in all
export async function retryDeadlocks<T>(run: () => Promise<T>, sleep: (ms: number) => Promise<void>, random: () => number): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run()
    } catch (e) {
      if (!isDeadlock(e) || attempt >= 5) throw e
      await sleep(deadlockBackoffMs(attempt, random))
    }
  }
}
