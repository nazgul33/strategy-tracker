import { describe, test, expect } from 'bun:test'
import { createApp } from '../src/http/app'
import { SPLIT_HOLD_FROM } from '../src/domain/run-split-types'
import { createRun, json, loginAs, makeDeps, makeFakes } from './http-fakes'

describe('POST /api/mr/runs/:id/fills/move', () => {
  async function setup() {
    const f = makeFakes()
    const app = createApp({ ...makeDeps(f), today: () => '2026-12-10' })
    const auth = await loginAs(app)
    const runId = await createRun(app, auth, { name: 'r', ticker: 'AAPL', costPpm: 0, poolCents: 1_000_000 })
    const call = (method: string, path: string, body?: unknown) =>
      app.request(`/api${path}`, { method, headers: { ...json, ...auth }, ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }) })
    const buy = async (filledOn: string, bucketIdx?: number) => {
      const res = await call('POST', `/mr/runs/${runId}/fills`, { side: 'buy', shares: 10, price: '10.0000', fee: '0.00', filledOn, ...(bucketIdx === undefined ? {} : { bucketIdx }) })
      expect(res.status).toBe(200)
    }
    const move = (body: unknown, id: number | string = runId) => call('POST', `/mr/runs/${id}/fills/move`, body)
    return { f, call, runId, buy, move }
  }

  test('200 { ok, moved, deltaCents } on a valid move, the fill re-pointed', async () => {
    const { f, buy, move } = await setup()
    await buy('2026-12-08')
    expect(f.fills.map((x: any) => x.bucketIdx)).toEqual([0])

    const res = await move({ fillIds: [1], toBucket: 2 })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, moved: 1, deltaCents: 0 })
    expect(f.fills.map((x: any) => x.bucketIdx)).toEqual([2])
  })

  test('400 invalid-body for a missing body, an empty list, a duplicate id, a non-integer id or toBucket, and nothing is written', async () => {
    const { f, buy, move } = await setup()
    await buy('2026-12-08')
    const bad: unknown[] = [
      undefined, 'not json', {}, { toBucket: 1 }, { fillIds: [1] },
      { fillIds: [], toBucket: 1 }, { fillIds: 1, toBucket: 1 },
      { fillIds: [1, 1], toBucket: 1 },
      { fillIds: [1.5], toBucket: 1 }, { fillIds: ['1'], toBucket: 1 }, { fillIds: [null], toBucket: 1 },
      { fillIds: [1], toBucket: 1.5 }, { fillIds: [1], toBucket: '1' }, { fillIds: [1], toBucket: null },
    ]
    for (const body of bad) {
      const res = await move(body)
      expect([JSON.stringify(body), res.status, await res.json()]).toEqual([JSON.stringify(body), 400, { error: 'invalid-body' }])
    }
    expect(f.fills.map((x: any) => x.bucketIdx)).toEqual([0])
  })

  test('404 no-run for an unknown or malformed run id', async () => {
    const { move } = await setup()
    for (const id of [99, 'abc', '01']) {
      const res = await move({ fillIds: [1], toBucket: 1 }, id)
      expect([id, res.status, await res.json()]).toEqual([id, 404, { error: 'no-run' }])
    }
  })

  test('400 invalid-body is answered before no-run', async () => {
    const { move } = await setup()
    expect((await move({ fillIds: [] , toBucket: 1 }, 99)).status).toBe(400)
  })

  test('422 with the domain code: mixed-buckets, no-fill, same-bucket, invalid-bucket', async () => {
    const { f, buy, move } = await setup()
    await buy('2026-12-07')
    await buy('2026-12-08')
    expect(f.fills.map((x: any) => x.bucketIdx)).toEqual([0, 1])
    const cases: Array<[unknown, string]> = [
      [{ fillIds: [1, 2], toBucket: 2 }, 'mixed-buckets'],
      [{ fillIds: [99], toBucket: 2 }, 'no-fill'],
      [{ fillIds: [1], toBucket: 0 }, 'same-bucket'],
      [{ fillIds: [1], toBucket: 99 }, 'invalid-bucket'],
      [{ fillIds: [1], toBucket: -1 }, 'invalid-bucket'],
    ]
    for (const [body, error] of cases) {
      const res = await move(body)
      expect([error, res.status, await res.json()]).toEqual([error, 422, { error }])
    }
    expect(f.fills.map((x: any) => x.bucketIdx)).toEqual([0, 1])
  })

  test('422 move-planned-since when the bucket has an order dated after the fill', async () => {
    const { f, runId, buy, move } = await setup()
    await buy('2026-12-07')
    f.orders.push({
      id: 1, runId, bucketIdx: 0, tradeDate: '2026-12-09', kind: 'sell_limit', status: 'open', skipReason: null, cancelReason: null, reportedAt: null,
    } as any)
    const res = await move({ fillIds: [1], toBucket: 2 })
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: 'move-planned-since' })
  })

  test('409 split-answered for a fill dated before an answered split, nothing written', async () => {
    const { f, runId, buy, move } = await setup()
    f.settings[SPLIT_HOLD_FROM] = '2026-11-20'
    await buy('2026-12-04')
    await f.runSplits.runSplitRepo.insert({
      runId, ticker: 'AAPL', effectiveOn: '2026-12-08', numerator: 1, denominator: 10, kind: 'confirmed', sharesAfter: 1, cashInLieuCents: 0, sharesBefore: 10, stateBefore: null,
    })
    const res = await move({ fillIds: [1], toBucket: 2 })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'split-answered' })
    expect(f.fills.map((x: any) => x.bucketIdx)).toEqual([0])
  })

  test('422 no-fill for a fill id of 0 (an integer the route lets through), nothing written', async () => {
    const { f, buy, move } = await setup()
    await buy('2026-12-08')
    const res = await move({ fillIds: [0], toBucket: 2 })
    expect([res.status, await res.json()]).toEqual([422, { error: 'no-fill' }])
    expect(f.fills.map((x: any) => x.bucketIdx)).toEqual([0])
  })

  test('409 split-held for a fill dated on or after the hold day, nothing written', async () => {
    const { f, buy, move } = await setup()
    await buy('2026-12-08')
    f.settings[SPLIT_HOLD_FROM] = '2026-11-20'
    f.priceSplits.push({ ticker: 'AAPL', effectiveOn: '2026-12-08', numerator: 1, denominator: 10, source: 'provider', recordedAt: '2026-12-08 12:00:00' })
    const res = await move({ fillIds: [1], toBucket: 2 })
    expect([res.status, await res.json()]).toEqual([409, { error: 'split-held' }])
    expect(f.fills.map((x: any) => x.bucketIdx)).toEqual([0])
  })
})
