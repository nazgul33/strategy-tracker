import { Hono } from 'hono'
import type { HttpDeps } from '../app'
import { parseId } from '../params'

/** A stored screenshot's bytes (the shared Vision review routes are in `vision-reviews.ts`). */
export function visionReviewRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  const { captureImageRepo } = deps.repos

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
