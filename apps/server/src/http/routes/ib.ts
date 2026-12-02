import { Hono } from 'hono'
import { jsonBig, type HttpDeps } from '../app'
import { ibEntriesRouter, ibRunParam } from './ib-entries'
import { ibLogRouter } from './ib-log'
import { ibPendingRouter } from './ib-pending'
import { ibSimRouter } from './ib-sim'
import { ibVisionReviewRouter } from './ib-vision-review'
import { RUN_STATUSES_SERVER } from './runs'
import { IbNameTakenError } from '../../domain/ib/repo-types'
import { loadIbParts } from '../../domain/ib/load'
import { nyNowOf, orderDay } from '../../domain/ib/order-day'
import { IbBadInput, loadIbDetail, loadIbSummaries, parseIbCreate, parseIbSettings, setIbStatus, updateIbSettings } from '../../domain/ib/runs'
import { cycleViews } from '../../domain/ib/view'

export { ibRunParam }

export function ibRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  const readDeps = () => ({ repos: deps.repos, now: nyNowOf(deps) })
  const notFound = { error: 'not found' }

  r.route('/', ibSimRouter(deps))
  r.get('/runs', async (c) => c.json(jsonBig(await loadIbSummaries(readDeps()))))
  r.post('/runs', async (c) => {
    const body = await c.req.json().catch(() => ({}))
    try {
      const input = parseIbCreate(body, deps.defaultSettings.defaultCostPpm, deps.today())
      return c.json({ id: await deps.repos.ibRunRepo.create(input) }, 201)
    } catch (e) {
      if (e instanceof IbBadInput) return c.json({ error: e.message }, 400)
      if (e instanceof IbNameTakenError) return c.json({ error: 'ib-name-taken' }, 409)
      throw e
    }
  })
  r.get('/runs/:id', async (c) => {
    const run = await ibRunParam(deps, c.req.param('id'))
    if (!run) return c.json(notFound, 404)
    return c.json(jsonBig(await loadIbDetail(run, readDeps())))
  })
  r.patch('/runs/:id', async (c) => {
    const run = await ibRunParam(deps, c.req.param('id'))
    if (!run) return c.json(notFound, 404)
    const body = await c.req.json().catch(() => ({}))
    const status = body?.status
    if (!(RUN_STATUSES_SERVER as readonly unknown[]).includes(status)) return c.json({ error: 'invalid status' }, 400)
    const result = await setIbStatus(run, status, readDeps())
    if (result === 'invalid-transition') return c.json({ error: 'invalid transition' }, 409)
    if (result === 'split-hold') return c.json({ error: 'ib-split-hold' }, 409)
    return c.json({ ok: true })
  })
  r.post('/runs/:id/settings', async (c) => {
    const run = await ibRunParam(deps, c.req.param('id'))
    if (!run) return c.json(notFound, 404)
    const body = await c.req.json().catch(() => ({}))
    try {
      const { settings, costPpm } = parseIbSettings(body, null)
      if (!(await updateIbSettings(run.id, settings, costPpm!, readDeps()))) return c.json(notFound, 404)
    } catch (e) {
      if (e instanceof IbBadInput) return c.json({ error: e.message }, 400)
      throw e
    }
    return c.body(null, 204)
  })
  r.get('/runs/:id/cycles', async (c) => {
    const run = await ibRunParam(deps, c.req.param('id'))
    if (!run) return c.json(notFound, 404)
    return c.json(jsonBig(cycleViews(await loadIbParts(run, deps.repos, orderDay(nyNowOf(deps)))).reverse()))
  })
  r.route('/', ibEntriesRouter(deps))
  r.route('/', ibPendingRouter(deps))
  r.route('/', ibLogRouter(deps))
  r.route('/', ibVisionReviewRouter(deps))
  return r
}
