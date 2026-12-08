import { describe, it, expect } from 'bun:test'
import { acceptEnd, endsBody } from './ib-accept-end'
import { A_DAY, A_NEXT, order } from './ib-assumed-fixture'
import { FRI, WED, assumedHttp, fillBody, type AssumedHttp } from './ib-assumed-http-fixture'
import { addRun, books, DAY, enteredAndTakenBack, gone, position, refused, remove, sell, THU_AM } from './ib-owner-split-fixture'

const NO_END = '000000000000'
const THU = '2026-12-03'
const SPLIT_DAY = '2026-12-02'

describe('removing an owner\'s split that ends this run\'s cycle', () => {
  it('answers 409 ib-cycle-ends and removes nothing; with acceptCycleEnd it removes the split and ends the cycle with one close record', async () => {
    const { s, id } = await position()
    await enteredAndTakenBack(s, id)
    s.setNow(THU_AM)
    // With the split assumed the 15 shares leave 5; without it the sell of 10 empties the position and the cycle ends on 2026-12-10.
    expect((await sell(s, id, 10)).status).toBe(201)
    const before = structuredClone({ fills: s.f.ib.fills, settled: s.f.ib.settled, settles: s.f.ib.settles, cycles: s.f.ib.cycles, splits: s.f.priceSplits })

    expect(await remove(s, id, DAY)).toEqual({ status: 409, body: endsBody('2026-12-10', 1, []) })
    expect((await s.req('DELETE', `/api/ib/runs/${id}/splits/${DAY}`, { acceptCycleEnd: false })).status).toBe(409)
    expect(structuredClone({ fills: s.f.ib.fills, settled: s.f.ib.settled, settles: s.f.ib.settles, cycles: s.f.ib.cycles, splits: s.f.priceSplits })).toEqual(before)

    expect(await acceptEnd((a) => s.req('DELETE', `/api/ib/runs/${id}/splits/${DAY}`, a))).toEqual(gone)
    expect(s.f.priceSplits).toEqual([])
    expect(s.f.ib.settles).toEqual([expect.objectContaining({ how: 'close', endedCycle: true, runId: id, cycleId: s.f.ib.cycles[0]!.id, fillIds: [] })])
    expect(s.f.ib.cycles.map((c) => [c.seq, c.startDate])).toEqual([[1, '2026-12-01'], [2, '2026-12-10']])
    expect((await books(s, id)).shares).toBe(0)
  })
})

describe('removing an owner\'s split under open assumed days', () => {
  const BUY_2 = order('buy', 'loc', 'main', 320_000n, 2)
  const SELL_2 = order('sell', 'moc', 'quarter', null, 2)

  /**
   * 10 shares bought on 12-01 and a 3-for-2 split entered by hand for 12-02 and taken back: the split is assumed, 15 shares. Thursday's close
   * fills a buy of 2 and Friday's a sell of 2 (assumed); a typed sell of 10 for 12-08 leaves 5. Without the split it sells every share.
   */
  async function assumedSplit(): Promise<AssumedHttp> {
    const s = await assumedHttp()
    await s.hold(10)
    const corrId = (await s.enterSplit({ effectiveOn: SPLIT_DAY, ratioNum: 3, ratioDen: 2 })).body.id
    expect((await s.removeCorrection(corrId)).status).toBe(204)
    await s.sent(THU, [BUY_2])
    await s.close(THU, 310_000n)
    await s.sent(FRI, [SELL_2])
    await s.close(FRI, 310_000n)
    return s
  }

  it('books the open days\' assumed fills, their marks and the close record in the removal\'s transaction', async () => {
    const s = await assumedSplit()
    expect((await s.addFill(fillBody('sell', 10, '34', A_NEXT, 'quarter'))).status).toBe(201)
    const before = s.stored()
    const book = [
      { date: THU, fills: [{ side: 'buy', kind: 'main', shares: 2, price: '310000' }] },
      { date: FRI, fills: [{ side: 'sell', kind: 'quarter', shares: 2, price: '310000' }] },
    ]

    expect(await s.removeSplit(SPLIT_DAY)).toEqual({ status: 409, body: endsBody(WED, 1, book) })
    expect(s.stored()).toEqual(before)

    expect((await acceptEnd((a) => s.removeSplit(SPLIT_DAY, a))).status).toBe(204)
    expect(s.f.priceSplits).toEqual([])
    expect(s.marks()).toEqual([[THU, 'assumed'], [FRI, 'assumed']])
    const [, , buy, sellFill] = s.f.ib.fills
    expect(buy).toMatchObject({ side: 'buy', shares: 2, filledOn: THU, source: 'assumed', orderKind: 'main' })
    expect(sellFill).toMatchObject({ side: 'sell', shares: 2, filledOn: FRI, source: 'assumed', orderKind: 'quarter' })
    expect(s.f.ib.settles).toEqual([expect.objectContaining({ how: 'close', endedCycle: true, fillIds: [buy!.id, sellFill!.id] })])
    expect(s.f.ib.settled.map((d) => d.settleId)).toEqual([1, 1])
    expect(s.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
  })

  it('answers 422 ib-cycle-end-blocked with and without the flag when a day before the end cannot be booked, and removes nothing', async () => {
    const s = await assumedHttp()
    await s.hold(10)
    const corrId = (await s.enterSplit({ effectiveOn: SPLIT_DAY, ratioNum: 3, ratioDen: 2 })).body.id
    expect((await s.removeCorrection(corrId)).status).toBe(204)
    await s.sent(FRI, [BUY_2])
    expect((await s.addFill(fillBody('sell', 10, '34', A_DAY, 'quarter'))).status).toBe(201)
    const before = s.stored()
    const blocked = { status: 422, body: { error: 'ib-cycle-end-blocked', endsOn: A_NEXT, seq: 1, days: [{ date: FRI, why: 'flagged', flag: 'no-close' }] } }

    expect(await s.removeSplit(SPLIT_DAY)).toEqual(blocked)
    expect(await s.removeSplit(SPLIT_DAY, { acceptCycleEnd: NO_END })).toEqual(blocked)
    expect(s.stored()).toEqual(before)
  })

  it('a removal that ends no cycle is taken without the flag', async () => {
    const s = await assumedSplit()
    expect((await s.removeSplit(SPLIT_DAY)).status).toBe(204)
    expect(s.f.ib.settles).toEqual([])
    expect(s.f.priceSplits).toEqual([])
  })
})

describe('removing an owner\'s split that would end another run\'s cycle', () => {
  it('is refused as ib-split-ends-other-run, whatever the removing run accepts, and removes nothing', async () => {
    const { s, id } = await position()
    const other = await addRun(s, 10, 'other')
    await enteredAndTakenBack(s, id)
    s.setNow(THU_AM)
    // The other run's 10 shares are 15 with the split assumed: its sell of 10 leaves 5, and without the split it would end its cycle.
    expect((await sell(s, other, 10)).status).toBe(201)
    for (const status of ['active', 'paused'] as const) {
      await s.f.repos.ibRunRepo.updateStatus(other, status, null)
      expect(await remove(s, id, DAY)).toEqual({ status: 422, body: { error: 'ib-split-ends-other-run', runs: [other] } })
      expect(await s.req('DELETE', `/api/ib/runs/${id}/splits/${DAY}`, { acceptCycleEnd: NO_END })).toEqual({ status: 422, body: { error: 'ib-split-ends-other-run', runs: [other] } })
    }
    expect(s.f.priceSplits).toHaveLength(1)
    expect(s.f.ib.settles).toEqual([])
    expect(s.f.ib.cycles).toHaveLength(2)
    expect((await books(s, other)).shares).toBe(5)

    await s.f.repos.ibRunRepo.updateStatus(other, 'closed', null, '2026-12-01')
    expect(await remove(s, id, DAY)).toEqual(gone)
  })
})

describe('the lock of a split removal', () => {
  it('a split dated before the run\'s first cycle answers ib-before-start and stays', async () => {
    const { s, id } = await position()
    s.f.priceSplits.push({ ticker: 'TQQQ', effectiveOn: '2026-11-30', numerator: 3, denominator: 2, source: 'owner', recordedAt: '' })
    expect(await remove(s, id, '2026-11-30')).toEqual(refused('ib-before-start'))
    expect(s.f.priceSplits).toHaveLength(1)
  })
})
