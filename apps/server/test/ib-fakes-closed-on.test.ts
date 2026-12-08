import { describe, test, expect } from 'bun:test'
import type { NewIbRun } from '../src/domain/ib/repo-types'
import { makeIbFakes } from './ib-fakes'

const newRun = (): NewIbRun => ({
  ticker: 'TQQQ', name: 'ib', costPpm: 25, startDate: '2026-11-02',
  splits: 40, poolCents: 2_000_000, volatilityPpm: 150_000, compounding: false, takeProfitPpm: 150_000, takeProfitType: 'normal',
  acceptancePpm: 300_000, firstBigPpm: 100_000, midBigPpm: 150_000, ladderCoverPpm: 300_000, ladderMaxRows: 30,
})

describe('fake ibRunRepo closedOn', () => {
  test('the fake writes closedOn once, on close only', async () => {
    const f = makeIbFakes()
    const repo = f.repos.ibRunRepo
    const id = await repo.create(newRun())
    expect((await repo.get(id))!.closedOn).toBeNull()
    await repo.updateStatus(id, 'closed', null, '2026-12-01')
    expect((await repo.get(id))!.closedOn).toBe('2026-12-01')
    await repo.updateStatus(id, 'closed', null, '2026-12-05')
    expect((await repo.get(id))!.closedOn).toBe('2026-12-01')
    const other = await repo.create({ ...newRun(), name: 'ib2' })
    await repo.updateStatus(other, 'paused', null)
    await repo.updateStatus(other, 'active', null, '2026-12-05')
    expect((await repo.get(other))!.closedOn).toBeNull()
    await repo.updateStatus(other, 'closed', null)
    expect((await repo.get(other))!.closedOn).toBeNull()
  })
})
