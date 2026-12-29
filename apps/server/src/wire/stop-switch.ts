/**
 * What `SIGTERM` and `SIGINT` do, by how far the start has got: until the lock is held (`hold`) exit at once; then the signal is
 * remembered, so that a migration or a start-up sweep is not cut; from `ready` on the shutdown runs. It runs once, however many signals
 * come: a second run would cut the first short, since `closeDb` returns at once when it is called again.
 */
export function stopSwitch(deps: { exit: (code: number) => void; log?: (line: string) => void }) {
  let held = false
  let asked = false
  let shutdown: (() => Promise<void>) | null = null

  return {
    onSignal(): void {
      if (!held) return deps.exit(0)
      if (asked) return
      asked = true
      if (shutdown) void shutdown()
      else (deps.log ?? console.log)('[main] stop signal during start-up: stopping when the start is finished')
    },
    hold(): void {
      held = true
    },
    ready(run: () => Promise<void>): void {
      shutdown = run
      if (asked) void run()
    },
  }
}
