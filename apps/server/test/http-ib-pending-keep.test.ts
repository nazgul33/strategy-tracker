import { describe, test, expect } from 'bun:test'
import { A_DAY, A_NEXT, A_TICKER, DAY_ORDERS } from './ib-assumed-fixture'
import { SETTLE_FIRST, WED_AM, assumedHttp } from './ib-assumed-http-fixture'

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
  return { ...s, confirm: (pid: number, body?: unknown) => s.req('POST', `/api/ib/runs/${s.runId}/pending/${pid}/confirm`, body),
    reject: (pid: number, body?: unknown) => s.req('POST', `/api/ib/runs/${s.runId}/pending/${pid}/reject`, body), kept, records: () => [...s.f.records.decisions].sort((a, b) => a.id - b.id) }
}

describe('POST /api/ib/runs/:id/pending/:pid/confirm with keepImage', () => {
  test('true keeps the screenshot and writes the record; the answer is the same 201 { fillId, resent }', async () => {
    const s = await threeDays()
    const pid = await s.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    const res = await s.confirm(pid, { keepImage: true, seen: await s.seenOf(pid) })
    expect(res.status).toBe(201)
    expect(Object.keys(res.body).sort()).toEqual(['delivered', 'fillId', 'resent'])
    expect(await s.kept()).toBe(true)
    expect(s.f.captureImages).toHaveLength(1)
    expect(s.records().map((r) => [r.readId, r.outcome])).toEqual([[s.f.records.reads.find((x) => x.pendingId === pid)!.id, 'confirmed']])
  })

  test('true next to a `seen` that still holds', async () => {
    const s = await threeDays()
    const pid = await s.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    const res = await s.confirm(pid, { keepImage: true, seen: { label: 'as-expected', kind: 'main', marked: false } })
    expect(res.status).toBe(201)
    expect(await s.kept()).toBe(true)
  })

  test('the list then shows imageKept on the sibling that still waits, and not on a row of another capture', async () => {
    const s = await threeDays()
    const pid = await s.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    const sibling = await s.pending({ shares: 3, price: 320_000n, filledOn: A_NEXT }, false)
    const other = await s.pending({ shares: 4, price: 320_000n, filledOn: A_NEXT, captureId: 8 })
    const list = () => s.req('GET', `/api/ib/runs/${s.runId}/pending`).then((r) => r.body.map((x: { id: number; imageKept: boolean }) => [x.id, x.imageKept]))
    expect(await list()).toEqual([[pid, false], [sibling, false], [other, false]])
    await s.confirm(pid, { keepImage: true, seen: await s.seenOf(pid) })
    expect(await list()).toEqual([[sibling, true], [other, false]])
  })

  test("'yes', 1, false, null and a body without keepImage all mean do not keep: the screenshot goes with its last row", async () => {
    for (const body of [{ keepImage: 'yes' }, { keepImage: 1 }, { keepImage: false }, { keepImage: null }, {}]) {
      const s = await threeDays()
      const pid = await s.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
      const res = await s.confirm(pid, { ...body, seen: await s.seenOf(pid) })
      expect(res.status).toBe(201)
      expect(s.f.captureImages).toHaveLength(0)
      expect(s.records().map((r) => r.outcome)).toEqual(['confirmed'])
    }
  })

  test('ib-settle-first with keepImage: 422, the screenshot is not kept, no decision, the row waits', async () => {
    const s = await threeDays()
    const pid = await s.pending({ shares: 215, price: 310_000n, filledOn: A_NEXT })
    expect(await s.confirm(pid, { keepImage: true, seen: await s.seenOf(pid) })).toEqual(SETTLE_FIRST)
    expect(await s.kept()).toBe(false)
    expect(s.f.captureImages).toHaveLength(1)
    expect(s.records()).toEqual([])
    expect((await s.f.repos.ibPendingRepo.get(s.runId, pid))!.status).toBe('pending')
  })

  test('ib-pending-changed with keepImage: 409, the screenshot is not kept, no decision, the row waits', async () => {
    const s = await threeDays()
    const pid = await s.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    const res = await s.confirm(pid, { keepImage: true, seen: { label: 'differs', kind: 'main', marked: false } })
    expect(res).toEqual({ status: 409, body: { error: 'ib-pending-changed' } })
    expect(await s.kept()).toBe(false)
    expect(s.records()).toEqual([])
    expect((await s.f.repos.ibPendingRepo.get(s.runId, pid))!.status).toBe('pending')
  })
})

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
