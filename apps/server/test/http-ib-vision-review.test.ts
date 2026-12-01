import { describe, test, expect } from 'bun:test'
import { createApp } from '../src/http/app'
import type { IbVisionReviewRow } from '../src/domain/ib/repo-types'
import type { VisionReviewRow } from '../src/domain/vision-review'
import { makeFakes, makeDeps, loginAs } from './http-fakes'

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0x10])

let nextId = 0
function ibReview(captureId: number, pendingFillId: number, extra: Partial<IbVisionReviewRow> = {}): IbVisionReviewRow {
  return {
    id: ++nextId, runId: 200_001, captureId, pendingFillId, ticker: 'TQQQ', outcome: 'confirmed',
    detectedSide: 'buy', detectedShares: 3, detectedPrice: 451_000n, detectedFilledOn: '2026-12-03', detectedFee: null,
    finalSide: 'buy', finalShares: 2, finalPrice: 451_500n, finalFilledOn: '2026-12-03', finalFee: 7,
    edited: true, feeOverridden: false, createdAt: '2026-12-03 10:00:00', ...extra,
  }
}
const mrReview = (captureId: number, pendingFillId: number): VisionReviewRow => ({
  id: pendingFillId, runId: 1, captureId, pendingFillId, ticker: 'AAPL', outcome: 'confirmed',
  detectedSide: 'buy', detectedShares: 3, detectedPrice: 100000n, detectedFilledOn: '2026-11-10', detectedFee: null,
  finalSide: 'buy', finalShares: 2, finalPrice: 100000n, finalFilledOn: '2026-11-10', finalFee: 7,
  edited: true, feeOverridden: false, createdAt: '2026-11-10 10:00:00',
})

async function setup() {
  const f = makeFakes()
  const app = createApp(makeDeps(f))
  const auth = await loginAs(app)
  const keep = async (captureId: number, createdAt: string, mime = 'image/png') => {
    await f.repos.captureImageRepo.insertIgnore({ captureId, mime, bytes: PNG, byteLen: PNG.length })
    await f.repos.captureImageRepo.setKeep(captureId)
    f.captureImages.find((x) => x.captureId === captureId)!.createdAt = createdAt
  }
  const get = async (path: string) => (await app.request(path, { headers: auth })).json()
  const del = (path: string) => app.request(path, { method: 'DELETE', headers: auth })
  return { f, app, auth, keep, get, del }
}

describe('http IB vision reviews', () => {
  test('GET /api/ib/vision-reviews is empty when nothing is kept', async () => {
    const { f, get } = await setup()
    await f.repos.captureImageRepo.insertIgnore({ captureId: 1, mime: 'image/png', bytes: PNG, byteLen: PNG.length })
    f.ib.visionReviews.push(ibReview(1, 10))
    expect(await get('/api/ib/vision-reviews')).toEqual({ entries: [] })
  })

  test('lists kept captures newest first, their fills oldest first, a rejected fill with no final, prices as decimal strings', async () => {
    const { f, get, keep } = await setup()
    await keep(1, '2026-12-03 09:00:00')
    await keep(2, '2026-12-05 09:00:00', 'image/jpeg')
    f.ib.visionReviews.push(
      ibReview(1, 11, { createdAt: '2026-12-03 10:00:00' }),
      ibReview(2, 20, { ticker: 'SOXL', runId: 200_002, createdAt: '2026-12-05 10:00:00' }),
      ibReview(1, 12, { outcome: 'rejected', edited: false, finalSide: null, finalShares: null, finalPrice: null, finalFilledOn: null, finalFee: null, createdAt: '2026-12-04 10:00:00' }),
      ibReview(1, 10, { createdAt: '2026-12-03 10:00:00' }),
    )
    const { entries } = await get('/api/ib/vision-reviews')
    expect(entries.map((e: any) => e.captureId)).toEqual([2, 1])
    expect(entries[0]).toMatchObject({ captureId: 2, runId: 200_002, ticker: 'SOXL', mime: 'image/jpeg', byteLen: PNG.length, createdAt: '2026-12-05 09:00:00' })
    expect(Object.keys(entries[0]).sort()).toEqual(['byteLen', 'captureId', 'createdAt', 'fills', 'mime', 'runId', 'ticker'])
    const fills = entries[1].fills
    expect(fills.map((x: any) => x.outcome)).toEqual(['confirmed', 'confirmed', 'rejected'])
    expect(fills[0].id).toBeLessThan(fills[1].id)
    expect(fills[0]).toEqual({
      id: expect.any(Number), outcome: 'confirmed', edited: true, feeOverridden: false,
      detected: { side: 'buy', shares: 3, price: '451000', filledOn: '2026-12-03', fee: null },
      final: { side: 'buy', shares: 2, price: '451500', filledOn: '2026-12-03', fee: 7 },
    })
    expect(fills[2].final).toBeNull()
  })

  test('a kept image with no IB record is not listed', async () => {
    const { get, keep } = await setup()
    await keep(1, '2026-12-03 09:00:00')
    expect(await get('/api/ib/vision-reviews')).toEqual({ entries: [] })
  })

  test('DELETE /api/ib/vision-reviews/:captureId removes the image and its records, and only that capture\'s', async () => {
    const { f, keep, del } = await setup()
    await keep(1, '2026-12-03 09:00:00')
    await keep(2, '2026-12-04 09:00:00')
    f.ib.visionReviews.push(ibReview(1, 10), ibReview(1, 11), ibReview(2, 20))
    const res = await del('/api/ib/vision-reviews/1')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(f.captureImages.map((x) => x.captureId)).toEqual([2])
    expect(f.ib.visionReviews.map((x) => x.captureId)).toEqual([2])
  })

  test('DELETE 404s for an unknown capture, an unkept one and a non-canonical id, and deletes nothing', async () => {
    const { f, keep, del } = await setup()
    await keep(2, '2026-12-04 09:00:00')
    f.ib.visionReviews.push(ibReview(2, 20))
    await f.repos.captureImageRepo.insertIgnore({ captureId: 3, mime: 'image/png', bytes: PNG, byteLen: PNG.length })
    f.ib.visionReviews.push(ibReview(3, 30))
    for (const id of ['99', '3', '0x2', '02', 'abc']) {
      const res = await del(`/api/ib/vision-reviews/${id}`)
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual({ error: 'not-found' })
    }
    expect(f.captureImages.map((x) => x.captureId)).toEqual([2, 3])
    expect(f.ib.visionReviews).toHaveLength(2)
  })

  test('DELETE 404s for a kept capture that has no IB record (a mean reversion one), and deletes nothing', async () => {
    const { f, keep, del } = await setup()
    await keep(1, '2026-11-10 09:00:00')
    f.visionReviews.push(mrReview(1, 10))
    const res = await del('/api/ib/vision-reviews/1')
    expect(res.status).toBe(404)
    expect(f.captureImages).toHaveLength(1)
    expect(f.visionReviews).toHaveLength(1)
  })

  test('the routes require credentials', async () => {
    const { app } = await setup()
    expect((await app.request('/api/ib/vision-reviews')).status).toBe(401)
    expect((await app.request('/api/ib/vision-reviews/1', { method: 'DELETE' })).status).toBe(401)
  })
})

describe('the two Vision review pages stay apart (http)', () => {
  test('GET /api/vision-reviews does not list an IB capture, and the IB list does not list an MR one', async () => {
    const { f, get, keep } = await setup()
    await keep(1, '2026-11-10 09:00:00')
    await keep(2, '2026-12-03 09:00:00')
    f.visionReviews.push(mrReview(1, 10))
    f.ib.visionReviews.push(ibReview(2, 20))
    expect((await get('/api/vision-reviews')).entries.map((e: any) => e.captureId)).toEqual([1])
    expect((await get('/api/ib/vision-reviews')).entries.map((e: any) => e.captureId)).toEqual([2])
  })

  test('DELETE /api/vision-reviews/:captureId of an IB kept capture answers 404 and leaves the image and its records', async () => {
    const { f, keep, del } = await setup()
    await keep(2, '2026-12-03 09:00:00')
    f.ib.visionReviews.push(ibReview(2, 20))
    const res = await del('/api/vision-reviews/2')
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not-found' })
    expect(f.captureImages.map((x) => x.captureId)).toEqual([2])
    expect(f.ib.visionReviews).toHaveLength(1)
  })

  test('the image of a kept IB capture is still served by the shared image route', async () => {
    const { f, app, auth, keep } = await setup()
    await keep(2, '2026-12-03 09:00:00')
    f.ib.visionReviews.push(ibReview(2, 20))
    expect((await app.request('/api/captures/2/image', { headers: auth })).status).toBe(200)
  })
})
