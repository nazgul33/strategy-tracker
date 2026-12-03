import { describe } from 'bun:test'
import { makeIbFakes } from './ib-fakes'
import { logLightCases } from './ib-log-light-cases'

describe('ib fakes: the light rows and a day\'s rows of the daily log', () => {
  logLightCases(async () => ({ repo: makeIbFakes().repos.ibDayLogRepo, runId: 1, otherRunId: 2 }))
})
