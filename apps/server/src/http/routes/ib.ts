import { isIsoDate, type ISODate } from '@st/core'
import { Hono, type Context } from 'hono'
import { jsonBig, type HttpDeps } from '../app'
import { ibCyclesRouter } from './ib-cycles'
import { httpAfterWriteDeps, ibEntriesRouter, ibRouteHelpers, ibRunParam } from './ib-entries'
import { ibLogRouter } from './ib-log'
import { ibPendingRouter } from './ib-pending'
import { ibSettingsRouter } from './ib-settings'
import { ibSimRouter } from './ib-sim'
import { RUN_STATUSES_SERVER } from '../../domain/run-transitions'
import { IbNameTakenError } from '../../domain/ib/repo-types'
import { prepareBroker, RunBrokerRefusal } from '../../domain/broker/run-broker'
import { ibNowOf, orderDay, type NyNow } from '../../domain/ib/order-day'
import type { IbRunRow } from '../../domain/ib/repo-types'
import { ordersOutOf } from '../../domain/orders-out'
import { IbBadInput, loadIbDetail, loadIbSummaries, parseIbCreate, setIbStatus } from '../../domain/ib/runs'
import { sendDayCancelled } from '../../wire/ib-day-cancel'
import { confirmNoSplit, countSplit, resumeRun, type ResumeAnswer } from '../../wire/run-resume'
import { announceClosedRun } from '../close-notice'
import { httpPauseDeps } from '../pause-deps'

export { ibRunParam }

const NOT_FOUND = { error: 'not found' }
const INVALID_TRANSITION = { error: 'invalid transition' }

/** A Resume, or "No split, I am sure", as the wire answers it. */
function resumeReply(c: Context, answer: ResumeAnswer) {
  if (answer.kind === 'resumed') return c.json(jsonBig({ ok: true, today: answer.today }))
  if (answer.kind === 'not-found') return c.json(NOT_FOUND, 404)
  if (answer.kind !== 'refused') return c.json(INVALID_TRANSITION, 409)
  const why = answer.code === 'split-unanswered' ? { split: answer.split } : answer.code === 'split-counted' ? { shares: answer.shares } : {}
  return c.json(jsonBig({ error: answer.code, ...why }), 409)
}

/** The split's day the page showed with the press; undefined: none sent; null: not a day. */
async function shownDay(c: Context): Promise<ISODate | undefined | null> {
  const day = (await c.req.json().catch(() => ({})))?.effectiveOn
  if (day === undefined) return undefined
  return isIsoDate(day) ? day : null
}

const BAD_DAY = { error: 'effectiveOn' }

/** The orders of today he may still have live at the broker: none once the close has passed, or on a cancelled day. */
async function liveOrderCount(repos: HttpDeps['repos'], run: IbRunRow, now: NyNow): Promise<number> {
  if (orderDay(now) !== now.today || (await repos.ibDayCancelRepo.get(run.id, now.today)) !== null) return 0
  return (await ordersOutOf(repos, { ...run, strategy: 'ib' }, now.today)).length
}

export function ibRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  const readDeps = () => ({ repos: deps.repos, ...ibNowOf(deps) })
  const { route } = ibRouteHelpers(deps)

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
    if (!run) return c.json(NOT_FOUND, 404)
    return c.json(jsonBig(await loadIbDetail(run, readDeps())))
  })
  r.patch('/runs/:id', async (c) => {
    const run = await ibRunParam(deps, c.req.param('id'))
    if (!run) return c.json(NOT_FOUND, 404)
    const body = await c.req.json().catch(() => ({}))
    const status = body?.status
    if (!(RUN_STATUSES_SERVER as readonly unknown[]).includes(status)) return c.json({ error: 'invalid status' }, 400)
    if (status === 'active') return resumeReply(c, await resumeRun(httpPauseDeps(deps), run.id))
    const { now, clock } = ibNowOf(deps)
    const result = await setIbStatus(run, status, { repos: deps.repos, now, clock })
    if (result === 'invalid-transition') return c.json(INVALID_TRANSITION, 409)
    // The pause is stored whatever becomes of its message: one that reaches no chat is repeated by the passes.
    if (typeof result === 'object') await sendDayCancelled(httpAfterWriteDeps(deps), run, result.cancelled)
    // A closed run gets no new orders, so what is stored for today is all he can have at the broker.
    else if (status === 'closed') await announceClosedRun(deps, run, await liveOrderCount(deps.repos, run, now))
    return c.json({ ok: true })
  })
  r.post('/runs/:id/split-confirm-none', route(async (c, run) => {
    const day = await shownDay(c)
    return day === null ? c.json(BAD_DAY, 400) : resumeReply(c, await confirmNoSplit(httpPauseDeps(deps), run.id, day))
  }))
  r.post('/runs/:id/split-count', route(async (c, run) => {
    const day = await shownDay(c)
    if (day === null) return c.json(BAD_DAY, 400)
    const answer = await countSplit(httpPauseDeps(deps), run.id, day)
    if (answer.kind === 'counted') return c.json({ shares: answer.shares })
    return answer.kind === 'not-found' ? c.json(NOT_FOUND, 404) : c.json({ error: answer.code }, 409)
  }))
  r.post('/runs/:id/market-open', async (c) => {
    const run = await ibRunParam(deps, c.req.param('id'))
    if (!run) return c.json(NOT_FOUND, 404)
    if (!deps.openMarket) return c.json({ error: 'off' }, 503)
    const outcome = await deps.openMarket(run.id)
    return outcome === 'not-found' ? c.json(NOT_FOUND, 404) : c.json({ outcome })
  })
  r.route('/', ibSettingsRouter(deps))
  r.route('/', ibCyclesRouter(deps))
  r.route('/', ibEntriesRouter(deps))
  r.route('/', ibPendingRouter(deps))
  r.route('/', ibLogRouter(deps))
  return r
}
