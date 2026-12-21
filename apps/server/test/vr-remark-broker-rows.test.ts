import { describe, test, expect } from 'bun:test'
import { DEFAULT_VR_SETTINGS } from '@st/strategies/value-rebalancing'
import { editVrPending } from '../src/domain/vr/pending'
import { remarkAfterStamp, remarkVrRows } from '../src/domain/vr/pending-remark'
import type { NewVrPending } from '../src/domain/vr/repo-types'
import { makeFakes } from './http-fakes'

const D = '2026-11-09'
const TODAY = '2026-11-10'

async function setup() {
  const h = makeFakes()
  const repos = h.repos
  const runId = await repos.vrRunRepo.create({ ticker: 'TQQQ', name: 'vr', costPpm: 700, initialVCents: 500_000, openingCashCents: 1_000_000, openedOn: '2026-11-01', ...DEFAULT_VR_SETTINGS })
  const run = (await repos.vrRunRepo.get(runId))!
  const deps = { repos, today: TODAY }
  const row = (over: Partial<NewVrPending>): NewVrPending =>
    ({ runId, captureId: null, side: 'buy', shares: 3, price: 443_900n, fee: null, filledOn: D, dateRead: true, dupPrice: null, orderPrice: 443_900n, ...over })
  const rows = () => repos.vrPendingRepo.listForRun(runId, 'pending')
  return { repos, runId, run, deps, row, rows }
}

describe('a waiting row with no screenshot is in no screenshot duplicate rule', () => {
  test('two identical broker rows do not mark each other when one is edited', async () => {
    const s = await setup()
    await s.repos.vrPendingRepo.insertMany([s.row({ brokerFillId: 9101 }), s.row({ brokerFillId: 9102 })])
    const [a, b] = await s.rows()
    await editVrPending(s.run, b!.id, { side: 'buy', shares: 3, price: '44.39', fee: '', filledOn: D, orderPrice: '44.39' }, s.deps)
    expect((await s.rows()).map((r) => [r.id, r.dupKind, r.dupPrice])).toEqual([[a!.id, null, null], [b!.id, null, null]])
  })

  test('the remark of a broker row holds only that row, with no mark', async () => {
    const s = await setup()
    await s.repos.vrPendingRepo.insertMany([s.row({ brokerFillId: 9101 }), s.row({ brokerFillId: 9102 })])
    const [a, b] = await s.rows()
    const marks = await remarkVrRows(s.runId, b!, b!, s.repos, TODAY)
    expect([...marks]).toEqual([[b!.id, null]])
    expect(marks.has(a!.id)).toBe(false)
  })

  test('a screenshot row is not matched against broker rows, and its own capture does not take them in', async () => {
    const s = await setup()
    await s.repos.vrPendingRepo.insertMany([s.row({ brokerFillId: 9101 }), s.row({ captureId: 7 }), s.row({ captureId: 7, shares: 4 })])
    const [, shotA, shotB] = await s.rows()
    const marks = await remarkVrRows(s.runId, shotA!, shotA!, s.repos, TODAY)
    expect([...marks.keys()].sort()).toEqual([shotA!.id, shotB!.id].sort())
    expect(marks.get(shotA!.id)).toBeNull()
  })

  test('a press that stamps an identity leaves a broker row that cites the stamped fill as it was', async () => {
    const s = await setup()
    const [id] = await s.repos.vrPendingRepo.insertMany([s.row({ brokerFillId: 9101, dupPrice: 443_900n, dupKind: 'booked', dupOn: D, dupShares: 3, dupOrderPrice: null })])
    await remarkAfterStamp(s.runId, [{ side: 'buy', shares: 3, price: 443_900n, filledOn: D }], s.repos, TODAY)
    expect(await s.repos.vrPendingRepo.get(s.runId, id!)).toMatchObject({ dupPrice: 443_900n, dupKind: 'booked', dupOn: D, dupShares: 3 })
  })
})
