import { describe, test, expect } from 'bun:test'
import { defaultIbSettings, type IbSettings } from '@st/strategies/infinite-buying'
import { ensureCycle } from '../src/domain/ib/cycles'
import { deleteIbFill } from '../src/domain/ib/booking'
import { landing } from '../src/domain/ib/entry'
import { loadIbParts } from '../src/domain/ib/load'
import { carryReverseChanges } from '../src/domain/ib/reverse-change'
import { updateIbSettings } from '../src/domain/ib/runs'
import type { IbReverseChangeRow } from '../src/domain/ib/repo-types'
import { makeFakes } from './http-fakes'
import { ibRunInput } from './ib-day-fixture'

const C1 = 1
const C2 = 2
const mk = (id: number, cycleId: number, effectiveOn: string, reverseAboveTenths: number | null): IbReverseChangeRow =>
  ({ id, runId: 7, cycleId, effectiveOn, reverseAboveTenths, reverseOnPrice: false, createdAt: `t${id}` })
const shown = (rows: readonly IbReverseChangeRow[]) => rows.map((r) => [r.cycleId, r.effectiveOn, r.reverseAboveTenths, r.id])

describe('carryReverseChanges', () => {
  test('carry: no row of the deleted cycle -> the list as given', () => {
    const rows = [mk(1, C1, '2027-01-10', 120), mk(2, C1, '2027-02-05', 125)]
    expect(carryReverseChanges(rows, C2, C1)).toEqual(rows)
    expect(carryReverseChanges(rows, C2, null)).toEqual(rows)
    expect(carryReverseChanges([], C2, C1)).toEqual([])
  })

  test('carry: rows move with ids, days and values; a same-day row of the reopened cycle is replaced; a later one is dropped; an earlier one stays', () => {
    const rows = [
      mk(1, C1, '2027-01-10', 120), mk(2, C1, '2027-02-05', 125), mk(3, C1, '2027-02-10', 128),
      mk(4, C2, '2027-02-05', 110), mk(5, C2, '2027-02-20', 105),
    ]
    const carried = carryReverseChanges(rows, C2, C1)
    expect(shown(carried)).toEqual([
      [C1, '2027-01-10', 120, 1], [C1, '2027-02-05', 110, 4], [C1, '2027-02-20', 105, 5],
    ])
    expect(carried.map((r) => r.createdAt)).toEqual(['t1', 't4', 't5'])
    expect(rows).toHaveLength(5)
    expect(rows[3]!.cycleId).toBe(C2)
  })

  test('carry: moved rows with a day after the reopened cycle\'s rows drop only the rows on or after the oldest moved day', () => {
    const rows = [mk(1, C1, '2027-01-10', 120), mk(2, C1, '2027-03-01', 130), mk(3, C2, '2027-02-20', null)]
    expect(shown(carryReverseChanges(rows, C2, C1))).toEqual([[C1, '2027-01-10', 120, 1], [C1, '2027-02-20', null, 3]])
  })

  test('carry: toCycleId null drops the rows; rows of other cycles untouched', () => {
    const rows = [mk(1, 9, '2027-01-10', 120), mk(2, C1, '2027-01-10', 125), mk(3, C2, '2027-02-05', 110), mk(4, C2, '2027-02-20', 105)]
    expect(shown(carryReverseChanges(rows, C2, null))).toEqual([[C1, '2027-01-10', 125, 2], [9, '2027-01-10', 120, 1]])
    expect(shown(carryReverseChanges(rows, C1, null))).toEqual([[C2, '2027-02-05', 110, 3], [C2, '2027-02-20', 105, 4], [9, '2027-01-10', 120, 1]])
  })

  test('carry: the result is in cycle id, day, id order', () => {
    const rows = [mk(9, 3, '2027-01-10', 150), mk(5, C2, '2027-02-20', 105), mk(4, C2, '2027-02-05', 110)]
    expect(shown(carryReverseChanges(rows, 8, 1))).toEqual([[C2, '2027-02-05', 110, 4], [C2, '2027-02-20', 105, 5], [3, '2027-01-10', 150, 9]])
  })
})

const base = (over: Partial<IbSettings> = {}): IbSettings => ({ ...defaultIbSettings('TQQQ', 200_000), splits: 20, ...over })

async function endedCycleOne() {
  const f = makeFakes()
  const runId = await f.repos.ibRunRepo.create(ibRunInput('TQQQ', 'Tq', '2026-12-07'))
  const run = async () => (await f.repos.ibRunRepo.get(runId))!
  const fill = (side: 'buy' | 'sell', filledOn: string) =>
    f.repos.ibFillRepo.insert({ runId, side, shares: 175, price: 100_000n, fee: 0, filledOn, source: 'manual', orderKind: null, orderPrice: null })
  await fill('buy', '2026-12-07')
  const sellId = await fill('sell', '2026-12-08')
  for (const tradeDate of ['2026-12-07', '2026-12-08']) await f.repos.priceHistoryRepo.upsertClose({ ticker: 'TQQQ', tradeDate, close: 100_000n, high: null })
  return { f, runId, run, sellId, deps: { repos: f.repos, now: { today: '2026-12-09', time: '05:00' } } }
}

describe('a reopened cycle', () => {
  test('landing: a write that reopens hands its checks the carried rows; one that does not reopen leaves reverseChanges as it was', async () => {
    const { f, runId, run } = await endedCycleOne()
    await ensureCycle(await run(), f.repos, '2026-12-09')
    const [c1, c2] = f.ib.cycles.map((c) => c.id) as [number, number]
    f.ib.reverseChanges.push(mk(1, c1, '2027-01-10', 120), mk(2, c2, '2026-12-07', 110), mk(3, c2, '2026-12-08', 105))
    f.ib.reverseChanges.forEach((r) => { r.runId = runId })
    const parts = await loadIbParts(await run(), f.repos, '2026-12-09')

    const reopened = landing(parts, null, parts.cycles[0]!)
    expect(reopened.reopen).toBe(true)
    expect(shown(reopened.after.reverseChanges!)).toEqual([[c1, '2026-12-07', 110, 2], [c1, '2026-12-08', 105, 3]])
    expect(parts.reverseChanges).toHaveLength(3)
    expect(reopened.after.cycles.map((c) => c.id)).toEqual([c1])

    const stays = landing(parts, '2026-12-09', null)
    expect(stays.reopen).toBe(false)
    expect(stays.after).toBe(parts)
  })

  test('deleting the sell that ended cycle 1 while cycle 2 holds a next-day change: cycle 1 holds the change and the morning of 12-10 replays with it; earlier mornings do not', async () => {
    const { f, runId, run, sellId, deps } = await endedCycleOne()
    await ensureCycle(await run(), f.repos, '2026-12-09')
    expect(f.ib.cycles).toHaveLength(2)
    const c1 = f.ib.cycles[0]!.id
    const c2 = f.ib.cycles[1]!.id
    expect(await updateIbSettings(runId, base({ reverseAboveTenths: 180 }), 0, deps, 'next-day')).toEqual({ honoured: true, changeOn: '2026-12-10' })
    const rows = () => f.ib.reverseChanges.map((r) => [r.cycleId, r.effectiveOn, r.reverseAboveTenths])
    expect(rows()).toEqual([[c2, '2026-12-10', 180]])
    const id = f.ib.reverseChanges[0]!.id

    await deleteIbFill(await run(), sellId, deps)

    expect(f.ib.cycles.map((c) => c.id)).toEqual([c1])
    expect(rows()).toEqual([[c1, '2026-12-10', 180]])
    expect(f.ib.reverseChanges[0]!.id).toBe(id)
    const at = async (day: string) => (await ensureCycle(await run(), f.repos, day)).morning.reverseAboveTenths
    expect(await at('2026-12-10')).toBe(180)
    expect(await at('2026-12-09')).toBe(190)
    expect(await at('2026-12-08')).toBe(190)
  })

  test('carry-over moves the box with the rows', async () => {
    const { f, runId, run, sellId, deps } = await endedCycleOne()
    await ensureCycle(await run(), f.repos, '2026-12-09')
    const c1 = f.ib.cycles[0]!.id
    const c2 = f.ib.cycles[1]!.id
    await updateIbSettings(runId, base({ reverseOnPrice: true }), 0, deps, 'next-day')
    expect(f.ib.reverseChanges.map((r) => [r.cycleId, r.effectiveOn, r.reverseAboveTenths, r.reverseOnPrice])).toEqual([[c2, '2026-12-10', null, true]])

    await deleteIbFill(await run(), sellId, deps)

    expect(f.ib.reverseChanges.map((r) => [r.cycleId, r.effectiveOn, r.reverseAboveTenths, r.reverseOnPrice])).toEqual([[c1, '2026-12-10', null, true]])
    expect(await run()).toMatchObject({ reverseOnPrice: true })
  })
})
