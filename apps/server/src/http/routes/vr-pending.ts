import { Hono } from 'hono'
import { jsonBig, type HttpDeps } from '../app'
import { confirmAllVrPending, confirmVrPending, editVrPending, listVrPending, listVrRejected, previewVrConfirmAll, rejectVrPending, restoreVrPending, type VrConfirmAllDeps, type VrConfirmAllSeen } from '../../domain/vr/pending'
import { vrRouteHelpers } from './vr-entries'

const isIds = (v: unknown): v is number[] => Array.isArray(v) && v.every((x) => Number.isInteger(x))

/** A body without a well-formed `seen` is read as no list seen: the press is refused as changed. */
function readSeen(v: any): VrConfirmAllSeen | null {
  return isIds(v?.rowIds) && isIds(v?.replaceFillIds) ? { rowIds: v.rowIds, replaceFillIds: v.replaceFillIds } : null
}

export function vrPendingRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  const pendingDeps = (): VrConfirmAllDeps => ({ repos: deps.repos, today: deps.today() })
  const { readBody, runRoute, entryRoute } = vrRouteHelpers(deps)

  r.get('/runs/:id/pending', runRoute(async (c, run) => c.json(jsonBig(await listVrPending(run, pendingDeps())))))
  r.get('/runs/:id/pending/rejected', runRoute(async (c, run) => c.json(jsonBig(await listVrRejected(run, pendingDeps())))))
  r.get('/runs/:id/pending/confirm-all', runRoute(async (c, run) => c.json(jsonBig(await previewVrConfirmAll(run, pendingDeps())))))
  r.post('/runs/:id/pending/confirm-all', runRoute(async (c, run) => c.json(jsonBig(await confirmAllVrPending(run, pendingDeps(), readSeen((await readBody(c))?.seen))))))
  r.put('/runs/:id/pending/:pid', entryRoute(async (c, run, pid) => {
    await editVrPending(run, pid, await readBody(c), pendingDeps())
    return c.body(null, 204)
  }, 'pid'))
  r.post('/runs/:id/pending/:pid/confirm', entryRoute(async (c, run, pid) => {
    const marked = (await readBody(c))?.seen?.marked
    const seen = typeof marked === 'boolean' ? { marked } : undefined
    return c.json({ fillId: await confirmVrPending(run, pid, pendingDeps(), seen) }, 201)
  }, 'pid'))
  r.post('/runs/:id/pending/:pid/reject', entryRoute(async (c, run, pid) => {
    await rejectVrPending(run, pid, pendingDeps())
    return c.body(null, 204)
  }, 'pid'))
  r.post('/runs/:id/pending/:pid/restore', entryRoute(async (c, run, pid) => {
    await restoreVrPending(run, pid, pendingDeps())
    return c.body(null, 204)
  }, 'pid'))
  return r
}
