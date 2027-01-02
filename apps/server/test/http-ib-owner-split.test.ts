import { describe, it, expect } from 'bun:test'
import { makeSplitRecorder } from '../src/market/splits'
import { newIbRun, seedClose, seedIbCorrection, seedIbFill } from './ib-http-fixture'
import {
  addRun, books, correct, DAY, detail, direct, enter, fill, gone, hold, list, notFound, position, refused, remove, sell, statusOf, take, THREE_FOR_TWO, THU_AM,
} from './ib-owner-split-fixture'

/** What a write that woke a run answers of today's orders when no split hooks are wired. */
const NOTHING = { kind: 'none', why: 'inactive' }

describe('IB split entered by hand', () => {
  it('records the owner\'s split and answers it for the run', async () => {
    const { s, id } = await position()
    await seedClose(s, 'TQQQ', '2026-12-07', 900_000n)
    const stored = structuredClone(s.f.priceHistory)
    expect(await enter(s, id, { ...THREE_FOR_TWO, note: 'as the broker shows' })).toEqual({ status: 201, body: { id: s.f.ib.corrections[0]!.id, applied: true, replaced: null } })
    expect(s.f.priceSplits).toHaveLength(1)
    expect(s.f.priceSplits).toMatchObject([{ ticker: 'TQQQ', effectiveOn: DAY, numerator: 3, denominator: 2, source: 'owner' }])
    expect(s.f.ib.corrections).toMatchObject([{ runId: id, kind: 'split', effectiveOn: DAY, ratioNum: 3, ratioDen: 2, shares: null, avgPrice: null, amountCents: null, note: 'as the broker shows' }])
    expect(await list(s, id)).toMatchObject([{ kind: 'split', effectiveOn: DAY, ratioNum: 3, ratioDen: 2, answersSplit: true, ratioMismatch: false }])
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
    expect(statusOf(s, id)).toMatchObject({ status: 'active', pauseCause: null })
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
    expect(await enter(s, id, { ...THREE_FOR_TWO, effectiveOn: '2026-11-30' })).toEqual(refused('ib-before-start'))
    expect(s.f.priceSplits).toEqual([])
    expect(s.f.ib.corrections).toHaveLength(0)
    // before the first fill (2026-12-02) it is refused; on the first fill day it is taken, and the shares bought that day are not split
    expect(await enter(s, id, { ...THREE_FOR_TWO, effectiveOn: '2026-12-01' })).toEqual({ status: 422, body: { error: 'ib-split-before-fills', earliest: '2026-12-02' } })
    expect((await enter(s, id, { ...THREE_FOR_TWO, effectiveOn: '2026-12-02' })).status).toBe(201)
    expect(s.f.priceSplits).toMatchObject([{ effectiveOn: '2026-12-02', source: 'owner' }])
    expect((await books(s, id)).shares).toBe(10)
  })

  it('refuses a split that the books cannot carry, and records nothing', async () => {
    const { s, id } = await position()
    s.setNow(THU_AM)
    expect((await sell(s, id, 8)).status).toBe(201)
    expect(await enter(s, id, { effectiveOn: DAY, ratioNum: 1, ratioDen: 2 })).toEqual(refused('ib-negative-shares'))
    // 10 shares become 8, the sell of 8 ends the cycle on the morning of 2026-12-10, and a fill is dated that day
    expect((await fill(s, id, 'buy', 1, '2026-12-10')).status).toBe(201)
    expect(await enter(s, id, { effectiveOn: DAY, ratioNum: 4, ratioDen: 5 })).toMatchObject(refused('ib-fill-after-cycle-end'))
    expect(s.f.priceSplits).toEqual([])
    expect(s.f.ib.corrections).toHaveLength(0)
    expect((await books(s, id)).shares).toBe(3)
    expect((await enter(s, id, { effectiveOn: DAY, ratioNum: 9, ratioDen: 10 })).status).toBe(201)
    expect((await books(s, id)).shares).toBe(2)
  })

  it('another writer recording a split for the day after the parts were read answers ib-split-recorded and writes nothing', async () => {
    const { s, id } = await position()
    const recordOwner = s.f.repos.priceSplitRepo.recordOwner
    s.f.repos.priceSplitRepo.recordOwner = async () => ({ recorded: false, correctionId: null })
    await expect(direct(s, id)).rejects.toMatchObject({ name: 'DomainError', kind: 'ib-split-recorded' })
    expect(s.f.priceSplits).toEqual([])
    expect(s.f.ib.corrections).toHaveLength(0)
    s.f.repos.priceSplitRepo.recordOwner = recordOwner
    expect(await direct(s, id)).toEqual({ id: s.f.ib.corrections[0]!.id, applied: true, replaced: null })
  })

  it('on a day the run fixed by hand, the entry names that answer (409) and replaces it on request', async () => {
    const { s, id } = await position()
    const manual = await seedIbCorrection(s, id, { kind: 'manual', effectiveOn: DAY, shares: 21, avgPrice: 480_000n })
    await hold(s, id)
    expect(await enter(s, id, { effectiveOn: DAY, ratioNum: 2, ratioDen: 1 })).toEqual({
      status: 409,
      body: { error: 'ib-split-answer-exists', answer: { id: manual, kind: 'manual', effectiveOn: DAY, ratioNum: null, ratioDen: null, shares: 21, avgPrice: '480000', amountCents: null } },
    })
    expect(s.f.priceSplits).toEqual([])
    expect(s.f.ib.corrections).toHaveLength(1)
    const res = await enter(s, id, { effectiveOn: DAY, ratioNum: 2, ratioDen: 1, replaceAnswer: manual })
    expect(res).toEqual({ status: 201, body: { id: s.f.ib.corrections[0]!.id, applied: true, replaced: manual, today: NOTHING } })
    expect(s.f.priceSplits).toMatchObject([{ ticker: 'TQQQ', effectiveOn: DAY, numerator: 2, denominator: 1, source: 'owner' }])
    expect(s.f.ib.corrections).toMatchObject([{ kind: 'split', effectiveOn: DAY, ratioNum: 2, ratioDen: 1 }])
    expect(s.f.ib.corrections[0]!.id).not.toBe(manual)
    expect(await books(s, id)).toMatchObject({ shares: 20, avg: '450000' })
    expect(statusOf(s, id)).toMatchObject({ status: 'active', pauseCause: null })
    expect(s.f.ib.holds).toMatchObject([{ toDate: DAY }])
  })

  it('on a day the run answered no split, the entry names the marker and replaces it on request', async () => {
    const { s, id } = await position()
    const other = await addRun(s, 10, 'other')
    await seedClose(s, 'TQQQ', '2026-12-04', 900_000n)
    await seedClose(s, 'TQQQ', '2026-12-07', 450_000n)
    await hold(s, id)
    const none = (await correct(s, id, { kind: 'none' })).body.id
    expect(s.f.ib.corrections).toMatchObject([{ id: none, kind: 'none', effectiveOn: '2026-12-07' }])
    const before = await detail(s, id)
    expect(before).toMatchObject({ books: { shares: 10, avg: '900000' }, plan: { lastClose: '450000', prevCloses: ['900000', '450000'] } })
    expect(await enter(s, id, { effectiveOn: '2026-12-07', ratioNum: 2, ratioDen: 1 })).toEqual({
      status: 409,
      body: { error: 'ib-split-answer-exists', answer: { id: none, kind: 'none', effectiveOn: '2026-12-07', ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: null } },
    })
    expect(s.f.priceSplits).toEqual([])
    expect(s.f.ib.corrections).toHaveLength(1)
    expect(await detail(s, id)).toEqual(before)
    const res = await enter(s, id, { effectiveOn: '2026-12-07', ratioNum: 2, ratioDen: 1, replaceAnswer: none })
    expect(res).toEqual({ status: 201, body: { id: s.f.ib.corrections[0]!.id, applied: true, replaced: none } })
    expect(s.f.priceSplits).toMatchObject([{ effectiveOn: '2026-12-07', numerator: 2, denominator: 1, source: 'owner' }])
    expect(await list(s, id)).toMatchObject([{ kind: 'split', answersSplit: true }])
    expect(await books(s, id)).toMatchObject({ shares: 20, avg: '450000' })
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


  it('the provider reporting it later replaces it', async () => {
    const { s, id } = await position()
    expect((await enter(s, id, THREE_FOR_TWO)).status).toBe(201)
    const told: boolean[] = []
    const record = makeSplitRecorder({
      cycleStarts: async () => [],
      fetchBars: async () => ({ bars: [], splits: [] }), repos: s.f.repos, today: () => DAY,
      onRecorded: async (_split, ctx) => { told.push(ctx.replacedOwner) },
    })
    expect(await record('TQQQ', [{ date: DAY, numerator: 2, denominator: 1 }])).toEqual({ recorded: 1, pending: 0 })
    expect(told).toEqual([true])
    expect(s.f.priceSplits).toHaveLength(1)
    expect(s.f.priceSplits).toMatchObject([{ ticker: 'TQQQ', effectiveOn: DAY, numerator: 2, denominator: 1, source: 'provider' }])
    expect(s.f.ib.corrections).toMatchObject([{ kind: 'split', ratioNum: 3, ratioDen: 2 }])
    expect(await list(s, id)).toMatchObject([{ kind: 'split', ratioNum: 3, ratioDen: 2, answersSplit: true, ratioMismatch: true, recordedRatio: { ratioNum: 2, ratioDen: 1 } }])
    expect((await books(s, id)).shares).toBe(15)
    expect(await remove(s, id, DAY)).toEqual(refused('ib-split-not-removable'))
  })
})
