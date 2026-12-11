import { describe, expect, test } from 'bun:test'
import { createApp } from '../src/http/app'
import { SPLIT_HOLD_FROM } from '../src/domain/run-split-types'
import { NO_SNAPSHOT } from './booking-fakes'
import { createRun, json, loginAs, makeDeps, makeFakes } from './http-fakes'

const DAY = '2026-12-08'

// an SOXL run on a calendar 1-for-10 of DAY, held from that day, with ten shares bought the day before
async function seed() {
  const f = makeFakes()
  const app = createApp({ ...makeDeps(f), today: () => '2026-12-10' })
  const auth = await loginAs(app)
  const runId = await createRun(app, auth, { name: 'r', ticker: 'SOXL', costPpm: 0, poolCents: 1_000_000 })
  f.settings[SPLIT_HOLD_FROM] = '2026-11-20'
  f.cal.seed([{ ticker: 'SOXL', effectiveOn: DAY, numerator: 1, denominator: 10 }])
  const call = (method: string, path: string, body?: Record<string, unknown>) =>
    app.request(`/api${path}`, { method, headers: { ...json, ...auth }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  const fill = (filledOn: string, shares = 10) => call('POST', `/runs/${runId}/fills`, { side: 'buy', shares, price: '60.00', fee: '0.00', filledOn })
  const answer = () => f.runSplits.runSplitRepo.insert({
    runId, ticker: 'SOXL', effectiveOn: DAY, numerator: 1, denominator: 10, kind: 'confirmed', sharesAfter: 1, cashInLieuCents: 0, sharesBefore: 10, stateBefore: null,
  })
  return { f, call, runId, fill, answer }
}

describe('http: the MR split gates answer 409', () => {
  test('POST /runs/:id/fills: held refuses the split day and the day after, books the day before', async () => {
    const { f, fill } = await seed()
    for (const day of [DAY, '2026-12-09']) {
      const res = await fill(day)
      expect(res.status).toBe(409)
      expect(await res.json()).toEqual({ error: 'split-held' })
    }
    expect(f.fills).toHaveLength(0)
    expect((await fill('2026-12-07')).status).toBe(200)
  })

  test('POST /runs/:id/fills after an answer: a pre-split date is split-answered, a later one books', async () => {
    const { f, fill, answer } = await seed()
    expect((await fill('2026-12-07')).status).toBe(200)
    await answer()
    const res = await fill('2026-12-04', 3)
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'split-answered' })
    expect((await fill('2026-12-09', 1)).status).toBe(200)
    expect(f.fills).toHaveLength(2)
  })

  test('PUT and DELETE /runs/:id/fills/:fillId after an answer: 409 split-answered', async () => {
    const { f, call, runId, fill, answer } = await seed()
    await fill('2026-12-07')
    await answer()
    const put = await call('PUT', `/runs/${runId}/fills/1`, { qty: 9, priceCents: 6000, feeCents: 0 })
    expect(put.status).toBe(409)
    expect(await put.json()).toEqual({ error: 'split-answered' })
    const del = await call('DELETE', `/runs/${runId}/fills/1`)
    expect(del.status).toBe(409)
    expect(await del.json()).toEqual({ error: 'split-answered' })
    expect(f.fills).toHaveLength(1)
  })

  test('PUT moving a post-split fill’s date across the day: 409 split-answered', async () => {
    const { call, runId, fill, answer } = await seed()
    await fill('2026-12-07')
    await answer()
    await fill('2026-12-09', 1)
    const res = await call('PUT', `/runs/${runId}/fills/2`, { qty: 1, priceCents: 6000, feeCents: 0, filledOn: '2026-12-07' })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('split-answered')
  })

  test('POST /pending/:id/confirm on a held run: 409 split-held, the row stays pending', async () => {
    const { f, call, runId } = await seed()
    const id = await f.repos.pendingRepo.insert({
      runId, captureId: null, bucketIdx: null, side: 'buy', ticker: 'SOXL', shares: 5, price: 600_000n, fee: null, filledOn: DAY, status: 'pending', ...NO_SNAPSHOT,
    })
    const res = await call('POST', `/pending/${id}/confirm`, {})
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'split-held' })
    expect(f.pending[0]!.status).toBe('pending')
  })

  test('POST /corrections/:id/apply after an answer: 409 split-answered', async () => {
    const { f, call, runId, fill, answer } = await seed()
    await fill('2026-12-07')
    await answer()
    const row = f.fills[0]!
    const id = await f.repos.correctionRepo.insert({
      runId, fillId: row.id, captureId: null, side: 'buy', ticker: 'SOXL', bookedShares: row.shares, bookedFilledOn: row.filledOn,
      bookedPrice: row.price, bookedFee: row.fee, proposedPrice: 590_000n, proposedFee: 0,
    })
    const res = await call('POST', `/corrections/${id}/apply`)
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'split-answered' })
    expect(f.fills[0]!.price).toBe(row.price)
  })
})
