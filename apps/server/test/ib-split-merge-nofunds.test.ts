import { describe, expect, test } from 'bun:test'
import { acceptEnd } from './ib-accept-end'
import { autoMergeSplit } from '../src/domain/ib/split-merge-run'
import { ibSetup, newIbRun, seedClose, seedIbFill, startCycleOn } from './ib-http-fixture'
import { days, merge, provider } from './ib-split-merge-fixture'
import { nyNow } from './ny-now-fixture'

const OWNER = '2026-12-10'
// A well-formed token no write asks for: these merges write nothing, so whatever is accepted changes nothing.
const NO_END = '000000000000'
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

    expect(await merge(s, id, accept ? { action: 'merge', acceptCycleEnd: NO_END } : { action: 'merge' }, OWNER)).toEqual({ status: 204, body: null })

    expect(days(s)).toEqual([[PROVIDER, 'provider']])
    expect(written()).toEqual(before)
    expect(s.f.ib.settles).toEqual([])
    expect((await s.req('GET', `/api/ib/runs/${id}`)).body.plan.blocked).toBe('no-funds')
  })
})

// An accepted sell-out locks the cycle by its `close` record until the order day reaches the end morning; a merge on such a run is the same
// no-write case: the pair lies before the cycle's start, so there is no answer to move and no closing to store.
describe('a merge pressed on a run locked by an accepted sell-out whose end morning the order day has not reached', () => {
  test('204 with acceptCycleEnd: the owner\'s row is deleted, still one settle record and one cycle', async () => {
    const s = await ibSetup('2026-12-08T15:00:00Z')
    const id = await newIbRun(s, { splits: 20, costPpm: 0 })
    startCycleOn(s, id, '2026-12-07')
    await seedClose(s, 'TQQQ', '2026-12-07', 100_000n)
    await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: '2026-12-02', numerator: 2, denominator: 1 })
    await provider(s, '2026-12-03')
    await seedIbFill(s, id, 'buy', 10, 100_000n, '2026-12-07')
    const sellOut = { side: 'sell', shares: 10, price: '11', fee: '0', filledOn: '2026-12-08' }
    expect((await s.req('POST', `/api/ib/runs/${id}/fills`, sellOut)).status).toBe(409)
    expect((await acceptEnd((a) => s.req('POST', `/api/ib/runs/${id}/fills`, { ...sellOut, ...a }))).status).toBe(201)
    expect(s.f.ib.settles).toMatchObject([{ how: 'close', endedCycle: true }])
    expect(s.f.ib.cycles).toHaveLength(1)
    expect(await s.req('POST', `/api/ib/runs/${id}/fills`, { side: 'buy', shares: 1, price: '10', fee: '0', filledOn: '2026-12-08' })).toEqual({ status: 422, body: { error: 'ib-cycle-closed' } })
    const before = [s.f.ib.settles, s.f.ib.fills.length, s.f.ib.corrections, s.f.ib.cycles.length]

    expect(await merge(s, id, { action: 'merge', acceptCycleEnd: NO_END }, '2026-12-02')).toEqual({ status: 204, body: null })

    expect(days(s)).toEqual([['2026-12-03', 'provider']])
    expect([s.f.ib.settles, s.f.ib.fills.length, s.f.ib.corrections, s.f.ib.cycles.length]).toEqual(before)
    expect(s.f.ib.settles).toHaveLength(1)
    expect(s.f.ib.cycles).toHaveLength(1)
  })
})

describe('the automatic merge on a run whose latest cycle ended with no funds', () => {
  test('its cycle ends on the same morning with and without the merge: merged, not asked', async () => {
    const s = await ibSetup('2026-12-14T15:00:00Z')
    const id = await newIbRun(s)
    startCycleOn(s, id, '2026-12-07')
    await seedIbFill(s, id, 'buy', 200, 100_000n, '2026-12-07')
    await seedIbFill(s, id, 'sell', 200, 5n, '2026-12-08')
    await seedClose(s, 'TQQQ', PROVIDER, 100_000n)
    await s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: OWNER, numerator: 2, denominator: 1 })
    await provider(s, PROVIDER)

    const deps = { repos: s.f.repos, now: nyNow('2026-12-14', '10:00') }
    expect(await autoMergeSplit(deps, { ticker: 'TQQQ', effectiveOn: PROVIDER, numerator: 2, denominator: 1 }))
      .toEqual({ outcome: 'merged', pair: { ownerOn: OWNER, providerOn: PROVIDER, ratioNum: 2, ratioDen: 1 } })
    expect(days(s)).toEqual([[PROVIDER, 'provider']])
  })
})
