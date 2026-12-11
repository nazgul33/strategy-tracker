import type { RunStatus } from './repo-types'

/** The status moves every strategy's status route allows: a run's status may become any status listed under it. */
export const RUN_TRANSITIONS: Record<RunStatus, RunStatus[]> = {
  active: ['paused', 'closed'],
  paused: ['active', 'closed'],
  closed: [],
}
