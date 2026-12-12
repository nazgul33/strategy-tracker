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
