import { describe, it, expect, spyOn } from 'bun:test'
import { enterIbSplit } from '../src/domain/ib/owner-split'
import { makeSplitRecorder } from '../src/market/splits'
import { ibSetup, newIbRun, seedClose, seedIbFill, startCycleOn, type IbSetup } from './ib-http-fixture'

const TUE_AM = '2026-12-08T15:00:00Z'
const THU_AM = '2026-12-10T15:00:00Z'
const DAY = '2026-12-08'
const THREE_FOR_TWO = { effectiveOn: DAY, ratioNum: 3, ratioDen: 2 }
const refused = (error: string) => ({ status: 422, body: { error } })
const notFound = { status: 404, body: { error: 'not found' } }
const gone = { status: 204, body: null }

const enter = (s: IbSetup, id: number, body: unknown) => s.req('POST', `/api/ib/runs/${id}/splits`, body)
const remove = (s: IbSetup, id: number | string, day: string) => s.req('DELETE', `/api/ib/runs/${id}/splits/${day}`)
const correct = (s: IbSetup, id: number, body: unknown) => s.req('POST', `/api/ib/runs/${id}/corrections`, body)
const take = (s: IbSetup, id: number, corrId: number) => s.req('DELETE', `/api/ib/runs/${id}/corrections/${corrId}`)
const list = async (s: IbSetup, id: number) => (await s.req('GET', `/api/ib/runs/${id}/corrections`)).body
const detail = async (s: IbSetup, id: number) => (await s.req('GET', `/api/ib/runs/${id}`)).body
const books = async (s: IbSetup, id: number) => (await detail(s, id)).books
const fill = (s: IbSetup, id: number, side: 'buy' | 'sell', shares: number, filledOn = '2026-12-09') =>
  s.req('POST', `/api/ib/runs/${id}/fills`, { side, shares, price: '60', fee: '0', filledOn })
const sell = (s: IbSetup, id: number, shares: number) => fill(s, id, 'sell', shares)
/** `enterIbSplit` itself, for what a route cannot show: the error that is thrown on. */
const direct = async (s: IbSetup, id: number) =>
  enterIbSplit((await s.f.repos.ibRunRepo.get(id))!, THREE_FOR_TWO, { repos: s.f.repos, now: { today: DAY, time: '10:00' } })
const statusOf = (s: IbSetup, id: number) => s.f.ib.runs.find((r) => r.id === id)

/** A run on TQQQ whose cycle started 2026-12-01, with `shares` bought at 90.0000 on 2026-12-02. */
async function addRun(s: IbSetup, shares: number, name = 'ib') {
  const id = await newIbRun(s, { name })
  startCycleOn(s, id, '2026-12-01')
  await seedIbFill(s, id, 'buy', shares, 900_000n, '2026-12-02')
  return id
}

/** One run with 10 shares (unless told otherwise); Tuesday 2026-12-08, 10:00 New York. */
async function position(shares = 10) {
  const s = await ibSetup(TUE_AM)
  return { s, id: await addRun(s, shares) }
}

async function hold(s: IbSetup, id: number) {
  await s.f.repos.ibRunRepo.updateStatus(id, 'paused', 'split-suspected')
  await s.f.repos.ibHoldRepo.insert({ runId: id, fromDate: DAY, toDate: null, reason: 'split-suspected' })
}

/** The run's answer to the split it entered is taken back, so the split is only assumed. */
async function enteredAndTakenBack(s: IbSetup, id: number) {
  const corrId = (await enter(s, id, THREE_FOR_TWO)).body.id
  expect(await take(s, id, corrId)).toEqual(gone)
}

describe('IB split entered by hand', () => {
  it('records the owner\'s split and answers it for the run', async () => {
    const { s, id } = await position()
    await seedClose(s, 'TQQQ', '2026-12-07', 900_000n)
    const stored = structuredClone(s.f.priceHistory)
    expect(await enter(s, id, { ...THREE_FOR_TWO, note: 'as the broker shows' })).toEqual({ status: 201, body: { id: s.f.ib.corrections[0]!.id } })
    expect(s.f.priceSplits).toHaveLength(1)
    expect(s.f.priceSplits).toMatchObject([{ ticker: 'TQQQ', effectiveOn: DAY, numerator: 3, denominator: 2, source: 'owner' }])
    expect(s.f.ib.corrections).toMatchObject([{ runId: id, kind: 'split', effectiveOn: DAY, ratioNum: 3, ratioDen: 2, shares: null, avgPrice: null, amountCents: null, note: 'as the broker shows' }])
    expect(await list(s, id)).toMatchObject([{ kind: 'split', effectiveOn: DAY, ratioNum: 3, ratioDen: 2, answersSplit: true }])
    expect(await books(s, id)).toMatchObject({ shares: 15, avg: '600000' })
    expect(s.f.priceHistory).toEqual(stored)
  })

  it('reduces the ratio to lowest terms', async () => {
    const { s, id } = await position()
    expect((await enter(s, id, { effectiveOn: DAY, ratioNum: 6, ratioDen: 4 })).status).toBe(201)
    expect(s.f.priceSplits).toMatchObject([{ numerator: 3, denominator: 2 }])
    expect(s.f.ib.corrections).toMatchObject([{ kind: 'split', ratioNum: 3, ratioDen: 2, note: null }])
    expect((await books(s, id)).shares).toBe(15)
  })

  it('a 3-for-2 split of 5 shares gives 7; fix shares and price then sets 8', async () => {
    const { s, id } = await position(5)
    const corrId = (await enter(s, id, THREE_FOR_TWO)).body.id
    expect((await books(s, id)).shares).toBe(7)
    expect(await take(s, id, corrId)).toEqual(gone)
    expect((await books(s, id)).shares).toBe(7)
    expect((await correct(s, id, { kind: 'manual', effectiveOn: DAY, shares: 8, avgPrice: '56.25' })).status).toBe(201)
    expect(await books(s, id)).toMatchObject({ shares: 8, avg: '562500' })
  })

  it('reads the closes before the split divided, for the mornings after it', async () => {
    const { s, id } = await position()
    await seedClose(s, 'TQQQ', '2026-12-07', 900_000n)
    expect((await detail(s, id)).plan).toMatchObject({ date: DAY, lastClose: '900000' })
    expect((await enter(s, id, THREE_FOR_TWO)).status).toBe(201)
    expect((await detail(s, id)).plan).toMatchObject({ date: DAY, lastClose: '600000' })
    s.setNow('2026-12-09T15:00:00Z')
    await seedClose(s, 'TQQQ', DAY, 610_000n)
    expect((await detail(s, id)).plan).toMatchObject({ date: '2026-12-09', lastClose: '610000', prevCloses: ['600000', '610000'] })
    expect(s.f.priceHistory).toMatchObject([{ tradeDate: '2026-12-07', close: 900_000n }, { tradeDate: DAY, close: 610_000n }])
  })

  it('releases a split hold', async () => {
    const { s, id } = await position()
    await hold(s, id)
    expect((await enter(s, id, THREE_FOR_TWO)).status).toBe(201)
    expect(statusOf(s, id)).toMatchObject({ status: 'active', holdReason: null })
    expect(s.f.ib.holds).toMatchObject([{ fromDate: DAY, toDate: DAY, reason: 'split-suspected' }])
  })

  it('refuses a day that already has a recorded split', async () => {
    const { s, id } = await position()
    s.f.priceSplits.push({ ticker: 'TQQQ', effectiveOn: DAY, numerator: 2, denominator: 1, source: 'provider', recordedAt: '' })
    expect(await enter(s, id, THREE_FOR_TWO)).toEqual(refused('ib-split-recorded'))
    expect(s.f.priceSplits).toMatchObject([{ numerator: 2, denominator: 1, source: 'provider' }])
    expect(s.f.ib.corrections).toHaveLength(0)

    const own = await position()
    const other = await addRun(own.s, 4, 'other')
    expect((await enter(own.s, own.id, THREE_FOR_TWO)).status).toBe(201)
    for (const run of [own.id, other]) expect(await enter(own.s, run, { effectiveOn: DAY, ratioNum: 2, ratioDen: 1 })).toEqual(refused('ib-split-recorded'))
    expect(own.s.f.priceSplits).toMatchObject([{ numerator: 3, denominator: 2, source: 'owner' }])
    expect(own.s.f.ib.corrections).toHaveLength(1)
  })

  it('refuses bad input', async () => {
    const { s, id } = await position()
    const bad: [string, Record<string, unknown>][] = [
      ['invalid-ratio', { ratioNum: 0 }], ['invalid-ratio', { ratioNum: 1.5, ratioDen: 1 }], ['invalid-ratio', { ratioNum: 2, ratioDen: 2 }],
      ['invalid-ratio', { ratioNum: 1_000_001, ratioDen: 1 }], ['invalid-ratio', { ratioNum: 1, ratioDen: 1_000_001 }],
      ['invalid-ratio', { ratioNum: 2_000_000, ratioDen: 1_000_000 }], ['invalid-ratio', { ratioNum: -3 }], ['invalid-ratio', { ratioNum: '3' }],
      ['invalid-ratio', { ratioDen: null }], ['invalid-ratio', { ratioNum: undefined }],
      ['correction-date-in-future', { effectiveOn: '2026-12-09' }],
      ['invalid-date', { effectiveOn: '12/08' }], ['invalid-date', { effectiveOn: '2026-02-30' }], ['invalid-date', { effectiveOn: undefined }],
      ['invalid-date', { effectiveOn: '2026-12-09x', ratioNum: 0 }],
      ['invalid-note', { note: 5 }], ['invalid-note', { note: 'n'.repeat(256) }],
    ]
    for (const [error, body] of bad) expect([body, await enter(s, id, { ...THREE_FOR_TWO, ...body })]).toEqual([body, refused(error)])
    expect(await enter(s, id, 'x')).toEqual(refused('invalid-date'))
    expect(s.f.priceSplits).toEqual([])
    expect(s.f.ib.corrections).toHaveLength(0)
    expect(await enter(s, 999_999, THREE_FOR_TWO)).toEqual(notFound)
    expect((await enter(s, id, { effectiveOn: DAY, ratioNum: 1_000_000, ratioDen: 999_999 })).status).toBe(201)
  })

  it('refuses a day before the latest cycle', async () => {
    const { s, id } = await position()
    expect(await enter(s, id, { ...THREE_FOR_TWO, effectiveOn: '2026-11-30' })).toEqual(refused('ib-cycle-closed'))
    expect(s.f.priceSplits).toEqual([])
    expect(s.f.ib.corrections).toHaveLength(0)
    // on the cycle's first day it is taken; the shares bought the day after are not split
    expect((await enter(s, id, { ...THREE_FOR_TWO, effectiveOn: '2026-12-01' })).status).toBe(201)
    expect(s.f.priceSplits).toMatchObject([{ effectiveOn: '2026-12-01', source: 'owner' }])
    expect((await books(s, id)).shares).toBe(10)
  })

  it('refuses a split that the books cannot carry, and records nothing', async () => {
    const { s, id } = await position()
    s.setNow(THU_AM)
    expect((await sell(s, id, 8)).status).toBe(201)
    expect(await enter(s, id, { effectiveOn: DAY, ratioNum: 1, ratioDen: 2 })).toEqual(refused('ib-negative-shares'))
    // 10 shares become 8, the sell of 8 ends the cycle on the morning of 2026-12-10, and a fill is dated that day
    expect((await fill(s, id, 'buy', 1, '2026-12-10')).status).toBe(201)
    expect(await enter(s, id, { effectiveOn: DAY, ratioNum: 4, ratioDen: 5 })).toEqual(refused('ib-fill-after-cycle-end'))
    expect(s.f.priceSplits).toEqual([])
    expect(s.f.ib.corrections).toHaveLength(0)
    expect((await books(s, id)).shares).toBe(3)
    expect((await enter(s, id, { effectiveOn: DAY, ratioNum: 9, ratioDen: 10 })).status).toBe(201)
    expect((await books(s, id)).shares).toBe(2)
  })

  it('removes the record again when the correction cannot be stored', async () => {
    const { s, id } = await position()
    const insert = s.f.repos.ibCorrectionRepo.insert
    s.f.repos.ibCorrectionRepo.insert = async () => { throw new Error('db down') }
    await expect(direct(s, id)).rejects.toThrow('db down')
    expect(s.f.priceSplits).toEqual([])
    s.f.repos.ibCorrectionRepo.insert = insert
    // another writer recorded a split for the day after this one was read
    const recordOwner = s.f.repos.priceSplitRepo.recordOwner
    s.f.repos.priceSplitRepo.recordOwner = async () => false
    await expect(direct(s, id)).rejects.toMatchObject({ name: 'DomainError', kind: 'ib-split-recorded' })
    expect(s.f.ib.corrections).toHaveLength(0)
    s.f.repos.priceSplitRepo.recordOwner = recordOwner
    expect(await direct(s, id)).toBe(s.f.ib.corrections[0]!.id)
  })

  it('throws the insert\'s error when the record cannot be removed either', async () => {
    const { s, id } = await position()
    s.f.repos.ibCorrectionRepo.insert = async () => { throw new Error('db down') }
    s.f.repos.priceSplitRepo.removeOwner = async () => { throw new Error('still down') }
    const logged = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await expect(direct(s, id)).rejects.toThrow('db down')
      expect(logged.mock.calls.map((c) => c.join(' '))).toEqual([expect.stringContaining('still down')])
    } finally { logged.mockRestore() }
    expect(s.f.priceSplits).toHaveLength(1)
  })

  it('on a day the run fixed by hand, records the split and keeps the manual correction as the answer', async () => {
    const { s, id } = await position()
    const manual = (await correct(s, id, { kind: 'manual', effectiveOn: DAY, shares: 21, avgPrice: '48.00' })).body.id
    await hold(s, id)
    expect(await enter(s, id, { effectiveOn: DAY, ratioNum: 2, ratioDen: 1 })).toEqual({ status: 201, body: { id: manual } })
    expect(s.f.priceSplits).toMatchObject([{ ticker: 'TQQQ', effectiveOn: DAY, numerator: 2, denominator: 1, source: 'owner' }])
    expect(s.f.ib.corrections).toHaveLength(1)
    expect(await list(s, id)).toMatchObject([{ id: manual, kind: 'manual', effectiveOn: DAY, shares: 21, answersSplit: true }])
    expect(await books(s, id)).toMatchObject({ shares: 21, avg: '480000' })
    expect(statusOf(s, id)).toMatchObject({ status: 'active', holdReason: null })
    expect(s.f.ib.holds).toMatchObject([{ toDate: DAY }])
  })

  it('on a day the run answered no split, records the split and keeps it denied', async () => {
    const { s, id } = await position()
    const other = await addRun(s, 10, 'other')
    await seedClose(s, 'TQQQ', '2026-12-04', 900_000n)
    await seedClose(s, 'TQQQ', '2026-12-07', 450_000n)
    await hold(s, id)
    const none = (await correct(s, id, { kind: 'none' })).body.id
    expect(s.f.ib.corrections).toMatchObject([{ id: none, kind: 'none', effectiveOn: '2026-12-07' }])
    const before = await detail(s, id)
    expect(before).toMatchObject({ books: { shares: 10, avg: '900000' }, plan: { lastClose: '450000', prevCloses: ['900000', '450000'] } })
    expect(await enter(s, id, { effectiveOn: '2026-12-07', ratioNum: 2, ratioDen: 1 })).toEqual({ status: 201, body: { id: none } })
    expect(s.f.priceSplits).toMatchObject([{ effectiveOn: '2026-12-07', numerator: 2, denominator: 1, source: 'owner' }])
    expect(s.f.ib.corrections).toHaveLength(1)
    expect(await detail(s, id)).toEqual(before)
    expect(await list(s, id)).toMatchObject([{ id: none, kind: 'none', answersSplit: true }])
    // the run that has not answered assumes it and reads the close before it divided
    expect(await detail(s, other)).toMatchObject({ books: { shares: 20, avg: '450000' }, plan: { prevCloses: ['450000', '450000'] } })
  })

  it('another IB run on the ticker assumes the owner\'s split', async () => {
    const { s, id } = await position()
    const other = await addRun(s, 4, 'other')
    const elsewhere = await newIbRun(s, { name: 'elsewhere', ticker: 'SOXL' })
    await seedIbFill(s, elsewhere, 'buy', 4, 900_000n, DAY)
    expect((await enter(s, id, THREE_FOR_TWO)).status).toBe(201)
    expect(await books(s, other)).toMatchObject({ shares: 6, avg: '600000' })
    expect(await list(s, other)).toEqual([])
    expect((await books(s, elsewhere)).shares).toBe(4)
    expect((await correct(s, other, { kind: 'none', effectiveOn: DAY })).status).toBe(201)
    expect(await books(s, other)).toMatchObject({ shares: 4, avg: '900000' })
    expect((await books(s, id)).shares).toBe(15)
  })

  it('removes an owner\'s split once its answer is taken back', async () => {
    const { s, id } = await position()
    const corrId = (await enter(s, id, THREE_FOR_TWO)).body.id
    expect((await correct(s, id, { kind: 'cash', effectiveOn: DAY, amountCents: 100 })).status).toBe(201)
    expect(await take(s, id, corrId)).toEqual(gone)
    expect((await books(s, id)).shares).toBe(15)
    expect(await remove(s, id, DAY)).toEqual(gone)
    expect(s.f.priceSplits).toEqual([])
    expect(await books(s, id)).toMatchObject({ shares: 10, avg: '900000' })
    expect(await remove(s, id, DAY)).toEqual(notFound)
    expect((await enter(s, id, { effectiveOn: DAY, ratioNum: 2, ratioDen: 1 })).status).toBe(201)
    expect((await books(s, id)).shares).toBe(20)
  })

  it('refuses to remove an answered split, a provider\'s split, an unknown day', async () => {
    const { s, id } = await position()
    const other = await addRun(s, 4, 'other')
    const corrId = (await enter(s, id, THREE_FOR_TWO)).body.id
    s.f.priceSplits.push({ ticker: 'TQQQ', effectiveOn: '2026-12-04', numerator: 2, denominator: 1, source: 'provider', recordedAt: '' })
    for (const run of [id, other]) expect(await remove(s, run, DAY)).toEqual(refused('ib-split-answered'))
    expect(await take(s, id, corrId)).toEqual(gone)
    for (const answer of [{ kind: 'none' }, { kind: 'manual', shares: 6, avgPrice: '60' }, { kind: 'split' }]) {
      const answered = (await correct(s, other, { ...answer, effectiveOn: DAY })).body.id
      for (const status of ['active', 'closed'] as const) {
        await s.f.repos.ibRunRepo.updateStatus(other, status, null)
        expect(await remove(s, id, DAY)).toEqual(refused('ib-split-answered'))
      }
      await s.f.repos.ibRunRepo.updateStatus(other, 'active', null)
      expect(await take(s, other, answered)).toEqual(gone)
    }
    expect(await remove(s, id, '2026-12-04')).toEqual(refused('ib-split-not-removable'))
    for (const day of ['2026-12-03', '2026-12-09', 'x', '0']) expect(await remove(s, id, day)).toEqual(notFound)
    for (const run of [999_999, 'x']) expect(await remove(s, run, DAY)).toEqual(notFound)
    expect(s.f.priceSplits.map((r) => [r.effectiveOn, r.source])).toEqual([[DAY, 'owner'], ['2026-12-04', 'provider']])
    expect(await remove(s, other, DAY)).toEqual(gone)
  })

  it('refuses to remove a split another run\'s books need', async () => {
    const { s, id } = await position()
    const other = await addRun(s, 10, 'other')
    await enteredAndTakenBack(s, id)
    s.setNow(THU_AM)
    expect((await sell(s, other, 12)).status).toBe(201)
    for (const status of ['active', 'paused'] as const) {
      await s.f.repos.ibRunRepo.updateStatus(other, status, null)
      expect(await remove(s, id, DAY)).toEqual(refused('ib-split-in-use'))
    }
    expect(s.f.priceSplits).toHaveLength(1)
    expect((await books(s, other)).shares).toBe(3)
    await s.f.repos.ibRunRepo.updateStatus(other, 'closed', null)
    expect(await remove(s, id, DAY)).toEqual(gone)
  })

  it('refuses to remove a split the run\'s own books need', async () => {
    const { s, id } = await position()
    await enteredAndTakenBack(s, id)
    s.setNow(THU_AM)
    expect((await sell(s, id, 12)).status).toBe(201)
    expect(await remove(s, id, DAY)).toEqual(refused('ib-split-in-use'))
    expect(s.f.priceSplits).toHaveLength(1)
    await s.req('DELETE', `/api/ib/runs/${id}/fills/${s.f.ib.fills.at(-1)!.id}`)
    expect(await remove(s, id, DAY)).toEqual(gone)
    expect((await books(s, id)).shares).toBe(10)
  })

  it('refuses to remove a split when the removal would end this run\'s cycle before a later fill', async () => {
    for (const seller of ['this run', 'another run']) {
      const { s, id } = await position()
      const other = await addRun(s, 10, 'other')
      await enteredAndTakenBack(s, id)
      s.setNow(THU_AM)
      // without the split the sell of 10 empties the position, so the cycle ends on the morning of 2026-12-10, where a buy is dated
      const run = seller === 'this run' ? id : other
      expect((await sell(s, run, 10)).status).toBe(201)
      expect((await fill(s, run, 'buy', 1, '2026-12-10')).status).toBe(201)
      expect([seller, await remove(s, id, DAY)]).toEqual([seller, refused('ib-split-in-use')])
      expect(s.f.priceSplits).toHaveLength(1)
      expect((await books(s, run)).shares).toBe(6)
    }
  })

  it('the provider reporting it later replaces it', async () => {
    const { s, id } = await position()
    expect((await enter(s, id, THREE_FOR_TWO)).status).toBe(201)
    const told: boolean[] = []
    const record = makeSplitRecorder({
      fetchBars: async () => ({ bars: [], splits: [] }), repos: s.f.repos, today: () => DAY,
      onRecorded: async (_split, replacedOwner) => { told.push(replacedOwner) },
    })
    expect(await record('TQQQ', [{ date: DAY, numerator: 2, denominator: 1 }])).toEqual({ recorded: 1, pending: 0 })
    expect(told).toEqual([true])
    expect(s.f.priceSplits).toHaveLength(1)
    expect(s.f.priceSplits).toMatchObject([{ ticker: 'TQQQ', effectiveOn: DAY, numerator: 2, denominator: 1, source: 'provider' }])
    expect(s.f.ib.corrections).toMatchObject([{ kind: 'split', ratioNum: 3, ratioDen: 2 }])
    expect(await list(s, id)).toMatchObject([{ kind: 'split', ratioNum: 3, ratioDen: 2, answersSplit: true }])
    expect((await books(s, id)).shares).toBe(15)
    expect(await remove(s, id, DAY)).toEqual(refused('ib-split-not-removable'))
  })
})
