import { Hono } from 'hono'
import { jsonBig, type HttpDeps } from '../app'
import { parseId } from '../params'
import { maskRects, type MaskRect } from '../../domain/mask-rects'
import { sampleFill } from '../../domain/vision-samples'
import { todayEt } from '../../domain/ny-time'
import { utcStampDate } from '../../db/utc-stamp'
import type { CaptureReadRow } from '../../domain/vision-records-types'

/** How many rectangles one masking request may carry. */
export const MAX_MASK_RECTS = 100

const isId = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0

function rectsOf(body: unknown): MaskRect[] | null {
  const rects = (body as { rects?: unknown } | null)?.rects
  if (!Array.isArray(rects) || rects.length === 0 || rects.length > MAX_MASK_RECTS) return null
  const ok = rects.every((r) => Array.isArray(r) && r.length === 4 && r.every((n) => typeof n === 'number' && Number.isFinite(n)))
  return ok ? (rects as MaskRect[]) : null
}

/**
 * The test-sample routes of the Vision review page: the reads a screenshot's popup lists, marking and unmarking a kept screenshot as a
 * sample (the image stays, and a marked one cannot be deleted), masking rectangles the owner drew (the stored bytes are replaced; the original
 * is kept nowhere), and the list `scripts/pull-vision-samples.ts` reads. The server never writes into the repository: samples leave only by that script.
 */
export function visionSamplesRouter(deps: HttpDeps): Hono {
  const r = new Hono()
  const { captureReadRepo, visionDecisionRepo, visionSampleRepo } = deps.repos

  // Every real read of the call that produced a capture (its siblings and the fills no capture took included), in the model's order.
  const readsOf = async (captureId: number, visionCallId: number | null): Promise<CaptureReadRow[]> => {
    const reads = visionCallId === null ? await captureReadRepo.listForCaptures([captureId]) : await captureReadRepo.listForCall(visionCallId)
    return reads.filter((x) => !x.legacy).sort((a, b) => a.position - b.position || a.id - b.id)
  }

  r.get('/vision-reviews/:captureId/sample-reads', async (c) => {
    const captureId = parseId(c.req.param('captureId'))
    const info = captureId === null ? null : await visionSampleRepo.imageOf(captureId)
    if (captureId === null || info === null) return c.json({ error: 'not-found' }, 404)
    const reads = await readsOf(captureId, info.visionCallId)
    const decisions = await visionDecisionRepo.latestForReads(reads.map((x) => x.id))
    return c.json(jsonBig({
      marked: info.marked,
      reads: reads.map((x) => {
        const d = decisions.get(x.id)
        return {
          id: x.id, disposition: x.disposition, outcome: d?.outcome ?? null, sampleExpected: x.sampleExpected,
          side: x.side, ticker: x.ticker, shares: x.shares, price: x.price, filledOn: x.filledOn, fee: x.fee,
          orderType: x.orderType, orderPrice: x.orderPriceRead ? x.orderPrice : null, orderedShares: x.orderedShares, orderTime: x.orderTime,
          final: d?.final == null ? null : { side: d.final.side, shares: d.final.shares, price: d.final.price, filledOn: d.final.filledOn, fee: d.final.fee },
        }
      }),
    }))
  })

  r.post('/vision-reviews/:captureId/sample', async (c) => {
    const captureId = parseId(c.req.param('captureId'))
    const info = captureId === null ? null : await visionSampleRepo.imageOf(captureId)
    if (captureId === null || info === null) return c.json({ error: 'not-found' }, 404)
    const asked = ((await c.req.json().catch(() => null)) as { reads?: unknown } | null)?.reads
    if (!Array.isArray(asked) || asked.length === 0 || !asked.every(isId)) return c.json({ error: 'invalid-reads' }, 400)
    const candidates = (await readsOf(captureId, info.visionCallId)).map((x) => x.id)
    if (!asked.every((id) => candidates.includes(id))) return c.json({ error: 'invalid-reads' }, 400)
    await visionSampleRepo.mark(captureId, candidates, [...new Set(asked)])
    return c.json({ ok: true })
  })

  r.delete('/vision-reviews/:captureId/sample', async (c) => {
    const captureId = parseId(c.req.param('captureId'))
    if (captureId === null || !(await visionSampleRepo.unmark(captureId))) return c.json({ error: 'not-found' }, 404)
    return c.json({ ok: true })
  })

  // Rectangles in the pixels of the image as shown (upright); the stored bytes are replaced (the copies of the same screenshot too) and `captures.masked` is set.
  r.post('/vision-reviews/:captureId/mask', async (c) => {
    const captureId = parseId(c.req.param('captureId'))
    if (captureId === null) return c.json({ error: 'not-found' }, 404)
    const rects = rectsOf(await c.req.json().catch(() => null))
    if (rects === null) return c.json({ error: 'invalid-rects' }, 400)
    const out = await visionSampleRepo.maskImage(captureId, async (image) => {
      const masked = await maskRects(image, rects)
      return 'error' in masked ? masked : { bytes: masked.bytes }
    })
    if ('ok' in out) return c.json({ ok: true })
    if (out.error === 'not-found') return c.json({ error: 'not-found' }, 404)
    return out.error === 'no-area' ? c.json({ error: 'invalid-rects' }, 400) : c.json({ error: 'undecodable' }, 422)
  })

  // The marked screenshots with the fills their reads are expected to give; the dev-side script pulls these.
  r.get('/vision-samples', async (c) => {
    const marked = await visionSampleRepo.listMarked()
    const samples = []
    for (const m of marked) {
      const reads = (await readsOf(m.captureId, m.visionCallId)).filter((x) => x.sampleExpected)
      const decisions = await visionDecisionRepo.latestForReads(reads.map((x) => x.id))
      samples.push({
        captureId: m.captureId, mime: m.mime, byteLen: m.byteLen, masked: m.masked, markedAt: m.markedAt, today: todayEt(utcStampDate(m.calledAt ?? m.markedAt)),
        imageUrl: `/api/captures/${m.captureId}/image`, fills: reads.map((x) => sampleFill(x, decisions.get(x.id))),
      })
    }
    return c.json(jsonBig({ samples }))
  })

  return r
}
