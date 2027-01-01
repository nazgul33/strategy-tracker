import { describe, expect, test } from 'bun:test'
import { IB_ENGINE_VERSION } from '@st/strategies/infinite-buying'
import { wire } from '../src/domain/ib/day-log'
import type { IbLogKind } from '../src/domain/ib/repo-types'
import { ibSetup, newIbRun, seedClose, seedIbFill, startCycleOn } from './ib-http-fixture'
import { nyAt } from './ib-candles-fixture'
import { insertLogRow } from './ib-plan-fixture'

const NOW = '2026-12-10T15:00:00Z'
const D1 = '2026-12-07'
const D2 = '2026-12-08'
const D3 = '2026-12-09'

/** Cycle 1 from D1 (a buy of 9 on D1, a sell-out on D2 booked straight into the store); nothing has read the run since, so cycle 2 is not open. */
async function unreadSellOut() {
  const s = await ibSetup(NOW)
  const id = await newIbRun(s, { splits: 20, costPpm: 0 })
  startCycleOn(s, id, D1)
  await seedIbFill(s, id, 'buy', 9, 110_000n, D1)
  await seedIbFill(s, id, 'sell', 9, 120_000n, D2)
  await seedClose(s, 'TQQQ', D2, 120_000n)
  expect(s.f.ib.cycles).toHaveLength(1)
  return { s, id }
}

const logAt = (s: Awaited<ReturnType<typeof ibSetup>>, runId: number, day: string, kind: IbLogKind, hhmm: string, state: Record<string, unknown>) =>
  insertLogRow(s.f.repos, {
    runId, tradeDate: day, kind, engineVersion: IB_ENGINE_VERSION, ordersJson: '[]', explainJson: '[]', at: nyAt(day, hhmm), stateJson: wire(state),
  })

describe('the cycle view opens the cycle a write would open', () => {
  test('after a sell-out booked with no read since, GET /cycles lists cycle 2 and /cycles/2/days answers', async () => {
    const { s, id } = await unreadSellOut()
    await logAt(s, id, D3, 'morning', '04:30', { kind: 'first-buy', reverseDay: 0, t: '0.000', lastClose: 120_000n, cycleSeq: 2 })
    const list = await s.req('GET', `/api/ib/runs/${id}/cycles`)
    expect(list.status).toBe(200)
    expect(list.body.map((c: any) => [c.seq, c.startDate, c.ended])).toEqual([[2, D3, false], [1, D1, true]])
    expect(s.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
  })

  test('GET /cycles/:seq/days and /cycles/:seq/days/:date open it too', async () => {
    const { s, id } = await unreadSellOut()
    await logAt(s, id, D3, 'morning', '04:30', { kind: 'first-buy', reverseDay: 0, t: '0.000', lastClose: 120_000n, cycleSeq: 2 })
    const days = await s.req('GET', `/api/ib/runs/${id}/cycles/2/days`)
    expect(days.status).toBe(200)
    expect(days.body.days.map((d: any) => d.date)).toEqual([D3])
    expect(s.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])

    const other = await unreadSellOut()
    await logAt(other.s, other.id, D3, 'morning', '04:30', { kind: 'first-buy', reverseDay: 0, t: '0.000', lastClose: 120_000n, cycleSeq: 2 })
    const day = await other.s.req('GET', `/api/ib/runs/${other.id}/cycles/2/days/${D3}`)
    expect(day.status).toBe(200)
    expect(other.s.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
  })

  test('GET /log/:logId/check reads the opened cycle', async () => {
    const { s, id } = await unreadSellOut()
    const row = await logAt(s, id, D3, 'morning', '04:30', { kind: 'first-buy', reverseDay: 0, t: '0.000', lastClose: 120_000n, cycleSeq: 2 })
    const res = await s.req('GET', `/api/ib/runs/${id}/log/${row}/check`)
    expect(res.status).toBe(200)
    expect(s.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
  })
})
