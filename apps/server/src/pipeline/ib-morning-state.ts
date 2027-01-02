/** The passes of the 04:30 job that are running now, each until it has returned or thrown: a pass logs a run's orders under the run lock and sends them after it. */
const passes = new Set<Promise<unknown>>()

/** Registers a running pass until it has returned or thrown; answers the same promise. */
export function registerPass<T>(pass: Promise<T>): Promise<T> {
  passes.add(pass)
  const done = () => { passes.delete(pass) }
  pass.then(done, done)
  return pass
}

const noticed = new WeakMap<object, Map<string, string | null>>()

/**
 * True the first time for this repositories object and key (an error message of the day), false after: the failure is logged every time, the
 * owner told once. A call with `day` first forgets the keys asked for an earlier day; a key asked without a day is kept.
 */
export function noticeOnce(repos: object, key: string, day?: string): boolean {
  const keys = noticed.get(repos) ?? new Map<string, string | null>()
  noticed.set(repos, keys)
  if (day !== undefined) for (const [k, d] of keys) if (d !== null && d < day) keys.delete(k)
  if (keys.has(key)) return false
  keys.set(key, day ?? null)
  return true
}

/** Forgets a key of `noticeOnce` whose message reached nobody, so that the next pass tells it. */
export function forgetNotice(repos: object, key: string): void {
  noticed.get(repos)?.delete(key)
}

/** Whether a pass of the job is running now. */
export const ibMorningBusy = (): boolean => passes.size > 0

/**
 * Resolves at once when no pass of the job is running, and otherwise when the passes running now have returned, whatever their outcome. A
 * step that may message the owner about the day's orders awaits it first (the candle collect route, whose fetch can record a split and so
 * cancel a day): that message must not reach him before the morning message it speaks of.
 */
export const ibMorningIdle = async (): Promise<void> => { await Promise.allSettled([...passes]) }
