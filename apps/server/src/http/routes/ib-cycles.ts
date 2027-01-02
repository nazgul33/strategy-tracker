import { Hono } from 'hono'
import { jsonBig, type HttpDeps } from '../app'
import { INT32_MAX } from '../../domain/int32'
import { DEFAULT_PAGE, MAX_PAGE, parseId, wholeIn } from '../params'
import { ibRunParam } from './ib-entries'
import { cycleDayDetail } from '../../domain/ib/cycle-day-detail'
import { cycleDays, cycleList } from '../../domain/ib/cycle-days'
import { storedDaysOf } from '../../domain/ib/day-plan'
import { nyNowOf, orderDay } from '../../domain/ib/order-day'
import { openedParts } from '../../domain/ib/read-open'
import { realDay } from '../../sim/ib-sim-run'

const NOT_FOUND = { error: 'not found' }

const isoOf = (at: number): string => new Date(at * 1000).toISOString()

/** The cycle view of an IB run: its cycles with their figures, a cycle's days newest first, and a day's detail. */
export function ibCyclesRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  const partsOf = async (id: string) => {
    const run = await ibRunParam(deps, id)
    return run === null ? null : { run, parts: await openedParts(run, deps.repos, orderDay(nyNowOf(deps))) }
  }
  const seqOf = (raw: string): number | null => {
    const seq = parseId(raw)
    return seq !== null && seq <= INT32_MAX ? seq : null
  }

  r.get('/runs/:id/cycles', async (c) => {
    const read = await partsOf(c.req.param('id'))
    if (!read) return c.json(NOT_FOUND, 404)
    const record = await deps.repos.ibSettleRepo.latestForCycle(read.run.id, read.parts.cycles.at(-1)!.id)
    return c.json(jsonBig(cycleList(read.parts, await deps.repos.ibDayLogRepo.listLight(read.run.id), record?.endedCycle === true)))
  })

  r.get('/runs/:id/cycles/:seq/days', async (c) => {
    const offset = wholeIn(c.req.query('offset'), 0, 0, INT32_MAX)
    const limit = wholeIn(c.req.query('limit'), DEFAULT_PAGE, 1, MAX_PAGE)
    if (offset === null) return c.json({ error: 'invalid offset' }, 400)
    if (limit === null) return c.json({ error: 'invalid limit' }, 400)
    const seq = seqOf(c.req.param('seq'))
    const read = seq === null ? null : await partsOf(c.req.param('id'))
    const cycle = read === null ? undefined : read.parts.cycles.find((x) => x.seq === seq)
    if (!read || !cycle) return c.json(NOT_FOUND, 404)
    // Read from the shown cycle's start: `parts.plans` and `parts.cancelled` start at the latest cycle's.
    const [lights, plans, marks] = await Promise.all([
      deps.repos.ibDayLogRepo.listLight(read.run.id), deps.repos.ibDayPlanRepo.listFrom(read.run.id, cycle.startDate),
      deps.repos.ibDayCancelRepo.listFrom(read.run.id, cycle.startDate),
    ])
    const days = cycleDays(read.parts, lights, { plans: storedDaysOf(plans), cancelled: marks.map((m) => m.tradeDate) }, cycle)
    return c.json(jsonBig({
      days: days.slice(offset, offset + limit).map((d) => ({ ...d, sent: d.sent.map((s) => ({ ...s, at: isoOf(s.at) })) })),
      total: days.length,
    }))
  })

  r.get('/runs/:id/cycles/:seq/days/:date', async (c) => {
    const date = c.req.param('date')
    const seq = seqOf(c.req.param('seq'))
    const read = seq === null || !realDay(date) ? null : await partsOf(c.req.param('id'))
    const cycle = read === null ? undefined : read.parts.cycles.find((x) => x.seq === seq)
    if (!read || !cycle) return c.json(NOT_FOUND, 404)
    const [rows, parts, cancel, voided] = await Promise.all([
      deps.repos.ibDayLogRepo.listForDate(read.run.id, date), deps.repos.ibDayPlanRepo.forDates(read.run.id, [date]),
      deps.repos.ibDayCancelRepo.get(read.run.id, date), deps.repos.ibDayPlanRepo.voidedParts(read.run.id, date),
    ])
    const detail = cycleDayDetail(read.parts, rows, { parts, cancel, voided }, cycle, date)
    if (detail === null) return c.json(NOT_FOUND, 404)
    return c.json(jsonBig({ ...detail, rows: detail.rows.map((row) => ({ ...row, at: isoOf(row.at) })) }))
  })
  return r
}
