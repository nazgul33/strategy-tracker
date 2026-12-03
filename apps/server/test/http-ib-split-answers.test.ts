import { describe, it, expect } from 'bun:test'
import { ibSetup, newIbRun, seedClose, seedIbCorrection, seedIbFill, startCycleOn, type IbSetup } from './ib-http-fixture'

const TUE_AM = '2026-12-08T15:00:00Z'
const THU_AM = '2026-12-10T15:00:00Z'
const SPLIT_DAY = '2026-12-08'
const SPLIT = { kind: 'split', effectiveOn: SPLIT_DAY }
const NONE = { kind: 'none', effectiveOn: SPLIT_DAY }
const MANUAL = { kind: 'manual', effectiveOn: SPLIT_DAY, shares: 21, avgPrice: '48.00' }
const refused = (error: string) => ({ status: 422, body: { error } })
const notFound = { status: 404, body: { error: 'not found' } }

const post = (s: IbSetup, id: number, body: unknown) => s.req('POST', `/api/ib/runs/${id}/corrections`, body)
const take = (s: IbSetup, id: number, corrId: number | string) => s.req('DELETE', `/api/ib/runs/${id}/corrections/${corrId}`)
const list = async (s: IbSetup, id: number) => (await s.req('GET', `/api/ib/runs/${id}/corrections`)).body
const detail = async (s: IbSetup, id: number) => (await s.req('GET', `/api/ib/runs/${id}`)).body
const books = async (s: IbSetup, id: number) => (await detail(s, id)).books
const sell = (s: IbSetup, id: number, shares: number) =>
  s.req('POST', `/api/ib/runs/${id}/fills`, { side: 'sell', shares, price: '60', fee: '0', filledOn: '2026-12-09' })

/** 10 shares bought at 100.0000 on 2026-12-02 and a split recorded for 2026-12-08 (2-for-1 unless told otherwise); Tuesday 2026-12-08, 10:00 New York. */
async function assumed(numerator = 2, denominator = 1) {
  const s = await ibSetup(TUE_AM)
  const id = await newIbRun(s)
  startCycleOn(s, id, '2026-12-01')
  await seedIbFill(s, id, 'buy', 10, 1_000_000n, '2026-12-02')
  s.f.priceSplits.push({ ticker: 'TQQQ', effectiveOn: SPLIT_DAY, numerator, denominator, source: 'provider', recordedAt: '' })
  return { s, id }
}

async function hold(s: IbSetup, id: number, fromDate: string) {
  await s.f.repos.ibRunRepo.updateStatus(id, 'paused', 'split-suspected')
  await s.f.repos.ibHoldRepo.insert({ runId: id, fromDate, toDate: null, reason: 'split-suspected' })
}

describe('IB split answers', () => {
  it('split as assumed books the recorded ratio and changes no figure', async () => {
    const { s, id } = await assumed()
    const before = await detail(s, id)
    expect(before.books).toMatchObject({ shares: 20, avg: '500000' })
    expect(before.plan.assumedSplits).toEqual([
      { effectiveOn: SPLIT_DAY, ratioNum: 2, ratioDen: 1, source: 'provider', sharesBefore: 10, avgBefore: '1000000', shares: 20, avg: '500000' },
    ])
    expect(await post(s, id, SPLIT)).toEqual({ status: 201, body: { id: s.f.ib.corrections[0]!.id } })
    expect(s.f.ib.corrections).toMatchObject([{ runId: id, kind: 'split', effectiveOn: SPLIT_DAY, ratioNum: 2, ratioDen: 1, shares: null, avgPrice: null, amountCents: null, note: null }])
    // The split is no longer listed as assumed; nothing else differs.
    expect(await detail(s, id)).toEqual({ ...before, plan: { ...before.plan, assumedSplits: [] } })
  })

  it('takes the recorded ratio when the body repeats it, in whole or in part', async () => {
    for (const ratio of [{ ratioNum: 2, ratioDen: 1 }, { ratioNum: 2 }, { ratioDen: 1 }, { ratioNum: null, ratioDen: null }]) {
      const { s, id } = await assumed()
      expect((await post(s, id, { ...SPLIT, ...ratio, note: 'ex-date' })).status).toBe(201)
      expect(s.f.ib.corrections).toMatchObject([{ kind: 'split', ratioNum: 2, ratioDen: 1, note: 'ex-date' }])
    }
  })

  it('refuses a split on a day with no recorded split', async () => {
    const { s, id } = await assumed()
    expect(await post(s, id, { kind: 'split', effectiveOn: '2026-12-07' })).toEqual(refused('ib-no-recorded-split'))
    expect(await post(s, id, { kind: 'split', effectiveOn: '2026-12-07', ratioNum: 2, ratioDen: 1 })).toEqual(refused('ib-no-recorded-split'))
    expect(s.f.ib.corrections).toHaveLength(0)
  })

  it('refuses a split for a split recorded before the latest cycle or for another ticker', async () => {
    const { s, id } = await assumed()
    s.f.priceSplits.length = 0
    s.f.priceSplits.push({ ticker: 'TQQQ', effectiveOn: '2026-11-30', numerator: 2, denominator: 1, source: 'provider', recordedAt: '' })
    s.f.priceSplits.push({ ticker: 'SOXL', effectiveOn: SPLIT_DAY, numerator: 2, denominator: 1, source: 'provider', recordedAt: '' })
    expect(await post(s, id, { kind: 'split', effectiveOn: '2026-11-30' })).toEqual(refused('ib-no-recorded-split'))
    expect(await post(s, id, SPLIT)).toEqual(refused('ib-no-recorded-split'))
    expect(s.f.ib.corrections).toHaveLength(0)
  })

  it('refuses a ratio that differs from the record', async () => {
    const { s, id } = await assumed()
    for (const ratio of [{ ratioNum: 3, ratioDen: 1 }, { ratioNum: 2, ratioDen: 3 }, { ratioNum: 1, ratioDen: 2 }, { ratioDen: 2 }, { ratioNum: '2', ratioDen: 1 }, { ratioNum: 0 }]) {
      expect(await post(s, id, { ...SPLIT, ...ratio })).toEqual(refused('ib-split-mismatch'))
    }
    expect(s.f.ib.corrections).toHaveLength(0)
    expect((await books(s, id)).shares).toBe(20)
  })

  it('no split denies it: the books go back to 10 shares', async () => {
    const { s, id } = await assumed()
    expect(await post(s, id, NONE)).toEqual({ status: 201, body: { id: s.f.ib.corrections[0]!.id } })
    expect(s.f.ib.corrections).toMatchObject([{ kind: 'none', effectiveOn: SPLIT_DAY, ratioNum: null, ratioDen: null }])
    expect(await books(s, id)).toMatchObject({ shares: 10, avg: '1000000' })
    expect(s.f.ib.runs.find((r) => r.id === id)).toMatchObject({ status: 'active', holdReason: null })
  })

  it('fix shares and price answers it with the owner\'s numbers', async () => {
    const { s, id } = await assumed()
    expect((await post(s, id, MANUAL)).status).toBe(201)
    expect(await books(s, id)).toMatchObject({ shares: 21, avg: '480000' })
  })

  it('refuses a second answer', async () => {
    for (const first of [SPLIT, NONE, MANUAL]) {
      const { s, id } = await assumed()
      expect((await post(s, id, first)).status).toBe(201)
      for (const second of [SPLIT, { ...SPLIT, ratioNum: 3, ratioDen: 1 }, NONE, MANUAL]) expect(await post(s, id, second)).toEqual(refused('ib-split-answered'))
      expect(s.f.ib.corrections).toHaveLength(1)
      await seedIbCorrection(s, id, { kind: 'cash', effectiveOn: SPLIT_DAY, amountCents: 100 })
    }
  })

  it('refuses no split when a later sell needs the assumed shares', async () => {
    const { s, id } = await assumed()
    s.setNow(THU_AM)
    expect((await sell(s, id, 15)).status).toBe(201)
    expect(await post(s, id, NONE)).toEqual(refused('ib-negative-shares'))
    expect(await post(s, id, { ...MANUAL, shares: 14 })).toEqual(refused('ib-negative-shares'))
    expect(s.f.ib.corrections).toHaveLength(0)
    expect((await books(s, id)).shares).toBe(5)
    expect((await post(s, id, { ...MANUAL, shares: 16 })).status).toBe(201)
    expect((await books(s, id)).shares).toBe(1)
  })

  it('a none answer with no date that falls on the split day is checked too', async () => {
    const { s, id } = await assumed()
    s.setNow(THU_AM)
    expect((await sell(s, id, 15)).status).toBe(201)
    await hold(s, id, '2026-12-09')
    expect(await post(s, id, { kind: 'none' })).toEqual(refused('ib-negative-shares'))
    expect(s.f.ib.corrections).toHaveLength(0)
    expect(s.f.ib.runs.find((r) => r.id === id)).toMatchObject({ status: 'paused', holdReason: 'split-suspected' })
    expect(s.f.ib.holds).toMatchObject([{ toDate: null }])
  })

  it('checks a split answer once, not on top of the assumed split', async () => {
    const { s, id } = await assumed(1, 2)
    s.setNow(THU_AM)
    expect((await books(s, id)).shares).toBe(5)
    expect((await sell(s, id, 4)).status).toBe(201)
    expect((await post(s, id, SPLIT)).status).toBe(201)
    expect(s.f.ib.corrections).toMatchObject([{ kind: 'split', ratioNum: 1, ratioDen: 2 }])
    expect((await books(s, id)).shares).toBe(1)
  })

  it('takes an answer back: the split is assumed again', async () => {
    const { s, id } = await assumed()
    const corrId = (await post(s, id, MANUAL)).body.id
    expect((await books(s, id)).shares).toBe(21)
    expect(await take(s, id, corrId)).toEqual({ status: 204, body: null })
    expect(await list(s, id)).toEqual([])
    expect(s.f.ib.corrections).toHaveLength(0)
    expect(await books(s, id)).toMatchObject({ shares: 20, avg: '500000' })
    expect(await take(s, id, corrId)).toEqual(notFound)
    expect((await post(s, id, NONE)).status).toBe(201)
    expect((await books(s, id)).shares).toBe(10)
  })

  it('taking back a none answer is checked like a write', async () => {
    const { s, id } = await assumed(1, 2)
    const corrId = (await post(s, id, NONE)).body.id
    s.setNow(THU_AM)
    expect((await sell(s, id, 8)).status).toBe(201)
    expect(await take(s, id, corrId)).toEqual(refused('ib-negative-shares'))
    expect(s.f.ib.corrections).toHaveLength(1)
    expect((await books(s, id)).shares).toBe(2)
    await s.req('DELETE', `/api/ib/runs/${id}/fills/${s.f.ib.fills.at(-1)!.id}`)
    expect((await take(s, id, corrId)).status).toBe(204)
    expect((await books(s, id)).shares).toBe(5)
  })

  it('refuses to take back a cash correction, a hold answer, an unknown id', async () => {
    const { s, id } = await assumed()
    const cash = await seedIbCorrection(s, id, { kind: 'cash', effectiveOn: SPLIT_DAY, amountCents: -500 })
    const fix = await seedIbCorrection(s, id, { kind: 'manual', effectiveOn: '2026-12-04', shares: 10, avgPrice: 990_000n })
    await hold(s, id, SPLIT_DAY)
    const falseAlarm = (await post(s, id, { kind: 'none' })).body.id
    expect(s.f.ib.corrections.find((c) => c.id === falseAlarm)).toMatchObject({ kind: 'none', effectiveOn: '2026-12-07' })
    for (const corrId of [cash, fix, falseAlarm]) expect(await take(s, id, corrId)).toEqual(refused('ib-correction-not-removable'))
    const other = await newIbRun(s, { name: 'other' })
    const foreign = (await post(s, other, { kind: 'cash', effectiveOn: SPLIT_DAY, amountCents: 1 })).body.id
    for (const corrId of [999_999, foreign, 'x', 0]) expect(await take(s, id, corrId)).toEqual(notFound)
    expect(await take(s, 999_999, cash)).toEqual(notFound)
    expect(s.f.ib.corrections).toHaveLength(4)
  })

  it('lists answersSplit true only for the current answer', async () => {
    const { s, id } = await assumed()
    const row = { runId: id, effectiveOn: SPLIT_DAY, ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: null, note: null }
    const older = await s.f.repos.ibCorrectionRepo.insert({ ...row, kind: 'none' })
    const current = await s.f.repos.ibCorrectionRepo.insert({ ...row, kind: 'split', ratioNum: 2, ratioDen: 1 })
    await seedIbCorrection(s, id, { kind: 'cash', effectiveOn: SPLIT_DAY, amountCents: 100 })
    await seedIbCorrection(s, id, { kind: 'manual', effectiveOn: '2026-12-04', shares: 10, avgPrice: 990_000n })
    const rows: { id: number; kind: string; answersSplit: boolean }[] = await list(s, id)
    expect(rows.map((c) => [c.kind, c.answersSplit])).toEqual([['cash', false], ['split', true], ['none', false], ['manual', false]])
    expect(rows.find((c) => c.answersSplit)!.id).toBe(current)
    expect(await take(s, id, older)).toEqual(refused('ib-correction-not-removable'))
    expect((await take(s, id, current)).status).toBe(204)
  })

  it('a none answer with no date still answers a split hold', async () => {
    const { s, id } = await assumed()
    await seedClose(s, 'TQQQ', '2026-12-07', 1_000_000n)
    await hold(s, id, SPLIT_DAY)
    expect(await post(s, id, { kind: 'none', note: 'false alarm' })).toEqual({ status: 201, body: { id: s.f.ib.corrections[0]!.id } })
    expect(s.f.ib.corrections).toMatchObject([{ kind: 'none', effectiveOn: '2026-12-07', note: 'false alarm' }])
    expect(s.f.ib.runs.find((r) => r.id === id)).toMatchObject({ status: 'active', holdReason: null })
    expect(s.f.ib.holds).toMatchObject([{ fromDate: SPLIT_DAY, toDate: SPLIT_DAY, reason: 'split-suspected' }])
    expect((await books(s, id)).shares).toBe(20)
    expect(await list(s, id)).toMatchObject([{ kind: 'none', answersSplit: false }])
  })

  it('a none answer with no date on a run that is not held is refused, also the day after the split day', async () => {
    const { s, id } = await assumed()
    s.setNow('2026-12-09T15:00:00Z')
    expect(await post(s, id, { kind: 'none' })).toEqual(refused('ib-no-split-hold'))
    expect(await post(s, id, { kind: 'none', effectiveOn: '2026-12-07' })).toEqual(refused('ib-no-split-hold'))
    expect(s.f.ib.corrections).toHaveLength(0)
  })

  it('an answer to the split releases a split hold; taking it back leaves the run active', async () => {
    const { s, id } = await assumed()
    await hold(s, id, SPLIT_DAY)
    const corrId = (await post(s, id, NONE)).body.id
    expect(s.f.ib.runs.find((r) => r.id === id)).toMatchObject({ status: 'active', holdReason: null })
    expect((await take(s, id, corrId)).status).toBe(204)
    expect(s.f.ib.runs.find((r) => r.id === id)).toMatchObject({ status: 'active', holdReason: null })
  })
})
