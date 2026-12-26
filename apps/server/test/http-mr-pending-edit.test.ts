import { describe, test, expect } from 'bun:test'
import { createApp } from '../src/http/app'
import { makeFakes, makeDeps, json, loginAs, createRun } from './http-fakes'

async function setup() {
  const f = makeFakes()
  const app = createApp(makeDeps(f))
  const auth = await loginAs(app)
  const runId = await createRun(app, auth, { name: 'r', ticker: 'AAPL', costPpm: 100, poolCents: 1_000_000 })
  const pid = await f.repos.pendingRepo.insert({ runId, captureId: null, bucketIdx: null, side: 'buy', ticker: 'AAPL', shares: 3, price: 100000n, fee: null, filledOn: '2026-11-10', status: 'pending' })
  const put = (id: number | string, body?: unknown) => app.request(`/api/mr/pending/${id}`, { method: 'PUT', body: body === undefined ? undefined : JSON.stringify(body), headers: { ...json, ...auth } })
  const stored = () => f.repos.pendingRepo.get(pid)
  return { f, app, auth, runId, pid, put, stored }
}

const edit = { side: 'sell', shares: 2, price: '12.50', fee: '0.10', filledOn: '2026-11-09' }

describe('PUT /api/mr/pending/:id', () => {
  test('PUT /api/mr/pending/:id answers 204 and stores the edit', async () => {
    const { pid, put, stored } = await setup()
    const res = await put(pid, edit)
    expect(res.status).toBe(204)
    expect(await res.text()).toBe('')
    expect(await stored()).toMatchObject({ status: 'pending', side: 'sell', shares: 2, price: 125000n, fee: 10, filledOn: '2026-11-09' })
  })

  test('the pending list shows the stored values and edited against the read', async () => {
    const { f, app, auth, pid, put } = await setup()
    await f.records.captureReadRepo.insertMany([{
      visionCallId: 1, captureId: null, position: pid, side: 'buy', ticker: 'AAPL', shares: 3, price: 100000n, fee: null, filledOn: '2026-11-10', orderType: null, orderPrice: null, orderPriceRead: false,
      orderedShares: null, orderTime: null, disposition: 'row', pendingStrategy: 'mr', pendingId: pid, correctionId: null, cites: null, setAsideUntil: null,
    }])
    const list = async () => (await (await app.request('/api/mr/pending', { headers: auth })).json())[0]
    expect(await list()).toMatchObject({ edited: false, shares: 3 })
    await put(pid, edit)
    expect(await list()).toMatchObject({ edited: true, shares: 2, side: 'sell', detected: { shares: 3, side: 'buy' } })
  })

  test('404 not-found', async () => {
    const { put } = await setup()
    for (const id of [99, 'abc', '0', '01']) {
      const res = await put(id, edit)
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual({ error: 'not-found' })
    }
  })

  test('409 not-pending and run-closed', async () => {
    const { f, app, auth, runId, pid, put, stored } = await setup()
    f.runs.find((r: any) => r.id === runId)!.status = 'closed'
    const closed = await put(pid, edit)
    expect(closed.status).toBe(409)
    expect(await closed.json()).toEqual({ error: 'run-closed' })
    expect(await stored()).toMatchObject({ side: 'buy', shares: 3 })
    f.runs.find((r: any) => r.id === runId)!.status = 'active'
    expect((await app.request(`/api/mr/pending/${pid}/reject`, { method: 'POST', headers: auth })).status).toBe(200)
    const gone = await put(pid, edit)
    expect(gone.status).toBe(409)
    expect(await gone.json()).toEqual({ error: 'not-pending' })
    expect(await stored()).toMatchObject({ status: 'rejected', side: 'buy', shares: 3 })
  })

  test('422 for each invalid field', async () => {
    const { pid, put, stored } = await setup()
    const bad: Array<[string, Record<string, unknown>]> = [
      ['invalid-side', { side: 'hold' }], ['invalid-shares', { shares: 0 }], ['invalid-price', { price: '-1' }], ['invalid-fee', { fee: '-0.01' }], ['invalid-date', { filledOn: '11/09/2026' }],
    ]
    for (const [error, over] of bad) {
      const res = await put(pid, { ...edit, ...over })
      expect(res.status).toBe(422)
      expect(await res.json()).toEqual({ error })
    }
    const noBody = await put(pid)
    expect(noBody.status).toBe(422)
    expect(await noBody.json()).toEqual({ error: 'invalid-side' })
    expect(await stored()).toMatchObject({ side: 'buy', shares: 3, price: 100000n, fee: null, filledOn: '2026-11-10' })
  })

  test('needs the session', async () => {
    const { app, pid } = await setup()
    expect((await app.request(`/api/mr/pending/${pid}`, { method: 'PUT', body: JSON.stringify(edit), headers: json })).status).toBe(401)
  })
})
