import { Hono } from 'hono'
import { jsonBig, type HttpDeps } from '../app'
import { editIbPending, listIbPending, rejectIbPending } from '../../domain/ib/pending'
import { ibRouteHelpers } from './ib-entries'

/** The waiting rows of a screenshot: list, edit, reject. */
export function ibPendingRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  const { readDeps, readBody, route } = ibRouteHelpers(deps)
  const pendingDeps = readDeps

  r.get('/runs/:id/pending', route(async (c, run) => c.json(jsonBig(await listIbPending(run, pendingDeps())))))
  r.put('/runs/:id/pending/:pid', route(async (c, run, pid) => {
    await editIbPending(run, pid, await readBody(c), pendingDeps())
    return c.body(null, 204)
  }, 'pid'))
  r.post('/runs/:id/pending/:pid/reject', route(async (c, run, pid) => {
    await rejectIbPending(run, pid, pendingDeps())
    return c.body(null, 204)
  }, 'pid'))
  return r
}
