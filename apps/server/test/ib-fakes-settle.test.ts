import { describe, test, expect } from 'bun:test'
import { makePriceSplitFake } from './day-fakes'
import { makeIbFakes } from './ib-fakes'
import { settleRepoCases } from './ib-settle-repo-cases'

settleRepoCases('fake settle records', async () => {
  const f = makeIbFakes()
  return { ...f.repos, priceSplitRepo: makePriceSplitFake([], f.refs, undefined, f.closeIn).priceSplitRepo }
})

describe('fake settle records: what the fakes hand out', () => {
  test('makeIbFakes hands out the records and the fill links, and the repos carry ibSettleRepo', async () => {
    const f = makeIbFakes()
    const runId = await f.repos.ibRunRepo.create({
      ticker: 'FAKE', name: 'fake-settle', costPpm: 25, startDate: '2027-01-04', splits: 20, poolCents: 2_000_000, volatilityPpm: 150_000, compounding: false,
      takeProfitPpm: 150_000, takeProfitType: 'normal', acceptancePpm: 300_000, firstBigPpm: 100_000, midBigPpm: 150_000, ladderCoverPpm: 300_000, ladderMaxRows: 30,
    })
    const cycleId = (await f.repos.ibCycleRepo.latest(runId))!.id
    const { settleId, fillIds } = await f.repos.ibSettledDayRepo.settle(
      runId, { cycleId, how: 'assumed', endedCycle: false }, [{ tradeDate: '2027-01-05', how: 'assumed' }],
      [{ runId, side: 'buy', shares: 1, price: 500_000n, fee: 3, filledOn: '2027-01-05', source: 'assumed', orderKind: 'loc', orderPrice: null }],
    )
    expect(f.settles.map((s) => s.id)).toEqual([settleId!])
    expect([...f.fillSettle]).toEqual([[fillIds[0]!, settleId!]])
    expect(f.settled.map((d) => d.settleId)).toEqual([settleId!])
  })
})
