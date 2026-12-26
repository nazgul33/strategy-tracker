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

type Ids = Awaited<ReturnType<typeof world>>['ids']
type Old = [method: string, address: string, path: (ids: Ids) => string, body?: (ids: Ids) => unknown]

const simConfig = { from: '2026-11-02', to: '2026-11-06', poolCents: 1_000_000 }

const OLD: Old[] = [
  ['GET', '/api/runs', () => '/api/runs'],
  ['POST', '/api/runs', () => '/api/runs', () => ({ name: 'new', ticker: 'SOXL', costPpm: 0, poolCents: 1_000_000 })],
  ['POST', '/api/runs/bulk-status', () => '/api/runs/bulk-status', (i) => ({ ids: [i.run], status: 'paused' })],
  ['GET', '/api/runs/:id', (i) => `/api/runs/${i.run}`],
  ['PATCH', '/api/runs/:id', (i) => `/api/runs/${i.run}`, () => ({ status: 'paused' })],
  ['POST', '/api/runs/:id/pool', (i) => `/api/runs/${i.run}/pool`, () => ({ amountCents: 2_000_000, fromPoolCents: 1_000_000 })],
  ['POST', '/api/runs/:id/gaps', (i) => `/api/runs/${i.run}/gaps`, () => ({ buyGapPpm: 1000, sellGapPpm: 1000 })],
  ['GET', '/api/runs/:id/price-history', (i) => `/api/runs/${i.run}/price-history`],
  ['GET', '/api/runs/:id/orders', (i) => `/api/runs/${i.run}/orders`],
  ['POST', '/api/runs/:id/orders/:orderId/cancel', (i) => `/api/runs/${i.run}/orders/${i.order}/cancel`, () => ({ reason: 'other' })],
  ['GET', '/api/runs/:id/fills', (i) => `/api/runs/${i.run}/fills`],
  ['POST', '/api/runs/:id/fills', (i) => `/api/runs/${i.run}/fills`, () => ({ side: 'buy', shares: 1, price: '100.00', fee: '0.00', filledOn: '2026-11-10' })],
  ['POST', '/api/runs/:id/fills/move', (i) => `/api/runs/${i.run}/fills/move`, (i) => ({ fillIds: [i.fill], toBucket: 1 })],
  ['PUT', '/api/runs/:id/fills/:fillId', (i) => `/api/runs/${i.run}/fills/${i.fill}`, () => ({ qty: 9, priceCents: 10_000, feeCents: 0 })],
  ['DELETE', '/api/runs/:id/fills/:fillId', (i) => `/api/runs/${i.run}/fills/${i.fill}`],
  ['POST', '/api/runs/:id/recalc', (i) => `/api/runs/${i.run}/recalc`],
  ['POST', '/api/runs/:id/pending/confirm-checked', (i) => `/api/runs/${i.run}/pending/confirm-checked`, () => ({})],
  ['GET', '/api/pending', () => '/api/pending'],
  ['GET', '/api/pending/view', () => '/api/pending/view'],
  ['PUT', '/api/pending/:id', (i) => `/api/pending/${i.pending}`, () => ({ side: 'buy', shares: 2, price: '99.00', fee: '0.00', filledOn: '2026-11-10' })],
  ['POST', '/api/pending/:id/confirm', (i) => `/api/pending/${i.pending}/confirm`, () => ({})],
  ['POST', '/api/pending/:id/reject', (i) => `/api/pending/${i.pending}/reject`],
  ['GET', '/api/corrections', () => '/api/corrections'],
  ['POST', '/api/corrections/:id/apply', (i) => `/api/corrections/${i.correction}/apply`],
  ['POST', '/api/corrections/:id/dismiss', (i) => `/api/corrections/${i.correction}/dismiss`],
  ['GET', '/api/sim', () => '/api/sim'],
  ['POST', '/api/sim', () => '/api/sim', () => ({ ...simConfig, ticker: 'SOXL' })],
  ['GET', '/api/sim/:id', (i) => `/api/sim/${i.sim}`],
  ['PUT', '/api/sim/:id', (i) => `/api/sim/${i.sim}`, () => simConfig],
  ['POST', '/api/sim/:id/save', (i) => `/api/sim/${i.sim}/save`],
  ['DELETE', '/api/sim/:id', (i) => `/api/sim/${i.sim}`],
]

async function send(signedIn: boolean, [method, , path, body]: Old) {
  const w = await world()
  const before = w.rows()
  const res = await w.app.request(path(w.ids), {
    method, headers: { ...json, ...(signedIn ? w.auth : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body(w.ids)) }),
  })
  return { status: res.status, text: await res.text(), before, after: w.rows() }
}

describe('the old mean-reversion addresses', () => {
  for (const old of OLD) {
    const [method, address] = old

    test(`${method} ${address} is gone`, async () => {
      const res = await send(true, old)
      // Hono's own answer: a handler would answer JSON
      expect([res.status, res.text]).toEqual([404, '404 Not Found'])
      expect(res.after).toBe(res.before)
    })

    test(`${method} ${address} is 401 without a session`, async () => {
      const res = await send(false, old)
      expect(res.status).toBe(401)
      expect(res.after).toBe(res.before)
    })
  }
})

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

  test.each(['/api/mr/runs', '/api/mr/pending', '/api/mr/corrections', '/api/mr/sim'])('GET %s answers', async (path) => {
    const { app, auth } = await world()
    expect((await app.request(path, { headers: auth })).status).toBe(200)
  })
})
