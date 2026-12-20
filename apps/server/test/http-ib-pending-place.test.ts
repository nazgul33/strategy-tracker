import { describe, expect, it } from 'bun:test'
import { A_DAY, DAY_ORDERS } from './ib-assumed-fixture'
import { assumedHttp, type AssumedHttp } from './ib-assumed-http-fixture'
import { press } from './ib-press-http-fixture'
import { shownRows } from './ib-view-rows'

const booked = (s: AssumedHttp) => s.f.ib.fills.slice(1).map((f) => [f.orderKind, f.dayPart])

/**
 * A normal run whose limit take-profit of Monday was reached by the day's high (assumed filled before the close); the run's take-profit
 * then becomes a LOC order, so that the rule for a typed fill alone would put a take-profit fill at the close.
 */
async function reachedThenLoc() {
  const s = await assumedHttp()
  await s.hold(100)
  await s.sent(A_DAY, DAY_ORDERS)
  await s.close(A_DAY, 310_200n, 365_000n)
  const run = (await s.req('GET', `/api/ib/runs/${s.runId}`)).body.run
  const res = await s.req('POST', `/api/ib/runs/${s.runId}/settings`, { ...run.settings, takeProfitType: 'loc', costPpm: run.costPpm })
  expect(res.status).toBe(204)
  expect(s.f.ib.runs.find((r) => r.id === s.runId)!.takeProfitType).toBe('loc')
  return s
}

describe('a confirm takes the place from the order the row is labelled against', () => {
  it('a take-profit row confirmed after the run turned LOC is before the close, as the assumption put it', async () => {
    const s = press(await reachedThenLoc())
    const pid = await s.pending({ side: 'sell', shares: 75, price: 362_000n, orderPrice: 362_000n })
    const rows = shownRows((await s.req('GET', `/api/ib/runs/${s.runId}/pending/view`)).body.groups)
    expect(rows[0]).toMatchObject({ label: 'as-expected', order: { kind: 'take-profit', type: 'limit', outcome: 'filled' } })
    expect((await s.bookRow(pid)).body.days[0]).toMatchObject({ status: 'done', booked: 1 })
    expect(booked(s)).toEqual([['take-profit', 'before-close']])
  })

  it('the press does the same for each row', async () => {
    const s = press(await reachedThenLoc())
    await s.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    await s.pending({ side: 'sell', shares: 75, price: 362_000n, orderPrice: 362_000n })
    const res = await s.postAll()
    expect(res.body).toMatchObject({ days: [{ day: A_DAY, status: 'done', booked: 2, refused: [] }] })
    expect(booked(s)).toEqual([['take-profit', 'before-close'], ['main', 'close']])
  })
})
