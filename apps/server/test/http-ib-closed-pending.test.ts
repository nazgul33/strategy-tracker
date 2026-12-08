import { describe, test, expect } from 'bun:test'
import { DAY_ORDERS } from './ib-assumed-fixture'
import { C, LATER, closedAtC, refusedAfter } from './ib-closed-writes-fixture'

const CLOSE_C = 310_000n

/** The run of `closedAtC` with every earlier assumed day marked, so a row dated C can book. */
async function marked() {
  const s = await closedAtC([], CLOSE_C)
  for (const day of ['2026-12-07', '2026-12-08']) await s.mark(day)
  return s
}

describe('a closed run: waiting screenshot rows', () => {
  test('a waiting row dated 2026-12-10: confirm answers 422 with closedOn and books nothing; reject answers 204', async () => {
    const s = await marked()
    const pid = await s.pending({ filledOn: LATER })
    const at = `/api/ib/runs/${s.runId}/pending/${pid}`
    const seen = await s.seenOf(pid)
    const before = s.stored()
    expect(await s.req('POST', `${at}/confirm`, { seen })).toEqual(refusedAfter(C))
    expect(s.stored()).toEqual(before)
    expect((await s.f.repos.ibPendingRepo.get(s.runId, pid))!.status).toBe('pending')
    expect((await s.req('POST', `${at}/reject`, {})).status).toBe(204)
    expect((await s.f.repos.ibPendingRepo.get(s.runId, pid))!.status).toBe('rejected')
  })

  test('Confirm all with rows dated C and 2026-12-10: the C row is booked (confirmed 1), the other is in refused with error ib-run-closed-after and stays pending', async () => {
    const s = await marked()
    await s.sent(LATER, DAY_ORDERS)
    await s.close(LATER, 160_000n, 161_000n)
    const onC = await s.pending({ filledOn: C, price: CLOSE_C })
    const later = await s.pending({ filledOn: LATER, price: 160_000n })
    const res = await s.req('POST', `/api/ib/runs/${s.runId}/pending/confirm-all`, {})
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ confirmed: 1, refused: [{ id: later, error: 'ib-run-closed-after' }] })
    expect((await s.f.repos.ibPendingRepo.get(s.runId, onC))!.status).toBe('confirmed')
    expect((await s.f.repos.ibPendingRepo.get(s.runId, later))!.status).toBe('pending')
  })

  test('a row refused ib-run-closed-after in Confirm all carries closedOn, exactly { id, error, closedOn }', async () => {
    const s = await marked()
    await s.sent(LATER, DAY_ORDERS)
    await s.close(LATER, 160_000n, 161_000n)
    await s.pending({ filledOn: C, price: CLOSE_C })
    const later = await s.pending({ filledOn: LATER, price: 160_000n })
    const res = await s.req('POST', `/api/ib/runs/${s.runId}/pending/confirm-all`, {})
    expect((res.body as { refused: unknown[] }).refused).toEqual([{ id: later, error: 'ib-run-closed-after', closedOn: C }])
  })
})
