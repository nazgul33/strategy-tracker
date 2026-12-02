import { DomainError } from '@st/core'
import { MarketDataError } from '@st/market-data'
import { Hono, type Context } from 'hono'
import { oneBarTicker } from '../../domain/bar-ready'
import { IbBadInput } from '../../domain/ib/runs'
import { parseIbSimBody, parseSimRange, readSimDaily, realDay, runIbSim, type IbSimDeps } from '../../sim/ib-sim-run'
import { jsonBig, type HttpDeps } from '../app'

const MAX_PAGE = 100
const DEFAULT_PAGE = 10
const INT32_MAX = 2_147_483_647
const STATUS_OF: Record<string, 409 | 422> = { 'ticker-held': 409, 'bars-not-ready': 409, 'not-enough-bars': 422 }

const wholeIn = (v: string | undefined, fallback: number, min: number, max: number): number | null => {
  if (v === undefined) return fallback
  if (!/^\d+$/.test(v)) return null
  const n = Number(v)
  return n >= min && n <= max ? n : null
}
const idOf = (v: string): number | null => {
  const n = /^\d+$/.test(v) ? Number(v) : NaN
  return Number.isSafeInteger(n) && n <= INT32_MAX ? n : null
}

/** What the sim routes answer for the errors a run, a daily read or a body can raise; anything else is rethrown. */
function failed(c: Context, e: unknown) {
  if (e instanceof IbBadInput) return c.json({ error: e.message }, 400)
  if (e instanceof DomainError && STATUS_OF[e.kind] !== undefined) return c.json({ error: e.kind }, STATUS_OF[e.kind]!)
  if (e instanceof MarketDataError) return c.json({ error: `market-data:${e.kind}` }, 502)
  throw e
}

/** The simulations of Infinite Buying under `/api/ib/sims`: run one, read the daily prices, list, read a sim, its cycles' days and a day, delete. */
export function ibSimRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  const simDeps = (): IbSimDeps => ({ repos: deps.repos, fetchDailyBars: deps.fetchDailyBars, today: deps.today })
  const notFound = { error: 'not-found' }
  const bodyOf = async (c: Context): Promise<any> => c.req.json().catch(() => ({}))

  r.post('/sims/daily-prices', async (c) => {
    const body = await bodyOf(c)
    try {
      const ticker = oneBarTicker(body?.ticker)
      if (ticker === null) throw new IbBadInput('ticker')
      const range = parseSimRange(body, deps.today())
      return c.json({ ok: true, count: await readSimDaily(ticker, range, simDeps()) })
    } catch (e) {
      return failed(c, e)
    }
  })

  r.post('/sims', async (c) => {
    const body = await bodyOf(c)
    try {
      return c.json({ id: await runIbSim(parseIbSimBody(body, deps.defaultSettings.defaultCostPpm, deps.today()), simDeps()) })
    } catch (e) {
      return failed(c, e)
    }
  })

  r.get('/sims', async (c) => c.json(jsonBig(await deps.repos.ibSimRepo.list())))

  r.get('/sims/:id', async (c) => {
    const id = idOf(c.req.param('id'))
    const sim = id === null ? null : await deps.repos.ibSimRepo.get(id)
    if (id === null || sim === null) return c.json(notFound, 404)
    return c.json(jsonBig({ ...sim, cycles: await deps.repos.ibSimRepo.cycles(id) }))
  })

  r.get('/sims/:id/cycles/:seq/days', async (c) => {
    const id = idOf(c.req.param('id'))
    const seq = idOf(c.req.param('seq'))
    const offset = wholeIn(c.req.query('offset'), 0, 0, INT32_MAX)
    const limit = wholeIn(c.req.query('limit'), DEFAULT_PAGE, 1, MAX_PAGE)
    if (offset === null) return c.json({ error: 'invalid offset' }, 400)
    if (limit === null) return c.json({ error: 'invalid limit' }, 400)
    const repo = deps.repos.ibSimRepo
    if (id === null || seq === null || (await repo.get(id)) === null) return c.json(notFound, 404)
    if (!(await repo.cycles(id)).some((x) => x.seq === seq)) return c.json(notFound, 404)
    return c.json(jsonBig(await repo.days(id, seq, { offset, limit })))
  })

  r.get('/sims/:id/days/:date', async (c) => {
    const id = idOf(c.req.param('id'))
    const date = c.req.param('date')
    const day = id === null || !realDay(date) ? null : await deps.repos.ibSimRepo.day(id, date)
    if (day === null) return c.json(notFound, 404)
    const { stateJson, ordersJson, explainJson, assumedJson, assumedExplainJson, ...light } = day
    return c.json(jsonBig({
      ...light, state: JSON.parse(stateJson), orders: JSON.parse(ordersJson), explain: JSON.parse(explainJson),
      assumed: assumedJson === null ? null : JSON.parse(assumedJson), assumedExplain: JSON.parse(assumedExplainJson),
    }))
  })

  r.delete('/sims/:id', async (c) => {
    const id = idOf(c.req.param('id'))
    if (id === null || !(await deps.repos.ibSimRepo.remove(id))) return c.json(notFound, 404)
    return c.body(null, 204)
  })
  return r
}
