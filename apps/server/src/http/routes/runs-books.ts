import { Hono } from 'hono'
import { DomainError } from '@st/core'
import { manualFill } from '../../domain/booking'
import type { RawFill } from '@st/ingest'
import { jsonBig, type HttpDeps } from '../app'
import { fillBookingDeps } from '../booking-deps'
import { parseId } from '../params'
import { refusalStatus } from '../split-conflict'

export function runsBooksRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  r.get('/runs/:id/orders', async (c) => {
    const id = parseId(c.req.param('id'))
    if (id === null) return c.json([])
    const date = c.req.query('date')
    const rows = await deps.repos.orderRepo.listForRun(id, date)
    return c.json(jsonBig(rows))
  })
  r.get('/runs/:id/fills', async (c) => {
    const id = parseId(c.req.param('id'))
    if (id === null) return c.json([])
    const rows = await deps.repos.fillRepo.listForRun(id)
    return c.json(jsonBig(rows))
  })
  r.get('/runs/:id/notifications', async (c) => {
    const id = parseId(c.req.param('id'))
    if (id === null) return c.json([])
    const rows = await deps.repos.notificationRepo.listForRun(id)
    return c.json(rows)
  })
  r.post('/runs/:id/fills', async (c) => {
    const id = parseId(c.req.param('id'))
    const body = await c.req.json().catch(() => ({}))
    if (id === null || !(await deps.repos.runRepo.get(id))) return c.json({ error: 'not found' }, 404)
    // Type-level cast only: a legacy client's `ticker` key survives at runtime on purpose so old web bundles keep working;
    // manualFill ignores it and stamps the run's ticker (pinned by booking.test.ts and http.test.ts).
    const fill = body as Omit<RawFill, 'ticker'> & { filledOn: string }
    try {
      await manualFill(id, fill, fillBookingDeps(deps))
    } catch (e: any) {
      if (e instanceof DomainError) return c.json({ error: e.kind }, refusalStatus(e))
      return c.json({ error: e?.message ?? 'error' }, 422)
    }
    return c.json({ ok: true })
  })

  return r
}
