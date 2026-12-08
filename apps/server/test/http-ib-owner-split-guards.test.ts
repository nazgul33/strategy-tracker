import { describe, it, expect } from 'bun:test'
import { addRun, books, DAY, enter, fill, position, refused, sell, THREE_FOR_TWO, THU_AM } from './ib-owner-split-fixture'
import { seedIbCorrection, type IbSetup } from './ib-http-fixture'

const HALVE = { effectiveOn: DAY, ratioNum: 1, ratioDen: 2 }
const nothingWritten = (s: IbSetup) => expect([s.f.priceSplits, s.f.ib.corrections]).toEqual([[], []])

describe('IB split entered by hand: the day', () => {
  it('refuses a Saturday, a Sunday and an NYSE holiday', async () => {
    const { s, id } = await position()
    // 2026-11-26 is Thanksgiving; the check comes before the one for a day before the latest cycle
    for (const effectiveOn of ['2026-12-05', '2026-12-06', '2026-11-26']) {
      expect([effectiveOn, await enter(s, id, { ...THREE_FOR_TWO, effectiveOn })]).toEqual([effectiveOn, refused('ib-split-not-trading-day')])
    }
    nothingWritten(s)
    // the trading days around the weekend are taken
    expect((await enter(s, id, { ...THREE_FOR_TWO, effectiveOn: '2026-12-04' })).status).toBe(201)
    expect((await enter(s, id, { ...THREE_FOR_TWO, effectiveOn: '2026-12-07' })).status).toBe(201)
  })

  it('checks the day right after the date checks, before the ratio', async () => {
    const { s, id } = await position()
    expect(await enter(s, id, { effectiveOn: '2026-12-05', ratioNum: 0, ratioDen: 1 })).toEqual(refused('ib-split-not-trading-day'))
    expect(await enter(s, id, { ...THREE_FOR_TWO, effectiveOn: '2026-12-12' })).toEqual(refused('correction-date-in-future'))
    expect(await enter(s, id, { ...THREE_FOR_TWO, effectiveOn: '2026-12-05x' })).toEqual(refused('invalid-date'))
    nothingWritten(s)
  })
})

describe('IB split entered by hand: the other runs on the ticker', () => {
  /** The entering run and a sibling with 10 shares each; Thursday, after the sibling sold 8 on 2026-12-09. */
  async function withSibling() {
    const { s, id } = await position()
    const other = await addRun(s, 10, 'other')
    s.setNow(THU_AM)
    expect((await sell(s, other, 8)).status).toBe(201)
    return { s, id, other }
  }

  it('refuses a reverse split a sibling\'s later sell cannot carry, and records nothing', async () => {
    const { s, id, other } = await withSibling()
    // the entering run's own books would hold: 10 shares become 5; the sibling's 5 cannot cover its sell of 8
    expect(await enter(s, id, HALVE)).toEqual({ status: 422, body: { error: 'ib-split-breaks-run', runs: [other] } })
    nothingWritten(s)
    expect((await books(s, id)).shares).toBe(10)
    expect((await books(s, other)).shares).toBe(2)
    // a split the sibling can carry is taken
    expect((await enter(s, id, { effectiveOn: DAY, ratioNum: 9, ratioDen: 10 })).status).toBe(201)
    expect((await books(s, other)).shares).toBe(1)
  })

  it('refuses a split that would end a sibling\'s cycle before one of its fills', async () => {
    const { s, id, other } = await withSibling()
    // 10 shares become 8, the sell of 8 ends the sibling's cycle on the morning of 2026-12-10, and a fill is dated that day
    expect((await fill(s, other, 'buy', 1, '2026-12-10')).status).toBe(201)
    expect(await enter(s, id, { effectiveOn: DAY, ratioNum: 4, ratioDen: 5 })).toEqual({ status: 422, body: { error: 'ib-split-breaks-run', runs: [other] } })
    nothingWritten(s)
  })

  it('checks a paused sibling and leaves a closed one alone', async () => {
    const { s, id, other } = await withSibling()
    await s.f.repos.ibRunRepo.updateStatus(other, 'paused', null)
    expect(await enter(s, id, HALVE)).toEqual({ status: 422, body: { error: 'ib-split-breaks-run', runs: [other] } })
    nothingWritten(s)
    await s.f.repos.ibRunRepo.updateStatus(other, 'closed', null, '2026-12-07')
    expect(await enter(s, id, HALVE)).toEqual({ status: 201, body: { id: s.f.ib.corrections[0]!.id, applied: true, replaced: null } })
    expect((await books(s, id)).shares).toBe(5)
  })

  it('reads a sibling that already has an answer for the day with that answer, not with the split assumed', async () => {
    const { s, id } = await position()
    const other = await addRun(s, 10, 'other')
    const manual = await seedIbCorrection(s, other, { kind: 'manual', effectiveOn: DAY, shares: 10, avgPrice: 900_000n })
    s.setNow(THU_AM)
    expect((await sell(s, other, 8)).status).toBe(201)
    expect((await enter(s, id, HALVE)).status).toBe(201)
    expect(s.f.ib.corrections.map((c) => [c.runId, c.kind])).toEqual([[other, 'manual'], [id, 'split']])
    expect(s.f.ib.corrections[0]!.id).toBe(manual)
    expect((await books(s, other)).shares).toBe(2)
  })

  it('keeps the entering run\'s own refusals as they were, and a run on another ticker is not read', async () => {
    const { s, id } = await position()
    const elsewhere = await addRun(s, 10, 'elsewhere')
    s.f.ib.runs.find((r) => r.id === elsewhere)!.ticker = 'SOXL'
    s.setNow(THU_AM)
    expect((await sell(s, elsewhere, 8)).status).toBe(201)
    expect((await enter(s, id, HALVE)).status).toBe(201)
    const own = await position()
    own.s.setNow(THU_AM)
    expect((await sell(own.s, own.id, 8)).status).toBe(201)
    expect(await enter(own.s, own.id, HALVE)).toEqual(refused('ib-negative-shares'))
  })
})
