import { Hono } from 'hono'
import { jsonBig, type HttpDeps } from '../app'
import {
  bringBackSetAside, confirmAllVrPending, confirmVrPending, editVrPending, listSetAside, listVrPending, listVrRejected, previewVrConfirmAll, rejectVrPending, restoreVrPending,
  type VrConfirmAllDeps, type VrConfirmAllSeen, type VrSetAsideDeps,
} from '../../domain/vr/pending'
import { PressAborted, readPressBody } from '../../domain/pending-press'
import { confirmCheckedVr } from '../../domain/vr/confirm-checked'
import { requireOpenVrRun } from '../../domain/vr/closed'
import { vrPendingView } from '../../domain/vr/pending-view'
import { vrRouteHelpers } from './vr-entries'

const isIds = (v: unknown): v is number[] => Array.isArray(v) && v.every((x) => Number.isInteger(x))

/** A body without a well-formed `seen` is read as no list seen: the press is refused as changed. */
function readSeen(v: any): VrConfirmAllSeen | null {
  return isIds(v?.rowIds) && isIds(v?.replaceFillIds) ? { rowIds: v.rowIds, replaceFillIds: v.replaceFillIds } : null
}

/** Whether a decision's body asks to keep the screenshot: only `keepImage: true` does; no body, or any other value, does not. */
const wantsKeep = (body: any): boolean => body?.keepImage === true

export function vrPendingRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  const pendingDeps = (): VrConfirmAllDeps => ({ repos: deps.repos, today: deps.today() })
  const setAsideDeps = (): VrSetAsideDeps => ({ repos: deps.repos, today: deps.today() })
  const { readBody, runRoute, entryRoute } = vrRouteHelpers(deps)

  r.get('/runs/:id/pending', runRoute(async (c, run) => c.json(jsonBig(await listVrPending(run, pendingDeps())))))
  r.get('/runs/:id/pending/view', runRoute(async (c, run) => c.json(jsonBig(await vrPendingView(run, pendingDeps())))))
  // The press (D18): 422 `invalid-body`, 409 `run-closed` before the first day; each day is written whole or refused whole. An error that is no refusal is 500
  // after the days before it were written (`PressAborted` carries its cause).
  r.post('/runs/:id/pending/confirm-checked', runRoute(async (c, run) => {
    const body = readPressBody(await readBody(c), 'vr')
    requireOpenVrRun(run)
    try {
      return c.json(jsonBig(await confirmCheckedVr(run, body, pendingDeps())))
    } catch (e) {
      throw e instanceof PressAborted ? e.cause : e
    }
  }))
  r.get('/runs/:id/pending/rejected', runRoute(async (c, run) => c.json(jsonBig(await listVrRejected(run, pendingDeps())))))
  // The reads a screenshot's guess drops were stored as, listed until their cycle's last day; each can be brought back as a waiting row.
  r.get('/runs/:id/pending/set-aside', runRoute(async (c, run) => c.json(jsonBig(await listSetAside(run, setAsideDeps())))))
  r.post('/runs/:id/pending/set-aside/:readId/bring-back', entryRoute(async (c, run, readId) => c.json(await bringBackSetAside(run, readId, setAsideDeps()), 201), 'readId'))
  r.get('/runs/:id/pending/confirm-all', runRoute(async (c, run) => c.json(jsonBig(await previewVrConfirmAll(run, pendingDeps())))))
  r.post('/runs/:id/pending/confirm-all', runRoute(async (c, run) => c.json(jsonBig(await confirmAllVrPending(run, pendingDeps(), readSeen((await readBody(c))?.seen))))))
  r.put('/runs/:id/pending/:pid', entryRoute(async (c, run, pid) => {
    await editVrPending(run, pid, await readBody(c), pendingDeps())
    return c.body(null, 204)
  }, 'pid'))
  // The body `{ seen: { marked }, keepImage }`: `seen` is what the page showed of the row's mark, and `keepImage: true` keeps the screenshot for review
  // (a refused confirm keeps nothing). The reject reads `keepImage` the same way; Confirm all never keeps.
  r.post('/runs/:id/pending/:pid/confirm', entryRoute(async (c, run, pid) => {
    const body = await readBody(c)
    const marked = body?.seen?.marked
    const seen = typeof marked === 'boolean' ? { marked } : undefined
    return c.json({ fillId: await confirmVrPending(run, pid, pendingDeps(), seen, wantsKeep(body)) }, 201)
  }, 'pid'))
  r.post('/runs/:id/pending/:pid/reject', entryRoute(async (c, run, pid) => {
    await rejectVrPending(run, pid, pendingDeps(), wantsKeep(await readBody(c)))
    return c.body(null, 204)
  }, 'pid'))
  r.post('/runs/:id/pending/:pid/restore', entryRoute(async (c, run, pid) => {
    await restoreVrPending(run, pid, pendingDeps())
    return c.body(null, 204)
  }, 'pid'))
  return r
}
