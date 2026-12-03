import { test, expect } from 'bun:test'
import { newCycle, newRun, rw, type ReverseRepos } from './ib-reverse-repo-cases'

const shownBoth = (rows: { effectiveOn: string; reverseAboveTenths: number | null; reverseOnPrice: boolean }[]) =>
  rows.map((r) => [r.effectiveOn, r.reverseAboveTenths, r.reverseOnPrice])

/** The cases of the price trigger's storage, written once for the in-memory fake and the real repositories. `make` is called once a test. */
export function reversePriceRepoCases(make: () => Promise<ReverseRepos>): void {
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

  test('takeBack writes both run values', async () => {
    const r = await make()
    const input = newRun()
    const id = await r.ibRunRepo.create(input)
    const c1 = (await r.ibCycleRepo.latest(id))!.id
    await r.ibRunRepo.updateSettings(id, input, 25, rw({ runId: id, cycleId: c1, effectiveOn: '2027-01-10', reverseAboveTenths: 170, reverseOnPrice: true }))
    await r.ibRunRepo.updateSettings(id, { ...input, reverseAboveTenths: 170, reverseOnPrice: true }, 25)
    expect(await r.ibReverseChangeRepo.takeBack(id, c1, '2027-01-10', 150, false)).toBe(true)
    const back = (await r.ibRunRepo.get(id))!
    expect([back.reverseAboveTenths ?? null, back.reverseOnPrice ?? false]).toEqual([150, false])
    await r.ibRunRepo.updateSettings(id, input, 25, rw({ runId: id, cycleId: c1, effectiveOn: '2027-01-10', reverseAboveTenths: 170, reverseOnPrice: false }))
    expect(await r.ibReverseChangeRepo.takeBack(id, c1, '2027-01-10', null, true)).toBe(true)
    const again = (await r.ibRunRepo.get(id))!
    expect([again.reverseAboveTenths ?? null, again.reverseOnPrice ?? false]).toEqual([null, true])
    expect(await r.ibReverseChangeRepo.takeBack(id, c1, '2027-01-10', 160, false)).toBe(false)
    expect([(await r.ibRunRepo.get(id))!.reverseAboveTenths ?? null, (await r.ibRunRepo.get(id))!.reverseOnPrice ?? false]).toEqual([null, true])
  })
}
