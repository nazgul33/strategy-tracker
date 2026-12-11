// errno 1213 / ER_LOCK_DEADLOCK, either raw or wrapped by drizzle (error on `.cause`).
export function isDeadlock(e: unknown): boolean {
  for (const err of [e, (e as any)?.cause]) {
    if (err && ((err as any).errno === 1213 || (err as any).code === 'ER_LOCK_DEADLOCK')) return true
  }
  return false
}

// Exponential deadlock backoff: attempts 1..4 wait 5, 10, 20, 40 ms plus 0-4 ms
// of jitter. The table is defined for those attempts only (the caller gives up
// after attempt 4); out-of-range attempts are clamped into it.
export function deadlockBackoffMs(attempt: number, random: () => number = Math.random): number {
  const a = Math.max(1, Math.min(attempt, 4))
  return 5 * 2 ** (a - 1) + Math.floor(random() * 5)
}

// a split being recorded and a store or restart of the same ticker can lock each other once, and so can two first writers of the same
// split or of a ticker's bar coverage; the one rolled back tries again, five attempts in all
export async function retryDeadlocks<T>(run: () => Promise<T>, sleep: (ms: number) => Promise<void>, random: () => number): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run()
    } catch (e) {
      if (!isDeadlock(e) || attempt >= 5) throw e
      // jitter keeps two first writers from retrying in lockstep
      await sleep(deadlockBackoffMs(attempt, random))
    }
  }
}
