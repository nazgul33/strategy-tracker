import { Hono } from 'hono'
import { jsonBig, type HttpDeps } from '../app'
import { parseId } from '../params'
import { KEPT_LIMIT, visionReviewEntries } from './vision-review-entries'
import type { PendingStrategy } from '../../domain/vision-records-types'

const STRATEGIES: readonly PendingStrategy[] = ['mr', 'ib', 'vr']

/**
 * The Vision review page's routes, the same for every strategy: the kept screenshots of a strategy with what was read and what was decided,
 * and the removal of a kept screenshot's image (calls, reads and decisions stay). The image itself comes from `GET /api/captures/:id/image`.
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

  // Only a kept image can be deleted here: an unkept one is still the evidence for a waiting row and goes by the image rule.
  r.delete('/vision-reviews/:captureId', async (c) => {
    const captureId = parseId(c.req.param('captureId'))
    const result = captureId === null ? 'not-found' : await captureImageRepo.discard(captureId)
    if (result === 'not-found') return c.json({ error: 'not-found' }, 404)
    if (result === 'sample-marked') return c.json({ error: 'sample-marked' }, 409)
    return c.json({ ok: true })
  })

  return r
}
