import { DomainError } from '@st/core'
import type { RunRepo, RunRow } from './repo-types'

export async function requireRun(repos: { runRepo: Pick<RunRepo, 'get'> }, runId: number): Promise<RunRow> {
  const run = await repos.runRepo.get(runId)
  if (!run) throw new Error('run-not-found')
  return run
}

// A closed run is a record: the fill edits (edit, delete, move) refuse it with `run-closed` before anything is read or written.
export async function requireOpenRun(repos: { runRepo: Pick<RunRepo, 'get'> }, runId: number): Promise<RunRow> {
  const run = await requireRun(repos, runId)
  if (run.status === 'closed') throw new DomainError('run-closed')
  return run
}
