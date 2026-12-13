import { describe, expect, test } from 'bun:test'
import { acceptEnd } from './ib-accept-end'
import { detail } from './ib-corrections-fixture'
import { TUE_AM, ibSetup, newIbRun, seedIbFill, startCycleOn, type IbSetup } from './ib-http-fixture'

const save = (s: IbSetup, id: number, body: Record<string, unknown>) => s.req('POST', `/api/ib/runs/${id}/settings`, body)
const cycleCosts = (s: IbSetup) => s.f.ib.cycles.map((c) => [c.seq, c.costPpm])
const runCost = (s: IbSetup, id: number) => s.f.ib.runs.find((r) => r.id === id)!.costPpm

/** Cycle 1 from 12-01 bought 1 share at 1,999.70 on 12-03 and sold it for next to nothing: 0.30 is left, below N (40) and above 20. */
async function noFunds() {
  const s = await ibSetup(TUE_AM)
  const id = await newIbRun(s)
  startCycleOn(s, id, '2026-12-01')
  await seedIbFill(s, id, 'buy', 1, 19_997_000n, '2026-12-03')
  await seedIbFill(s, id, 'sell', 1, 1n, '2026-12-03')
  return { s, id }
}

describe('a settings save never writes onto an ended cycle', () => {
  test('an open cycle takes the new fee rate (the control)', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    const [, was] = cycleCosts(s)[0]!
    expect(await save(s, id, { costPpm: 5_000 })).toEqual({ status: 204, body: null })
    expect(was).not.toBe(5_000)
    expect(cycleCosts(s)).toEqual([[1, 5_000]])
  })

  test('a cycle that ended with no funds keeps its fee rate; the run takes the new one', async () => {
    const { s, id } = await noFunds()
    const was = cycleCosts(s)[0]![1]
    expect(await detail(s, id)).toMatchObject({ plan: { blocked: 'no-funds' } })
    expect(await save(s, id, { costPpm: 5_000 })).toEqual({ status: 204, body: null })
    expect(runCost(s, id)).toBe(5_000)
    expect(cycleCosts(s)).toEqual([[1, was]])
  })

  test('a cycle ended by an accepted write before its end morning keeps its fee rate', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    startCycleOn(s, id, '2026-12-01')
    await seedIbFill(s, id, 'buy', 9, 1_000_000n, '2026-12-02')
    const sell = { side: 'sell', shares: 9, price: '110', fee: '0', filledOn: '2026-12-08' }
    expect((await acceptEnd((a) => s.req('POST', `/api/ib/runs/${id}/fills`, { ...sell, ...a }))).status).toBe(201)
    expect(s.f.ib.settles).toMatchObject([{ endedCycle: true }])
    expect(s.f.ib.cycles).toHaveLength(1)
    const was = cycleCosts(s)[0]![1]
    expect(await save(s, id, { costPpm: 5_000 })).toEqual({ status: 204, body: null })
    expect(runCost(s, id)).toBe(5_000)
    expect(cycleCosts(s)).toEqual([[1, was]])
  })

  test('the cycle that opens after such a save takes the run\'s new fee rate', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    startCycleOn(s, id, '2026-12-01')
    await seedIbFill(s, id, 'buy', 9, 1_000_000n, '2026-12-02')
    const sell = { side: 'sell', shares: 9, price: '110', fee: '0', filledOn: '2026-12-08' }
    await acceptEnd((a) => s.req('POST', `/api/ib/runs/${id}/fills`, { ...sell, ...a }))
    await save(s, id, { costPpm: 5_000 })
    s.setNow('2026-12-09T15:00:00Z')
    await detail(s, id)
    expect(cycleCosts(s).map(([seq]) => seq)).toEqual([1, 2])
    expect(s.f.ib.cycles[1]!.costPpm).toBe(5_000)
  })
})

describe('a settings save that changes N while the run has no funds (R4)', () => {
  const refused = { status: 409, body: { error: 'ib-run-no-funds' } }

  test('lowering N is refused with 409 ib-run-no-funds and nothing is written, the other fields of the body included', async () => {
    const { s, id } = await noFunds()
    expect(await detail(s, id)).toMatchObject({ plan: { blocked: 'no-funds' } })
    const before = JSON.stringify([s.f.ib.runs, s.f.ib.cycles, s.f.ib.reverseChanges])
    expect(await save(s, id, { splits: 20 })).toEqual(refused)
    expect(await save(s, id, { splits: 20, costPpm: 5_000, volatilityPpm: 100_000 })).toEqual(refused)
    expect(JSON.stringify([s.f.ib.runs, s.f.ib.cycles, s.f.ib.reverseChanges])).toBe(before)
    expect(await detail(s, id)).toMatchObject({ plan: { blocked: 'no-funds' } })
    expect(s.f.ib.cycles).toHaveLength(1)
  })

  test('any change of N is refused, a body that carries the stored N is not', async () => {
    const { s, id } = await noFunds()
    await detail(s, id)
    expect(await save(s, id, { splits: 30 })).toEqual(refused)
    expect(await save(s, id, { splits: 40, volatilityPpm: 100_000 })).toEqual({ status: 204, body: null })
    expect(s.f.ib.runs.find((r) => r.id === id)).toMatchObject({ splits: 40, volatilityPpm: 100_000 })
  })

  test('another field saves, and the run stays blocked for funds', async () => {
    const { s, id } = await noFunds()
    await detail(s, id)
    expect(await save(s, id, { volatilityPpm: 100_000 })).toEqual({ status: 204, body: null })
    expect((await detail(s, id)).plan.blocked).toBe('no-funds')
    expect(s.f.ib.cycles).toHaveLength(1)
  })

  test('a cycle ended by an accepted write (next cycle not opened yet) may change N: that is no no-funds run', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    startCycleOn(s, id, '2026-12-01')
    await seedIbFill(s, id, 'buy', 9, 1_000_000n, '2026-12-02')
    await acceptEnd((a) => s.req('POST', `/api/ib/runs/${id}/fills`, { side: 'sell', shares: 9, price: '110', fee: '0', filledOn: '2026-12-08', ...a }))
    expect(await save(s, id, { splits: 20 })).toEqual({ status: 204, body: null })
    expect(s.f.ib.runs.find((r) => r.id === id)).toMatchObject({ splits: 20 })
  })
})

describe('reverse rows after an accepted end', () => {
  test('a save with a reverse key writes no row onto the locked cycle; the run holds the value', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    startCycleOn(s, id, '2026-12-01')
    await seedIbFill(s, id, 'buy', 9, 1_000_000n, '2026-12-02')
    await acceptEnd((a) => s.req('POST', `/api/ib/runs/${id}/fills`, { side: 'sell', shares: 9, price: '110', fee: '0', filledOn: '2026-12-08', ...a }))
    expect(s.f.ib.settles).toMatchObject([{ endedCycle: true }])
    expect(await save(s, id, { reverseAboveTenths: 300 })).toEqual({ status: 204, body: null })
    expect(s.f.ib.reverseChanges).toEqual([])
    expect(s.f.ib.runs.find((r) => r.id === id)).toMatchObject({ reverseAboveTenths: 300 })
  })

  test('the control: an open cycle gets its row', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    expect(await save(s, id, { reverseAboveTenths: 300 })).toEqual({ status: 204, body: null })
    expect(s.f.ib.reverseChanges).toHaveLength(1)
  })
})
