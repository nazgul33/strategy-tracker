import { DomainError } from '@st/core'
import type { RunRepo, RunRow } from '../repo-types'

export async function requireMrRun(repos: { runRepo: Pick<RunRepo, 'get'> }, runId: number): Promise<RunRow> {
  const run = await repos.runRepo.get(runId)
  if (!run) throw new Error('run-not-found')
  return run
}

// A closed run is a record: every owner write on its books refuses it with `run-closed` before anything is read or written.
export function assertOpen(run: Pick<RunRow, 'status'>): void {
  if (run.status === 'closed') throw new DomainError('run-closed')
}

export async function requireOpenMrRun(repos: { runRepo: Pick<RunRepo, 'get'> }, runId: number): Promise<RunRow> {
  const run = await requireMrRun(repos, runId)
  assertOpen(run)
  return run
}
