import { describe, expect, test } from 'bun:test'
import { ibSetup, newIbRun, seedClose, seedIbFill, startCycleOn } from './ib-http-fixture'
import { days, merge, provider } from './ib-split-merge-fixture'

const OWNER = '2026-12-10'
const PROVIDER = '2026-12-11'

// A run whose latest cycle has ended already writes nothing of its own: a merge deletes the owner's row and neither asks nor stores a closing.
describe('a merge pressed on a run whose latest cycle is ended', () => {
  test.each([false, true])('with no funds for the next cycle (acceptCycleEnd %p): 204, the owner\'s row is deleted, nothing is written for the run', async (accept) => {
    const s = await ibSetup('2026-12-14T15:00:00Z')
    const id = await newIbRun(s)
    startCycleOn(s, id, '2026-12-07')
    // 200 shares bought at 10.00 and sold at 0.0005: the reserve cannot fund the next cycle, which stays unopened
    await seedIbFill(s, id, 'buy', 200, 100_000n, '2026-12-07')
    await seedIbFill(s, id, 'sell', 200, 5n, '2026-12-08')
    await seedClose(s, 'TQQQ', PROVIDER, 100_000n)
    await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: OWNER, numerator: 2, denominator: 1 })
    await provider(s, PROVIDER)
    expect((await s.req('GET', `/api/ib/runs/${id}`)).body.plan).toMatchObject({ blocked: 'split-merge' })
    const written = () => [s.f.ib.settles, s.f.ib.fills.length, s.f.ib.corrections, s.f.ib.cycles.length]
    const before = written()

    expect(await merge(s, id, accept ? { action: 'merge', acceptCycleEnd: true } : { action: 'merge' }, OWNER)).toEqual({ status: 204, body: null })

    expect(days(s)).toEqual([[PROVIDER, 'provider']])
    expect(written()).toEqual(before)
    expect(s.f.ib.settles).toEqual([])
    expect((await s.req('GET', `/api/ib/runs/${id}`)).body.plan.blocked).toBe('no-funds')
  })
})
