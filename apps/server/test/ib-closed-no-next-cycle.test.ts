import { describe, expect, test } from 'bun:test'
import { acceptEnd } from './ib-accept-end'
import { A_DAY, A_NEXT, order } from './ib-assumed-fixture'
import { assumedHttp, fillBody, WED, WED_AM } from './ib-assumed-http-fixture'

const MON_12_14 = '2026-12-14T15:00:00Z'
const FLAT_CLOSES: [string, bigint][] = [
  ['2026-11-30', 315_000n], ['2026-12-01', 315_000n], ['2026-12-02', 315_000n], ['2026-12-03', 315_000n], ['2026-12-04', 315_000n], [A_DAY, 315_000n], [A_NEXT, 315_000n],
]

async function seeded() {
  const s = await assumedHttp(WED_AM)
  await s.hold(100)
  for (const [day, close] of FLAT_CLOSES) await s.close(day, close, close + 1_000n)
  return s
}
const patchClosed = (s: Awaited<ReturnType<typeof seeded>>) => s.req('PATCH', `/api/ib/runs/${s.runId}`, { status: 'closed' })

describe('a closed run opens no cycle after its close date', () => {
  test('a run that sold out on C and closed opens no next cycle on reads', async () => {
    const s = await seeded()
    const sold = await acceptEnd((a) => s.addFill({ ...fillBody('sell', 100, '33', WED, 'quarter'), ...a }))
    expect(sold.status).toBe(201)
    expect((await patchClosed(s)).status).toBe(200)
    await s.close(WED, 330_000n, 331_000n)
    s.setNow(MON_12_14)

    const cycles = (await s.req('GET', `/api/ib/runs/${s.runId}/cycles`)).body
    expect(cycles).toHaveLength(1)
    expect(cycles[0]).toMatchObject({ seq: 1, ended: false, endDate: null })
    expect(s.f.ib.cycles).toHaveLength(1)
    const d = await s.detail()
    expect(d.books.shares).toBe(0)
    expect(d.plan.blocked).toBe('paused')
    expect(s.f.ib.cycles).toHaveLength(1)
    expect(await s.addFill(fillBody('buy', 1, '33', WED, 'main'))).toEqual({ status: 422, body: { error: 'ib-cycle-closed' } })
    expect(s.f.ib.cycles).toHaveLength(1)
  })

  test('the same sell-out only assumed (a moc sell row sent on C, filled by C\'s close) still waits, and "Filled as assumed" through C settles it', async () => {
    const s = await seeded()
    await s.sent(WED, [order('sell', 'moc', 'quarter', null, 100)])
    expect((await patchClosed(s)).status).toBe(200)
    await s.close(WED, 330_000n, 331_000n)
    s.setNow(MON_12_14)

    const d = await s.detail()
    expect(d.plan.blocked).toBe('paused')
    expect(d.pendingCount).toBe(1)
    expect(s.f.ib.cycles).toHaveLength(1)
    const settled = await acceptEnd((a) => s.settle(WED, a))
    expect(settled.status).toBe(200)
    expect(s.marks()).toEqual([[WED, 'assumed']])
    expect((await s.detail()).books.shares).toBe(0)
    expect(s.f.ib.cycles).toHaveLength(1)
  })
})
