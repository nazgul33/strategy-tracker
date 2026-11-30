import { Hono } from 'hono'
import { jsonBig, type HttpDeps } from '../app'
import { expectedCloseDate, loadDashboard } from '../../domain/dashboard'
import { orderDay } from '../../domain/ib/order-day'
import { etTime, todayEt } from '../../wire/deps'

// One instant when a clock is injected; otherwise today first, so a skew across midnight can only make the expected close older.
function nyNow(deps: HttpDeps): { today: string; time: string } {
  if (deps.now) {
    const at = deps.now()
    return { today: todayEt(at), time: etTime(at) }
  }
  const today = deps.today()
  return { today, time: etTime(new Date()) }
}

export function dashboardRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  r.get('/dashboard', async (c) => {
    const { today, time } = nyNow(deps)
    // The same instant for the expected close and the order day.
    const ibAssumeBefore = orderDay({ today, time })
    return c.json(jsonBig(await loadDashboard({ repos: deps.repos, today, expectedClose: expectedCloseDate(today, time), ibAssumeBefore })))
  })
  return r
}
