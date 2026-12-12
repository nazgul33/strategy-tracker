import { DomainError } from '@st/core'

/** A closed VR run takes no writes, as a closed MR run does: 409 `run-closed`. */
export function requireOpenVrRun(run: { status: string }): void {
  if (run.status === 'closed') throw new DomainError('run-closed')
}
