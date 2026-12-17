import { Hono } from 'hono'
import { jsonBig, type HttpDeps } from '../app'
import { parseId } from '../params'
import { KEPT_LIMIT, visionReviewEntries } from './vision-review-entries'
import type { PendingStrategy } from '../../domain/vision-records-types'
import { summarize } from '../../domain/vision-summary'
import { utcStampDate } from '../../db/utc-stamp'

const STRATEGIES: readonly PendingStrategy[] = ['mr', 'ib', 'vr']

/** The periods of the page: the last N days (24 hours each), or all time. */
const DAYS: Record<string, number | null> = { '7': 7, '30': 30, '90': 90, all: null }

const PLAIN_STAMP = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/

/** A bound of the summary's period: a plain UTC stamp or an ISO instant with its zone; null when absent, undefined when it is not a moment. */
function bound(text: string | undefined): Date | null | undefined {
  if (text === undefined) return null
  const d = PLAIN_STAMP.test(text) ? utcStampDate(text) : /^\d{4}-\d\d-\d\dT[\d:.]+(Z|[+-]\d\d:\d\d)$/.test(text) ? new Date(text) : new Date(NaN)
  return Number.isNaN(d.getTime()) ? undefined : d
}

/**
 * The Vision review page's routes, the same for every strategy: the kept screenshots of a strategy with what was read and what was decided,
 * and the removal of a kept screenshot's image (calls, reads and decisions stay) and the accuracy summary. The image itself comes from `GET /api/captures/:id/image`.
 */
export function visionReviewsRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  const { captureImageRepo, captureReadRepo, visionDecisionRepo } = deps.repos

  r.get('/vision-reviews', async (c) => {
    const strategy = c.req.query('strategy')
    if (!STRATEGIES.includes(strategy as PendingStrategy)) return c.json({ error: 'invalid-strategy' }, 400)
    const kept = await captureImageRepo.listKept(strategy as PendingStrategy, KEPT_LIMIT)
    const reads = await captureReadRepo.listForCaptures(kept.map((k) => k.captureId))
    const decisions = await visionDecisionRepo.latestForReads(reads.map((x) => x.id))
    return c.json(jsonBig({ entries: visionReviewEntries(kept, reads, decisions) }))
  })

  // The accuracy summary of a strategy's calls, reads and decisions from `from` to `to` (both optional), or `days=7|30|90|all`; it never reads an image, so deleting a card changes nothing.
  r.get('/vision-reviews/summary', async (c) => {
    const strategy = c.req.query('strategy')
    if (!STRATEGIES.includes(strategy as PendingStrategy)) return c.json({ error: 'invalid-strategy' }, 400)
    const days = c.req.query('days')
    if (days !== undefined) {
      // `days` counts back from now on the server's clock; it does not mix with a custom range.
      const span = Object.hasOwn(DAYS, days) ? DAYS[days] : undefined
      if (span === undefined || c.req.query('from') !== undefined || c.req.query('to') !== undefined) return c.json({ error: 'invalid-range' }, 400)
      return c.json(await summarize(strategy as PendingStrategy, span === null ? null : new Date(Date.now() - span * 86_400_000), null, deps.repos))
    }
    const from = bound(c.req.query('from'))
    const to = bound(c.req.query('to'))
    if (from === undefined || to === undefined || (from !== null && to !== null && from > to)) return c.json({ error: 'invalid-range' }, 400)
    return c.json(await summarize(strategy as PendingStrategy, from, to, deps.repos))
  })

  // Only a kept image can be deleted here: an unkept one is still the evidence for a waiting row and goes by the image rule. A kept one
  // that a waiting row of any strategy still points to is refused too (409 `rows-waiting`): the row shows that picture.
  r.delete('/vision-reviews/:captureId', async (c) => {
    const captureId = parseId(c.req.param('captureId'))
    const result = captureId === null ? 'not-found' : await captureImageRepo.discard(captureId)
    if (result === 'not-found') return c.json({ error: 'not-found' }, 404)
    if (result === 'sample-marked') return c.json({ error: 'sample-marked' }, 409)
    if (result === 'rows-waiting') return c.json({ error: 'rows-waiting' }, 409)
    return c.json({ ok: true })
  })

  return r
}
