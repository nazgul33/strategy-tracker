import { Hono } from 'hono'
import { jsonBig, type HttpDeps } from '../app'
import { expectedCloseDate, loadDashboard } from '../../domain/dashboard'
import { nyNowOf, orderDay } from '../../domain/ib/order-day'

export function dashboardRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  r.get('/dashboard', async (c) => {
    // The same instant for the expected close and the order day (`nyNowOf`: today first when no clock is injected, so a skew across midnight can only make the expected close older).
    const now = nyNowOf(deps)
    const { today, time } = now
    const ibAssumeBefore = orderDay(now)
    return c.json(jsonBig(await loadDashboard({ repos: deps.repos, today, expectedClose: expectedCloseDate(today, time), ibAssumeBefore })))
  })
  return r
}
