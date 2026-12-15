import { describe, test, expect } from 'bun:test'
import { parseIbFill, type IbBookDeps } from '../src/domain/ib/booking'
import { beginWrite } from '../src/domain/ib/entry'
import { IbDayChangedError, type IbRunRow } from '../src/domain/ib/repo-types'
import { settleByHand, settleByHandLocked } from '../src/domain/ib/settle'
import { undoIbSettle } from '../src/domain/ib/settle-undo'
import { withRunLock } from '../src/domain/run-lock'
import { A_DAY, A_NEXT, A_TICKER, DAY_ORDERS } from './ib-assumed-fixture'
import { assumedHttp } from './ib-assumed-http-fixture'
import { candlesKit } from './ib-candles-fixture'
import { codeOf, threeDays, type ConfirmSetup } from './ib-pending-confirm-fixture'
import { nyNow } from './ny-now-fixture'

const LINES = [
  { side: 'buy', shares: 12, price: '31.02', orderKind: 'main' },
  { side: 'sell', shares: 75, price: '36.2', orderKind: 'take-profit' },
]

/** What a settle leaves in the stores: the fills, the marks and the records, as the fakes hold them. */
const stores = (t: ConfirmSetup) => structuredClone({ fills: t.f.ib.fills, settled: t.f.ib.settled, settles: t.f.ib.settles })

/** The run lock and `beginWrite` the way the press holds them, around `settleByHandLocked`. */
function locked(t: { run: IbRunRow; deps: IbBookDeps }, day: string, lines: readonly object[], accept?: Parameters<typeof settleByHandLocked>[4], deleteIds?: readonly number[]) {
  return withRunLock(t.run.id, async () => {
    const parsed = lines.map((l) => parseIbFill({ ...l, filledOn: day }, t.deps.now.today))
    return settleByHandLocked(await beginWrite(t.run, t.deps), day, parsed, t.deps, accept, deleteIds)
  })
}

/** A sale of 90 of the 100 shares that rests on 12-07: with it kept, a second sale of 90 would leave the run short of shares. */
async function soldOn(t: ConfirmSetup): Promise<number> {
  return t.fill('sell', 90, 330_000n, A_DAY, 'quarter')
}

describe('settleByHandLocked', () => {
  test('settleByHandLocked under the caller\'s lock writes what settleByHand writes', async () => {
    const a = await threeDays()
    const b = await threeDays()
    const viaBody = await settleByHand(a.run, A_DAY, { fills: LINES }, a.deps)
    const viaLocked = await locked(b, A_DAY, LINES)
    expect(viaLocked).toEqual(viaBody)
    expect(viaLocked).toHaveLength(2)
    expect(stores(b)).toEqual(stores(a))
    expect(b.f.ib.settled.map((d) => [d.tradeDate, d.how])).toEqual([[A_DAY, 'manual']])
    expect(b.f.ib.settles).toHaveLength(1)
    expect(b.f.ib.settles[0]).toMatchObject({ how: 'manual', endedCycle: false, fillIds: viaLocked })
  })

  test('deleteIds are deleted in the settle\'s write and left out of the books it checks', async () => {
    const t = await threeDays()
    const sold = await soldOn(t)
    const kept = await t.fill('buy', 5, 300_000n, A_DAY, 'average')
    expect(await t.shares()).toBe(100 - 90 + 5)
    // The day carries booked fills, so it is no assumed day: it can only be settled with them out of the way.
    expect(await codeOf(settleByHand(t.run, A_DAY, { fills: [] }, t.deps))).toBe('ib-day-not-assumed')
    // 90 sold twice would leave -80 shares if the stored sale still counted: the check reads the books without it.
    const ids = await locked(t, A_DAY, [{ side: 'sell', shares: 90, price: '33', orderKind: 'quarter' }], undefined, [sold, kept])
    expect(ids).toHaveLength(1)
    const fills = t.f.ib.fills
    expect(fills.some((f) => f.id === sold || f.id === kept)).toBe(false)
    expect(fills.filter((f) => f.filledOn === A_DAY).map((f) => [f.id, f.side, f.shares, f.source])).toEqual([[ids[0], 'sell', 90, 'manual']])
    expect(t.f.ib.settled.map((d) => [d.tradeDate, d.how])).toEqual([[A_DAY, 'manual']])
    expect(t.f.ib.settles[0]).toMatchObject({ how: 'manual', fillIds: ids, fillHighId: ids[0] })
    expect(await t.shares()).toBe(10)
  })

  test('a delete id that is gone throws IbDayChangedError and writes nothing', async () => {
    const t = await threeDays()
    const sold = await soldOn(t)
    const other = await t.fill('buy', 1, 310_000n, A_NEXT, 'main')
    const before = stores(t)
    // Gone from the store, dated on another day, and one that is fine next to a gone one: none is deleted and nothing is booked.
    for (const ids of [[999_999], [other], [sold, 999_999]]) {
      await expect(locked(t, A_DAY, LINES, undefined, ids)).rejects.toBeInstanceOf(IbDayChangedError)
      expect(stores(t)).toEqual(before)
    }
    // The same through the repository, which a caller that read the day earlier reaches: the id is gone by then.
    const read = await beginWrite(t.run, t.deps)
    await t.f.repos.ibFillRepo.deleteById(t.runId, sold)
    const settle = t.f.repos.ibSettledDayRepo.settle(t.runId, { cycleId: read.parts.cycles.at(-1)!.id, how: 'manual', endedCycle: false }, [{ tradeDate: A_DAY, how: 'manual' }], [], [sold])
    await expect(settle).rejects.toBeInstanceOf(IbDayChangedError)
    expect(t.f.ib.settles).toEqual([])
    expect(t.f.ib.settled).toEqual([])
  })

  test('a delete id of a cycle that is not the latest is refused ib-cycle-closed (as a hand delete is) and writes nothing', async () => {
    const t = await threeDays()
    const sold = await soldOn(t)
    const before = stores(t)
    const read = await beginWrite(t.run, t.deps)
    // A later cycle that opened after the fill: the fill is of the first cycle, which no longer takes writes.
    const [first] = read.parts.cycles
    const later = { ...first!, id: first!.id + 1000, seq: first!.seq + 1, openFillId: sold + 1 }
    const aged = { ...read, parts: { ...read.parts, cycles: [first!, later] } }
    const parsed = LINES.map((l) => parseIbFill({ ...l, filledOn: A_DAY }, t.deps.now.today))
    await expect(withRunLock(t.run.id, () => settleByHandLocked(aged, A_DAY, parsed, t.deps, undefined, [sold]))).rejects.toMatchObject({ kind: 'ib-cycle-closed' })
    expect(stores(t)).toEqual(before)
  })
})

describe('a settle that deletes names another day\'s early sale that stops counting', () => {
  const WED = '2026-12-09'
  const TUE = '2026-12-08'

  /** 70 shares held and 10 bought on 12-08 (its close fills no order): 80 cover 12-09's assumed early take-profit of 75, which 12-08's buy alone makes possible. */
  async function earlyAfterBuy() {
    const s = await assumedHttp('2026-12-09T15:35:00Z')
    const k = candlesKit(s.f, s.runId, A_TICKER)
    await s.hold(70)
    await s.close(TUE, 320_000n, 321_000n)
    await s.sent(TUE, DAY_ORDERS)
    const tp = DAY_ORDERS.find((o) => o.kind === 'take-profit')!
    await k.sentAt(WED, '04:30', DAY_ORDERS)
    k.candle(WED, '10:00', 'regular', tp.price! + 1_000n)
    const bought = await s.fill('buy', 10, 310_000n, TUE, 'main')
    const t = { run: (await s.f.repos.ibRunRepo.get(s.runId))!, deps: { repos: s.f.repos, now: nyNow(WED, '10:35') } }
    expect((await s.detail()).plan.early).toMatchObject([{ date: WED, why: 'assumed' }])
    return { s, t, bought }
  }

  test('without acceptEarlyLoss the settle is refused ib-early-sale-lost and writes nothing; with it the settle goes through', async () => {
    const { s, t, bought } = await earlyAfterBuy()
    const before = s.stored()
    await expect(locked(t, TUE, [], undefined, [bought])).rejects.toMatchObject({ kind: 'ib-early-sale-lost', dates: [WED] })
    expect(s.stored()).toEqual(before)
    expect(await locked(t, TUE, [], { acceptEarlyLoss: true }, [bought])).toEqual([])
    expect(s.f.ib.fills.some((f) => f.id === bought)).toBe(false)
    expect(s.marks()).toEqual([[TUE, 'manual']])
    expect((await s.detail()).plan.early).toMatchObject([{ date: WED, why: 'misfit' }])
  })
})

describe('the Undo of a settle that deleted fills', () => {
  test('re-assumes the day and leaves the deleted fill deleted (a known limit)', async () => {
    const t = await threeDays()
    const sold = await soldOn(t)
    const ids = await locked(t, A_DAY, [{ side: 'buy', shares: 5, price: '31', orderKind: 'main' }], undefined, [sold])
    const record = (await t.f.repos.ibSettleRepo.latestForCycle(t.runId, t.f.ib.cycles.at(-1)!.id))!
    expect(record).toMatchObject({ how: 'manual', fillIds: ids })
    expect(await undoIbSettle(t.run, record.id, t.deps)).toEqual({ days: [A_DAY], fills: ids.length })
    expect(t.f.ib.fills.some((f) => f.id === sold)).toBe(false)
    expect(t.f.ib.fills.filter((f) => f.filledOn === A_DAY)).toEqual([])
    expect(t.f.ib.settled).toEqual([])
    expect(await t.days()).toEqual([[A_DAY, null], [A_NEXT, null]])
    expect(await t.shares()).toBe(100 + 12)
  })
})
