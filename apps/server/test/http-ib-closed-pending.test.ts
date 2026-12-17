import { describe, test, expect } from 'bun:test'
import { DAY_ORDERS } from './ib-assumed-fixture'
import { C, LATER, closedAtC } from './ib-closed-writes-fixture'
import { press } from './ib-press-http-fixture'

const CLOSE_C = 310_000n

/** The run of `closedAtC` with every earlier assumed day marked, so a row dated C can book. */
async function marked() {
  const s = await closedAtC([], CLOSE_C)
  for (const day of ['2026-12-07', '2026-12-08']) await s.mark(day)
  return s
}

describe('a closed run: waiting screenshot rows', () => {
  test('a waiting row dated 2026-12-10: the press refuses it with closedOn and books nothing; reject answers 204', async () => {
    const s = press(await marked())
    const pid = await s.pending({ filledOn: LATER })
    const at = `/api/ib/runs/${s.runId}/pending/${pid}`
    const before = s.stored()
    const res = await s.bookRow(pid)
    expect(res.status).toBe(200)
    expect(res.body.days.find((d: { day: string }) => d.day === LATER)).toMatchObject({
      status: 'refused', error: 'ib-run-closed-after', refused: [{ key: `L${pid}`, error: 'ib-run-closed-after', closedOn: C }],
    })
    expect(s.stored()).toEqual(before)
    expect((await s.f.repos.ibPendingRepo.get(s.runId, pid))!.status).toBe('pending')
    expect((await s.req('POST', `${at}/reject`, {})).status).toBe(204)
    expect((await s.f.repos.ibPendingRepo.get(s.runId, pid))!.status).toBe('rejected')
  })

  test('a press over rows dated C and 2026-12-10: the C day is booked, the other day is refused ib-run-closed-after with closedOn and its row stays pending', async () => {
    const s = press(await marked())
    await s.sent(LATER, DAY_ORDERS)
    await s.close(LATER, 160_000n, 161_000n)
    const onC = await s.pending({ filledOn: C, price: CLOSE_C })
    const later = await s.pending({ filledOn: LATER, price: 160_000n })
    const res = await s.postAll()
    expect(res.status).toBe(200)
    expect(res.body.days.find((d: { day: string }) => d.day === C)).toMatchObject({ status: 'done', booked: 1 })
    expect(res.body.days.find((d: { day: string }) => d.day === LATER)).toMatchObject({
      status: 'refused', error: 'ib-run-closed-after', refused: [{ key: `L${later}`, error: 'ib-run-closed-after', closedOn: C }],
    })
    expect((await s.f.repos.ibPendingRepo.get(s.runId, onC))!.status).toBe('confirmed')
    expect((await s.f.repos.ibPendingRepo.get(s.runId, later))!.status).toBe('pending')
  })
})
