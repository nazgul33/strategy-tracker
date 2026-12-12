const POLL_MS = 1000

export interface CaptureInflight {
  /** Marks one screenshot read and take-in as started; the returned function marks it ended (calling it again does nothing). */
  begin(): () => void
  count(): number
  /** Polls every second until nothing is in flight: true then, false once `maxMs` has passed (the last sleep is cut to the cap). */
  waitIdle(maxMs: number, sleep: (ms: number) => Promise<void>): Promise<boolean>
}

/** The screenshot reads running now, whatever their strategy: the morning job waits for them before a VR cycle step (the strategy is not known before the read). */
export function makeCaptureInflight(): CaptureInflight {
  let active = 0
  return {
    begin() {
      active++
      let ended = false
      return () => {
        if (ended) return
        ended = true
        active--
      }
    },
    count: () => active,
    async waitIdle(maxMs, sleep) {
      let waited = 0
      while (active > 0) {
        if (waited >= maxMs) return false
        const step = Math.min(POLL_MS, maxMs - waited)
        await sleep(step)
        waited += step
      }
      return true
    },
  }
}

/** The longest a shutdown waits for the reads in flight before it closes the database. */
export const SHUTDOWN_WAIT_CAP_MS = 8000

/** Shutdown: waits for the reads in flight, at most the vision time limit and never more than 8 s; true when none is left. */
export function drainReads(inflight: CaptureInflight, visionLimitMs: number, sleep: (ms: number) => Promise<void>): Promise<boolean> {
  return inflight.waitIdle(Math.min(visionLimitMs, SHUTDOWN_WAIT_CAP_MS), sleep)
}

/** Shutdown: the vision time limit, or the 8 s cap when the read has not answered within `ms` (1 s) or throws; an unreachable database must not delay the drain. */
export async function limitWithin(read: () => Promise<number>, ms = 1000): Promise<number> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      read(),
      new Promise<number>((resolve) => { timer = setTimeout(() => resolve(SHUTDOWN_WAIT_CAP_MS), ms) }),
    ])
  } catch {
    return SHUTDOWN_WAIT_CAP_MS
  } finally {
    clearTimeout(timer)
  }
}
