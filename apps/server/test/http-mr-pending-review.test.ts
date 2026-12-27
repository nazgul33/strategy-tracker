import { describe, test, expect } from 'bun:test'
import { feeCents } from '@st/core/money'
import { createApp } from '../src/http/app'
import { makeFakes, makeDeps, json, loginAs, createRun } from './http-fakes'
import type { NewCaptureRead } from '../src/domain/vision-records-types'

describe('http pending: vision review surface', () => {
  async function setup(costPpm = 5000) {
    const f = makeFakes()
    const app = createApp(makeDeps(f))
    const auth = await loginAs(app)
    const runId = await createRun(app, auth, { name: 'r', ticker: 'AAPL', costPpm, poolCents: 1000000 })
    // `read` is what vision read for the row (its capture_reads row); none for a row from before reads were recorded.
    const addPending = async (extra: Record<string, unknown> = {}, read: Partial<NewCaptureRead> | null = null) => {
      const id = await f.repos.pendingRepo.insert({ runId, captureId: null, bucketIdx: null, side: 'buy', ticker: 'AAPL', shares: 3, price: 100000n, fee: read === null ? null : (read.fee === undefined ? 12 : read.fee), filledOn: '2026-11-10', status: 'pending', ...extra })
      if (read !== null) {
        await f.records.captureReadRepo.insertMany([{
          visionCallId: 1, captureId: (extra.captureId as number | null | undefined) ?? null, position: id, side: 'buy', ticker: 'AAPL', shares: 3, price: 100000n, fee: 12, filledOn: '2026-11-10', orderType: null, orderPrice: null, orderPriceRead: false,
          orderedShares: null, orderTime: null, disposition: 'row', pendingStrategy: 'mr', pendingId: id, correctionId: null, cites: null, setAsideUntil: null, ...read,
        }])
      }
      return id
    }
    const addImage = (captureId: number) => f.repos.captureImageRepo.insertIgnore({ captureId, mime: 'image/png', bytes: Buffer.from('png-bytes'), byteLen: 9 })
    const post = (path: string, body?: unknown) => app.request(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body), headers: { ...json, ...auth } })
    return { f, app, auth, runId, addPending, addImage, post }
  }

  test('GET /api/mr/pending exposes hasImage and what was read (the row\'s read), never the image bytes', async () => {
    const { app, auth, addPending, addImage } = await setup()
    await addImage(7)
    await addPending({ captureId: 7 }, {})
    await addPending({ captureId: 8 }, {})
    await addPending({ captureId: null }, {})
    const text = await (await app.request('/api/mr/pending', { headers: auth })).text()
    expect(text).not.toContain('bytes')
    expect(text).not.toContain('png-bytes')
    const rows = JSON.parse(text)
    expect(rows.map((r: any) => r.hasImage)).toEqual([true, false, false])
    expect(rows[0].detected).toEqual({ side: 'buy', shares: 3, price: '100000', filledOn: '2026-11-10', fee: 12, orderType: null, orderPrice: null, orderedShares: null })
    expect(rows[0].edited).toBe(false)
    expect(rows[0].price).toBe('100000')
    expect(rows[0].shares).toBe(3)
  })

  test('GET /api/mr/pending lists detected as it was read: the order columns, a null date and fee that vision did not read, null with no read', async () => {
    const { app, auth, addPending } = await setup()
    await addPending({ captureId: 7 }, { side: 'sell', orderType: '매도/보통(지정가)', orderPrice: 640700n, orderPriceRead: true, orderedShares: 44, orderTime: '22:00:25' })
    await addPending({ captureId: 8 }, { filledOn: null, fee: null })
    // a row from before reads were recorded
    await addPending({ captureId: 9 })
    const rows = await (await app.request('/api/mr/pending', { headers: auth })).json()
    expect(rows[0].detected).toMatchObject({ orderType: '매도/보통(지정가)', orderPrice: '640700', orderedShares: 44 })
    expect(Object.keys(rows[0]).filter((k) => k.startsWith('detected') && k !== 'detected')).toEqual([])
    expect(rows[1].detected).toEqual({ side: 'buy', shares: 3, price: '100000', filledOn: null, fee: null, orderType: null, orderPrice: null, orderedShares: null })
    expect(rows[1].edited).toBe(false)
    expect(rows[2].detected).toBeNull()
    expect(rows[2].edited).toBe(false)
  })

  test('GET /api/mr/pending exposes the run cost ppm so the client can derive a fee as qty and price change', async () => {
    const { app, auth, addPending } = await setup(5000)
    await addPending({ captureId: 7 }, {})
    const rows = await (await app.request('/api/mr/pending', { headers: auth })).json()
    expect(rows[0].costPpm).toBe(5000)
    expect(rows[0]).not.toHaveProperty('autoFeeCents')
  })

  test('POST confirm forwards the side and feeCents overrides; feeCents null recomputes the fee from the run cost ppm', async () => {
    const { f, addPending, post } = await setup(5000)
    const sold = await addPending({ side: 'sell' })
    expect((await post(`/api/mr/pending/${sold}/confirm`, { overrides: { side: 'buy', feeCents: 42 } })).status).toBe(200)
    expect(f.fills.map((x) => [x.side, x.fee])).toEqual([['buy', 42]])
    const pid = await addPending({ fee: 99 })
    expect((await post(`/api/mr/pending/${pid}/confirm`, { overrides: { feeCents: null } })).status).toBe(200)
    expect(f.fills[1].fee).toBe(feeCents(100000n, 3, 5000))
  })

  test('POST confirm or reject with keepImage true answers ok and nothing else, keeps the image and records the decision', async () => {
    for (const [action, outcome] of [['confirm', 'confirmed'], ['reject', 'rejected']] as const) {
      const { f, addPending, addImage, post } = await setup()
      await addImage(7)
      const pid = await addPending({ captureId: 7 }, {})
      const res = await post(`/api/mr/pending/${pid}/${action}`, { keepImage: true })
      expect([action, res.status, await res.json()]).toEqual([action, 200, { ok: true }])
      expect([action, f.captureImages.map((i) => i.keep)]).toEqual([action, [true]])
      expect([action, f.records.decisions.map((d) => d.outcome)]).toEqual([action, [outcome]])
    }
  })

  test('POST confirm without keepImage, or reject without a body, drops the image; the confirm keeps its decision', async () => {
    const { f, addPending, addImage, post } = await setup()
    await addImage(7)
    await addImage(8)
    const confirmId = await addPending({ captureId: 7 }, {})
    const rejectId = await addPending({ captureId: 8 })
    expect((await post(`/api/mr/pending/${confirmId}/confirm`, { overrides: { shares: 2 } })).status).toBe(200)
    expect(f.captureImages.map((i) => i.captureId)).toEqual([8])
    expect(f.records.decisions).toHaveLength(1)
    expect(f.records.decisions[0]!.final).toMatchObject({ shares: 2 })
    expect((await post(`/api/mr/pending/${rejectId}/reject`)).status).toBe(200)
    expect(f.captureImages).toHaveLength(0)
  })
})
