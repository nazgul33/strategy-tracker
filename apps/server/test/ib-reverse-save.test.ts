import { describe, test, expect } from 'bun:test'
import { ensureCycle } from '../src/domain/ib/cycles'
import { loadIbParts } from '../src/domain/ib/load'
import { checkReverseFits, IbBadInput, parseIbCreate, parseIbSettings, updateIbSettings } from '../src/domain/ib/runs'
import { partsWith, withChange } from '../src/domain/ib/reverse-change'
import { defaultIbSettings, type IbSettings } from '@st/strategies/infinite-buying'
import { makeFakes } from './http-fakes'
import { A_DAY, A_NEXT, assumedSetup, order } from './ib-assumed-fixture'
import { ibRunInput } from './ib-day-fixture'
import { nyNow } from './ny-now-fixture'

const AM = nyNow('2026-12-08', '05:00')
const PM = nyNow('2026-12-08', '17:00')
const base = (over: Partial<IbSettings> = {}): IbSettings => ({ ...defaultIbSettings('TQQQ', 200_000), splits: 20, ...over })
const bodyOf = (over: Record<string, unknown> = {}) => ({ ...base(), costPpm: 0, ...over })

async function setup(reverseAboveTenths?: number) {
  const f = makeFakes()
  const runId = await f.repos.ibRunRepo.create({ ...ibRunInput('TQQQ', 'Tq', '2026-12-07'), ...(reverseAboveTenths === undefined ? {} : { reverseAboveTenths }) })
  for (const tradeDate of ['2026-12-07', '2026-12-08']) await f.repos.priceHistoryRepo.upsertClose({ ticker: 'TQQQ', tradeDate, close: 100_000n, high: null })
  const run = async () => (await f.repos.ibRunRepo.get(runId))!
  const save = (s: IbSettings, now = AM, from?: 'order-day' | 'next-day') => updateIbSettings(runId, s, 0, { repos: f.repos, now }, from)
  const rows = () => f.ib.reverseChanges.map((r) => [r.cycleId, r.effectiveOn, r.reverseAboveTenths])
  return { f, runId, run, save, rows, cycleId: f.ib.cycles[0]!.id }
}

const bad = (fn: () => unknown) => {
  try { fn() } catch (e) { return e instanceof IbBadInput ? e.field : String(e) }
  return null
}

describe('parseIbSettings and the threshold', () => {
  test('174 for 20 splits passes; 200, 99, 17.5, "174" are refused; absent takes the defaults\'; null stays null', () => {
    expect(parseIbSettings(bodyOf({ reverseAboveTenths: 174 }), null).settings.reverseAboveTenths).toBe(174)
    for (const v of [200, 99, 17.5, '174']) expect(bad(() => parseIbSettings(bodyOf({ reverseAboveTenths: v }), null))).toBe('reverseAboveTenths')
    expect(bad(() => parseIbSettings(bodyOf({ reverseAboveTenths: 100 }), null))).toBeNull()
    expect(bad(() => parseIbSettings(bodyOf({ reverseAboveTenths: 199 }), null))).toBeNull()
    expect('reverseAboveTenths' in parseIbSettings(bodyOf(), null).settings).toBe(false)
    expect(parseIbSettings(bodyOf(), base({ reverseAboveTenths: 150 })).settings.reverseAboveTenths).toBe(150)
    expect(parseIbSettings(bodyOf({ reverseAboveTenths: null }), base({ reverseAboveTenths: 150 })).settings.reverseAboveTenths).toBeNull()
    expect(parseIbSettings(bodyOf({ reverseAboveTenths: null }), null).settings.reverseAboveTenths).toBeNull()
  })

  test('the value is checked against the body\'s splits', () => {
    expect(bad(() => parseIbSettings(bodyOf({ splits: 40, reverseAboveTenths: 150 }), null))).toBe('reverseAboveTenths')
    expect(bad(() => parseIbSettings(bodyOf({ splits: 40, reverseAboveTenths: 250 }), null))).toBeNull()
  })

  test('checkReverseFits: null and undefined pass; every split must fit', () => {
    expect(bad(() => checkReverseFits(undefined, [20, 40]))).toBeNull()
    expect(bad(() => checkReverseFits(null, [20, 40]))).toBeNull()
    expect(bad(() => checkReverseFits(150, [20, 40]))).toBe('reverseAboveTenths')
    expect(bad(() => checkReverseFits(300, [20, 40]))).toBe('reverseAboveTenths')
    expect(bad(() => checkReverseFits(150, [20, 30]))).toBeNull()
  })

  test('parseIbCreate: absent gives no value, a value is carried and checked', () => {
    const create = { name: 'n', ticker: 'TQQQ', poolCents: 200_000, splits: 20 }
    expect('reverseAboveTenths' in parseIbCreate(create, 0, '2026-12-08')).toBe(false)
    expect(parseIbCreate({ ...create, reverseAboveTenths: 175 }, 0, '2026-12-08')).toMatchObject({ reverseAboveTenths: 175 })
    expect(bad(() => parseIbCreate({ ...create, reverseAboveTenths: 250 }, 0, '2026-12-08'))).toBe('reverseAboveTenths')
  })
})

describe('updateIbSettings writes the change row', () => {
  test('174 from the order day: one row (cycle 1, 2026-12-08, 174); the run\'s value is 174', async () => {
    const s = await setup()
    expect(await s.save(base({ reverseAboveTenths: 174 }))).toEqual({ honoured: false, changeOn: '2026-12-08' })
    expect(s.rows()).toEqual([[s.cycleId, '2026-12-08', 174]])
    expect((await s.run()).reverseAboveTenths).toBe(174)
  })

  test('174 from the next day: the row is dated 2026-12-09; the morning of 12-08 replays as before', async () => {
    const s = await setup()
    await s.save(base({ reverseAboveTenths: 174 }), AM, 'next-day')
    expect(s.rows()).toEqual([[s.cycleId, '2026-12-09', 174]])
    expect((await s.run()).reverseAboveTenths).toBe(174)
    expect((await ensureCycle(await s.run(), s.f.repos, '2026-12-08')).morning.reverseAboveTenths).toBe(190)
    expect((await ensureCycle(await s.run(), s.f.repos, '2026-12-09')).morning.reverseAboveTenths).toBe(174)
  })

  test('after 16:00 the order day is the next trading day, and "next day" the one after it', async () => {
    const a = await setup()
    await a.save(base({ reverseAboveTenths: 174 }), PM)
    expect(a.rows()).toEqual([[a.cycleId, '2026-12-09', 174]])
    const b = await setup()
    await b.save(base({ reverseAboveTenths: 174 }), PM, 'next-day')
    expect(b.rows()).toEqual([[b.cycleId, '2026-12-10', 174]])
  })

  test('a body without the key: no row, the run\'s value kept, a pending next-day row kept', async () => {
    const s = await setup()
    await s.save(base({ reverseAboveTenths: 174 }), AM, 'next-day')
    await s.save(base({ volatilityPpm: 120_000 }), AM, 'order-day')
    expect(s.rows()).toEqual([[s.cycleId, '2026-12-09', 174]])
    expect(await s.run()).toMatchObject({ reverseAboveTenths: 174, volatilityPpm: 120_000 })
  })

  test('N 20 -> 40 with 300 is refused while cycle 1 has 20 splits; nothing is written', async () => {
    const s = await setup()
    await expect(s.save(base({ splits: 40, reverseAboveTenths: 300 }))).rejects.toMatchObject({ field: 'reverseAboveTenths' })
    expect(s.rows()).toEqual([])
    expect(await s.run()).toMatchObject({ splits: 20 })
    expect((await s.run()).reverseAboveTenths ?? null).toBeNull()
  })

  test('N 20 -> 40 with the run\'s 150 left as it is is refused; with null it is saved', async () => {
    const s = await setup(150)
    await expect(s.save(base({ splits: 40 }))).rejects.toMatchObject({ field: 'reverseAboveTenths' })
    expect(await s.run()).toMatchObject({ splits: 20, reverseAboveTenths: 150 })
    expect(await s.save(base({ splits: 40, reverseAboveTenths: null }))).toEqual({ honoured: false, changeOn: '2026-12-08' })
    expect(await s.run()).toMatchObject({ splits: 40 })
    expect((await s.run()).reverseAboveTenths ?? null).toBeNull()
    expect(s.rows()).toEqual([[s.cycleId, '2026-12-08', null]])
  })

  test('a next-day row pending, then 180 saved from the order day: the pending row is gone', async () => {
    const s = await setup()
    await s.save(base({ reverseAboveTenths: 170 }), AM, 'next-day')
    await s.save(base({ reverseAboveTenths: 180 }), AM, 'order-day')
    expect(s.rows()).toEqual([[s.cycleId, '2026-12-08', 180]])
    expect((await s.run()).reverseAboveTenths).toBe(180)
  })

  test('the value that already applies with no later row writes no row; with a later row it still writes', async () => {
    const s = await setup(174)
    await s.save(base({ reverseAboveTenths: 174 }))
    expect(s.rows()).toEqual([])
    await s.save(base({ reverseAboveTenths: 190 }))
    expect(s.rows()).toEqual([[s.cycleId, '2026-12-08', 190]])
    const t = await setup()
    await t.save(base({ reverseAboveTenths: null }))
    expect(t.rows()).toEqual([])
    await t.save(base({ reverseAboveTenths: 170 }), AM, 'next-day')
    await t.save(base({ reverseAboveTenths: null }), AM, 'order-day')
    expect(t.rows()).toEqual([[t.cycleId, '2026-12-08', null]])
  })

  test('a cycle that waits to be settled (an unanswered split) gets the row, dated the order day; the run\'s value is saved', async () => {
    const f = makeFakes()
    const runId = await f.repos.ibRunRepo.create(ibRunInput('TQQQ', 'Tq', '2026-12-01'))
    await f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: '2026-12-03', numerator: 2, denominator: 1 }, [])
    const fill = (side: 'buy' | 'sell', shares: number, price: bigint, filledOn: string) =>
      f.repos.ibFillRepo.insert({ runId, side, shares, price, fee: 0, filledOn, source: 'manual', orderKind: null, orderPrice: null })
    await fill('buy', 10, 1_000_000n, '2026-12-02')
    await fill('sell', 20, 600_000n, '2026-12-04')
    const now = nyNow('2026-12-07', '05:00')
    expect((await ensureCycle((await f.repos.ibRunRepo.get(runId))!, f.repos, '2026-12-07')).waiting).toBe(true)
    f.ib.reverseChanges.push({ id: 1, runId, cycleId: f.ib.cycles[0]!.id, effectiveOn: '2026-12-03', reverseAboveTenths: 150, reverseOnPrice: false, createdAt: 'x' })

    expect(await updateIbSettings(runId, base({ reverseAboveTenths: 174 }), 0, { repos: f.repos, now })).toEqual({ honoured: false, changeOn: '2026-12-07' })
    expect(f.ib.reverseChanges.map((r) => [r.effectiveOn, r.reverseAboveTenths])).toEqual([['2026-12-03', 150], ['2026-12-07', 174]])
    expect(f.ib.cycles).toHaveLength(1)
    expect((await f.repos.ibRunRepo.get(runId))!.reverseAboveTenths).toBe(174)
  })

  test('a wait settled as not filled: the cycle goes on and the next morning replays with the value saved during the wait', async () => {
    const s = await assumedSetup()
    await s.fill('buy', 10, 300_000n, '2026-12-01')
    await s.sent(A_DAY, [order('sell', 'loc', 'quarter', 310_000n, 3), order('sell', 'limit', 'take-profit', 340_000n, 7)])
    await s.close(A_DAY, 345_000n, 350_000n)
    const now = nyNow(A_NEXT, '05:00')
    const deps = { repos: s.f.repos, now }
    expect((await ensureCycle((await s.f.repos.ibRunRepo.get(s.runId))!, s.f.repos, A_NEXT)).waiting).toBe(true)

    expect(await updateIbSettings(s.runId, base({ poolCents: 1_000_000, reverseAboveTenths: 174 }), 700, deps)).toEqual({ honoured: false, changeOn: A_NEXT })
    const cycleId = s.f.ib.cycles[0]!.id
    expect(s.f.ib.reverseChanges.map((r) => [r.cycleId, r.effectiveOn, r.reverseAboveTenths])).toEqual([[cycleId, A_NEXT, 174]])

    await s.mark(A_DAY) // "Edit and book" with nothing filled: the take-profit did not fill
    const r = await ensureCycle((await s.f.repos.ibRunRepo.get(s.runId))!, s.f.repos, A_NEXT)
    expect(r.waiting).toBe(false)
    expect(r.cycle.seq).toBe(1)
    expect(r.morning.kind).not.toBe('cycle-ended')
    expect(r.morning.reverseAboveTenths).toBe(174)
  })

  test('a cycle that ended with no funds for the next gets no row; the run\'s value and price trigger are saved', async () => {
    const f = makeFakes()
    const runId = await f.repos.ibRunRepo.create(ibRunInput('TQQQ', 'Tq', '2026-12-07'))
    const fill = (side: 'buy' | 'sell', price: bigint, filledOn: string) =>
      f.repos.ibFillRepo.insert({ runId, side, shares: 9, price, fee: 0, filledOn, source: 'manual', orderKind: null, orderPrice: null })
    await fill('buy', 2_000_000_000n, '2026-12-07')
    await fill('sell', 1n, '2026-12-08')
    const now = nyNow('2026-12-10', '05:00')
    expect(await updateIbSettings(runId, base({ reverseAboveTenths: 174 }), 0, { repos: f.repos, now })).toEqual({ honoured: false, changeOn: null })
    expect(f.ib.reverseChanges).toEqual([])
    expect(f.ib.cycles).toHaveLength(1)
    expect((await f.repos.ibRunRepo.get(runId))!.reverseAboveTenths).toBe(174)
    expect(await updateIbSettings(runId, base({ reverseOnPrice: true }), 0, { repos: f.repos, now })).toEqual({ honoured: false, changeOn: null })
    expect(f.ib.reverseChanges).toEqual([])
    expect((await f.repos.ibRunRepo.get(runId))!.reverseOnPrice).toBe(true)
    await expect(updateIbSettings(runId, base({ reverseAboveTenths: 300 }), 0, { repos: f.repos, now })).rejects.toMatchObject({ field: 'reverseAboveTenths' })
    // N cannot change while the run has no funds (R4), so the threshold is judged against the stored 20 splits.
    await expect(updateIbSettings(runId, base({ splits: 40 }), 0, { repos: f.repos, now })).rejects.toMatchObject({ kind: 'ib-run-no-funds' })
  })

  test('a save writes its row to the latest cycle and leaves an earlier cycle\'s rows alone', async () => {
    const s = await setup()
    s.f.ib.reverseChanges.push({ id: 90, runId: s.runId, cycleId: s.cycleId, effectiveOn: '2026-12-08', reverseAboveTenths: 150, reverseOnPrice: false, createdAt: 'x' })
    await s.f.repos.ibCycleRepo.open({
      runId: s.runId, seq: 2, startDate: '2026-12-08', poolCents: 200_000, surplusCents: 0, splits: 20, volatilityPpm: 150_000, costPpm: 0, openFillId: 0,
    })
    await s.save(base({ reverseAboveTenths: 174 }))
    const cycle2 = s.f.ib.cycles.find((c) => c.seq === 2)!
    expect(s.rows()).toEqual([[s.cycleId, '2026-12-08', 150], [cycle2.id, '2026-12-08', 174]])
  })

  test('null for a run that does not exist', async () => {
    const s = await setup()
    expect(await updateIbSettings(1, base(), 0, { repos: s.f.repos, now: AM })).toBeNull()
  })

  test('a next-day choice on an active run with a final plan: { honoured: true, changeOn: "2026-12-09" }', async () => {
    const s = await setup()
    expect(await s.save(base({ reverseAboveTenths: 174 }), AM, 'next-day')).toEqual({ honoured: true, changeOn: '2026-12-09' })
    expect(s.rows()).toEqual([[s.cycleId, '2026-12-09', 174]])
  })

  test('a next-day choice on a paused run: { honoured: false, changeOn: "2026-12-08" }', async () => {
    const s = await setup()
    await s.f.repos.ibRunRepo.updateStatus(s.runId, 'paused', null)
    expect(await s.save(base({ reverseAboveTenths: 174 }), AM, 'next-day')).toEqual({ honoured: false, changeOn: '2026-12-08' })
    expect(s.rows()).toEqual([[s.cycleId, '2026-12-08', 174]])
  })

  test('no choice: honoured false; a body without the key: changeOn null', async () => {
    const s = await setup()
    expect(await s.save(base({ reverseAboveTenths: 174 }))).toEqual({ honoured: false, changeOn: '2026-12-08' })
    expect(await s.save(base({ volatilityPpm: 120_000 }), AM, 'next-day')).toEqual({ honoured: true, changeOn: null })
    expect(await s.save(base({ volatilityPpm: 120_000 }))).toEqual({ honoured: false, changeOn: null })
  })
})

describe('withChange and partsWith', () => {
  test('withChange answers the rows from its day, or null; partsWith replaces them', async () => {
    const s = await setup()
    s.f.ib.reverseChanges.push({ id: 1, runId: s.runId, cycleId: s.cycleId, effectiveOn: '2026-12-09', reverseAboveTenths: 170, reverseOnPrice: false, createdAt: 'x' })
    const parts = await loadIbParts(await s.run(), s.f.repos, '2026-12-08')
    const cycle = parts.cycles[0]!
    const row = { runId: s.runId, cycleId: s.cycleId, effectiveOn: '2026-12-08', reverseAboveTenths: null, reverseOnPrice: false }
    expect(withChange(parts, cycle, '2026-12-08', { tenths: null })).toEqual([row]) // 190 applies on 12-08, but a row follows it
    expect(withChange(parts, cycle, '2026-12-09', { tenths: 170 })).toBeNull()
    expect(withChange(parts, cycle, '2026-12-09', { tenths: null })).toEqual([{ ...row, effectiveOn: '2026-12-09' }])
    expect(withChange(parts, cycle, '2026-12-08', { tenths: 190 })).toEqual([{ ...row, reverseAboveTenths: 190 }])

    const after = partsWith(parts, { runId: s.runId, cycleId: s.cycleId, from: row.effectiveOn, rows: [row] })
    expect(after.reverseChanges!.map((r) => [r.effectiveOn, r.reverseAboveTenths])).toEqual([['2026-12-08', null]])
    expect(parts.reverseChanges).toHaveLength(1)
    const same = partsWith(parts, { runId: s.runId, cycleId: s.cycleId, from: '2026-12-09', rows: [{ ...row, effectiveOn: '2026-12-09', reverseAboveTenths: 160 }] })
    expect(same.reverseChanges!.map((r) => [r.effectiveOn, r.reverseAboveTenths])).toEqual([['2026-12-09', 160]])
  })

  test('partsWith keeps another cycle\'s rows and the rows before the day', async () => {
    const s = await setup()
    const parts = await loadIbParts(await s.run(), s.f.repos, '2026-12-08')
    const mk = (id: number, cycleId: number, effectiveOn: string, t: number) => ({ id, runId: s.runId, cycleId, effectiveOn, reverseAboveTenths: t, reverseOnPrice: false, createdAt: 'x' })
    const rows = [mk(1, 99, '2026-12-10', 150), mk(2, s.cycleId, '2026-12-08', 160), mk(3, s.cycleId, '2026-12-10', 170)]
    const after = partsWith({ ...parts, reverseChanges: rows }, {
      runId: s.runId, cycleId: s.cycleId, from: '2026-12-09',
      rows: [{ runId: s.runId, cycleId: s.cycleId, effectiveOn: '2026-12-09', reverseAboveTenths: 180, reverseOnPrice: false }],
    })
    expect(after.reverseChanges!.map((r) => [r.cycleId, r.effectiveOn, r.reverseAboveTenths])).toEqual([[99, '2026-12-10', 150], [s.cycleId, '2026-12-08', 160], [s.cycleId, '2026-12-09', 180]])
  })
})
