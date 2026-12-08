import { describe, it, expect } from 'bun:test'
import { assumedKit, order } from './ib-assumed-fixture'
import { ibSetup, newIbRun, seedIbFill, startCycleOn, type IbSetup } from './ib-http-fixture'
import { addRun, correct, DAY, detail, enter, enteredAndTakenBack, fill, gone, position, refused, remove, statusOf, THU_AM } from './ib-owner-split-fixture'

// Decision 6, R1: a closed run whose close date is on or after the split's date is checked like a live one, and the refusal names it.
const HALVE = { effectiveOn: DAY, ratioNum: 1, ratioDen: 2 }
const BEFORE = '2026-12-07'
const sellOnDay = (s: IbSetup, id: number, shares: number) => fill(s, id, 'sell', shares, DAY)
/** The fake keeps the first close date a run is given: the date is set again here so one run can be closed on two days in turn. */
async function closeOn(s: IbSetup, id: number, day: string) {
  await s.f.repos.ibRunRepo.updateStatus(id, 'closed', null, day)
  statusOf(s, id)!.closedOn = day
}

/** Run `id` has a buy of 10 assumed on 2026-12-03 on top of its 10 booked shares: 20 are shown. */
async function withAssumedBuy(s: IbSetup, id: number) {
  const kit = assumedKit(s.f, id)
  s.f.ib.runs.find((r) => r.id === id)!.assumeFrom = '2026-12-01'
  await kit.sent('2026-12-03', [order('buy', 'loc', 'main', 900_000n, 10)])
  await kit.close('2026-12-03', 880_000n)
}

describe('a closed run counts for an owner\'s split dated on or before its close date', () => {
  it('removal by run A of a split that run B, closed on DAY with a sale that needs it, assumes: 422 ib-split-in-use runs [B]; the split stays', async () => {
    const { s, id } = await position()
    const b = await addRun(s, 10, 'b')
    await enteredAndTakenBack(s, id)
    expect((await sellOnDay(s, b, 12)).status).toBe(201)
    await closeOn(s, b, DAY)
    expect(await remove(s, id, DAY)).toEqual({ status: 422, body: { error: 'ib-split-in-use', runs: [b] } })
    expect(s.f.priceSplits).toHaveLength(1)
  })

  it('the same with B closed on 2026-12-07: removed (B never counted it)', async () => {
    const { s, id } = await position()
    const b = await addRun(s, 10, 'b')
    await enteredAndTakenBack(s, id)
    expect((await sellOnDay(s, b, 12)).status).toBe(201)
    await closeOn(s, b, BEFORE)
    expect(await remove(s, id, DAY)).toEqual(gone)
    expect(s.f.priceSplits).toEqual([])
  })

  it('removal that would end B\'s cycle, B closed on DAY: ib-split-ends-other-run runs [B]', async () => {
    const { s, id } = await position()
    const b = await addRun(s, 10, 'b')
    await enteredAndTakenBack(s, id)
    expect((await sellOnDay(s, b, 10)).status).toBe(201)
    await closeOn(s, b, DAY)
    expect(await remove(s, id, DAY)).toEqual({ status: 422, body: { error: 'ib-split-ends-other-run', runs: [b] } })
    expect(s.f.priceSplits).toHaveLength(1)
  })

  it('entering a split dated on B\'s close date that B\'s books cannot carry: 422 ib-split-breaks-run runs [B] (R1)', async () => {
    const { s, id } = await position()
    const b = await addRun(s, 10, 'b')
    expect((await sellOnDay(s, b, 8)).status).toBe(201)
    await closeOn(s, b, DAY)
    expect(await enter(s, id, HALVE)).toEqual({ status: 422, body: { error: 'ib-split-breaks-run', runs: [b] } })
    expect([s.f.priceSplits, s.f.ib.corrections]).toEqual([[], []])
    await closeOn(s, b, BEFORE)
    expect((await enter(s, id, HALVE)).status).toBe(201)
  })

  it('entering one B\'s books carry: taken; B\'s plan.assumedSplits lists it and B\'s answer dated its close date is 201', async () => {
    const { s, id } = await position()
    const b = await addRun(s, 10, 'b')
    expect((await sellOnDay(s, b, 4)).status).toBe(201)
    await closeOn(s, b, DAY)
    expect((await enter(s, id, HALVE)).status).toBe(201)
    expect((await detail(s, b)).plan.assumedSplits).toMatchObject([{ effectiveOn: DAY, source: 'owner' }])
    expect((await correct(s, b, { kind: 'none', effectiveOn: DAY })).status).toBe(201)
  })

  it('the hard refusals name B before the settle-first of the entering and the removing run', async () => {
    const { s, id } = await position()
    const other = await addRun(s, 10, 'other')
    await withAssumedBuy(s, id)
    expect((await sellOnDay(s, id, 8)).status).toBe(201)
    expect((await sellOnDay(s, other, 8)).status).toBe(201)
    await closeOn(s, other, BEFORE)
    expect(await enter(s, id, HALVE)).toEqual(refused('ib-settle-first'))
    await closeOn(s, other, DAY)
    expect(await enter(s, id, HALVE)).toEqual({ status: 422, body: { error: 'ib-split-breaks-run', runs: [other] } })
    expect([s.f.priceSplits, s.f.ib.corrections]).toEqual([[], []])

    const second = await position()
    const b = await addRun(second.s, 10, 'b')
    await enteredAndTakenBack(second.s, second.id)
    await withAssumedBuy(second.s, second.id)
    expect((await sellOnDay(second.s, second.id, 15)).status).toBe(201)
    expect((await sellOnDay(second.s, b, 12)).status).toBe(201)
    await closeOn(second.s, b, BEFORE)
    expect(await remove(second.s, second.id, DAY)).toEqual(refused('ib-settle-first'))
    await closeOn(second.s, b, DAY)
    expect(await remove(second.s, second.id, DAY)).toEqual({ status: 422, body: { error: 'ib-split-in-use', runs: [b] } })
    expect(second.s.f.priceSplits).toHaveLength(1)
  })
})

describe('the earliest split day stays a bound of the live runs', () => {
  it('a closed run counted for the split\'s day whose first fill is earlier does not lower the bound of the live ones', async () => {
    const s = await ibSetup(THU_AM)
    const a = await newIbRun(s, { name: 'a' })
    startCycleOn(s, a, '2026-12-01')
    await seedIbFill(s, a, 'buy', 5, 900_000n, '2026-12-09')
    const b = await newIbRun(s, { name: 'b' })
    startCycleOn(s, b, '2026-12-01')
    await seedIbFill(s, b, 'buy', 5, 900_000n, '2026-12-02')
    await closeOn(s, b, DAY)
    const early = { status: 422, body: { error: 'ib-split-before-fills', earliest: '2026-12-09' } }
    expect(await enter(s, a, { effectiveOn: '2026-12-02', ratioNum: 3, ratioDen: 2 })).toEqual(early)
    expect(s.f.priceSplits).toEqual([])
  })
})
