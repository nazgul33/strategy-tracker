import { expect, spyOn } from 'bun:test'
import type { IbSetup } from './ib-http-fixture'

export const LOGGED = 'ib cycle after a committed write failed:'

/** `ibCycleRepo.open` throws on its first call: the next cycle cannot be opened right after the write that ended the last one. */
export function failOpenOnce(s: Pick<IbSetup, 'f'>): { thrown: () => number } {
  const cycles = s.f.repos.ibCycleRepo
  const open = cycles.open.bind(cycles)
  let thrown = 0
  cycles.open = async (...args) => {
    if (thrown === 0) {
      thrown++
      throw new Error('database went away')
    }
    return open(...args)
  }
  return { thrown: () => thrown }
}

/**
 * For a write that ends no cycle: once the write `[repo, method]` has committed, the next `ibCycleRepo.listForRun` throws once. That read is
 * the one `endWrite` makes (`ensureCycle`), so the failure is at the step after the write.
 */
export function failReadAfter(s: Pick<IbSetup, 'f'>, writes: [object, string][]): { thrown: () => number } {
  let committed = false
  let thrown = 0
  for (const [repo, method] of writes) {
    const target = repo as Record<string, (...args: unknown[]) => Promise<unknown>>
    const write = target[method]!.bind(repo)
    target[method] = async (...args) => {
      const result = await write(...args)
      committed = true
      return result
    }
  }
  const cycles = s.f.repos.ibCycleRepo
  const list = cycles.listForRun.bind(cycles)
  cycles.listForRun = async (runId) => {
    if (committed && thrown === 0) {
      thrown++
      throw new Error('database went away')
    }
    return list(runId)
  }
  return { thrown: () => thrown }
}

/** Runs `act` with `console.error` captured; answers what it answered and whether the one log line was written with the run id. */
export async function logged<R>(act: () => Promise<R>, runId: number): Promise<{ res: R; lines: number }> {
  const errors = spyOn(console, 'error').mockImplementation(() => {})
  try {
    const res = await act()
    const mine = errors.mock.calls.filter((c) => String(c[0]) === LOGGED)
    for (const c of mine) expect(c[1]).toEqual({ runId })
    return { res, lines: mine.length }
  } finally {
    errors.mockRestore()
  }
}
