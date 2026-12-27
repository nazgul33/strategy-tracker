import { describe, expect, test } from 'bun:test'
import { emptyState } from '@st/core'
import { createApp } from '../src/http/app'
import { json, loginAs, makeDeps, makeFakes, seedTwoHeldBuckets } from './http-fakes'

// One MR and one VR run, and a row behind every id an MR address takes, so that a write through an old address would show.
async function world() {
  const f = makeFakes()
  const app = createApp(makeDeps(f))
  const auth = await loginAs(app)
  const mr = await f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'SOXL', name: 'mr', poolCents: 1_000_000, costPpm: 0, initialRunState: emptyState(10) })
  const made = await app.request('/api/vr/runs', { method: 'POST', headers: { ...json, ...auth }, body: JSON.stringify({ name: 'vr', ticker: 'TQQQ', cashCents: 1_000_000 }) })
  expect(made.status).toBe(201)
  const vr = (await made.json()).id as number
  await seedTwoHeldBuckets(f, mr)
  await f.repos.fillRepo.insert({ runId: mr, bucketIdx: 0, side: 'buy', ticker: 'SOXL', shares: 10, price: 1_000_000n, fee: 0, filledOn: '2026-11-02', source: 'manual' })
  const pending = await f.repos.pendingRepo.insert({ runId: mr, captureId: null, bucketIdx: null, side: 'buy', ticker: 'SOXL', shares: 3, price: 1_000_000n, fee: null, filledOn: '2026-11-10', status: 'pending' })
  const correction = await f.repos.correctionRepo.insert({
    runId: mr, fillId: f.fills[0]!.id, captureId: null, side: 'buy', ticker: 'SOXL', bookedShares: 10, bookedFilledOn: '2026-11-02',
    bookedPrice: 1_000_000n, bookedFee: 0, proposedPrice: 990_000n, proposedFee: 0,
  })
  const sim = await f.repos.simRepo.insertRun({
    ticker: 'SOXL', fromDate: '2026-11-02', toDate: '2026-11-06', poolCents: 1_000_000, costPpm: 0, buyGapPpm: 0, sellGapPpm: 0, cutLossPpm: 0,
    paramsJson: '{}',
  })
  const rows = () => JSON.stringify(
    [f.runs, [...f.states], f.poolEdits, f.fills, f.ledger, f.orders, f.pending, f.corrections, f.simRuns, f.simDays, f.notifications],
    (_k, v) => (typeof v === 'bigint' ? v.toString() : v),
  )
  const ids = { run: mr, fill: f.fills[0]!.id, order: f.orders[0]!.id, pending, correction, sim }
  return { f, app, auth, mr, vr, ids, rows }
}





describe('the shared run addresses', () => {
  test('notifications, split and broker answer for an MR run and for a VR run', async () => {
    const { f, app, auth, mr, vr } = await world()
    await f.repos.notificationRepo.insert({ runId: mr, chatId: '42', text: 'mr notice' })
    await f.repos.notificationRepo.insert({ runId: vr, chatId: '42', text: 'vr notice' })
    const get = async (path: string) => {
      const res = await app.request(path, { headers: auth })
      expect([res.status, path]).toEqual([200, path])
      return res.json()
    }
    for (const [id, text] of [[mr, 'mr notice'], [vr, 'vr notice']] as const) {
      expect((await get(`/api/runs/${id}/notifications`)).map((n: { text: string }) => n.text)).toEqual([text])
      expect((await get(`/api/runs/${id}/split`)).answers).toEqual([])
      expect(await get(`/api/runs/${id}/broker`)).toEqual({ broker: null })
    }
  })
})

describe('the mean-reversion addresses', () => {
  test('GET /api/mr/runs/:id answers for the MR run and not for the VR run', async () => {
    const { app, auth, mr, vr } = await world()
    const own = await app.request(`/api/mr/runs/${mr}`, { headers: auth })
    expect(own.status).toBe(200)
    expect((await own.json()).id).toBe(mr)
    const other = await app.request(`/api/mr/runs/${vr}`, { headers: auth })
    expect([other.status, await other.json()]).toEqual([404, { error: 'not found' }])
  })
})
