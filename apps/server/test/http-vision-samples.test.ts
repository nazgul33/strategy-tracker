import { describe, test, expect } from 'bun:test'
import sharp from 'sharp'
import { createApp } from '../src/http/app'
import type { NewCaptureRead } from '../src/domain/vision-records-types'
import { makeFakes, makeDeps, json, loginAs } from './http-fakes'
import { FAKE_TX } from './vision-records-fakes'

const BASE: Omit<NewCaptureRead, 'visionCallId' | 'captureId'> = {
  position: 0, side: 'buy', ticker: 'SOXL', shares: 3, price: 560600n, fee: null, filledOn: '2026-11-10', orderType: '매수/LOC', orderPrice: 561900n, orderPriceRead: true,
  orderedShares: 3, orderTime: '21:44:34', disposition: 'row', pendingStrategy: null, pendingId: null, correctionId: null, cites: null, setAsideUntil: null,
}

async function png(width = 40, height = 30): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: { r: 200, g: 200, b: 200 } } }).png().toBuffer()
}

/** A kept capture 1 of one call with five reads: confirmed (edited), duplicate, rejected, other-ticker (no capture) and a row nobody decided. */
async function setup() {
  const f = makeFakes()
  const app = createApp(makeDeps(f))
  const auth = await loginAs(app)
  const bytes = await png()
  await f.repos.captureImageRepo.insertIgnore({ captureId: 1, mime: 'image/png', bytes, byteLen: bytes.length })
  await f.repos.captureImageRepo.setKeep(1)
  const callId = await f.records.visionCallRepo.insert({ source: 'telegram', purpose: 'read', strategy: 'mr', runId: 1, model: 'm', promptVersion: 'abcdef012345', outcome: 'ok', detail: null, fills: 5, ms: 5, imageHash: 'h1' })
  // 02:30 UTC on the 11th is 21:30 on the 10th in New York.
  f.records.calls[0]!.calledAt = '2026-12-11 02:30:00'
  const read = (over: Partial<NewCaptureRead>) => ({ ...BASE, visionCallId: callId, captureId: 1, ...over }) as NewCaptureRead
  const ids = await f.records.captureReadRepo.insertMany(FAKE_TX, [
    read({ position: 0 }),
    read({ position: 1, shares: 5, price: 600000n, disposition: 'duplicate' }),
    read({ position: 2, shares: 7, price: 610000n }),
    read({ position: 3, ticker: 'TQQQ', shares: 9, price: 700000n, captureId: null, disposition: 'other-ticker', orderPriceRead: false, orderPrice: null, orderType: null }),
    read({ position: 4, shares: 11, price: 620000n, filledOn: null }),
  ]) as number[]
  await f.records.visionDecisionRepo.insert(FAKE_TX, { readId: ids[0]!, captureId: 1, runId: 1, outcome: 'confirmed', final: { side: 'sell', shares: 2, price: 565000n, filledOn: '2026-11-11', fee: 7 }, feeOverridden: false })
  await f.records.visionDecisionRepo.insert(FAKE_TX, { readId: ids[2]!, captureId: 1, runId: 1, outcome: 'rejected', final: null, feeOverridden: false })
  const post = (path: string, body: unknown) => app.request(path, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return { f, app, auth, ids, bytes, post, del: (path: string) => app.request(path, { method: 'DELETE', headers: auth }), get: (path: string) => app.request(path, { headers: auth }) }
}

describe('http test samples: marking', () => {
  test('marking stores sample_marked_at and the chosen reads and keeps the image', async () => {
    const { f, ids, post } = await setup()
    // The image was not kept by a decision here: marking keeps it.
    await f.repos.captureImageRepo.deleteFor(1)
    await f.repos.captureImageRepo.insertIgnore({ captureId: 1, mime: 'image/png', bytes: Buffer.from([1]), byteLen: 1 })
    const res = await post('/api/vision-reviews/1/sample', { reads: [ids[0], ids[1]] })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(f.sampleMarked.has(1)).toBe(true)
    expect(f.captureImages[0]!.keep).toBe(true)
    expect(f.records.reads.map((r) => r.sampleExpected)).toEqual([true, true, false, false, false])
  })

  test('marking again replaces the chosen reads', async () => {
    const { f, ids, post } = await setup()
    await post('/api/vision-reviews/1/sample', { reads: [ids[0], ids[1]] })
    expect((await post('/api/vision-reviews/1/sample', { reads: [ids[4]] })).status).toBe(200)
    expect(f.records.reads.map((r) => r.sampleExpected)).toEqual([false, false, false, false, true])
  })

  test('marking is refused for an unknown capture, an empty or malformed list and a read of another call', async () => {
    const { f, ids, post } = await setup()
    const other = await f.records.visionCallRepo.insert({ source: 'web', purpose: 'read', strategy: 'mr', runId: 1, model: 'm', promptVersion: 'abcdef012345', outcome: 'ok', detail: null, fills: 1, ms: 5, imageHash: 'h2' })
    const [foreign] = await f.records.captureReadRepo.insertMany(FAKE_TX, [{ ...BASE, visionCallId: other, captureId: 2 }]) as [number]
    const expectCode = async (res: Response, status: number, error: string) => { expect(res.status).toBe(status); expect(await res.json()).toEqual({ error }) }
    await expectCode(await post('/api/vision-reviews/9/sample', { reads: [ids[0]] }), 404, 'not-found')
    await expectCode(await post('/api/vision-reviews/x/sample', { reads: [ids[0]] }), 404, 'not-found')
    await expectCode(await post('/api/vision-reviews/1/sample', { reads: [] }), 400, 'invalid-reads')
    await expectCode(await post('/api/vision-reviews/1/sample', { reads: 'all' }), 400, 'invalid-reads')
    await expectCode(await post('/api/vision-reviews/1/sample', { reads: [ids[0], 1.5] }), 400, 'invalid-reads')
    await expectCode(await post('/api/vision-reviews/1/sample', {}), 400, 'invalid-reads')
    await expectCode(await post('/api/vision-reviews/1/sample', { reads: [ids[0], foreign] }), 400, 'invalid-reads')
    expect(f.sampleMarked.size).toBe(0)
    expect(f.records.reads.some((r) => r.sampleExpected)).toBe(false)
  })

  test('a marked capture cannot be deleted from the page (409 sample-marked) until the mark is removed', async () => {
    const { f, ids, post, del } = await setup()
    await post('/api/vision-reviews/1/sample', { reads: [ids[0]] })
    const res = await del('/api/vision-reviews/1')
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'sample-marked' })
    expect(f.captureImages).toHaveLength(1)
    expect((await del('/api/vision-reviews/1/sample')).status).toBe(200)
    expect(f.sampleMarked.size).toBe(0)
    expect(f.records.reads.some((r) => r.sampleExpected)).toBe(false)
    expect(f.captureImages).toHaveLength(1)
    expect((await del('/api/vision-reviews/1')).status).toBe(200)
  })

  test('removing a mark that is not set is 404 not-found', async () => {
    const { del } = await setup()
    const res = await del('/api/vision-reviews/1/sample')
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not-found' })
  })

  test('every sample route needs the session', async () => {
    const { app } = await setup()
    for (const [method, path] of [['POST', '/api/vision-reviews/1/sample'], ['DELETE', '/api/vision-reviews/1/sample'], ['POST', '/api/vision-reviews/1/mask'], ['GET', '/api/vision-reviews/1/sample-reads'], ['GET', '/api/vision-samples']] as const) {
      expect((await app.request(path, { method })).status).toBe(401)
    }
  })
})

describe('http test samples: manual masking', () => {
  test('manual masking replaces the stored bytes; the original is not kept', async () => {
    const { f, app, post, bytes } = await setup()
    const res = await post('/api/vision-reviews/1/mask', { rects: [[5, 6, 10, 8], [30, 20, 100, 100]] })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    const stored = f.captureImages[0]!
    expect(stored.masked).toBe(true)
    expect(stored.bytes.equals(bytes)).toBe(false)
    expect(stored.byteLen).toBe(stored.bytes.length)
    const { data, info } = await sharp(stored.bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    const at = (x: number, y: number) => data[(y * info.width + x) * info.channels]
    expect([info.width, info.height]).toEqual([40, 30])
    expect([at(5, 6), at(14, 13), at(35, 25), at(39, 29)]).toEqual([0, 0, 0, 0])
    expect([at(4, 6), at(15, 6), at(5, 14), at(29, 20)]).toEqual([200, 200, 200, 200])
    // The route serves the replaced bytes and nothing else is left of the original.
    const image = await app.request('/api/captures/1/image', { headers: { ...(await loginAs(app)) } })
    expect(Buffer.from(await image.arrayBuffer()).equals(stored.bytes)).toBe(true)
  })

  test('the boxes also reach the copies of the same screenshot (same call, same bytes), and only those', async () => {
    const { f, post, bytes } = await setup()
    const other = await f.records.visionCallRepo.insert({ source: 'web', purpose: 'read', strategy: 'mr', runId: 2, model: 'm', promptVersion: 'abcdef012345', outcome: 'ok', detail: null, fills: 1, ms: 5, imageHash: 'h9' })
    const readOf = (visionCallId: number, captureId: number) => ({ ...BASE, visionCallId, captureId }) as NewCaptureRead
    await f.records.captureReadRepo.insertMany(FAKE_TX, [readOf(1, 2), readOf(1, 3), readOf(other, 4)])
    const different = await sharp({ create: { width: 40, height: 30, channels: 3, background: { r: 10, g: 20, b: 30 } } }).png().toBuffer()
    for (const [id, b] of [[2, bytes], [3, different], [4, bytes]] as const) await f.repos.captureImageRepo.insertIgnore({ captureId: id, mime: 'image/png', bytes: b, byteLen: b.length })
    expect((await post('/api/vision-reviews/1/mask', { rects: [[0, 0, 20, 10]] })).status).toBe(200)
    const [first, copy, odd, foreign] = [1, 2, 3, 4].map((id) => f.captureImages.find((x) => x.captureId === id)!)
    expect(first.bytes.equals(bytes)).toBe(false)
    expect(copy.bytes.equals(first.bytes)).toBe(true)
    expect([first.masked, copy.masked, odd.masked, foreign.masked]).toEqual([true, true, undefined, undefined])
    expect(copy.byteLen).toBe(first.byteLen)
    expect(odd.bytes.equals(different)).toBe(true)
    expect(foreign.bytes.equals(bytes)).toBe(true)
  })

  test('the rectangles must be a non-empty list of four finite numbers (at most 100) and cover some of the image', async () => {
    const { f, post, bytes } = await setup()
    const bad = async (body: unknown, status: number, error: string) => {
      const res = await post('/api/vision-reviews/1/mask', body)
      expect([res.status, await res.json()]).toEqual([status, { error }])
    }
    await bad({}, 400, 'invalid-rects')
    await bad({ rects: [] }, 400, 'invalid-rects')
    await bad({ rects: [[1, 2, 3]] }, 400, 'invalid-rects')
    await bad({ rects: [[1, 2, 3, 'x']] }, 400, 'invalid-rects')
    await bad({ rects: Array.from({ length: 101 }, () => [0, 0, 1, 1]) }, 400, 'invalid-rects')
    await bad({ rects: [[500, 500, 10, 10]] }, 400, 'invalid-rects')
    expect(f.captureImages[0]!.bytes.equals(bytes)).toBe(true)
    expect(f.captureImages[0]!.masked).toBeUndefined()
  })

  test('an unknown capture is 404 and an image that cannot be decoded is 422 undecodable, left as it is', async () => {
    const { f, post } = await setup()
    expect((await post('/api/vision-reviews/9/mask', { rects: [[0, 0, 5, 5]] })).status).toBe(404)
    f.captureImages[0]!.bytes = Buffer.from([1, 2, 3])
    const res = await post('/api/vision-reviews/1/mask', { rects: [[0, 0, 5, 5]] })
    expect([res.status, await res.json()]).toEqual([422, { error: 'undecodable' }])
    expect(f.captureImages[0]!.bytes.equals(Buffer.from([1, 2, 3]))).toBe(true)
  })
})

describe('http test samples: the popup list and the sample list', () => {
  test('GET sample-reads lists every read of the capture\'s call, with its decision and whether it is expected', async () => {
    const { ids, get, post } = await setup()
    const first = await (await get('/api/vision-reviews/1/sample-reads')).json()
    expect(first.marked).toBe(false)
    expect(first.reads.map((r: any) => [r.id, r.disposition, r.outcome, r.sampleExpected])).toEqual([
      [ids[0], 'row', 'confirmed', false], [ids[1], 'duplicate', null, false], [ids[2], 'row', 'rejected', false], [ids[3], 'other-ticker', null, false], [ids[4], 'row', null, false],
    ])
    expect(first.reads[0]).toEqual({
      id: ids[0], disposition: 'row', outcome: 'confirmed', sampleExpected: false, side: 'buy', ticker: 'SOXL', shares: 3, price: '560600', filledOn: '2026-11-10', fee: null,
      orderType: '매수/LOC', orderPrice: '561900', orderedShares: 3, orderTime: '21:44:34',
      final: { side: 'sell', shares: 2, price: '565000', filledOn: '2026-11-11', fee: 7 },
    })
    await post('/api/vision-reviews/1/sample', { reads: [ids[1]] })
    const second = await (await get('/api/vision-reviews/1/sample-reads')).json()
    expect([second.marked, second.reads.map((r: any) => r.sampleExpected)]).toEqual([true, [false, true, false, false, false]])
    expect((await get('/api/vision-reviews/9/sample-reads')).status).toBe(404)
  })

  test('GET /api/vision-samples lists expected fills per spec 6: a confirmed read as booked, others as read, unticked reads left out', async () => {
    const { ids, get, post } = await setup()
    expect(await (await get('/api/vision-samples')).json()).toEqual({ samples: [] })
    await post('/api/vision-reviews/1/sample', { reads: [ids[0], ids[1], ids[3], ids[4]] })
    const { samples } = await (await get('/api/vision-samples')).json()
    expect(samples).toEqual([{
      captureId: 1, mime: 'image/png', byteLen: expect.any(Number), markedAt: '2026-12-13 10:00:00', today: '2026-12-10', masked: false, imageUrl: '/api/captures/1/image',
      fills: [
        { side: 'sell', ticker: 'SOXL', shares: 2, price: '56.50', date: '2026-11-11', orderType: '매수/LOC', orderPrice: '56.19', orderedShares: 3, orderTime: '21:44:34' },
        { side: 'buy', ticker: 'SOXL', shares: 5, price: '60.00', date: '2026-11-10', orderType: '매수/LOC', orderPrice: '56.19', orderedShares: 3, orderTime: '21:44:34' },
        { side: 'buy', ticker: 'TQQQ', shares: 9, price: '70.00', date: '2026-11-10', orderType: null, orderPrice: null, orderedShares: 3, orderTime: '21:44:34' },
        { side: 'buy', ticker: 'SOXL', shares: 11, price: '62.00', date: null, orderType: '매수/LOC', orderPrice: '56.19', orderedShares: 3, orderTime: '21:44:34' },
      ],
    }])
  })
})
