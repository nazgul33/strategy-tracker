import { describe, expect, test } from 'bun:test'
import { createApp } from '../src/http/app'
import { createRun, json, loginAs, makeDeps, makeFakes } from './http-fakes'

const DAY = '2026-12-08'
const GOOD = { side: 'buy', shares: 5, price: '60.00', fee: '0.00', filledOn: DAY }
const BAD: [string, Record<string, unknown>][] = [
  ['invalid-side', { side: 'BUY' }], ['invalid-side', { side: '' }], ['invalid-side', { side: undefined }],
  ['invalid-price', { price: '0' }], ['invalid-price', { price: '-1' }], ['invalid-price', { price: 'abc' }], ['invalid-price', { price: undefined }],
  ['invalid-fee', { fee: '-0.01' }],
  ['invalid-shares', { shares: 0 }],
]

// a run holding 10 shares, so that a side that is not "buy" would have something to sell
async function seed() {
  const f = makeFakes()
  const app = createApp({ ...makeDeps(f), today: () => '2026-12-10' })
  const auth = await loginAs(app)
  const runId = await createRun(app, auth, { name: 'r', ticker: 'SOXL', costPpm: 0, poolCents: 1_000_000 })
  const call = async (path: string, body: unknown) => {
    const res = await app.request(`/api${path}`, { method: 'POST', headers: { ...json, ...auth }, body: JSON.stringify(body) })
    return { status: res.status, body: await res.json() }
  }
  const fill = (over: Record<string, unknown> = {}) => call(`/mr/runs/${runId}/fills`, { ...GOOD, ...over })
  expect((await fill({ shares: 10 })).status).toBe(200)
  const books = async () => ({ fills: f.fills.length, ledger: f.ledger.length, state: await f.repos.bucketRepo.loadState(runId) })
  return { f, runId, call, fill, books }
}

describe('a mean reversion fill with a wrong side, price, fee or share count is refused and nothing is written', () => {
  test('POST /mr/runs/:id/fills: 422 with the code', async () => {
    const s = await seed()
    const before = await s.books()
    for (const [error, over] of BAD) {
      expect([over, await s.fill(over)]).toEqual([over, { status: 422, body: { error } }])
      expect([over, await s.books()]).toEqual([over, before])
    }
  })

  test('POST /mr/pending/:id/confirm of a buy or a sell with a price of 0 or below: invalid-price, the row still waits', async () => {
    const s = await seed()
    for (const price of ['0', '-1']) {
      for (const side of ['buy', 'sell'] as const) {
        const id = await s.f.repos.pendingRepo.insert({
          runId: s.runId, captureId: null, bucketIdx: null, side, ticker: 'SOXL', shares: 5, price: 600_000n, fee: null, filledOn: DAY, status: 'pending',
        })
        const before = await s.books()
        expect([side, price, await s.call(`/mr/pending/${id}/confirm`, { overrides: { price } })]).toEqual([side, price, { status: 422, body: { error: 'invalid-price' } }])
        expect(await s.books()).toEqual(before)
        expect(s.f.pending.find((p) => p.id === id)).toMatchObject({ status: 'pending', price: 600_000n })
      }
    }
  })

  test('a waiting row stored with no price is refused the same way', async () => {
    const s = await seed()
    const id = await s.f.repos.pendingRepo.insert({
      runId: s.runId, captureId: null, bucketIdx: null, side: 'buy', ticker: 'SOXL', shares: 5, price: 0n, fee: null, filledOn: DAY, status: 'pending',
    })
    const before = await s.books()
    expect(await s.call(`/mr/pending/${id}/confirm`, {})).toEqual({ status: 422, body: { error: 'invalid-price' } })
    expect(await s.books()).toEqual(before)
    expect(s.f.pending[0]!.status).toBe('pending')
  })

  test('a fee of 0 and a price of one myriadth still book', async () => {
    const s = await seed()
    expect((await s.fill({ price: '0.0001', fee: '0' })).status).toBe(200)
    expect((await s.fill({ fee: undefined })).status).toBe(200)
    expect(s.f.fills).toHaveLength(3)
  })
})
