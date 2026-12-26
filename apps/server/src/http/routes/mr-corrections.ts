import { Hono } from 'hono'
import { DomainError, type ISODate } from '@st/core'
import type { BookingDeps } from '../../domain/mr/booking'
import { applyMrCorrection, dismissMrCorrection, listOpenMrCorrections } from '../../domain/mr/corrections'
import { jsonBig, type HttpDeps } from '../app'
import { fillBookingDeps } from '../mr-booking-deps'
import { parseId } from '../params'
import { isSplitConflict } from '../split-conflict'

// Review of capture-proposed fill corrections. Auth is handled by the app-level middleware.
export function mrCorrectionsRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  const bookingDeps = (): BookingDeps => ({ repos: deps.repos, today: deps.today() as ISODate })
  const failure = (c: any, e: unknown) => {
    if (!(e instanceof DomainError)) throw e
    if (e.kind === 'correction-not-found') return c.json({ error: e.kind }, 404)
    if (e.kind === 'correction-not-open' || e.kind === 'correction-stale' || e.kind === 'run-closed' || isSplitConflict(e)) return c.json({ error: e.kind }, 409)
    return c.json({ error: e.kind }, 422)
  }

  r.get('/corrections', async (c) => c.json(jsonBig(await listOpenMrCorrections(bookingDeps()))))

  r.post('/corrections/:id/apply', async (c) => {
    const id = parseId(c.req.param('id'))
    if (id === null) return c.json({ error: 'correction-not-found' }, 404)
    try {
      const { deltaCents } = await applyMrCorrection(id, fillBookingDeps(deps))
      return c.json({ ok: true, deltaCents })
    } catch (e) {
      return failure(c, e)
    }
  })

  r.post('/corrections/:id/dismiss', async (c) => {
    const id = parseId(c.req.param('id'))
    if (id === null) return c.json({ error: 'correction-not-found' }, 404)
    try {
      await dismissMrCorrection(id, bookingDeps())
      return c.json({ ok: true })
    } catch (e) {
      return failure(c, e)
    }
  })
  return r
}
