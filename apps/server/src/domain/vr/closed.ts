import { DomainError } from '@st/core'
import type { VrRunRepo, VrRunRow } from './repo-types'

export class VrNotFoundError extends Error {}

/** A closed VR run takes no writes, as a closed MR run does: 409 `run-closed`. */
export function requireOpenVrRun(run: { status: string }): void {
  if (run.status === 'closed') throw new DomainError('run-closed')
}

/** Reads the run again, call inside the run lock: a close that took the lock after the route read the run still refuses the write. Answers the fresh row. */
export async function requireOpenVrRunNow(repo: Pick<VrRunRepo, 'get'>, runId: number): Promise<VrRunRow> {
  const run = await repo.get(runId)
  if (!run) throw new VrNotFoundError()
  requireOpenVrRun(run)
  return run
}
