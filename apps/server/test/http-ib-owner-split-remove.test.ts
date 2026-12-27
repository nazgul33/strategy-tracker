import { describe, it, expect } from 'bun:test'
import { seedIbCorrection } from './ib-http-fixture'
import { addRun, books, correct, DAY, enter, enteredAndTakenBack, fill, gone, notFound, position, refused, remove, sell, take, THREE_FOR_TWO, THU_AM } from './ib-owner-split-fixture'

describe('removing an IB split entered by hand', () => {
  it('removes an owner\'s split once its answer is taken back', async () => {
    const { s, id } = await position()
    const corrId = (await enter(s, id, THREE_FOR_TWO)).body.id
    await seedIbCorrection(s, id, { kind: 'cash', effectiveOn: DAY, amountCents: 100 })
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
      expect(await remove(s, id, DAY)).toEqual({ status: 422, body: { error: 'ib-split-in-use', runs: [other] } })
    }
    expect(s.f.priceSplits).toHaveLength(1)
    expect((await books(s, other)).shares).toBe(3)
    await s.f.repos.ibRunRepo.updateStatus(other, 'closed', null, '2026-12-07')
    expect(await remove(s, id, DAY)).toEqual(gone)
  })

  it('refuses to remove a split the run\'s own books need', async () => {
    const { s, id } = await position()
    await enteredAndTakenBack(s, id)
    s.setNow(THU_AM)
    expect((await sell(s, id, 12)).status).toBe(201)
    expect(await remove(s, id, DAY)).toEqual(refused('ib-negative-shares'))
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
      expect([seller, await remove(s, id, DAY)]).toMatchObject([seller, seller === 'this run' ? refused('ib-fill-after-cycle-end') : { status: 422, body: { error: 'ib-split-in-use', runs: [other] } }])
      expect(s.f.priceSplits).toHaveLength(1)
      expect((await books(s, run)).shares).toBe(6)
    }
  })
})

describe('removing an owner\'s split of a run whose latest cycle has ended', () => {
  it('answers 422 ib-cycle-closed with and without the flag and removes nothing', async () => {
    const { s, id } = await position()
    await enteredAndTakenBack(s, id)
    // An accepted write ended the cycle: its newest settle record locks it (decision 14), whatever the books say.
    await s.f.repos.ibSettledDayRepo.settle(id, { cycleId: s.f.ib.cycles[0]!.id, how: 'close', endedCycle: true }, [], [])
    const stored = () => structuredClone({ fills: s.f.ib.fills, settled: s.f.ib.settled, settles: s.f.ib.settles, cycles: s.f.ib.cycles, splits: s.f.priceSplits })
    const before = stored()
    const shares = (await books(s, id)).shares

    expect(await remove(s, id, DAY)).toEqual(refused('ib-cycle-closed'))
    expect(await s.req('DELETE', `/api/ib/runs/${id}/splits/${DAY}`, { acceptCycleEnd: false })).toEqual(refused('ib-cycle-closed'))
    expect(stored()).toEqual(before)
    expect(s.f.priceSplits).toHaveLength(1)
    expect((await books(s, id)).shares).toBe(shares)
  })
})
