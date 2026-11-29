import { describe, it, expect } from 'bun:test'
import { ibSetup, newIbRun, seedIbFill, startCycleOn, type IbSetup } from './ib-http-fixture'

const MON_AM = '2026-12-07T15:00:00Z'
const SPLIT_DAY = '2026-12-04'
const SPLIT = { kind: 'split', effectiveOn: SPLIT_DAY }
const closed = { status: 422, body: { error: 'ib-cycle-closed' } }

const post = (s: IbSetup, id: number, body: unknown) => s.req('POST', `/api/ib/runs/${id}/corrections`, body)
const take = (s: IbSetup, id: number, corrId: number) => s.req('DELETE', `/api/ib/runs/${id}/corrections/${corrId}`)
const list = async (s: IbSetup, id: number) => (await s.req('GET', `/api/ib/runs/${id}/corrections`)).body
const detail = async (s: IbSetup, id: number) => (await s.req('GET', `/api/ib/runs/${id}`)).body
const snapshot = (s: IbSetup) => structuredClone({ fills: s.f.ib.fills, cycles: s.f.ib.cycles, corrections: s.f.ib.corrections })

/**
 * 20 shares bought at 50.00 on 2026-12-02, `sold` of them sold at 60.00 on 12-03, and a 1-for-20 reverse split recorded for 12-04, which rounds
 * whatever is left down to no shares. Monday 2026-12-07, 10:00 New York.
 */
async function reverseSplit(sold: number) {
  const s = await ibSetup(MON_AM)
  const id = await newIbRun(s, { splits: 20, costPpm: 0 })
  startCycleOn(s, id, '2026-12-01')
  await seedIbFill(s, id, 'buy', 20, 500_000n, '2026-12-02')
  await seedIbFill(s, id, 'sell', sold, 600_000n, '2026-12-03')
  await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: SPLIT_DAY, numerator: 1, denominator: 20 }, [], null)
  return { s, id }
}

/** 10 shares are left for the split to take: the answer ends cycle 1, and cycle 2 opens from the split day. */
async function endedByAnswer() {
  const { s, id } = await reverseSplit(10)
  expect((await detail(s, id)).plan.blocked).toBe('unsettled')
  const answer: number = (await post(s, id, SPLIT)).body.id
  expect(s.f.ib.cycles).toMatchObject([{ seq: 1 }, { seq: 2, startDate: SPLIT_DAY, poolCents: 160_000 }])
  return { s, id, answer }
}

describe('taking back a split answer a cycle ended on', () => {
  it('taking back the answer that ended a cycle reopens it: one cycle, waiting again', async () => {
    const { s, id, answer } = await endedByAnswer()
    expect(await take(s, id, answer)).toEqual({ status: 204, body: null })
    expect(s.f.ib.cycles).toMatchObject([{ seq: 1, startDate: '2026-12-01' }])
    expect(s.f.ib.corrections).toEqual([])
    expect(await list(s, id)).toEqual([])
    const d = await detail(s, id)
    expect(d.cycle).toMatchObject({ seq: 1, ended: false })
    expect(d.books.shares).toBe(0)
    expect(d.plan).toMatchObject({ blocked: 'unsettled', kind: 'cycle-ended' })
    expect(s.f.ib.cycles).toHaveLength(1)
  })

  it('after the reopen, no split leaves the old cycle running with its shares', async () => {
    const { s, id, answer } = await endedByAnswer()
    expect((await take(s, id, answer)).status).toBe(204)
    expect((await post(s, id, { kind: 'none', effectiveOn: SPLIT_DAY })).status).toBe(201)
    expect(s.f.ib.cycles).toHaveLength(1)
    const d = await detail(s, id)
    expect(d.cycle.seq).toBe(1)
    expect(d.books).toMatchObject({ shares: 10, avg: '500000' })
    expect(d.plan.kind).not.toBe('cycle-ended')
    expect(d.plan.blocked).not.toBe('unsettled')
    expect(s.f.ib.cycles).toHaveLength(1)
  })

  it('after the reopen, the same answer ends the cycle again', async () => {
    const { s, id, answer } = await endedByAnswer()
    const before = snapshot(s).cycles[1]!
    expect((await take(s, id, answer)).status).toBe(204)
    expect((await post(s, id, SPLIT)).status).toBe(201)
    expect(s.f.ib.cycles).toMatchObject([{ seq: 1 }, { seq: 2, startDate: before.startDate, poolCents: before.poolCents, openFillId: before.openFillId }])
  })

  it('refuses the take-back once the new cycle has a fill', async () => {
    const { s, id, answer } = await endedByAnswer()
    const buy = await s.req('POST', `/api/ib/runs/${id}/fills`, { side: 'buy', shares: 1, price: '100', fee: '0', filledOn: SPLIT_DAY })
    expect(buy.status).toBe(201)
    const before = snapshot(s)
    expect(await take(s, id, answer)).toEqual(closed)
    expect(snapshot(s)).toEqual(before)
    expect((await detail(s, id)).cycle.seq).toBe(2)
  })

  it('refuses the take-back once the new cycle has another correction', async () => {
    const { s, id, answer } = await endedByAnswer()
    expect((await post(s, id, { kind: 'cash', effectiveOn: '2026-12-07', amountCents: -500 })).status).toBe(201)
    const before = snapshot(s)
    expect(await take(s, id, answer)).toEqual(closed)
    expect(snapshot(s)).toEqual(before)
  })

  it('an answer on the new cycle\'s first day that no cycle end rests on is taken back as before', async () => {
    // Everything was sold on 12-03, so cycle 1 ended on booked fills and the split met no shares.
    const { s, id } = await reverseSplit(20)
    expect((await detail(s, id)).cycle).toMatchObject({ seq: 2, startDate: SPLIT_DAY })
    const answer: number = (await post(s, id, SPLIT)).body.id
    const cycles = snapshot(s).cycles
    expect(cycles).toHaveLength(2)
    expect(await take(s, id, answer)).toEqual({ status: 204, body: null })
    expect(s.f.ib.cycles).toEqual(cycles)
    expect(s.f.ib.corrections).toEqual([])
    expect((await detail(s, id)).plan).toMatchObject({ kind: 'first-buy' })

    // Also with a fill booked in cycle 2: the answer is an ordinary one of the latest cycle.
    const again: number = (await post(s, id, SPLIT)).body.id
    expect((await s.req('POST', `/api/ib/runs/${id}/fills`, { side: 'buy', shares: 1, price: '100', fee: '0', filledOn: SPLIT_DAY })).status).toBe(201)
    expect((await take(s, id, again)).status).toBe(204)
    expect(s.f.ib.cycles).toEqual(cycles)
  })
})
