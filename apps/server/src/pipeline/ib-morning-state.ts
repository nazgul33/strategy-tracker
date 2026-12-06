/** The passes of the 04:30 job that are running now, each until it has returned or thrown: a pass logs a run's orders under the run lock and sends them after it. */
const passes = new Set<Promise<unknown>>()

/** Registers a running pass until it has returned or thrown; answers the same promise. */
export function registerPass<T>(pass: Promise<T>): Promise<T> {
  passes.add(pass)
  const done = () => { passes.delete(pass) }
  pass.then(done, done)
  return pass
}

const noticed = new WeakMap<object, Set<string>>()

/** True the first time for this repositories object and key (an error message of the day), false after: the failure is logged every time, the owner told once. */
export function noticeOnce(repos: object, key: string): boolean {
  const keys = noticed.get(repos) ?? new Set<string>()
  noticed.set(repos, keys)
  if (keys.has(key)) return false
  keys.add(key)
  return true
}

/** Whether a pass of the job is running now. */
export const ibMorningBusy = (): boolean => passes.size > 0

/**
 * Resolves at once when no pass of the job is running, and otherwise when the passes running now have returned, whatever their outcome. A
 * step that may send orders again awaits it first: its replacement must not reach the owner before the morning message it replaces.
 */
export const ibMorningIdle = async (): Promise<void> => { await Promise.allSettled([...passes]) }
