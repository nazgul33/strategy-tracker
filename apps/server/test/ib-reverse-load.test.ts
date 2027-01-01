import { describe, test, expect } from 'bun:test'
import { defaultIbSettings } from '@st/strategies/infinite-buying'
import { ensureCycle, nextCycle } from '../src/domain/ib/cycles'
import { bookedSliceOf, loadIbParts, paramsOf, type IbParts } from '../src/domain/ib/load'
import { runView } from '../src/domain/ib/view'
import { ordersViewOf } from '../src/domain/ib/day-log'
import { loadIbDetail } from '../src/domain/ib/runs'
import { reverseScheduleOf, withChange } from '../src/domain/ib/reverse-change'
import type { IbCycleRow, IbReverseChangeRow, IbRunRow } from '../src/domain/ib/repo-types'
import { makeFakes } from './http-fakes'
import { ibFill, ibRunInput, seedCloses, priceAtLastClose } from './ib-day-fixture'
import { nyNow } from './ny-now-fixture'

const TODAY = '2026-12-08'
const AM = nyNow(TODAY, '05:00')

// N 20, pool 200_000: 175 shares at 10.00 bought on 12-07 are T 17.5 on the morning of 12-08.
async function setup(reverseAboveTenths?: number | null) {
  const f = makeFakes()
  const runId = await f.repos.ibRunRepo.create({ ...ibRunInput('TQQQ', 'Tq', '2026-12-07'), ...(reverseAboveTenths === undefined ? {} : { reverseAboveTenths }) })
  await ibFill(f, runId, 'buy', 175, 100_000n, '2026-12-07')
  await seedCloses(f, 'TQQQ', [['2026-12-04', 100_000n], ['2026-12-07', 100_000n]])
  const run = async () => (await f.repos.ibRunRepo.get(runId))!
  const change = (effectiveOn: string, reverseAboveTenths: number | null, cycleId = f.ib.cycles[0]!.id): IbReverseChangeRow => {
    const row: IbReverseChangeRow = { id: f.ib.reverseChanges.length + 1, runId, cycleId, effectiveOn, reverseAboveTenths, reverseOnPrice: false, createdAt: 'x' }
    f.ib.reverseChanges.push(row)
    return row
  }
  return { f, runId, run, change }
}

describe('a run reads its reverse threshold schedule', () => {
  test("a run created with 174: ensureCycle's morning of 12-08 is reverse; the detail's plan has reverseAboveTenths 174 and settings.reverseAboveTenths 174", async () => {
    const s = await setup(174)
    expect((await ensureCycle(await s.run(), s.f.repos, TODAY)).morning).toMatchObject({ kind: 'reverse', reverseAboveTenths: 174 })
    const detail = await loadIbDetail(await s.run(), { repos: s.f.repos, now: AM })
    expect(detail.plan).toMatchObject({ kind: 'reverse', mode: 'reverse', reverseReason: 't', reverseAboveTenths: 174 })
    expect(detail.run.settings.reverseAboveTenths).toBe(174)
  })

  test('a run with null: the plan records 190 and settings has no reverseAboveTenths key', async () => {
    const s = await setup()
    const detail = await loadIbDetail(await s.run(), { repos: s.f.repos, now: AM })
    expect(detail.plan).toMatchObject({ kind: 'second-half', reverseAboveTenths: 190 })
    expect('reverseAboveTenths' in detail.run.settings).toBe(false)
    const withNull = await setup(null)
    expect('reverseAboveTenths' in (await loadIbDetail(await withNull.run(), { repos: withNull.f.repos, now: AM })).run.settings).toBe(false)
  })

  test('a change row of cycle 1 from 12-09 to 170: the morning of 12-08 is second-half, that of 12-09 reverse', async () => {
    const s = await setup()
    s.change('2026-12-09', 170)
    const before = (await ensureCycle(await s.run(), s.f.repos, TODAY)).morning
    const after = (await ensureCycle(await s.run(), s.f.repos, '2026-12-09')).morning
    expect(before).toMatchObject({ kind: 'second-half', reverseAboveTenths: 190 })
    expect(after).toMatchObject({ kind: 'reverse', reverseAboveTenths: 170 })
  })

  test('a change row of another cycle is not this cycle\'s', () => {
    const cycle = { id: 1, reverseAboveTenths: null } as IbCycleRow
    const row = (cycleId: number, tenths: number): IbReverseChangeRow => ({ id: cycleId, runId: 1, cycleId, effectiveOn: '2026-12-09', reverseAboveTenths: tenths, reverseOnPrice: false, createdAt: 'x' })
    expect(reverseScheduleOf(cycle, [row(2, 150)])).toBeUndefined()
    expect(reverseScheduleOf({ ...cycle, reverseAboveTenths: 174 }, [row(2, 150), row(1, 160)])).toEqual({
      openTenths: 174, openOnPrice: false, changes: [{ from: '2026-12-09', tenths: 160, onPrice: false }],
    })
    expect(reverseScheduleOf(cycle, [row(1, 160)])).toEqual({ openTenths: null, openOnPrice: false, changes: [{ from: '2026-12-09', tenths: 160, onPrice: false }] })
  })
})

describe('the orders message', () => {
  test('names the threshold only when it is not N − 1', async () => {
    const viewOf = async (tenths?: number) => {
      const s = await setup(tenths)
      priceAtLastClose(s.f)
      const detail = await loadIbDetail(await s.run(), { repos: s.f.repos, now: AM })
      return ordersViewOf(await s.run(), s.f.ib.cycles[0]!, detail.plan)
    }
    expect((await viewOf(174)).reverseAbove).toBe('17.4')
    expect('reverseAbove' in (await viewOf())).toBe(false)
    expect('reverseAbove' in (await viewOf(190))).toBe(false)
  })
})

describe('nextCycle and the closed cycle', () => {
  const run = (over: Partial<IbRunRow> = {}): IbRunRow => ({
    id: 1, strategyKey: 'infinite-buying', ticker: 'TQQQ', name: 'ib', costPpm: 0, status: 'active', pauseCause: null, createdAt: 'x',
    ...defaultIbSettings('TQQQ', 200_000), splits: 20, holdReason: null, assumeFrom: null, closedOn: null, ...over,
  })
  const prev: IbCycleRow = {
    id: 1, runId: 1, seq: 1, startDate: '2026-12-07', poolCents: 200_000, surplusCents: 0, splits: 20, volatilityPpm: 150_000, costPpm: 0, openFillId: 0, createdAt: 'x',
  }

  test('a row has the key only when the run has a value', () => {
    expect(nextCycle(run({ reverseAboveTenths: 174 }), prev, 200_000, '2026-12-09', 2)).toMatchObject({ reverseAboveTenths: 174 })
    expect('reverseAboveTenths' in nextCycle(run({ reverseAboveTenths: null }), prev, 200_000, '2026-12-09', 2)!).toBe(false)
    expect('reverseAboveTenths' in nextCycle(run(), prev, 200_000, '2026-12-09', 2)!).toBe(false)
  })

  test("nextCycle opens with the run's current value; the ended cycle keeps its own rows and opening value", async () => {
    const f = makeFakes()
    const runId = await f.repos.ibRunRepo.create({ ...ibRunInput('TQQQ', 'Tq', '2026-12-07'), reverseAboveTenths: 174 })
    await ibFill(f, runId, 'buy', 9, 110_000n, '2026-12-07')
    await ibFill(f, runId, 'sell', 9, 120_000n, '2026-12-08')
    f.ib.reverseChanges.push({ id: 1, runId, cycleId: f.ib.cycles[0]!.id, effectiveOn: '2026-12-08', reverseAboveTenths: 160, reverseOnPrice: false, createdAt: 'x' })
    Object.assign(f.ib.runs[0]!, { reverseAboveTenths: 150 })

    const r = await ensureCycle((await f.repos.ibRunRepo.get(runId))!, f.repos, '2026-12-10')
    expect(r.cycle).toMatchObject({ seq: 2, reverseAboveTenths: 150 })
    expect(f.ib.cycles[0]).toMatchObject({ seq: 1, reverseAboveTenths: 174 })
    expect(f.ib.reverseChanges).toEqual([{ id: 1, runId, cycleId: f.ib.cycles[0]!.id, effectiveOn: '2026-12-08', reverseAboveTenths: 160, reverseOnPrice: false, createdAt: 'x' }])
    const [c1, c2] = r.parts.cycles as [IbCycleRow, IbCycleRow]
    expect(reverseScheduleOf(c1, r.parts.reverseChanges)).toEqual({ openTenths: 174, openOnPrice: false, changes: [{ from: '2026-12-08', tenths: 160, onPrice: false }] })
    expect(reverseScheduleOf(c2, r.parts.reverseChanges)).toEqual({ openTenths: 150, openOnPrice: false, changes: [] })
  })
})

describe('the price trigger box', () => {
  const run = (over: Partial<IbRunRow> = {}): IbRunRow => ({
    id: 1, strategyKey: 'infinite-buying', ticker: 'TQQQ', name: 'ib', costPpm: 0, status: 'active', pauseCause: null, createdAt: 'x',
    ...defaultIbSettings('TQQQ', 200_000), splits: 20, holdReason: null, assumeFrom: null, closedOn: null, ...over,
  })
  const prev: IbCycleRow = {
    id: 1, runId: 1, seq: 1, startDate: '2026-12-07', poolCents: 200_000, surplusCents: 0, splits: 20, volatilityPpm: 150_000, costPpm: 0, openFillId: 0, createdAt: 'x',
  }

  test("a cycle opened with the box has a schedule; nextCycle copies the run's box", () => {
    expect(reverseScheduleOf({ ...prev, reverseOnPrice: true }, [])).toEqual({ openTenths: null, openOnPrice: true, changes: [] })
    expect(reverseScheduleOf({ ...prev, reverseOnPrice: false }, [])).toBeUndefined()
    expect(reverseScheduleOf(prev, [])).toBeUndefined()
    const row = (onPrice: boolean): IbReverseChangeRow => ({ id: 1, runId: 1, cycleId: 1, effectiveOn: '2026-12-09', reverseAboveTenths: null, reverseOnPrice: onPrice, createdAt: 'x' })
    expect(reverseScheduleOf(prev, [row(true)])).toEqual({ openTenths: null, openOnPrice: false, changes: [{ from: '2026-12-09', tenths: null, onPrice: true }] })
    expect(nextCycle(run({ reverseOnPrice: true }), prev, 200_000, '2026-12-09', 2)).toMatchObject({ reverseOnPrice: true })
    expect('reverseOnPrice' in nextCycle(run({ reverseOnPrice: false }), prev, 200_000, '2026-12-09', 2)!).toBe(false)
    expect('reverseOnPrice' in nextCycle(run(), prev, 200_000, '2026-12-09', 2)!).toBe(false)
    expect('reverse' in paramsOf({ ...prev }, [])).toBe(false)
  })

  test('a threshold change row carries the box that applies on its day', () => {
    const parts = (rows: IbReverseChangeRow[]) => ({ reverseChanges: rows }) as IbParts
    const row = (effectiveOn: string, onPrice: boolean): IbReverseChangeRow => ({ id: 1, runId: 1, cycleId: 1, effectiveOn, reverseAboveTenths: null, reverseOnPrice: onPrice, createdAt: 'x' })
    expect(withChange(parts([]), prev, '2026-12-09', { tenths: 174 })).toEqual([{ runId: 1, cycleId: 1, effectiveOn: '2026-12-09', reverseAboveTenths: 174, reverseOnPrice: false }])
    expect(withChange(parts([]), { ...prev, reverseOnPrice: true }, '2026-12-09', { tenths: 174 })![0]).toMatchObject({ reverseOnPrice: true })
    const withRows = parts([row('2026-12-08', true), row('2026-12-12', false)])
    expect(withChange(withRows, prev, '2026-12-10', { tenths: 174 })![0]).toMatchObject({ reverseOnPrice: true })
    expect(withChange(withRows, { ...prev, reverseOnPrice: true }, '2026-12-07', { tenths: 174 })![0]).toMatchObject({ reverseOnPrice: true })
    expect(withChange(withRows, prev, '2026-12-13', { tenths: 174 })![0]).toMatchObject({ reverseOnPrice: false })
  })

  test('a run created with the box: cycle 1 opens with it and the detail shows settings.reverseOnPrice', async () => {
    const f = makeFakes()
    const runId = await f.repos.ibRunRepo.create({ ...ibRunInput('TQQQ', 'Tq', '2026-12-07'), reverseOnPrice: true })
    expect(f.ib.cycles[0]).toMatchObject({ reverseOnPrice: true })
    const loaded = (await f.repos.ibRunRepo.get(runId))!
    expect(runView(loaded).settings.reverseOnPrice).toBe(true)
    const plain = await f.repos.ibRunRepo.create(ibRunInput('SOXL', 'So', '2026-12-07'))
    expect('reverseOnPrice' in runView((await f.repos.ibRunRepo.get(plain))!).settings).toBe(false)
  })
})

describe('bookedSliceOf', () => {
  test("a cycle with no value and no row: bookedSliceOf's cycle has no reverse key", async () => {
    const s = await setup()
    const parts = await loadIbParts(await s.run(), s.f.repos, TODAY)
    expect('reverse' in bookedSliceOf(parts, parts.cycles[0]!).cycle).toBe(false)
  })

  test('a cycle with a value or a row has its schedule; parts without change rows read none', async () => {
    const s = await setup(174)
    const parts = await loadIbParts(await s.run(), s.f.repos, TODAY)
    expect(bookedSliceOf(parts, parts.cycles[0]!).cycle.reverse).toEqual({ openTenths: 174, openOnPrice: false, changes: [] })
    s.change('2026-12-09', 170)
    const withRow = await loadIbParts(await s.run(), s.f.repos, TODAY)
    expect(withRow.reverseChanges).toHaveLength(1)
    expect(bookedSliceOf(withRow, withRow.cycles[0]!).cycle.reverse).toEqual({ openTenths: 174, openOnPrice: false, changes: [{ from: '2026-12-09', tenths: 170, onPrice: false }] })
    const { reverseChanges: _drop, ...partial } = withRow
    expect(bookedSliceOf(partial, withRow.cycles[0]!).cycle.reverse).toEqual({ openTenths: 174, openOnPrice: false, changes: [] })
  })
})
