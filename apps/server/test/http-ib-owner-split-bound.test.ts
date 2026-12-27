import { describe, it, expect } from 'bun:test'
import { nextCycleAt } from '../src/domain/ib/cycles'
import { earliestSplitDay } from '../src/domain/ib/owner-split'
import { loadIbParts } from '../src/domain/ib/load'
import { assumedKit, order } from './ib-assumed-fixture'
import { ibSetup, newIbRun, seedIbFill, startCycleOn, type IbSetup } from './ib-http-fixture'
import { enter, THU_AM } from './ib-owner-split-fixture'

// D5: an owner's split is dated no earlier than the first fill of the latest cycles of the ticker's active and paused runs.
const MON_AM = '2026-12-07T15:00:00Z'
const early = (earliest: string) => ({ status: 422, body: { error: 'ib-split-before-fills', earliest } })
const at = (effectiveOn: string) => ({ effectiveOn, ratioNum: 3, ratioDen: 2 })

/** A TQQQ run whose cycle starts on `start`, with its booked fills `[side, shares, price (myriadths), day]`. */
async function run(s: IbSetup, name: string, start: string, fills: readonly ['buy' | 'sell', number, bigint, string][] = []) {
  const id = await newIbRun(s, { name })
  startCycleOn(s, id, start)
  for (const [side, shares, price, day] of fills) await seedIbFill(s, id, side, shares, price, day)
  return id
}

const cyclesOf = (s: IbSetup, id: number) => s.f.ib.cycles.filter((c) => c.runId === id)

/** The pure view of the run's latest cycle at the end morning `morning`, as the entry reads it. */
async function viewAt(s: IbSetup, id: number, orderDay: string, morning: string) {
  const parts = await loadIbParts((await s.f.repos.ibRunRepo.get(id))!, s.f.repos, orderDay)
  return nextCycleAt(parts, parts.cycles.at(-1)!, morning)
}

describe('an owner\'s split is dated no earlier than the first fill of the ticker\'s current cycles', () => {
  it('a date before the earliest first fill across two live runs is refused with earliest', async () => {
    const s = await ibSetup(THU_AM)
    const a = await run(s, 'a', '2026-12-01', [['buy', 5, 900_000n, '2026-12-09']])
    const b = await run(s, 'b', '2026-12-01', [['buy', 5, 900_000n, '2026-12-03']])
    for (const id of [a, b]) expect(await enter(s, id, at('2026-12-02'))).toEqual(early('2026-12-03'))
    expect([s.f.priceSplits, s.f.ib.corrections]).toEqual([[], []])
    // the other run's first fill is the bound, though this run's own is later
    expect((await enter(s, a, at('2026-12-03'))).status).toBe(201)
    expect(s.f.priceSplits).toMatchObject([{ effectiveOn: '2026-12-03', source: 'owner' }])
  })

  it('the first fill day itself is allowed', async () => {
    const s = await ibSetup(THU_AM)
    const a = await run(s, 'a', '2026-12-01', [['buy', 10, 900_000n, '2026-12-02']])
    expect(await enter(s, a, at('2026-12-01'))).toEqual(early('2026-12-02'))
    expect((await enter(s, a, at('2026-12-02'))).status).toBe(201)
    expect(s.f.priceSplits).toMatchObject([{ effectiveOn: '2026-12-02', source: 'owner' }])
  })

  it('a run with no fill bounds from its latest cycle\'s start', async () => {
    const s = await ibSetup(THU_AM)
    const a = await run(s, 'a', '2026-12-01', [['buy', 5, 900_000n, '2026-12-09']])
    await run(s, 'b', '2026-12-03')
    expect(await enter(s, a, at('2026-12-02'))).toEqual(early('2026-12-03'))
    expect((await enter(s, a, at('2026-12-03'))).status).toBe(201)
  })

  it('an assumed buy counts as a fill', async () => {
    const s = await ibSetup(THU_AM)
    const a = await run(s, 'a', '2026-12-01', [['buy', 5, 900_000n, '2026-12-09']])
    const b = await run(s, 'b', '2026-12-01')
    const kit = assumedKit(s.f, b)
    s.f.ib.runs.find((r) => r.id === b)!.assumeFrom = '2026-12-01'
    await kit.sent('2026-12-03', [order('buy', 'loc', 'main', 900_000n, 10)])
    await kit.close('2026-12-03', 880_000n)
    // without the assumed buy the run counts from its start, 2026-12-01
    expect(await enter(s, a, at('2026-12-02'))).toEqual(early('2026-12-03'))
    expect(s.f.priceSplits).toEqual([])
  })

  it('a closed run does not count', async () => {
    const s = await ibSetup(THU_AM)
    const a = await run(s, 'a', '2026-12-01', [['buy', 5, 900_000n, '2026-12-09']])
    const b = await run(s, 'b', '2026-12-01', [['buy', 5, 900_000n, '2026-12-03']])
    await s.f.repos.ibRunRepo.updateStatus(b, 'closed', null)
    expect(await enter(s, a, at('2026-12-02'))).toEqual(early('2026-12-09'))
    expect((await enter(s, a, at('2026-12-09'))).status).toBe(201)
  })

  it('another run whose latest cycle really ended (funds, not opened) counts from its end morning, and no cycle row is written for it', async () => {
    const s = await ibSetup(THU_AM)
    const a = await run(s, 'a', '2026-12-01', [['buy', 5, 900_000n, '2026-12-09']])
    const b = await run(s, 'b', '2026-12-01', [['buy', 5, 900_000n, '2026-12-02'], ['sell', 5, 1_100_000n, '2026-12-04']])
    expect(await viewAt(s, b, '2026-12-10', '2026-12-07')).toMatchObject({ waiting: false, next: { seq: 2, startDate: '2026-12-07' } })
    expect(cyclesOf(s, b)).toHaveLength(1)
    // not its old first fill, 2026-12-02
    expect(await enter(s, a, at('2026-12-03'))).toEqual(early('2026-12-07'))
    expect(cyclesOf(s, b)).toHaveLength(1)
    expect((await enter(s, a, at('2026-12-07'))).status).toBe(201)
    expect(cyclesOf(s, b)).toHaveLength(1)
  })

  it('another run that ended with no funds does not count; its old first fill does not bound the date', async () => {
    const s = await ibSetup(THU_AM)
    const a = await run(s, 'a', '2026-12-01', [['buy', 5, 900_000n, '2026-12-09']])
    // 20 shares at $100.00 spend the pool of $2000.00 and are sold for next to nothing: no cycle follows
    const b = await run(s, 'b', '2026-12-01', [['buy', 20, 1_000_000n, '2026-12-02'], ['sell', 20, 1n, '2026-12-04']])
    expect(await viewAt(s, b, '2026-12-10', '2026-12-07')).toEqual({ waiting: false, next: null })
    expect(await enter(s, a, at('2026-12-03'))).toEqual(early('2026-12-09'))
    expect(cyclesOf(s, b)).toHaveLength(1)
    expect((await enter(s, a, at('2026-12-09'))).status).toBe(201)
  })

  it('another run whose end waits on an assumption counts from its latest cycle\'s first fill', async () => {
    const s = await ibSetup(MON_AM)
    const a = await run(s, 'a', '2026-12-01', [['buy', 5, 900_000n, '2026-12-04']])
    // The booked sell of 12 empties the position on Friday, with 2 of the 12 shares an assumed buy of Thursday: the end found on Monday rests on that day
    const b = await run(s, 'b', '2026-12-01', [['buy', 10, 900_000n, '2026-12-02'], ['sell', 12, 1_100_000n, '2026-12-04']])
    s.f.ib.runs.find((r) => r.id === b)!.assumeFrom = '2026-12-01'
    const kit = assumedKit(s.f, b)
    await kit.sent('2026-12-03', [order('buy', 'loc', 'main', 900_000n, 2)])
    await kit.close('2026-12-03', 880_000n)
    expect(await viewAt(s, b, '2026-12-07', '2026-12-07')).toEqual({ waiting: true })
    expect(await enter(s, a, at('2026-12-01'))).toEqual(early('2026-12-02'))
    expect((await enter(s, a, at('2026-12-03'))).status).toBe(201)
    expect(cyclesOf(s, b)).toHaveLength(1)
  })
})

// The bound of a run whose replay throws (a `RangeError`) is read as the other readers read it: no end, so the first fill or the cycle's start.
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
