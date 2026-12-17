import { Hono } from 'hono'
import { jsonBig, type HttpDeps } from '../app'
import { editIbPending, listIbPending, parseKeepImage, rejectIbPending } from '../../domain/ib/pending'
import { confirmCheckedIb } from '../../domain/ib/confirm-checked'
import { orderDay } from '../../domain/ib/order-day'
import { PressAborted, readPressBody, type PressResult } from '../../domain/pending-press'
import { ibPendingView } from '../../domain/ib/pending-view'
import { openedParts } from '../../domain/ib/read-open'
import { ibRouteHelpers, NOT_RESENT } from './ib-entries'

/** The waiting rows of a screenshot: list, view, edit, press, reject. */
export function ibPendingRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  const { readDeps, readBody, route, resendAfter } = ibRouteHelpers(deps)

  // The cycle a write would open is opened first (under the lock, which is let go before the list is read), so a row dated its first morning reads as open.
  r.get('/runs/:id/pending', route(async (c, run) => {
    const rd = readDeps()
    const parts = await openedParts(run, rd.repos, orderDay(rd.now))
    return c.json(jsonBig(await listIbPending(run, rd, parts)))
  }))
  // The view the Pending tab presses: `{ today, groups }`, one group per day with waiting rows or an assumed day, prices as strings. It takes no lock.
  r.get('/runs/:id/pending/view', route(async (c, run) => {
    const rd = readDeps()
    const parts = await openedParts(run, rd.repos, orderDay(rd.now))
    return c.json(jsonBig(await ibPendingView(run, rd, parts)))
  }))
  r.put('/runs/:id/pending/:pid', route(async (c, run, pid) => {
    await editIbPending(run, pid, await readBody(c), readDeps())
    return c.body(null, 204)
  }, 'pid'))
  // The reject takes `{ keepImage }`: `keepImage: true` keeps the screenshot, any other body does not.
  // The press (D19 to D21, D-IB7): `{ groups, accept }` read by `readPressBody` (422 `invalid-body`). A closed run is judged per write, never 409. Each day is written whole or
  // refused whole (the answer is 200 with `days` and `ask`); the orders are sent again once after the last day, and only when a day booked, deleted or settled. An error that
  // is no refusal answers 500, but the days before it may have changed the orders: they are sent again first (`PressAborted` carries what was written). The answer goes
  // through `jsonBig`: the cycle-end ask's `book` carries bigint prices.
  r.post('/runs/:id/pending/confirm-checked', route(async (c, run) => {
    const rd = readDeps()
    const body = readPressBody(await readBody(c), 'ib')
    const wrote = (res: PressResult): boolean => res.days.some((d) => d.booked > 0 || d.deleted > 0 || d.settled > 0)
    let res: PressResult
    try {
      res = await confirmCheckedIb(run, body, rd)
    } catch (e) {
      if (!(e instanceof PressAborted)) throw e
      if (wrote(e.result)) await resendAfter(run, rd)
      throw e.cause
    }
    return c.json(jsonBig({ ...res, ...(wrote(res) ? await resendAfter(run, rd) : NOT_RESENT) }))
  }))
  r.post('/runs/:id/pending/:pid/reject', route(async (c, run, pid) => {
    await rejectIbPending(run, pid, readDeps(), parseKeepImage(await readBody(c)))
    return c.body(null, 204)
  }, 'pid'))
  return r
}
