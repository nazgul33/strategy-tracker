import type { RunStatus } from './repo-types'

export const RUN_STATUSES_SERVER = ['active', 'paused', 'closed'] as const satisfies readonly RunStatus[]

/** The status moves every strategy's status route allows: a run's status may become any status listed under it. */
export const RUN_TRANSITIONS: Record<RunStatus, RunStatus[]> = {
  active: ['paused', 'closed'],
  paused: ['active', 'closed'],
  closed: [],
}
