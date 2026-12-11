import { describe, it, expect } from 'bun:test'
import { ibSetup, newIbRun, seedIbCorrection, seedIbFill, startCycleOn, type IbSetup } from './ib-http-fixture'

const THU_AM = '2026-12-10T15:00:00Z'
const MON_AM = '2026-12-07T15:00:00Z'
const refused = (error: string) => ({ status: 422, body: { error } })

const post = (s: IbSetup, id: number, body: unknown) => s.req('POST', `/api/ib/runs/${id}/corrections`, body)
const take = (s: IbSetup, id: number, corrId: number) => s.req('DELETE', `/api/ib/runs/${id}/corrections/${corrId}`)
const detail = async (s: IbSetup, id: number) => (await s.req('GET', `/api/ib/runs/${id}`)).body
const snapshot = (s: IbSetup) => structuredClone({ fills: s.f.ib.fills, cycles: s.f.ib.cycles, corrections: s.f.ib.corrections, holds: s.f.ib.holds })

/** 10 shares bought on 2026-12-02 and a 2-for-1 split recorded for 12-08, held from 12-09: a dateless "no split" is dated 12-08, the split's day. Thursday 12-10. */
async function heldAfterSplit() {
  const s = await ibSetup(THU_AM)
  const id = await newIbRun(s)
  startCycleOn(s, id, '2026-12-01')
  await seedIbFill(s, id, 'buy', 10, 1_000_000n, '2026-12-02')
  s.f.priceSplits.push({ ticker: 'TQQQ', effectiveOn: '2026-12-08', numerator: 2, denominator: 1, source: 'provider', recordedAt: '' })
  await s.f.repos.ibRunRepo.updateStatus(id, 'paused', 'split-suspected')
  await s.f.repos.ibHoldRepo.insert({ runId: id, fromDate: '2026-12-09', toDate: null, reason: 'split-suspected' })
  return { s, id }
}

/** 20 shares bought on 12-02 and all sold on 12-03; a 1-for-20 split recorded for 12-04 met no shares, and cycle 2 opened on that day. Monday 12-07. */
async function soldOutBeforeSplit() {
  const s = await ibSetup(MON_AM)
  const id = await newIbRun(s, { splits: 20, costPpm: 0 })
  startCycleOn(s, id, '2026-12-01')
  await seedIbFill(s, id, 'buy', 20, 500_000n, '2026-12-02')
  await seedIbFill(s, id, 'sell', 20, 600_000n, '2026-12-03')
  await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-12-04', numerator: 1, denominator: 20 }, [])
  return { s, id }
}

describe('a dateless "no split" on a held run', () => {
  it('denies the recorded split of the day before the hold, releases the hold, and taking it back assumes the split again', async () => {
    const { s, id } = await heldAfterSplit()
    const made = await post(s, id, { kind: 'none' })
    expect(made).toEqual({ status: 201, body: { id: s.f.ib.corrections[0]!.id } })
    expect(s.f.ib.corrections).toMatchObject([{ kind: 'none', effectiveOn: '2026-12-08', ratioNum: null, ratioDen: null }])
    expect(s.f.ib.runs.find((r) => r.id === id)).toMatchObject({ status: 'active', holdReason: null })
    expect(s.f.ib.holds).toMatchObject([{ fromDate: '2026-12-09', toDate: '2026-12-10' }])
    expect((await detail(s, id)).books).toMatchObject({ shares: 10, avg: '1000000' })

    // the latest cycle holds this marker and nothing else
    expect(await take(s, id, made.body.id)).toEqual({ status: 204, body: null })
    expect(s.f.ib.corrections).toEqual([])
    expect((await detail(s, id)).books).toMatchObject({ shares: 20, avg: '500000' })
    expect(s.f.ib.runs.find((r) => r.id === id)).toMatchObject({ status: 'active', holdReason: null })
  })
})

describe('the cycle-end check of a split answer', () => {
  it('an answer that would end the cycle and is not accepted answers 409 ib-cycle-ends and writes nothing', async () => {
    const s = await ibSetup(MON_AM)
    const id = await newIbRun(s, { splits: 20, costPpm: 0 })
    startCycleOn(s, id, '2026-12-01')
    await seedIbFill(s, id, 'buy', 20, 500_000n, '2026-12-02')
    await seedIbFill(s, id, 'sell', 10, 600_000n, '2026-12-03')
    await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-12-04', numerator: 1, denominator: 20 }, [])
    const before = snapshot(s)
    const asked = await post(s, id, { kind: 'split', effectiveOn: '2026-12-04' })
    expect(asked).toEqual({ status: 409, body: { error: 'ib-cycle-ends', endsOn: '2026-12-04', seq: 1, book: [], token: expect.stringMatching(/^[0-9a-f]{12}$/), leaves: [] } })
    expect(snapshot(s)).toEqual(before)
  })

  it('taking back an answer of an earlier cycle answers ib-cycle-closed and writes nothing', async () => {
    const { s, id } = await soldOutBeforeSplit()
    expect((await detail(s, id)).cycle).toMatchObject({ seq: 2, startDate: '2026-12-04' })
    const old = await seedIbCorrection(s, id, { kind: 'manual', effectiveOn: '2026-12-02', shares: 20, avgPrice: 500_000n })
    const before = snapshot(s)
    expect(await take(s, id, old)).toEqual(refused('ib-cycle-closed'))
    expect(snapshot(s)).toEqual(before)
  })

  it('a "no split" on a split that met no shares is taken back from a cycle that holds only that marker', async () => {
    const { s, id } = await soldOutBeforeSplit()
    const made = await post(s, id, { kind: 'none', effectiveOn: '2026-12-04' })
    expect(made.status).toBe(201)
    const cycles = snapshot(s).cycles
    expect(cycles).toHaveLength(2)
    expect(await take(s, id, made.body.id)).toEqual({ status: 204, body: null })
    expect(s.f.ib.corrections).toEqual([])
    expect(s.f.ib.cycles).toEqual(cycles)
  })
})
