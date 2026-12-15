import { Hono } from 'hono'
import { jsonBig, type HttpDeps } from '../app'
import { confirmIbPending, editIbPending, listIbPending, parseKeepImage, parseSeen, rejectIbPending } from '../../domain/ib/pending'
import { confirmAllIbPending, IbConfirmAllAborted, type IbConfirmAllResult } from '../../domain/ib/pending-all'
import { confirmCheckedIb } from '../../domain/ib/confirm-checked'
import { orderDay } from '../../domain/ib/order-day'
import { PressAborted, readPressBody, type PressResult } from '../../domain/pending-press'
import { ibPendingView } from '../../domain/ib/pending-view'
import { openedParts } from '../../domain/ib/read-open'
import { readAccept } from '../../domain/ib/write-errors'
import { ibRouteHelpers, NOT_RESENT } from './ib-entries'

/** The waiting rows of a screenshot: list, edit, confirm, reject. */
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
  // The body `{ seen: { label, kind, marked }, keepImage }`: `seen` is required (422 `invalid-body` without it, nothing booked) and is what the page
  // showed of the row (a row that reads otherwise now is 409 `ib-pending-changed`), `keepImage: true` keeps the screenshot (a refused confirm keeps
  // nothing). The reject reads `keepImage` the same way.
  // `acceptCycleEnd: <token>` (the 409's) accepts that the confirm ends the cycle (else 409 `ib-cycle-ends`, and the row keeps waiting).
  // A confirm that makes another day's early sale stop counting is 409 `ib-early-sale-lost` with the dates, unless the body has `acceptEarlyLoss: true`.
  // A row dated after a closed run's close date is refused: confirm answers 422 `ib-run-closed-after` with `closedOn` (the row keeps waiting; reject still works).
  // The confirm is committed before the orders are sent again; the resend never rejects, and `resent` says whether the orders went out and `delivered` whether a chat got them.
  r.post('/runs/:id/pending/:pid/confirm', route(async (c, run, pid) => {
    const rd = readDeps()
    const body = await readBody(c)
    const fillId = await confirmIbPending(run, pid, rd, parseSeen(body), parseKeepImage(body), readAccept(body))
    return c.json({ fillId, ...(await resendAfter(run, rd)) }, 201)
  }, 'pid'))
  // A day after a closed run's close date is a refused day: its rows are in `refused` with `ib-run-closed-after` and stay waiting.
  // The rows are booked a day at a time, each day whole or not at all; the orders are sent again once, after the last day, and only when a row was booked.
  // The press reads `acceptCycleEnd` and `acceptCycleEndOn` from its body: a day that would end the cycle stops it (`cycleEnds` in the answer, with its token) unless the owner accepted
  // that end by its token on the day the warning named, for one end only. The answer carries bigint prices, so it goes through `jsonBig`.
  // An error that is not a refusal answers 500, but the days booked before it may have changed the orders: they are sent again first
  // (`IbConfirmAllAborted` carries what was booked), and the web says that some rows may have been booked.
  r.post('/runs/:id/pending/confirm-all', route(async (c, run) => {
    const rd = readDeps()
    const accept = readAccept(await readBody(c))
    let res: IbConfirmAllResult
    try {
      res = await confirmAllIbPending(run, rd, accept)
    } catch (e) {
      if (!(e instanceof IbConfirmAllAborted)) throw e
      if (e.result.confirmed > 0) await resendAfter(run, rd)
      throw e.cause
    }
    return c.json(jsonBig({ ...res, ...(res.confirmed > 0 ? await resendAfter(run, rd) : NOT_RESENT) }))
  }))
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
