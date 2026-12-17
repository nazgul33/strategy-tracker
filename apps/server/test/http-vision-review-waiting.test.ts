import { describe, test, expect } from 'bun:test'
import { createApp } from '../src/http/app'
import { makeFakes, makeDeps, loginAs } from './http-fakes'

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0x10])
const NONE = { decision: null, keepCaptureId: null }

describe('http vision review delete while a fill waits', () => {
  test('DELETE answers 409 rows-waiting while a fill of that screenshot waits, for MR, VR and IB, and deletes nothing', async () => {
    const f = makeFakes()
    const app = createApp(makeDeps(f))
    const auth = await loginAs(app)
    const del = () => app.request('/api/vision-reviews/1', { method: 'DELETE', headers: auth })
    const row = { captureId: 1, side: 'buy' as const, shares: 3, price: 451_500n, fee: null, filledOn: '2026-11-03', dateRead: true, dupPrice: null, orderPrice: null }
    // Each strategy in turn: a waiting row of capture 1, and what rejects it.
    const waiting = {
      mr: async () => {
        const id = await f.repos.pendingRepo.insert({ runId: 1, captureId: 1, bucketIdx: null, side: 'buy', ticker: 'AAPL', shares: 3, price: 451_500n, fee: null, filledOn: '2026-11-03', status: 'pending' })
        return () => f.repos.pendingRepo.decide(id, 'rejected')
      },
      vr: async () => {
        const [id] = await f.repos.vrPendingRepo.insertMany([{ runId: 1, ...row }])
        return () => f.repos.vrPendingRepo.reject(1, id!, NONE)
      },
      ib: async () => {
        const [id] = await f.repos.ibPendingRepo.insertMany([{ runId: 1, ...row }])
        return () => f.repos.ibPendingRepo.reject(1, id!, { record: NONE })
      },
    }
    for (const strategy of ['mr', 'vr', 'ib'] as const) {
      await f.repos.captureImageRepo.insertIgnore({ captureId: 1, mime: 'image/png', bytes: PNG, byteLen: PNG.length })
      await f.repos.captureImageRepo.setKeep(1)
      const reject = await waiting[strategy]()
      const refused = await del()
      expect(refused.status).toBe(409)
      expect(await refused.json()).toEqual({ error: 'rows-waiting' })
      expect(f.captureImages).toHaveLength(1)
      await reject()
      expect((await del()).status).toBe(200)
      expect(f.captureImages).toHaveLength(0)
    }
  })
})
