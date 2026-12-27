import { describe, test, expect } from 'bun:test'
import type { NewIbCycle, NewIbRun } from '../src/domain/ib/repo-types'
import { IB_FAKE_RUN_ID_BASE, makeIbFakes } from './ib-fakes'

const newRun = (over: Partial<NewIbRun> = {}): NewIbRun => ({
  ticker: 'TQQQ', name: 'ib', costPpm: 25, startDate: '2026-11-02',
  splits: 40, poolCents: 2_000_000, volatilityPpm: 150_000, compounding: false, takeProfitPpm: 150_000, takeProfitType: 'normal',
  acceptancePpm: 300_000, firstBigPpm: 100_000, midBigPpm: 150_000, ladderCoverPpm: 300_000, ladderMaxRows: 30, ...over,
})
const newCycle = (runId: number, seq: number): NewIbCycle =>
  ({ runId, seq, startDate: '2026-12-01', poolCents: 1_500_000, surplusCents: 4_000, splits: 20, volatilityPpm: 100_000, costPpm: 7, openFillId: 0 })

// What the fake repositories must do as the database does and no database suite shows; the rest of their rules are in db-ib*.test.ts.
describe('fake IB repositories', () => {
  test('run ids start above the base, list is ascending by id and get hands out copies', async () => {
    const f = makeIbFakes()
    const a = await f.repos.ibRunRepo.create(newRun({ name: 'a' }))
    const b = await f.repos.ibRunRepo.create(newRun({ name: 'b' }))
    expect(a).toBeGreaterThan(IB_FAKE_RUN_ID_BASE)
    expect((await f.repos.ibRunRepo.list()).map((r) => r.id)).toEqual([a, b])
    const row = (await f.repos.ibRunRepo.get(a))!
    row.status = 'closed'
    expect((await f.repos.ibRunRepo.get(a))!.status).toBe('active')
  })

  test('ids are never reused after a delete, and a row a test pushes by hand with a higher id is respected', async () => {
    const f = makeIbFakes()
    const fill = { runId: 1, side: 'buy' as const, shares: 1, price: 500_000n, fee: 0, filledOn: '2026-11-03', source: 'manual' as const, orderKind: null, orderPrice: null }
    expect(await f.repos.ibFillRepo.insert(fill)).toBe(1)
    const newest = await f.repos.ibFillRepo.insert(fill)
    await f.repos.ibFillRepo.deleteById(1, newest)
    expect(await f.repos.ibFillRepo.insert(fill)).toBeGreaterThan(newest)
    f.fills.push({ ...f.fills[0]!, id: 50 })
    expect(await f.repos.ibFillRepo.insert(fill)).toBe(51)

    const id = await f.repos.ibRunRepo.create(newRun())
    const second = await f.repos.ibCycleRepo.open(newCycle(id, 2))
    f.cycles.splice(f.cycles.findIndex((c) => c.id === second), 1)
    expect(await f.repos.ibCycleRepo.open(newCycle(id, 2))).toBeGreaterThan(second)
  })
})
