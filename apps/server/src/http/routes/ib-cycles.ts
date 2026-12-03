import { Hono } from 'hono'
import { jsonBig, type HttpDeps } from '../app'
import { wholeIn } from '../params'
import { ibRunParam } from './ib-entries'
import { cycleDayDetail } from '../../domain/ib/cycle-day-detail'
import { cycleDays, cycleList } from '../../domain/ib/cycle-days'
import { loadIbParts } from '../../domain/ib/load'
import { nyNowOf, orderDay } from '../../domain/ib/order-day'
import { realDay } from '../../sim/ib-sim-run'

const MAX_PAGE = 100
const DEFAULT_PAGE = 10
const INT32_MAX = 2_147_483_647
const NOT_FOUND = { error: 'not found' }

const isoOf = (at: number): string => new Date(at * 1000).toISOString()

/** The cycle view of an IB run: its cycles with their figures, a cycle's days newest first, and a day's detail. */
export function ibCyclesRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  const partsOf = async (id: string) => {
    const run = await ibRunParam(deps, id)
    return run === null ? null : { run, parts: await loadIbParts(run, deps.repos, orderDay(nyNowOf(deps))) }
  }
  const seqOf = (raw: string): number | null => (/^[1-9]\d*$/.test(raw) && Number(raw) <= INT32_MAX ? Number(raw) : null)

  r.get('/runs/:id/cycles', async (c) => {
    const read = await partsOf(c.req.param('id'))
    if (!read) return c.json(NOT_FOUND, 404)
    return c.json(jsonBig(cycleList(read.parts, await deps.repos.ibDayLogRepo.listLight(read.run.id))))
  })

  r.get('/runs/:id/cycles/:seq/days', async (c) => {
    const offset = wholeIn(c.req.query('offset'), 0, 0, INT32_MAX)
    const limit = wholeIn(c.req.query('limit'), DEFAULT_PAGE, 1, MAX_PAGE)
    if (offset === null) return c.json({ error: 'invalid offset' }, 400)
    if (limit === null) return c.json({ error: 'invalid limit' }, 400)
    const read = await partsOf(c.req.param('id'))
    const seq = seqOf(c.req.param('seq'))
    const cycle = read === null || seq === null ? undefined : read.parts.cycles.find((x) => x.seq === seq)
    if (!read || !cycle) return c.json(NOT_FOUND, 404)
    const days = cycleDays(read.parts, await deps.repos.ibDayLogRepo.listLight(read.run.id), cycle)
    return c.json(jsonBig({
      days: days.slice(offset, offset + limit).map((d) => ({ ...d, sent: d.sent.map((s) => ({ ...s, at: isoOf(s.at) })) })),
      total: days.length,
    }))
  })

  r.get('/runs/:id/cycles/:seq/days/:date', async (c) => {
    const date = c.req.param('date')
    const read = realDay(date) ? await partsOf(c.req.param('id')) : null
    const seq = seqOf(c.req.param('seq'))
    const cycle = read === null || seq === null ? undefined : read.parts.cycles.find((x) => x.seq === seq)
    if (!read || !cycle) return c.json(NOT_FOUND, 404)
    const detail = cycleDayDetail(read.parts, await deps.repos.ibDayLogRepo.listForDate(read.run.id, date), cycle, date)
    if (detail === null) return c.json(NOT_FOUND, 404)
    return c.json(jsonBig({ ...detail, rows: detail.rows.map((row) => ({ ...row, at: isoOf(row.at) })) }))
  })
  return r
}
