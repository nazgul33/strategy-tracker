import { describe } from 'bun:test'
import { makeIbFakes } from './ib-fakes'
import { dayDeliveryCases } from './ib-day-delivery-cases'

describe('ib fakes: the delivery of a daily log row', () => {
  dayDeliveryCases(async () => ({ repo: makeIbFakes().repos.ibDayLogRepo, runId: 1 }))
})
