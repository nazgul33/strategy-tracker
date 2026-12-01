import { Hono } from 'hono'
import { jsonBig, type HttpDeps } from '../app'
import { parseId } from '../params'
import { KEPT_LIMIT, visionReviewEntries } from './vision-review-entries'

/** The kept IB screenshots with what was read and what was booked, and their removal; the image itself comes from `GET /api/captures/:id/image`. */
export function ibVisionReviewRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  const { captureImageRepo, ibVisionReviewRepo } = deps.repos

  r.get('/vision-reviews', async (c) => {
    const kept = await captureImageRepo.listKeptIb(KEPT_LIMIT)
    const reviews = await ibVisionReviewRepo.listForCaptures(kept.map((k) => k.captureId))
    return c.json(jsonBig({ entries: visionReviewEntries(kept, reviews) }))
  })

  // Only a kept image that has an IB record can be discarded here.
  r.delete('/vision-reviews/:captureId', async (c) => {
    const captureId = parseId(c.req.param('captureId'))
    if (captureId === null || !(await ibVisionReviewRepo.discard(captureId))) return c.json({ error: 'not-found' }, 404)
    return c.json({ ok: true })
  })

  return r
}
