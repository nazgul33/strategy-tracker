import { Hono } from 'hono'
import { jsonBig, type HttpDeps } from '../app'
import { parseId } from '../params'
import { KEPT_LIMIT, visionReviewEntries } from './vision-review-entries'

export function visionReviewRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  const { captureImageRepo, visionReviewRepo } = deps.repos

  r.get('/vision-reviews', async (c) => {
    const kept = await captureImageRepo.listKept(KEPT_LIMIT)
    const reviews = await visionReviewRepo.listForCaptures(kept.map((k) => k.captureId))
    const entries = visionReviewEntries(kept, reviews)
    return c.json(jsonBig({ entries }))
  })

  // Only a kept image that has a mean reversion record can be discarded here: an unkept one is still
  // the evidence for a pending row and is swept by the review lifecycle, not by the operator.
  r.delete('/vision-reviews/:captureId', async (c) => {
    const captureId = parseId(c.req.param('captureId'))
    if (captureId === null || !(await captureImageRepo.discard(captureId))) return c.json({ error: 'not-found' }, 404)
    return c.json({ ok: true })
  })

  r.get('/captures/:id/image', async (c) => {
    const id = parseId(c.req.param('id'))
    const image = id !== null ? await captureImageRepo.getBytes(id) : null
    if (!image) return c.json({ error: 'not-found' }, 404)
    return new Response(new Uint8Array(image.bytes), {
      headers: {
        'Content-Type': image.mime,
        'Cache-Control': 'private, max-age=300',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  })

  return r
}
