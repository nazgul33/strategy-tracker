import { Hono } from 'hono'
import { DomainError } from '@st/core'
import { ageState, progressView } from '@st/strategies'
import { PoolChangedError, setMrRunPool } from '../../domain/mr/pool-edit'
import { openSplitDto } from '../../domain/split-open'
import type { RunRow } from '../../domain/repo-types'
import { jsonBig, type HttpDeps } from '../app'
import { parseId } from '../params'
import { refusalStatus } from '../split-conflict'
import { isValidPpm, isValidCutLossPpm } from '../../domain/ppm'
import { mrRunsBooksRouter } from './mr-runs-books'
import { mrRunsCreateRouter } from './mr-runs-create'
import { mrRunsPriceHistoryRouter } from './mr-runs-price-history'
import { mrRunsStatusRouter } from './mr-runs-status'

/** The split the run is stopped for, also one he has still to answer on a run he paused himself; null for a closed run. */
const splitHoldOf = (deps: HttpDeps, run: RunRow) => openSplitDto(deps.repos, { ...run, strategy: 'mr' }, deps.today())

export function mrRunsRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  r.get('/runs', async (c) => {
    const runs = await deps.repos.runRepo.list()
    return c.json(jsonBig(await Promise.all(runs.map(async (run) => ({ ...run, splitHold: await splitHoldOf(deps, run) })))))
  })
  r.route('/', mrRunsCreateRouter(deps))
  r.route('/', mrRunsStatusRouter(deps))
  r.get('/runs/:id', async (c) => {
    const id = parseId(c.req.param('id'))
    const run = id === null ? null : await deps.repos.runRepo.get(id)
    if (id === null || !run) return c.json({ error: 'not found' }, 404)
    // The stored ages are those of the last booking, rebuild or plan; a paused run's are days old. The detail reads them as of today.
    const stored = await deps.repos.bucketRepo.loadState(id)
    const state = run.status === 'closed' ? stored : ageState(stored, deps.today())
    const pv = progressView(state)
    return c.json(jsonBig({ ...run, progressView: pv, state, today: deps.today(), splitHold: await splitHoldOf(deps, run) }))
  })
  r.post('/runs/:id/pool', async (c) => {
    const id = parseId(c.req.param('id'))
    const body = await c.req.json().catch(() => ({}))
    const amountCents = body?.amountCents
    if (!Number.isInteger(amountCents) || amountCents <= 0) return c.json({ error: 'invalid amountCents' }, 400)
    const fromPoolCents = body?.fromPoolCents
    if (!Number.isInteger(fromPoolCents)) return c.json({ error: 'invalid fromPoolCents' }, 400)
    let done: { deltaCents: number } | null
    try {
      done = id === null ? null : await setMrRunPool(id, amountCents, fromPoolCents, { repos: deps.repos, today: deps.today() })
    } catch (e) {
      if (e instanceof PoolChangedError) return c.json({ error: e.kind, poolCents: e.poolCents }, 409)
      if (e instanceof DomainError) return c.json({ error: e.kind }, refusalStatus(e))
      throw e
    }
    if (done === null) return c.json({ error: 'not found' }, 404)
    return c.json({ ok: true })
  })
  // order shaping (gaps + cut-loss) is editable in any run status (operator ruling): pure price-config edit.
  // cutLossPpm is optional here: absent keeps the stored value, present (even 0 = off) must validate.
  r.post('/runs/:id/gaps', async (c) => {
    const id = parseId(c.req.param('id'))
    const body = await c.req.json().catch(() => ({}))
    if (!isValidPpm(body?.buyGapPpm) || !isValidPpm(body?.sellGapPpm)) return c.json({ error: 'invalid gaps' }, 400)
    if (body.cutLossPpm !== undefined && !isValidCutLossPpm(body.cutLossPpm)) return c.json({ error: 'invalid cutLossPpm' }, 400)
    const run = id === null ? null : await deps.repos.runRepo.get(id)
    if (id === null || !run) return c.json({ error: 'not found' }, 404)
    await deps.repos.runRepo.updateOrderShaping(id, { buyGapPpm: body.buyGapPpm, sellGapPpm: body.sellGapPpm, cutLossPpm: body.cutLossPpm ?? run.cutLossPpm })
    return c.body(null, 204)
  })
  r.route('/', mrRunsPriceHistoryRouter(deps))
  r.route('/', mrRunsBooksRouter(deps))

  return r
}
