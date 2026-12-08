import { describe, it, expect } from 'bun:test'
import { earliestSplitDay } from '../src/domain/ib/owner-split'
import { loadIbParts } from '../src/domain/ib/load'
import { ibSetup, newIbRun, seedIbFill, startCycleOn } from './ib-http-fixture'
import { enter, THU_AM } from './ib-owner-split-fixture'

// The bound of a run whose replay throws (a `RangeError`) is read as the other readers read it: no end, so the first fill or the cycle's start.
const at = (effectiveOn: string) => ({ effectiveOn, ratioNum: 3, ratioDen: 2 })

describe('an owner\'s split entry next to a run whose replay throws', () => {
  it('a sibling run whose latest cycle starts after the order day bounds by its start and is no 500', async () => {
    const s = await ibSetup(THU_AM)
    const a = await newIbRun(s, { name: 'a' })
    startCycleOn(s, a, '2026-12-01')
    await seedIbFill(s, a, 'buy', 5, 900_000n, '2026-12-09')
    // Thursday 2026-12-10 is the order day; the cycle begins on the Monday after: the replay to the order day throws a RangeError
    const b = await newIbRun(s, { name: 'b' })
    startCycleOn(s, b, '2026-12-14')
    const parts = await loadIbParts((await s.f.repos.ibRunRepo.get(b))!, s.f.repos, '2026-12-10')
    expect(earliestSplitDay([parts])).toBe('2026-12-14')

    expect(await enter(s, a, at('2026-12-02'))).toEqual({ status: 422, body: { error: 'ib-split-before-fills', earliest: '2026-12-09' } })
    expect(s.f.priceSplits).toEqual([])
    expect((await enter(s, a, at('2026-12-09'))).status).toBe(201)
  })
})
