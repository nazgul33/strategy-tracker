import { describe } from 'bun:test'
import { dayPlanRepoCases } from './ib-day-plan-repo-cases'
import { makeIbFakes } from './ib-fakes'

describe('ib day plan (fake repos)', () => {
  dayPlanRepoCases(async () => ({ repos: makeIbFakes().repos, runId: 1 }))
})
