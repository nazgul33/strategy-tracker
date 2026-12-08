import { describe, it, expect } from 'bun:test'
import { withRunLock } from '../src/domain/run-lock'
import { seedIbFill } from './ib-http-fixture'
import { addRun, books, DAY, enter, enteredAndTakenBack, gone, position, remove, sell, THREE_FOR_TWO, THU_AM } from './ib-owner-split-fixture'

const HALVE = { effectiveOn: DAY, ratioNum: 1, ratioDen: 2 }
const settled = async <T>(p: Promise<T>): Promise<'pending' | T> => Promise.race([p, new Promise<'pending'>((r) => setTimeout(() => r('pending'), 20))])

describe('IB split entered or removed by hand: the locks of every run on the ticker', () => {
  it('an entry waits for a sibling\'s fill write that holds its lock, then sees the fill', async () => {
    const { s, id } = await position()
    const other = await addRun(s, 10, 'other')
    s.setNow(THU_AM)
    let entry: ReturnType<typeof enter> | null = null
    await withRunLock(other, async () => {
      entry = enter(s, id, HALVE)
      expect(await settled(entry)).toBe('pending')
      // the sibling's write lands while its lock is held: the check must read it
      await seedIbFill(s, other, 'sell', 8, 900_000n, '2026-12-09')
    })
    expect(await entry!).toEqual({ status: 422, body: { error: 'ib-split-breaks-run', runs: [other] } })
    expect([s.f.priceSplits, s.f.ib.corrections]).toEqual([[], []])
  })

  it('a removal waits for the sibling\'s lock in the same way', async () => {
    const { s, id } = await position()
    const other = await addRun(s, 10, 'other')
    await enteredAndTakenBack(s, id)
    s.setNow(THU_AM)
    let removal: ReturnType<typeof remove> | null = null
    await withRunLock(other, async () => {
      removal = remove(s, id, DAY)
      expect(await settled(removal)).toBe('pending')
      await seedIbFill(s, other, 'sell', 12, 900_000n, '2026-12-09')
    })
    expect(await removal!).toEqual({ status: 422, body: { error: 'ib-split-in-use', runs: [other] } })
    expect(s.f.priceSplits).toHaveLength(1)
  })

  it('a sibling that failed its books before the change is not named', async () => {
    const { s, id } = await position()
    const failing = await addRun(s, 10, 'failing')
    const breaking = await addRun(s, 10, 'breaking')
    s.setNow(THU_AM)
    // a sell of 12 of 10 shares, stored as one before the books check existed: the sibling fails with or without the split
    await seedIbFill(s, failing, 'sell', 12, 900_000n, '2026-12-09')
    expect((await sell(s, breaking, 8)).status).toBe(201)
    expect(await enter(s, id, HALVE)).toEqual({ status: 422, body: { error: 'ib-split-breaks-run', runs: [breaking] } })
    // with only the failing sibling left the entry is taken
    await s.f.repos.ibRunRepo.updateStatus(breaking, 'closed', null, '2026-12-07')
    expect((await enter(s, id, HALVE)).status).toBe(201)
  })

  it('a removal and an entry on two runs of one ticker at once both finish', async () => {
    const { s, id } = await position()
    const other = await addRun(s, 10, 'other')
    await enteredAndTakenBack(s, other)
    const [removed, entered] = await Promise.race([
      Promise.all([remove(s, other, DAY), enter(s, id, { effectiveOn: '2026-12-04', ratioNum: 3, ratioDen: 2 })]),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('the entry and the removal did not finish')), 2000)),
    ])
    expect(removed).toEqual(gone)
    expect(entered.status).toBe(201)
    expect((await books(s, id)).shares).toBe(15)
  })

  it('a run created on the ticker during the entry: ib-try-again (409) after three tries, nothing written', async () => {
    const { s, id } = await position()
    const real = s.f.repos.ibRunRepo.list
    let calls = 0
    // every listing holds one more run on the ticker than the one before it, so the locks never catch up
    s.f.repos.ibRunRepo.list = async () => {
      const runs = await real()
      calls++
      return [...runs, ...Array.from({ length: calls }, (_, n) => ({ ...runs[0]!, id: 9_000 + n, name: `late ${n}` }))]
    }
    expect(await enter(s, id, THREE_FOR_TWO)).toEqual({ status: 409, body: { error: 'ib-try-again' } })
    expect(calls).toBe(6)
    s.f.repos.ibRunRepo.list = real
    expect([s.f.priceSplits, s.f.ib.corrections]).toEqual([[], []])
    expect((await enter(s, id, THREE_FOR_TWO)).status).toBe(201)
  })

  it('an entry and a removal complete with two runs on the ticker: no run lock is taken twice', async () => {
    const { s, id } = await position()
    await addRun(s, 10, 'other')
    const within = <T>(p: Promise<T>) => Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('hang')), 2000))])
    const entered = await within(enter(s, id, THREE_FOR_TWO))
    expect(entered.status).toBe(201)
    expect(await within(s.req('DELETE', `/api/ib/runs/${id}/corrections/${entered.body.id}`))).toEqual(gone)
    expect(await within(remove(s, id, DAY))).toEqual(gone)
  })
})
