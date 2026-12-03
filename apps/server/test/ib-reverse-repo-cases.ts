import { test, expect } from 'bun:test'
import { defaultIbSettings } from '@st/strategies/infinite-buying'
import type { IbRepos, IbReverseRewrite, NewIbCycle, NewIbReverseChange, NewIbRun } from '../src/domain/ib/repo-types'

export type ReverseRepos = Pick<IbRepos, 'ibRunRepo' | 'ibCycleRepo' | 'ibReverseChangeRepo'>

let seq = 0
const uniq = () => `${Date.now()}${seq++}`

const newRun = (over: Partial<NewIbRun> = {}): NewIbRun => {
  const u = uniq()
  return { ...defaultIbSettings('TQQQ', 2_000_000), ticker: 'R' + u.slice(-10), name: 'rev-' + u, costPpm: 25, startDate: '2027-01-04', ...over }
}
const newCycle = (runId: number, seq: number, over: Partial<NewIbCycle> = {}): NewIbCycle => ({
  runId, seq, startDate: '2027-02-01', poolCents: 1_500_000, surplusCents: 4_000, splits: 20, volatilityPpm: 100_000, costPpm: 7, openFillId: 0, ...over,
})
const rw = (change: NewIbReverseChange): IbReverseRewrite => ({ runId: change.runId, cycleId: change.cycleId, from: change.effectiveOn, rows: [change] })
const shown = (rows: { cycleId: number; effectiveOn: string; reverseAboveTenths: number | null }[]) =>
  rows.map((r) => [r.cycleId, r.effectiveOn, r.reverseAboveTenths ?? null])
const shownBoth = (rows: { effectiveOn: string; reverseAboveTenths: number | null; reverseOnPrice: boolean }[]) =>
  rows.map((r) => [r.effectiveOn, r.reverseAboveTenths, r.reverseOnPrice])

/** The cases of the reverse threshold's storage, written once for the in-memory fake and the real repositories. `make` is called once a test. */
export function reverseRepoCases(make: () => Promise<ReverseRepos>): void {
  test('create stores the value on the run and on cycle 1; absent stores null on both', async () => {
    const r = await make()
    const withValue = await r.ibRunRepo.create(newRun({ reverseAboveTenths: 175 }))
    expect((await r.ibRunRepo.get(withValue))!.reverseAboveTenths ?? null).toBe(175)
    expect((await r.ibCycleRepo.latest(withValue))!.reverseAboveTenths ?? null).toBe(175)
    const without = await r.ibRunRepo.create(newRun())
    expect((await r.ibRunRepo.get(without))!.reverseAboveTenths ?? null).toBeNull()
    expect((await r.ibCycleRepo.latest(without))!.reverseAboveTenths ?? null).toBeNull()
    const explicitNull = await r.ibRunRepo.create(newRun({ reverseAboveTenths: null }))
    expect((await r.ibRunRepo.get(explicitNull))!.reverseAboveTenths ?? null).toBeNull()
    expect((await r.ibCycleRepo.latest(explicitNull))!.reverseAboveTenths ?? null).toBeNull()
  })

  test('updateSettings with a change: the row is listed; a second change of the same day replaces it', async () => {
    const r = await make()
    const input = newRun()
    const id = await r.ibRunRepo.create(input)
    const cycleId = (await r.ibCycleRepo.latest(id))!.id
    expect(await r.ibReverseChangeRepo.listForRun(id)).toEqual([])
    await r.ibRunRepo.updateSettings(id, { ...input, reverseAboveTenths: 150 }, 25, rw({ runId: id, cycleId, effectiveOn: '2027-01-10', reverseAboveTenths: 150, reverseOnPrice: false }))
    const first = await r.ibReverseChangeRepo.listForRun(id)
    expect(first).toEqual([{ id: expect.any(Number), runId: id, cycleId, effectiveOn: '2027-01-10', reverseAboveTenths: 150, reverseOnPrice: false, createdAt: expect.any(String) }])
    await r.ibRunRepo.updateSettings(id, { ...input, reverseAboveTenths: null }, 25, rw({ runId: id, cycleId, effectiveOn: '2027-01-10', reverseAboveTenths: null, reverseOnPrice: false }))
    const second = await r.ibReverseChangeRepo.listForRun(id)
    expect(shown(second)).toEqual([[cycleId, '2027-01-10', null]])
    expect(await r.ibRunRepo.get(id).then((x) => x!.reverseAboveTenths ?? null)).toBeNull()
  })

  test('a change deletes the cycle\'s rows dated after its day and keeps those before; rows of another cycle stay', async () => {
    const r = await make()
    const input = newRun()
    const id = await r.ibRunRepo.create(input)
    const c1 = (await r.ibCycleRepo.latest(id))!.id
    const c2 = await r.ibCycleRepo.open(newCycle(id, 2))
    const change = (cycleId: number, effectiveOn: string, tenths: number | null) =>
      r.ibRunRepo.updateSettings(id, { ...input, reverseAboveTenths: tenths }, 25, rw({ runId: id, cycleId, effectiveOn, reverseAboveTenths: tenths, reverseOnPrice: false }))
    // Rows are written in ascending day order (a later write would delete the later days), the second cycle's first: the list is ordered by cycle, not by write order.
    await change(c2, '2027-02-20', 110)
    await change(c1, '2027-01-10', 120)
    await change(c1, '2027-01-20', 130)
    await change(c1, '2027-01-30', 140)
    expect(shown(await r.ibReverseChangeRepo.listForRun(id))).toEqual([
      [c1, '2027-01-10', 120], [c1, '2027-01-20', 130], [c1, '2027-01-30', 140], [c2, '2027-02-20', 110],
    ])
    await change(c1, '2027-01-25', 135)
    expect(shown(await r.ibReverseChangeRepo.listForRun(id))).toEqual([
      [c1, '2027-01-10', 120], [c1, '2027-01-20', 130], [c1, '2027-01-25', 135], [c2, '2027-02-20', 110],
    ])
    await change(c2, '2027-02-10', 105)
    expect(shown(await r.ibReverseChangeRepo.listForRun(id))).toEqual([
      [c1, '2027-01-10', 120], [c1, '2027-01-20', 130], [c1, '2027-01-25', 135], [c2, '2027-02-10', 105],
    ])
    const other = await r.ibRunRepo.create(newRun())
    expect(await r.ibReverseChangeRepo.listForRun(other)).toEqual([])
  })

  test('updateSettings with reverseAboveTenths undefined leaves the run\'s value; null clears it', async () => {
    const r = await make()
    const input = newRun({ reverseAboveTenths: 160 })
    const id = await r.ibRunRepo.create(input)
    const { reverseAboveTenths: _kept, ...noValue } = input
    await r.ibRunRepo.updateSettings(id, { ...noValue, poolCents: 3_000_000 }, 30)
    const kept = (await r.ibRunRepo.get(id))!
    expect([kept.poolCents, kept.reverseAboveTenths ?? null]).toEqual([3_000_000, 160])
    await r.ibRunRepo.updateSettings(id, { ...noValue, reverseAboveTenths: 170 }, 30)
    expect((await r.ibRunRepo.get(id))!.reverseAboveTenths ?? null).toBe(170)
    await r.ibRunRepo.updateSettings(id, { ...noValue, reverseAboveTenths: null }, 30)
    expect((await r.ibRunRepo.get(id))!.reverseAboveTenths ?? null).toBeNull()
    expect((await r.ibCycleRepo.latest(id))!.reverseAboveTenths ?? null).toBe(160)
  })

  test('deleting a cycle moves its change rows to the cycle before it', async () => {
    const r = await make()
    const input = newRun()
    const id = await r.ibRunRepo.create(input)
    const c1 = (await r.ibCycleRepo.latest(id))!.id
    const c2 = await r.ibCycleRepo.open(newCycle(id, 2))
    const change = (cycleId: number, effectiveOn: string, tenths: number) =>
      r.ibRunRepo.updateSettings(id, { ...input, reverseAboveTenths: tenths }, 25, rw({ runId: id, cycleId, effectiveOn, reverseAboveTenths: tenths, reverseOnPrice: false }))
    await change(c1, '2027-01-10', 120)
    await change(c1, '2027-02-05', 125)
    await change(c1, '2027-02-10', 128)
    await change(c2, '2027-02-05', 110)
    await change(c2, '2027-02-20', 105)
    const otherInput = newRun()
    const other = await r.ibRunRepo.create(otherInput)
    const otherCycle = (await r.ibCycleRepo.latest(other))!.id
    await r.ibRunRepo.updateSettings(other, otherInput, 25, rw({ runId: other, cycleId: otherCycle, effectiveOn: '2027-01-12', reverseAboveTenths: 130, reverseOnPrice: false }))
    const movedIds = (await r.ibReverseChangeRepo.listForRun(id)).filter((c) => c.cycleId === c2).map((c) => c.id)
    expect(movedIds).toHaveLength(2)
    const createdAt = (await r.ibReverseChangeRepo.listForRun(id)).filter((c) => c.cycleId === c2).map((c) => c.createdAt)

    // A cycle named with another run's id: neither the cycle nor its rows change.
    await r.ibCycleRepo.deleteById(id, otherCycle)
    expect(shown(await r.ibReverseChangeRepo.listForRun(other))).toEqual([[otherCycle, '2027-01-12', 130]])
    expect((await r.ibCycleRepo.listForRun(other)).map((c) => c.id)).toEqual([otherCycle])
    expect((await r.ibReverseChangeRepo.listForRun(id)).filter((c) => c.cycleId === c2)).toHaveLength(2)

    await r.ibCycleRepo.deleteById(id, c2)
    const after = await r.ibReverseChangeRepo.listForRun(id)
    expect(shown(after)).toEqual([[c1, '2027-01-10', 120], [c1, '2027-02-05', 110], [c1, '2027-02-20', 105]])
    // The two moved rows keep their ids and times; the other run's rows are unchanged.
    expect(after.slice(1).map((c) => c.id)).toEqual(movedIds)
    expect(after.slice(1).map((c) => c.createdAt)).toEqual(createdAt)
    expect((await r.ibCycleRepo.listForRun(id)).map((c) => c.id)).toEqual([c1])
    expect(shown(await r.ibReverseChangeRepo.listForRun(other))).toEqual([[otherCycle, '2027-01-12', 130]])
  })

  test('deleting the third cycle moves its rows to the second, not the first; a cycle with no rows leaves the earlier cycle\'s rows as they were', async () => {
    const r = await make()
    const input = newRun()
    const id = await r.ibRunRepo.create(input)
    const c1 = (await r.ibCycleRepo.latest(id))!.id
    const c2 = await r.ibCycleRepo.open(newCycle(id, 2))
    const c3 = await r.ibCycleRepo.open(newCycle(id, 3))
    const change = (cycleId: number, effectiveOn: string, tenths: number) =>
      r.ibRunRepo.updateSettings(id, { ...input, reverseAboveTenths: tenths }, 25, rw({ runId: id, cycleId, effectiveOn, reverseAboveTenths: tenths, reverseOnPrice: false }))
    await change(c1, '2027-01-10', 120)
    await change(c2, '2027-02-10', 110)
    await change(c3, '2027-03-05', 100)
    await r.ibCycleRepo.deleteById(id, c3)
    expect(shown(await r.ibReverseChangeRepo.listForRun(id))).toEqual([[c1, '2027-01-10', 120], [c2, '2027-02-10', 110], [c2, '2027-03-05', 100]])
    const c4 = await r.ibCycleRepo.open(newCycle(id, 3))
    await r.ibCycleRepo.deleteById(id, c4)
    expect(shown(await r.ibReverseChangeRepo.listForRun(id))).toEqual([[c1, '2027-01-10', 120], [c2, '2027-02-10', 110], [c2, '2027-03-05', 100]])
  })

  test('deleting the first cycle deletes its change rows', async () => {
    const r = await make()
    const input = newRun()
    const id = await r.ibRunRepo.create(input)
    const c1 = (await r.ibCycleRepo.latest(id))!.id
    await r.ibRunRepo.updateSettings(id, { ...input, reverseAboveTenths: 120 }, 25, rw({ runId: id, cycleId: c1, effectiveOn: '2027-01-10', reverseAboveTenths: 120, reverseOnPrice: false }))
    await r.ibCycleRepo.deleteById(id, c1)
    expect(await r.ibReverseChangeRepo.listForRun(id)).toEqual([])
  })

  test('a change of another run\'s cycle, or with another run\'s id, throws and the settings stay as they were', async () => {
    const r = await make()
    const input = newRun({ reverseAboveTenths: 160 })
    const id = await r.ibRunRepo.create(input)
    const other = await r.ibRunRepo.create(newRun())
    const foreignCycle = (await r.ibCycleRepo.latest(other))!.id
    const own = (await r.ibCycleRepo.latest(id))!.id
    const next = { ...input, poolCents: 3_000_000, reverseAboveTenths: 170 }
    await expect(r.ibRunRepo.updateSettings(id, next, 30, rw({ runId: id, cycleId: foreignCycle, effectiveOn: '2027-01-10', reverseAboveTenths: 170, reverseOnPrice: false }))).rejects.toThrow()
    await expect(r.ibRunRepo.updateSettings(id, next, 30, rw({ runId: other, cycleId: own, effectiveOn: '2027-01-10', reverseAboveTenths: 170, reverseOnPrice: false }))).rejects.toThrow()
    const run = (await r.ibRunRepo.get(id))!
    expect([run.poolCents, run.costPpm, run.reverseAboveTenths ?? null]).toEqual([input.poolCents, 25, 160])
    expect((await r.ibCycleRepo.latest(id))!.costPpm).toBe(25)
    expect(await r.ibReverseChangeRepo.listForRun(id)).toEqual([])
    expect(await r.ibReverseChangeRepo.listForRun(other)).toEqual([])
  })

  test('takeBack deletes the one row and writes the run\'s value (a number, and null); other rows, cycles and runs untouched', async () => {
    const r = await make()
    const input = newRun()
    const id = await r.ibRunRepo.create(input)
    const c1 = (await r.ibCycleRepo.latest(id))!.id
    const c2 = await r.ibCycleRepo.open(newCycle(id, 2))
    const change = (cycleId: number, effectiveOn: string, tenths: number) =>
      r.ibRunRepo.updateSettings(id, { ...input, reverseAboveTenths: tenths }, 25, rw({ runId: id, cycleId, effectiveOn, reverseAboveTenths: tenths, reverseOnPrice: false }))
    await change(c1, '2027-01-10', 120)
    await change(c2, '2027-02-10', 110)
    await change(c2, '2027-02-20', 105)
    const otherInput = newRun()
    const other = await r.ibRunRepo.create(otherInput)
    const otherCycle = (await r.ibCycleRepo.latest(other))!.id
    await r.ibRunRepo.updateSettings(other, { ...otherInput, reverseAboveTenths: 130 }, 25, rw({ runId: other, cycleId: otherCycle, effectiveOn: '2027-02-20', reverseAboveTenths: 130, reverseOnPrice: false }))

    expect(await r.ibReverseChangeRepo.takeBack(id, c2, '2027-02-20', 110)).toBe(true)
    expect(shown(await r.ibReverseChangeRepo.listForRun(id))).toEqual([[c1, '2027-01-10', 120], [c2, '2027-02-10', 110]])
    expect((await r.ibRunRepo.get(id))!.reverseAboveTenths ?? null).toBe(110)
    expect(await r.ibReverseChangeRepo.takeBack(id, c2, '2027-02-10', null)).toBe(true)
    expect(shown(await r.ibReverseChangeRepo.listForRun(id))).toEqual([[c1, '2027-01-10', 120]])
    expect((await r.ibRunRepo.get(id))!.reverseAboveTenths ?? null).toBeNull()
    expect((await r.ibCycleRepo.listForRun(id)).map((c) => c.id)).toEqual([c1, c2])
    // Another run's row of the same day, and the run's value of another run.
    expect(shown(await r.ibReverseChangeRepo.listForRun(other))).toEqual([[otherCycle, '2027-02-20', 130]])
    expect((await r.ibRunRepo.get(other))!.reverseAboveTenths ?? null).toBe(130)
    // A row named with another run's id or another cycle's is no row.
    expect(await r.ibReverseChangeRepo.takeBack(id, otherCycle, '2027-02-20', 140)).toBe(false)
    expect(await r.ibReverseChangeRepo.takeBack(other, c2, '2027-02-20', 140)).toBe(false)
    expect(shown(await r.ibReverseChangeRepo.listForRun(other))).toEqual([[otherCycle, '2027-02-20', 130]])
    expect((await r.ibRunRepo.get(other))!.reverseAboveTenths ?? null).toBe(130)
    expect((await r.ibRunRepo.get(id))!.reverseAboveTenths ?? null).toBeNull()
  })

  test('takeBack of a day with no row answers false and leaves the run\'s value as it was', async () => {
    const r = await make()
    const input = newRun({ reverseAboveTenths: 160 })
    const id = await r.ibRunRepo.create(input)
    const c1 = (await r.ibCycleRepo.latest(id))!.id
    await r.ibRunRepo.updateSettings(id, { ...input, reverseAboveTenths: 170 }, 25, rw({ runId: id, cycleId: c1, effectiveOn: '2027-01-10', reverseAboveTenths: 170, reverseOnPrice: false }))
    expect(await r.ibReverseChangeRepo.takeBack(id, c1, '2027-01-11', 150)).toBe(false)
    expect(shown(await r.ibReverseChangeRepo.listForRun(id))).toEqual([[c1, '2027-01-10', 170]])
    expect((await r.ibRunRepo.get(id))!.reverseAboveTenths ?? null).toBe(170)
    expect(await r.ibReverseChangeRepo.takeBack(id, c1 + 1000, '2027-01-10', 150)).toBe(false)
    expect((await r.ibRunRepo.get(id))!.reverseAboveTenths ?? null).toBe(170)
  })

  test('ibCycleRepo.open stores reverseAboveTenths', async () => {
    const r = await make()
    const id = await r.ibRunRepo.create(newRun())
    await r.ibCycleRepo.open(newCycle(id, 2, { reverseAboveTenths: 95 }))
    await r.ibCycleRepo.open(newCycle(id, 3))
    const rows = await r.ibCycleRepo.listForRun(id)
    expect(rows.map((c) => [c.seq, c.reverseAboveTenths ?? null])).toEqual([[1, null], [2, 95], [3, null]])
  })

  test('create stores reverseOnPrice on the run and on cycle 1; absent stores false', async () => {
    const r = await make()
    const on = await r.ibRunRepo.create(newRun({ reverseOnPrice: true }))
    expect((await r.ibRunRepo.get(on))!.reverseOnPrice ?? false).toBe(true)
    expect((await r.ibCycleRepo.latest(on))!.reverseOnPrice ?? false).toBe(true)
    const off = await r.ibRunRepo.create(newRun())
    expect((await r.ibRunRepo.get(off))!.reverseOnPrice ?? false).toBe(false)
    expect((await r.ibCycleRepo.latest(off))!.reverseOnPrice ?? false).toBe(false)
    const explicitOff = await r.ibRunRepo.create(newRun({ reverseOnPrice: false }))
    expect((await r.ibRunRepo.get(explicitOff))!.reverseOnPrice ?? false).toBe(false)
    expect((await r.ibCycleRepo.latest(explicitOff))!.reverseOnPrice ?? false).toBe(false)
  })

  test('a rewrite replaces the cycle\'s rows from its day with the given rows, both values stored', async () => {
    const r = await make()
    const input = newRun()
    const id = await r.ibRunRepo.create(input)
    const c1 = (await r.ibCycleRepo.latest(id))!.id
    const c2 = await r.ibCycleRepo.open(newCycle(id, 2))
    const row = (cycleId: number, effectiveOn: string, tenths: number | null, onPrice: boolean) =>
      ({ runId: id, cycleId, effectiveOn, reverseAboveTenths: tenths, reverseOnPrice: onPrice })
    await r.ibRunRepo.updateSettings(id, input, 25, rw(row(c1, '2027-01-10', 174, false)))
    await r.ibRunRepo.updateSettings(id, input, 25, rw(row(c1, '2027-01-30', 180, false)))
    await r.ibRunRepo.updateSettings(id, input, 25, rw(row(c2, '2027-02-20', 110, true)))
    await r.ibRunRepo.updateSettings(id, input, 25, {
      runId: id, cycleId: c1, from: '2027-01-20', rows: [row(c1, '2027-01-20', 174, true), row(c1, '2027-01-30', 180, true)],
    })
    const rows = await r.ibReverseChangeRepo.listForRun(id)
    expect(rows.filter((x) => x.cycleId === c1).map((x) => [x.effectiveOn, x.reverseAboveTenths, x.reverseOnPrice])).toEqual([
      ['2027-01-10', 174, false], ['2027-01-20', 174, true], ['2027-01-30', 180, true],
    ])
    expect(shownBoth(rows.filter((x) => x.cycleId === c2))).toEqual([['2027-02-20', 110, true]])
    // Rewriting from a day with no rows after it only adds; an empty list only deletes.
    await r.ibRunRepo.updateSettings(id, input, 25, { runId: id, cycleId: c1, from: '2027-01-25', rows: [] })
    expect(shownBoth((await r.ibReverseChangeRepo.listForRun(id)).filter((x) => x.cycleId === c1))).toEqual([['2027-01-10', 174, false], ['2027-01-20', 174, true]])
  })

  test('a rewrite that names a foreign cycle, a foreign row or a row before its day throws and writes nothing', async () => {
    const r = await make()
    const input = newRun({ reverseAboveTenths: 160 })
    const id = await r.ibRunRepo.create(input)
    const c1 = (await r.ibCycleRepo.latest(id))!.id
    const other = await r.ibRunRepo.create(newRun())
    const foreign = (await r.ibCycleRepo.latest(other))!.id
    const row = (cycleId: number, effectiveOn: string) => ({ runId: id, cycleId, effectiveOn, reverseAboveTenths: 170, reverseOnPrice: true })
    await r.ibRunRepo.updateSettings(id, input, 25, rw(row(c1, '2027-01-10')))
    const next = { ...input, poolCents: 3_000_000, reverseAboveTenths: 170, reverseOnPrice: true }
    await expect(r.ibRunRepo.updateSettings(id, next, 30, { runId: id, cycleId: c1, from: '2027-01-20', rows: [row(c1, '2027-01-15')] })).rejects.toThrow()
    await expect(r.ibRunRepo.updateSettings(id, next, 30, { runId: id, cycleId: c1, from: '2027-01-20', rows: [row(foreign, '2027-01-20')] })).rejects.toThrow()
    const run = (await r.ibRunRepo.get(id))!
    expect([run.poolCents, run.reverseAboveTenths ?? null, run.reverseOnPrice ?? false]).toEqual([input.poolCents, 160, false])
    expect(shownBoth(await r.ibReverseChangeRepo.listForRun(id))).toEqual([['2027-01-10', 170, true]])
    expect(await r.ibReverseChangeRepo.listForRun(other)).toEqual([])
  })

  test('updateSettings with reverseOnPrice undefined leaves the run\'s value; true and false write it', async () => {
    const r = await make()
    const input = newRun({ reverseOnPrice: true })
    const id = await r.ibRunRepo.create(input)
    const { reverseOnPrice: _kept, ...noBox } = input
    await r.ibRunRepo.updateSettings(id, { ...noBox, poolCents: 3_000_000 }, 30)
    const kept = (await r.ibRunRepo.get(id))!
    expect([kept.poolCents, kept.reverseOnPrice ?? false]).toEqual([3_000_000, true])
    await r.ibRunRepo.updateSettings(id, { ...noBox, reverseOnPrice: false }, 30)
    expect((await r.ibRunRepo.get(id))!.reverseOnPrice ?? false).toBe(false)
    await r.ibRunRepo.updateSettings(id, { ...noBox, reverseOnPrice: true }, 30)
    expect((await r.ibRunRepo.get(id))!.reverseOnPrice ?? false).toBe(true)
    // The cycle keeps what it opened with.
    expect((await r.ibCycleRepo.latest(id))!.reverseOnPrice ?? false).toBe(true)
    await r.ibRunRepo.updateSettings(id, { ...noBox, reverseOnPrice: false }, 30)
    expect((await r.ibCycleRepo.latest(id))!.reverseOnPrice ?? false).toBe(true)
  })

  test('ibCycleRepo.open stores reverseOnPrice', async () => {
    const r = await make()
    const id = await r.ibRunRepo.create(newRun())
    await r.ibCycleRepo.open(newCycle(id, 2, { reverseOnPrice: true }))
    await r.ibCycleRepo.open(newCycle(id, 3))
    const rows = await r.ibCycleRepo.listForRun(id)
    expect(rows.map((c) => [c.seq, c.reverseOnPrice ?? false])).toEqual([[1, false], [2, true], [3, false]])
  })

  test('deleting a cycle moves its rows with both values', async () => {
    const r = await make()
    const input = newRun()
    const id = await r.ibRunRepo.create(input)
    const c1 = (await r.ibCycleRepo.latest(id))!.id
    const c2 = await r.ibCycleRepo.open(newCycle(id, 2))
    await r.ibRunRepo.updateSettings(id, input, 25, rw({ runId: id, cycleId: c1, effectiveOn: '2027-01-10', reverseAboveTenths: 120, reverseOnPrice: false }))
    await r.ibRunRepo.updateSettings(id, input, 25, rw({ runId: id, cycleId: c2, effectiveOn: '2027-02-05', reverseAboveTenths: null, reverseOnPrice: true }))
    await r.ibRunRepo.updateSettings(id, input, 25, rw({ runId: id, cycleId: c2, effectiveOn: '2027-02-20', reverseAboveTenths: 105, reverseOnPrice: false }))
    await r.ibCycleRepo.deleteById(id, c2)
    const after = await r.ibReverseChangeRepo.listForRun(id)
    expect(after.every((x) => x.cycleId === c1)).toBe(true)
    expect(shownBoth(after)).toEqual([['2027-01-10', 120, false], ['2027-02-05', null, true], ['2027-02-20', 105, false]])
  })
}
