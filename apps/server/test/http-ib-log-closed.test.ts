import { describe, test, expect } from 'bun:test'
import { IB_ENGINE_VERSION } from '@st/strategies/infinite-buying'
import { acceptEnd } from './ib-accept-end'
import { detail, post } from './ib-corrections-fixture'
import { M, splitTakesLast } from './ib-end-morning-fixture'
import { ibSetup, listIbLog, newIbRun, seedClose, seedIbFill, type IbSetup } from './ib-http-fixture'
import { insertLogRow } from './ib-plan-fixture'

const THU_AM = '2026-12-03T15:00:00Z'
const TUE_AM = '2026-12-08T15:00:00Z'
const NOT_CHECKABLE = { status: 409, body: { error: 'ib-log-not-checkable' } }
const SPLIT = { effectiveOn: '2026-12-08', ratioNum: 2, ratioDen: 1, afterClose: false }
const AFTER = { effectiveOn: '2026-12-10', ratioNum: 3, ratioDen: 1, afterClose: true }

const addLog = (s: IbSetup, runId: number, tradeDate: string, cycleSeq: number) =>
  insertLogRow(s.f.repos, {
    runId, tradeDate, kind: 'morning', stateJson: JSON.stringify({ kind: 'first-buy', cycleSeq }), ordersJson: '[]', explainJson: '[]', engineVersion: IB_ENGINE_VERSION,
  })

/** The run of http-ib-log.test.ts: cycle 1 on 12-03, cycle 2 from 12-07, a 2-for-1 split recorded for 12-08 and a row logged for each cycle. */
async function secondCycle() {
  const s = await ibSetup(THU_AM)
  const id = await newIbRun(s, { splits: 20, costPpm: 0 })
  await seedClose(s, 'TQQQ', '2026-12-02', 100_000n)
  const first = await addLog(s, id, '2026-12-03', 1)
  await seedIbFill(s, id, 'buy', 10, 100_000n, '2026-12-03')
  await seedIbFill(s, id, 'sell', 10, 110_000n, '2026-12-04')
  s.setNow(TUE_AM)
  await seedClose(s, 'TQQQ', '2026-12-07', 110_000n)
  expect((await s.req('GET', `/api/ib/runs/${id}`)).body.cycle).toMatchObject({ seq: 2, startDate: '2026-12-07' })
  await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: SPLIT.effectiveOn, numerator: SPLIT.ratioNum, denominator: SPLIT.ratioDen }, [])
  const second = await addLog(s, id, '2026-12-08', 2)
  return { s, id, first, second }
}

describe('the log rows of a closed run', () => {
  test('a closed run\'s latest-cycle log rows carry its later split with afterClose true; none is checkable', async () => {
    const { s, id, first, second } = await secondCycle()
    expect((await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'closed' })).status).toBe(200)
    await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: AFTER.effectiveOn, numerator: AFTER.ratioNum, denominator: AFTER.ratioDen }, [])
    const entries = await listIbLog(s.req, id)
    expect(entries.map((e: { id: number; checkable: boolean; laterSplits: unknown }) => [e.id, e.checkable, e.laterSplits])).toEqual([[second, false, [AFTER]], [first, false, [SPLIT]]])
    for (const logId of [second, first]) expect(await s.req('GET', `/api/ib/runs/${id}/log/${logId}/check`)).toEqual(NOT_CHECKABLE)
  })

  test('the end-morning split is not on the log rows of the cycle it ended', async () => {
    const { s, id } = await splitTakesLast()
    const row = await addLog(s, id, '2026-12-03', 1)
    expect((await acceptEnd((a) => post(s, id, { kind: 'split', effectiveOn: M, ...a }))).status).toBe(201)
    expect((await detail(s, id)).cycle).toMatchObject({ seq: 2, startDate: M })
    const cycles = (await s.req('GET', `/api/ib/runs/${id}/cycles`)).body
    expect(cycles.map((c: { seq: number; laterSplits: unknown }) => [c.seq, c.laterSplits])).toEqual([[2, []], [1, []]])
    expect((await listIbLog(s.req, id)).map((e: { id: number; laterSplits: unknown }) => [e.id, e.laterSplits])).toEqual([[row, []]])
  })
})
