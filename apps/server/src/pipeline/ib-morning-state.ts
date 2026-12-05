/** The passes of the 04:30 job that are running now, each until it has returned or thrown: a pass logs a run's orders under the run lock and sends them after it. */
const passes = new Set<Promise<unknown>>()

/** Registers a running pass until it has returned or thrown; answers the same promise. */
export function registerPass<T>(pass: Promise<T>): Promise<T> {
  passes.add(pass)
  const done = () => { passes.delete(pass) }
  pass.then(done, done)
  return pass
}

/** Whether a pass of the job is running now. */
export const ibMorningBusy = (): boolean => passes.size > 0

/**
 * Resolves at once when no pass of the job is running, and otherwise when the passes running now have returned, whatever their outcome. A
 * step that may send orders again awaits it first: its replacement must not reach the owner before the morning message it replaces.
 */
export const ibMorningIdle = async (): Promise<void> => { await Promise.allSettled([...passes]) }
