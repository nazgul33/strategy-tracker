import { Hono } from 'hono'
import { jsonBig, type HttpDeps } from '../app'
import { RUN_STATUSES_SERVER, RUN_TRANSITIONS } from '../../domain/run-transitions'
import { vrEntriesRouter, vrRunParam } from './vr-entries'
import { vrPendingRouter } from './vr-pending'
import { VrNameTakenError } from '../../domain/vr/repo-types'
import { createVrRun, loadVrDetail, loadVrSummaries, parseVrCreate, patchVrSettings, setVrStatus, VrBadInput } from '../../domain/vr/runs'
import { prepareBroker, RunBrokerRefusal } from '../../domain/broker/run-broker'
import { cycleView } from '../../domain/vr/view'
import { DomainError } from '@st/core'
import { ordersOutOf } from '../../domain/orders-out'
import { vrPauseRun } from '../../domain/vr/split-read'
import { resumeRun } from '../../wire/run-resume'
import { announceClosedRun } from '../close-notice'
import { httpPauseDeps } from '../pause-deps'
import { refusalStatus } from '../split-conflict'

export function vrRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  const readDeps = () => ({ repos: deps.repos, today: deps.today() })
  const notFound = { error: 'not found' }

  r.get('/runs', async (c) => c.json(jsonBig(await loadVrSummaries(readDeps()))))
  r.post('/runs', async (c) => {
    const body = await c.req.json().catch(() => ({}))
    try {
      const input = parseVrCreate(body, deps.defaultSettings.defaultCostPpm, deps.today())
      const brokerAccountId = await prepareBroker(deps.runBroker, body, input.ticker)
      return c.json({ id: await createVrRun(deps.repos.vrRunRepo, brokerAccountId === undefined ? input : { ...input, brokerAccountId }) }, 201)
    } catch (e) {
      if (e instanceof RunBrokerRefusal) return c.json({ error: e.code }, e.status)
      if (e instanceof VrBadInput) return c.json({ error: e.message }, 400)
      if (e instanceof VrNameTakenError) return c.json({ error: 'vr-name-taken' }, 409)
      throw e
    }
  })
  r.get('/runs/:id', async (c) => {
    const run = await vrRunParam(deps, c.req.param('id'))
    if (!run) return c.json(notFound, 404)
    return c.json(jsonBig(await loadVrDetail(run, readDeps())))
  })
  r.patch('/runs/:id', async (c) => {
    const run = await vrRunParam(deps, c.req.param('id'))
    if (!run) return c.json(notFound, 404)
    const body = await c.req.json().catch(() => ({}))
    const status = body?.status
    if (!(RUN_STATUSES_SERVER as readonly unknown[]).includes(status)) return c.json({ error: 'invalid status' }, 400)
    const badTransition = { error: 'invalid transition' }
    if (status === 'active') {
      const answer = await resumeRun(httpPauseDeps(deps), run.id)
      if (answer.kind === 'resumed') return c.json(jsonBig({ ok: true, today: answer.today }))
      if (answer.kind === 'not-found') return c.json(notFound, 404)
      if (answer.kind === 'refused' && answer.code === 'split-unanswered') return c.json(jsonBig({ error: answer.code, split: answer.split }), 409)
      return c.json(badTransition, 409)
    }
    // Counted before the status is written: the rungs he may have placed are his to cancel at the broker.
    const out = status === 'closed' ? (await ordersOutOf(deps.repos, vrPauseRun(run), deps.today())).length : 0
    const result = await setVrStatus(deps.repos.vrRunRepo, run.id, status, RUN_TRANSITIONS)
    if (result === 'not-found') return c.json(notFound, 404)
    if (result === 'invalid-transition') return c.json(badTransition, 409)
    await announceClosedRun(deps, run, out)
    return c.json({ ok: true })
  })
  r.post('/runs/:id/settings', async (c) => {
    const run = await vrRunParam(deps, c.req.param('id'))
    if (!run) return c.json(notFound, 404)
    const body = await c.req.json().catch(() => ({}))
    try {
      if (!(await patchVrSettings(deps.repos.vrRunRepo, run.id, body))) return c.json(notFound, 404)
    } catch (e) {
      if (e instanceof VrBadInput) return c.json({ error: e.message }, 400)
      if (e instanceof DomainError) return c.json({ error: e.kind }, refusalStatus(e))
      throw e
    }
    return c.body(null, 204)
  })
  r.get('/runs/:id/cycles', async (c) => {
    const run = await vrRunParam(deps, c.req.param('id'))
    if (!run) return c.json(notFound, 404)
    return c.json(jsonBig((await deps.repos.vrCycleRepo.listForRun(run.id)).reverse().map(cycleView)))
  })
  r.route('/', vrEntriesRouter(deps))
  r.route('/', vrPendingRouter(deps))
  return r
}
