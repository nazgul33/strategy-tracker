import { describe, test, expect } from 'bun:test'
import { IB_ENGINE_VERSION } from '@st/strategies/infinite-buying'
import { ibSetup, newIbRun, type IbSetup } from './ib-http-fixture'
import { noticeBooksChanged } from '../src/wire/ib-after-write'
import { IB_PREV, ibFill } from './ib-day-fixture'
import { pause } from './ib-pause-fixture'
import { fixedDay, insertLogRow } from './ib-plan-fixture'

const THU_AM = '2026-12-03T15:00:00Z'
const DAY = '2026-12-03'

const addLog = (s: IbSetup, runId: number, engineVersion: number) =>
  insertLogRow(s.f.repos, { runId, tradeDate: DAY, kind: 'morning', stateJson: '{"kind":"first-buy","cycleSeq":1}', ordersJson: '[]', explainJson: '[]', engineVersion })

const dayRows = async (s: IbSetup, id: number) => (await s.req('GET', `/api/ib/runs/${id}/cycles/1/days/${DAY}`)).body.rows as any[]

describe('a log row of another engine version', () => {
  test('an engine-4 row of the latest cycle is listed as logged with checkable false, and its check answers 409 ib-log-not-checkable', async () => {
    const s = await ibSetup(THU_AM)
    const id = await newIbRun(s)
    const old = await addLog(s, id, 4)
    const rows = await dayRows(s, id)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: old, engineVersion: 4, state: { kind: 'first-buy', cycleSeq: 1 }, checkable: false })
    expect(await s.req('GET', `/api/ib/runs/${id}/log/${old}/check`)).toEqual({ status: 409, body: { error: 'ib-log-not-checkable' } })
  })

  test('a row of this engine version in the same cycle is checkable', async () => {
    const s = await ibSetup(THU_AM)
    const id = await newIbRun(s)
    const old = await addLog(s, id, 4)
    const fresh = await addLog(s, id, IB_ENGINE_VERSION)
    const rows = await dayRows(s, id)
    expect(rows.map((r) => [r.id, r.checkable])).toEqual([[old, false], [fresh, true]])
    expect((await s.req('GET', `/api/ib/runs/${id}/log/${fresh}/check`)).status).toBe(200)
  })
})

describe('a notice row', () => {
  test('changed and cancelled rows are not checkable', async () => {
    const d = await fixedDay()
    await ibFill(d.f, d.runId, 'buy', 5, 90_000n, IB_PREV)
    expect(await noticeBooksChanged(d.run, d.after)).toBe(true)
    d.at('11:00')
    expect((await pause(d)).status).toBe(200)
    for (const kind of ['changed', 'cancelled'] as const) {
      const row = d.f.ib.logs.find((l) => l.kind === kind)!
      const res = await d.req('GET', `/api/ib/runs/${d.runId}/log/${row.id}/check`)
      expect([res.status, res.body]).toEqual([409, { error: 'ib-log-not-checkable' }])
    }
  })
})
