import { describe, test, expect } from 'bun:test'
import { summarize } from '../src/domain/vision-summary'
import type { CallOutcome, FinalValues, NewCaptureRead, NewVisionCall, PendingStrategy } from '../src/domain/vision-records-types'
import { makeVisionRecordsFake, FAKE_TX } from './vision-records-fakes'
import { makeVisionSummaryFake } from './vision-summary-fakes'

function setup() {
  const records = makeVisionRecordsFake()
  const deps = { visionSummaryRepo: makeVisionSummaryFake(records) }
  let n = 0
  const call = async (o: Partial<NewVisionCall> & { calledAt?: string } = {}) => {
    const { calledAt, ...rest } = o
    const id = await records.visionCallRepo.insert({
      source: 'telegram', purpose: 'read', strategy: 'mr', runId: 1, model: 'm-1', promptVersion: 'aaaaaaaaaaaa', outcome: 'ok', detail: null, fills: 1, ms: 5, imageHash: 'h' + n++, ...rest,
    })
    if (calledAt !== undefined) records.calls.find((c) => c.id === id)!.calledAt = calledAt
    return id
  }
  const read = async (visionCallId: number, o: Partial<NewCaptureRead> = {}) => {
    const [id] = await records.captureReadRepo.insertMany(FAKE_TX, [{
      visionCallId, captureId: 1, position: 0, side: 'buy', ticker: 'AAPL', shares: 3, price: 100000n, fee: 5, filledOn: '2026-11-10', orderType: null, orderPrice: null, orderPriceRead: false,
      orderedShares: null, orderTime: null, disposition: 'row', pendingStrategy: null, pendingId: null, correctionId: null, cites: null, setAsideUntil: null, ...o,
    }]) as [number]
    return id
  }
  const AS_READ: FinalValues = { side: 'buy', shares: 3, price: 100000n, filledOn: '2026-11-10', fee: 5, orderPrice: null }
  const decide = (readId: number, outcome: 'confirmed' | 'rejected', final: Partial<FinalValues> | null = {}, feeOverridden = false) =>
    records.visionDecisionRepo.insert(FAKE_TX, { readId, captureId: 1, runId: 1, outcome, final: outcome === 'rejected' ? null : { ...AS_READ, ...final }, feeOverridden })
  const sum = (strategy: PendingStrategy = 'mr', from: Date | null = null, to: Date | null = null) => summarize(strategy, from, to, deps)
  return { records, call, read, decide, sum }
}

describe('vision summary', () => {
  test('summary counts a failed read under its strategy', async () => {
    const { call, sum } = setup()
    await call({ outcome: 'http', fills: 0 })
    await call({ outcome: 'timeout', fills: 0 })
    await call({ outcome: 'timeout', fills: 0 })
    await call({ outcome: 'empty', fills: 0, invalid: 2 })
    await call({ outcome: 'ok', fills: 3, invalid: 1 })
    await call({ strategy: 'ib', outcome: 'http', fills: 0 })
    await call({ outcome: 'not-configured', model: 'none', fills: 0 })
    const s = await sum('mr')
    expect(s.calls).toBe(5)
    expect(s.failed).toEqual({ empty: 1, unparseable: 0, incompatible: 0, http: 1, timeout: 2 })
    expect(s.notConfigured).toBe(1)
    expect(s.fills).toBe(3)
    expect(s.invalid).toBe(3)
    expect((await sum('ib')).failed.http).toBe(1)
    expect((await sum('vr')).calls).toBe(0)
  })

  test('reads become rows, are booked as read or edited with a count per field, or rejected', async () => {
    const { call, read, decide, sum } = setup()
    const c = await call({ fills: 5 })
    const asRead = await read(c)
    const price = await read(c, { position: 1 })
    const two = await read(c, { position: 2 })
    const rejected = await read(c, { position: 3 })
    await read(c, { position: 4 }) // a waiting row, not decided yet
    await decide(asRead, 'confirmed')
    await decide(price, 'confirmed', { price: 101000n })
    await decide(two, 'confirmed', { shares: 4, side: 'sell', fee: 9 }, true)
    await decide(rejected, 'rejected')
    const s = await sum()
    expect(s.rows).toBe(5)
    expect(s.bookedAsRead).toBe(1)
    expect(s.bookedEdited).toBe(2)
    expect(s.editedBy).toEqual({ side: 1, shares: 1, price: 1, date: 0, fee: 1, orderPrice: 0 })
    expect(s.rejected).toBe(1)
  })

  test('a fill decided twice counts by its latest decision', async () => {
    const { call, read, decide, sum } = setup()
    const c = await call()
    const r = await read(c)
    await decide(r, 'rejected')
    await decide(r, 'confirmed')
    const s = await sum()
    expect(s.rejected).toBe(0)
    expect(s.bookedAsRead).toBe(1)
    await decide(r, 'confirmed', { shares: 9 })
    const again = await sum()
    expect(again.bookedAsRead).toBe(0)
    expect(again.bookedEdited).toBe(1)
    expect(again.editedBy.shares).toBe(1)
  })

  test('a date typed over a read with no date is not an edit, and date and fee not read are counted from the reads', async () => {
    const { call, read, decide, sum } = setup()
    const c = await call()
    const undated = await read(c, { filledOn: null, fee: null })
    await decide(undated, 'confirmed', { filledOn: '2026-11-12', fee: 7 })
    await read(c, { position: 1, filledOn: null })
    const s = await sum()
    expect(s.bookedAsRead).toBe(1)
    expect(s.bookedEdited).toBe(0)
    expect(s.dateNotRead).toBe(2)
    expect(s.feeNotRead).toBe(1)
    // a fee the owner typed over a read with none is an edit
    await decide(undated, 'confirmed', { filledOn: '2026-11-12', fee: 7 }, true)
    expect((await sum()).editedBy.fee).toBe(1)
  })

  test('dispositions: conflicts split by their decision, set aside, duplicates and copies', async () => {
    const { call, read, decide, sum } = setup()
    const c = await call({ fills: 8 })
    const applied = await read(c, { disposition: 'conflict', correctionId: 1 })
    const dismissed = await read(c, { position: 1, disposition: 'conflict', correctionId: 2 })
    await read(c, { position: 2, disposition: 'conflict', correctionId: 3 })
    await decide(applied, 'confirmed')
    await decide(dismissed, 'rejected')
    await read(c, { position: 3, disposition: 'set-aside' })
    await read(c, { position: 4, disposition: 'duplicate' })
    await read(c, { position: 5, disposition: 'copy' })
    await read(c, { position: 6, disposition: 'other-ticker', captureId: null })
    const s = await sum()
    expect(s.conflicts).toEqual({ applied: 1, dismissed: 1 })
    expect(s.setAside).toBe(1)
    expect(s.duplicates).toBe(2)
    expect(s.rows).toBe(0)
    expect(s.bookedAsRead + s.bookedEdited + s.rejected).toBe(0)
  })

  test('legacy reads and calls are excluded', async () => {
    const { call, read, decide, sum } = setup()
    const old = await call({ model: 'legacy', promptVersion: 'legacy', strategy: 'vr', fills: 4 })
    await decide(await read(old, { legacy: true }), 'confirmed')
    const c = await call({ strategy: 'vr', fills: 1 })
    await decide(await read(c, { legacy: true }), 'confirmed')
    const real = await read(c, { position: 1 })
    await decide(real, 'confirmed', { shares: 9 })
    const s = await sum('vr')
    expect(s.calls).toBe(1)
    expect(s.fills).toBe(1)
    expect(s.rows).toBe(1)
    expect(s.bookedAsRead).toBe(0)
    expect(s.bookedEdited).toBe(1)
    expect(s.byVersion).toEqual([])
  })

  test('the period is by the call\'s time, from and to included', async () => {
    const { call, read, decide, sum } = setup()
    const old = await call({ calledAt: '2026-10-01 10:00:00' })
    const mid = await call({ calledAt: '2026-11-01 10:00:00', outcome: 'http', fills: 0 })
    const recent = await call({ calledAt: '2026-12-10 10:00:00' })
    await decide(await read(old), 'confirmed')
    await decide(await read(recent), 'confirmed', { shares: 1 })
    expect((await sum('mr')).calls).toBe(3)
    const lastMonth = await sum('mr', new Date('2026-11-13T00:00:00Z'))
    expect(lastMonth.calls).toBe(1)
    expect(lastMonth.rows).toBe(1)
    expect(lastMonth.bookedEdited).toBe(1)
    expect(lastMonth.bookedAsRead).toBe(0)
    const window = await sum('mr', new Date('2026-10-15T00:00:00Z'), new Date('2026-11-01T10:00:00Z'))
    expect(window.calls).toBe(1)
    expect(window.failed.http).toBe(1)
    void mid
  })

  test('mask calls are counted with their failures, whatever their strategy; a not-configured one is not counted', async () => {
    const { call, sum } = setup()
    await call({ purpose: 'mask', strategy: null, fills: 0 })
    await call({ purpose: 'mask', strategy: null, fills: 0 })
    await call({ purpose: 'mask', strategy: null, outcome: 'timeout' as CallOutcome, fills: 0 })
    await call({ purpose: 'mask', strategy: null, outcome: 'not-configured', model: 'none', fills: 0 })
    const s = await sum('ib')
    expect(s.mask).toEqual({ calls: 3, failed: 1 })
    expect(s.calls).toBe(0)
  })

  test('byVersion splits when two models appear and adds up to the total', async () => {
    const { call, read, decide, sum } = setup()
    const a = await call({ fills: 2 })
    const b = await call({ model: 'm-2', promptVersion: 'bbbbbbbbbbbb', fills: 1 })
    const c = await call({ model: 'm-2', promptVersion: 'bbbbbbbbbbbb', outcome: 'unparseable', fills: 0 })
    await call({ model: 'none', outcome: 'not-configured', fills: 0 })
    await decide(await read(a), 'confirmed')
    await decide(await read(a, { position: 1 }), 'confirmed', { price: 1n })
    await decide(await read(b, { filledOn: null }), 'rejected')
    void c
    const s = await sum()
    expect(s.byVersion.map((v) => [v.model, v.promptVersion, v.calls])).toEqual([['m-2', 'bbbbbbbbbbbb', 2], ['m-1', 'aaaaaaaaaaaa', 1]])
    const m2 = s.byVersion[0]!
    expect(m2).toMatchObject({ fills: 1, rejected: 1, rows: 1, dateNotRead: 1, bookedAsRead: 0 })
    expect(m2.failed.unparseable).toBe(1)
    expect(s.byVersion[1]).toMatchObject({ bookedAsRead: 1, bookedEdited: 1, rows: 2 })
    for (const k of ['calls', 'fills', 'rows', 'bookedAsRead', 'bookedEdited', 'rejected', 'dateNotRead', 'feeNotRead'] as const) {
      expect(s.byVersion.reduce((n, v) => n + v[k], 0)).toBe(s[k])
    }
    expect(s.notConfigured).toBe(1)
  })

  test('reads is every non-legacy read of the period; open is the rows and conflict reads with no decision', async () => {
    const { call, read, decide, sum } = setup()
    const c = await call({ fills: 9 })
    const decided = await read(c)
    await decide(decided, 'confirmed')
    await read(c, { position: 1 }) // waiting
    await read(c, { position: 2 }) // waiting
    const applied = await read(c, { position: 3, disposition: 'conflict', correctionId: 1 })
    await decide(applied, 'confirmed')
    await read(c, { position: 4, disposition: 'conflict', correctionId: 2 }) // an open correction
    await read(c, { position: 5, disposition: 'duplicate' })
    await read(c, { position: 6, disposition: 'other-ticker', captureId: null })
    await read(c, { position: 7, legacy: true })
    const s = await sum()
    expect(s.reads).toBe(7)
    expect(s.rows).toBe(3)
    expect(s.open).toBe(3)
  })

  test('open and reads split by version and add up to the total', async () => {
    const { call, read, sum } = setup()
    const a = await call()
    const b = await call({ model: 'm-2', promptVersion: 'bbbbbbbbbbbb' })
    await read(a)
    await read(b)
    await read(b, { position: 1, disposition: 'conflict', correctionId: 1 })
    const s = await sum()
    expect(s.byVersion.map((v) => [v.model, v.reads, v.open])).toEqual([['m-1', 1, 1], ['m-2', 2, 2]])
    expect(s.reads).toBe(3)
    expect(s.open).toBe(3)
  })
})
