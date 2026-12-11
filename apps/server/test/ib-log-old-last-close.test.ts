import { describe, test, expect } from 'bun:test'
import { logContextOf, logDto } from '../src/domain/ib/day-log'
import { checkLog } from '../src/domain/ib/log-check'
import { lightFields } from '../src/domain/ib/log-light'
import { loadIbParts } from '../src/domain/ib/load'
import type { IbDayLogRow } from '../src/domain/ib/repo-types'
import { runIbMorning } from '../src/pipeline/ib-day'
import { IB_TODAY, addIbRun, ibDaySetup } from './ib-day-fixture'

// A row logged before G1 (83c8643): the reference was yesterday's close, and the engine warned `ref-fallback`.
async function oldRow() {
  const s = await ibDaySetup({}, { runs: 0 })
  const runId = await addIbRun(s.f, 'TQQQ', 'Tq', '2026-12-02')
  expect(await runIbMorning(s.deps, { kind: 'early' })).toMatchObject({ sent: 1 })
  const sent = s.f.ib.logs[0]!
  const state = JSON.parse(sent.stateJson)
  const old: IbDayLogRow = {
    ...sent, stateJson: JSON.stringify({ ...state, ref: { ...state.ref, source: 'last-close' }, warnings: [...state.warnings, 'ref-fallback'] }),
  }
  return { ...s, runId, sent, old }
}

describe('a log row of before G1: ref.source last-close and warnings [ref-fallback]', () => {
  test('the cycle view reads it as before: the same refSource and the state\'s own warnings', async () => {
    const { f, runId, sent, old } = await oldRow()
    const parts = await loadIbParts((await f.repos.ibRunRepo.get(runId))!, f.repos, IB_TODAY)
    const dto = logDto(old, logContextOf(parts))
    expect(dto.state).toMatchObject({ ref: { price: JSON.parse(sent.stateJson).ref.price, source: 'last-close' } })
    expect((dto.state as { warnings: string[] }).warnings).toContain('ref-fallback')
    expect(lightFields({ kind: 'first-buy', reverseDay: 0, t: '0.000', refPrice: '100000', refSource: 'last-close', lastClose: '100000' })).toMatchObject({ refPrice: 100_000n, refSource: 'last-close' })
  })

  test('it is checkable, and the check gives the same result as the row sent with the stored price', async () => {
    const { f, runId, sent, old } = await oldRow()
    const run = (await f.repos.ibRunRepo.get(runId))!
    const parts = await loadIbParts(run, f.repos, IB_TODAY)
    expect(logDto(old, logContextOf(parts)).checkable).toBe(true)
    const now = checkLog(sent, parts)
    const then = checkLog(old, parts)
    expect(then).toMatchObject({ same: now.same, fields: now.fields, ordersChanged: now.ordersChanged })
    expect(then).toMatchObject({ same: true, fields: [], ordersChanged: false })
    expect(then.now.ref?.price).toBe(now.now.ref?.price)
    expect(then.now.orders).toEqual(now.now.orders)
  })
})
