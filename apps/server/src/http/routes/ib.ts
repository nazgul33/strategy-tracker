import { Hono } from 'hono'
import { httpPriceEnv, jsonBig, type HttpDeps } from '../app'
import { ibCyclesRouter } from './ib-cycles'
import { httpAfterWriteDeps, ibEntriesRouter, ibRunParam } from './ib-entries'
import { ibLogRouter } from './ib-log'
import { ibPendingRouter } from './ib-pending'
import { ibSettingsRouter } from './ib-settings'
import { ibSimRouter } from './ib-sim'
import { RUN_STATUSES_SERVER } from '../../domain/run-transitions'
import { IbNameTakenError } from '../../domain/ib/repo-types'
import { prepareBroker, RunBrokerRefusal } from '../../domain/broker/run-broker'
import { ibNowOf, orderDay } from '../../domain/ib/order-day'
import { IbBadInput, loadIbDetail, loadIbSummaries, parseIbCreate, setIbStatus } from '../../domain/ib/runs'
import { sendDayCancelled } from '../../wire/ib-day-cancel'
import { holdSplitJumps } from '../../wire/ib-split-jump'

export { ibRunParam }

export function ibRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  const readDeps = () => ({ repos: deps.repos, ...ibNowOf(deps) })
  const notFound = { error: 'not found' }

  r.route('/', ibSimRouter(deps))
  r.get('/runs', async (c) => c.json(jsonBig(await loadIbSummaries(readDeps()))))
  r.post('/runs', async (c) => {
    const body = await c.req.json().catch(() => ({}))
    try {
      const input = parseIbCreate(body, deps.defaultSettings.defaultCostPpm, deps.today())
      const brokerAccountId = await prepareBroker(deps.runBroker, body, input.ticker)
      return c.json({ id: await deps.repos.ibRunRepo.create(brokerAccountId === undefined ? input : { ...input, brokerAccountId }) }, 201)
    } catch (e) {
      if (e instanceof RunBrokerRefusal) return c.json({ error: e.code }, e.status)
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
    const { now, clock } = ibNowOf(deps)
    const result = await setIbStatus(run, status, { repos: deps.repos, now, clock })
    if (result === 'invalid-transition') return c.json({ error: 'invalid transition' }, 409)
    if (result === 'split-hold') return c.json({ error: 'ib-split-hold' }, 409)
    // The pause is stored whatever becomes of its message: one that reaches no chat is repeated by the passes.
    if (typeof result === 'object') await sendDayCancelled(httpAfterWriteDeps(deps), run, result.cancelled)
    // A price stored while the run was paused may show a split on its own morning: the resumed run is held at once.
    if (status === 'active' && orderDay(now) === now.today) {
      const resumed = await deps.repos.ibRunRepo.get(run.id)
      if (resumed) await holdSplitJumps(httpPriceEnv(deps), resumed.ticker, [resumed])
    }
    return c.json({ ok: true })
  })
  r.post('/runs/:id/market-open', async (c) => {
    const run = await ibRunParam(deps, c.req.param('id'))
    if (!run) return c.json(notFound, 404)
    if (!deps.openMarket) return c.json({ error: 'off' }, 503)
    const outcome = await deps.openMarket(run.id)
    return outcome === 'not-found' ? c.json(notFound, 404) : c.json({ outcome })
  })
  r.route('/', ibSettingsRouter(deps))
  r.route('/', ibCyclesRouter(deps))
  r.route('/', ibEntriesRouter(deps))
  r.route('/', ibPendingRouter(deps))
  r.route('/', ibLogRouter(deps))
  return r
}
