import { describe, test, expect } from 'bun:test'
import { A_DAY, A_NEXT, A_TICKER, DAY_ORDERS } from './ib-assumed-fixture'
import { WED_AM, assumedHttp } from './ib-assumed-http-fixture'

/** 100 shares booked; Monday and Tuesday are assumed (Monday's main buy of 12 filled); Wednesday's plan is final and stored as a reference price. */
async function threeDays() {
  const s = await assumedHttp(WED_AM, { allowedChatIds: ['42'] })
  await s.hold(100)
  await s.sent(A_DAY, DAY_ORDERS)
  await s.close(A_DAY, 310_200n)
  await s.sent(A_NEXT, DAY_ORDERS)
  await s.close(A_NEXT, 320_000n)
  await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: A_TICKER, tradeDate: '2026-12-09', price: 320_000n, source: 'premarket' })
  const kept = () => s.f.repos.captureImageRepo.isKept(7)
  return { ...s,
    reject: (pid: number, body?: unknown) => s.req('POST', `/api/ib/runs/${s.runId}/pending/${pid}/reject`, body), kept, records: () => [...s.f.records.decisions].sort((a, b) => a.id - b.id) }
}

describe('POST /api/ib/runs/:id/pending/:pid/reject with keepImage', () => {
  test('true keeps the screenshot and writes a rejected record; the answer is 204', async () => {
    const s = await threeDays()
    const pid = await s.pending({ shares: 12, price: 310_200n })
    expect(await s.reject(pid, { keepImage: true })).toEqual({ status: 204, body: null })
    expect(await s.kept()).toBe(true)
    expect(s.f.captureImages).toHaveLength(1)
    expect(s.records().map((r) => [r.readId, r.outcome, r.final])).toEqual([[s.f.records.reads.find((x) => x.pendingId === pid)!.id, 'rejected', null]])
  })

  test("'yes' and a missing body mean do not keep: the screenshot goes, the decision stays", async () => {
    for (const body of [{ keepImage: 'yes' }, undefined]) {
      const s = await threeDays()
      const pid = await s.pending({ shares: 12, price: 310_200n })
      expect(await s.reject(pid, body)).toEqual({ status: 204, body: null })
      expect(s.f.captureImages).toHaveLength(0)
      expect(s.records().map((r) => r.outcome)).toEqual(['rejected'])
    }
  })

  test('a row that is not waiting answers 409 ib-not-pending and keeps nothing', async () => {
    const s = await threeDays()
    const pid = await s.pending({ shares: 12, price: 310_200n })
    const other = await s.pending({ shares: 3, price: 310_000n }, false)
    await s.reject(pid)
    expect(await s.reject(pid, { keepImage: true })).toEqual({ status: 409, body: { error: 'ib-not-pending' } })
    expect(await s.kept()).toBe(false)
    expect((await s.f.repos.ibPendingRepo.get(s.runId, other))!.status).toBe('pending')
  })
})

describe('POST /api/ib/runs/:id/pending/confirm-checked with a keep tick', () => {
  test('keeps the screenshot of the row it keeps and writes a decision for each row it books', async () => {
    const s = await threeDays()
    const booked = await s.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    const left = await s.pending({ side: 'sell', shares: 3, price: 315_000n }, false)
    const view = (await s.req('GET', `/api/ib/runs/${s.runId}/pending/view`)).body.groups.find((g: { day: string }) => g.day === A_DAY)
    const body = { groups: [{ day: A_DAY, version: view.version, take: [{ key: `L${booked}` }], delete: [], keep: [`L${booked}`] }], accept: null }
    const res = await s.req('POST', `/api/ib/runs/${s.runId}/pending/confirm-checked`, body)
    expect(res).toEqual({ status: 200, body: expect.objectContaining({ days: [expect.objectContaining({ status: 'done', booked: 1, refused: [] })], ask: null }) })
    expect(await s.kept()).toBe(true)
    expect(s.f.captureImages).toHaveLength(1)
    expect(s.records().map((r) => [r.readId, r.outcome])).toEqual([[s.f.records.reads.find((x) => x.pendingId === booked)!.id, 'confirmed']])
    expect((await s.f.repos.ibPendingRepo.get(s.runId, left))!.status).toBe('pending')
  })
})
