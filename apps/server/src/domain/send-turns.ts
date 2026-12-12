// One run's messages go out in the order their rows were written. A turn is taken inside the run lock right after
// the row is written and waited for outside it, so the lock orders the turns and nothing under a lock calls a sender.
export const SEND_TURN_WAIT_MS = 120_000

export interface SendTurn {
  /** Resolves when the run's previous turn is done, or after SEND_TURN_WAIT_MS; never rejects. */
  wait(): Promise<void>
  /** Lets the next turn of the run go; a second call does nothing. Call it in a `finally`. */
  done(): void
}

export interface TurnTimer {
  set(fn: () => void, ms: number): unknown
  clear(handle: unknown): void
}

const realTimer: TurnTimer = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

const tails = new WeakMap<object, Map<number, Promise<void>>>()

/** Call inside the run lock right after the row is written. `scope`: the day-log repository (every sender passes `repos.ibDayLogRepo`, which a copy of the repositories object shares). */
export function takeSendTurn(scope: object, runId: number, timer: TurnTimer = realTimer): SendTurn {
  let runs = tails.get(scope)
  if (!runs) {
    runs = new Map()
    tails.set(scope, runs)
  }
  const chain = runs
  const prev = chain.get(runId) ?? Promise.resolve()
  let release!: () => void
  const mine = new Promise<void>((resolve) => {
    release = resolve
  })
  chain.set(runId, mine)
  void mine.then(() => {
    if (chain.get(runId) === mine) chain.delete(runId)
  })
  return {
    wait() {
      return new Promise<void>((resolve) => {
        let handle: unknown
        let over = false
        const finish = () => {
          over = true
          timer.clear(handle)
          resolve()
        }
        handle = timer.set(() => {
          if (over) return
          console.log(`send turn: run ${runId} waited ${SEND_TURN_WAIT_MS} ms for the earlier message; sending anyway`)
          finish()
        }, SEND_TURN_WAIT_MS)
        void prev.then(finish)
      })
    },
    done: release,
  }
}
