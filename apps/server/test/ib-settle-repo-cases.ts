import { describe, test, expect } from 'bun:test'
import type { PriceSplitRepo } from '../src/domain/repo-types'
import { IbDayChangedError, type IbRepos, type IbSettleRecord, type NewIbCorrection, type NewIbFill } from '../src/domain/ib/repo-types'
import { closingRepoCases } from './ib-settle-repo-cases-closing'
import { newCycle, newRun } from './ib-repo-case-rows'
import type { RecordsSplits } from './price-seed'

export type SettleRepos = Pick<IbRepos, 'ibRunRepo' | 'ibCycleRepo' | 'ibFillRepo' | 'ibCorrectionRepo' | 'ibSettledDayRepo' | 'ibSettleRepo' | 'ibPendingRepo'> & { priceSplitRepo: Pick<PriceSplitRepo, 'listForTicker' | 'recordOwner' | 'removeOwner'> & RecordsSplits }

const fill = (runId: number, filledOn: string, shares: number, over: Partial<NewIbFill> = {}): NewIbFill =>
  ({ runId, side: 'buy', shares, price: 500_000n, fee: 3, filledOn, source: 'assumed', orderKind: 'loc', orderPrice: 512_300n, ...over })
const cash = (runId: number): NewIbCorrection =>
  ({ runId, kind: 'cash', effectiveOn: '2027-01-04', ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: 100, note: null })
const assumed = (cycleId: number): IbSettleRecord => ({ cycleId, how: 'assumed', endedCycle: false })
const day = (tradeDate: string, how: 'assumed' | 'manual' = 'assumed') => ({ tradeDate, how })
const shown = (rows: { tradeDate: string; settleId: number | null }[]) => rows.map((d) => [d.tradeDate, d.settleId])

/** The settle record, its marks and the undo, written once for the in-memory fake and the real repositories. `make` is called once a test. */
export function settleRepoCases(name: string, make: () => Promise<SettleRepos>): void {
  describe(name, () => {
    closingRepoCases(make)

    async function newRun2(r: SettleRepos) {
      const runId = await r.ibRunRepo.create(newRun())
      return { runId, cycleId: (await r.ibCycleRepo.latest(runId))!.id }
    }

    test('settle writes the record, the fills and the marks with its id, and the high ids after its fills', async () => {
      const r = await make()
      const { runId, cycleId } = await newRun2(r)
      for (let i = 0; i < 4; i++) await r.ibFillRepo.insert(fill(runId, '2027-01-04', 1, { source: 'manual' }))
      await r.ibCorrectionRepo.insert(cash(runId))
      const lastCorrection = await r.ibCorrectionRepo.insert(cash(runId))
      await r.ibSettledDayRepo.mark(runId, '2027-01-05', 'manual')
      const { settleId, fillIds } = await r.ibSettledDayRepo.settle(
        runId, assumed(cycleId), [day('2027-01-05'), day('2027-01-06'), day('2027-01-07')], [fill(runId, '2027-01-06', 5), fill(runId, '2027-01-07', 6)],
      )
      expect(typeof settleId).toBe('number')
      expect(fillIds).toHaveLength(2)
      const row = await r.ibSettleRepo.latestForCycle(runId, cycleId)
      expect(row).toMatchObject({
        id: settleId, runId, cycleId, how: 'assumed', endedCycle: false, fillHighId: fillIds[1], correctionHighId: lastCorrection, fillCount: 2, fillIds,
      })
      expect(row!.at).toBeGreaterThan(0)
      expect(shown(await r.ibSettledDayRepo.listForRun(runId))).toEqual([['2027-01-05', null], ['2027-01-06', settleId], ['2027-01-07', settleId]])
      const stored = await r.ibFillRepo.get(runId, fillIds[0]!)
      expect(stored).toMatchObject({ filledOn: '2027-01-06', shares: 5, source: 'assumed' })
      expect('settleId' in stored!).toBe(false)
    })

    test('settleWrittenIds lists the fills a settle record wrote, not a typed or a screenshot fill', async () => {
      const r = await make()
      const { runId, cycleId } = await newRun2(r)
      await r.ibFillRepo.insert(fill(runId, '2027-01-04', 1, { source: 'manual', orderPrice: null }))
      await r.ibFillRepo.insert(fill(runId, '2027-01-04', 1, { source: 'capture' }))
      const { fillIds } = await r.ibSettledDayRepo.settle(runId, { cycleId, how: 'manual', endedCycle: false }, [day('2027-01-05', 'manual')], [fill(runId, '2027-01-05', 2, { source: 'manual', orderPrice: null })])
      expect(await r.ibFillRepo.settleWrittenIds(runId)).toEqual(new Set(fillIds))
    })

    test('a settle that ended its cycle stores ended_cycle true; one that did not stores false', async () => {
      const r = await make()
      const { runId, cycleId } = await newRun2(r)
      const plain = await r.ibSettledDayRepo.settle(runId, assumed(cycleId), [day('2027-01-05')], [fill(runId, '2027-01-05', 2)])
      expect(await r.ibSettleRepo.get(runId, plain.settleId!)).toMatchObject({ how: 'assumed', endedCycle: false })
      const ended = await r.ibSettledDayRepo.settle(runId, { cycleId, how: 'manual', endedCycle: true }, [day('2027-01-06', 'manual')], [fill(runId, '2027-01-06', 3)])
      expect(await r.ibSettleRepo.latestForCycle(runId, cycleId)).toMatchObject({ id: ended.settleId, how: 'manual', endedCycle: true, fillCount: 1 })
      expect(await r.ibSettleRepo.get(runId, plain.settleId!)).toMatchObject({ endedCycle: false })
    })

    test('a settle with only marks writes a record with fillCount 0; one with nothing writes none', async () => {
      const r = await make()
      const { runId, cycleId } = await newRun2(r)
      const typed = await r.ibFillRepo.insert(fill(runId, '2027-01-04', 1, { source: 'manual' }))
      const marks = await r.ibSettledDayRepo.settle(runId, { cycleId, how: 'manual', endedCycle: false }, [day('2027-01-05', 'manual')], [])
      expect(marks).toEqual({ settleId: expect.any(Number), fillIds: [] })
      const row = await r.ibSettleRepo.latestForCycle(runId, cycleId)
      expect(row).toMatchObject({ id: marks.settleId, how: 'manual', fillCount: 0, fillIds: [], fillHighId: typed, correctionHighId: 0 })
      expect(await r.ibSettledDayRepo.settle(runId, assumed(cycleId), [], [])).toEqual({ settleId: null, fillIds: [] })
      expect((await r.ibSettleRepo.latestForCycle(runId, cycleId))!.id).toBe(marks.settleId!)
    })

    test('latestForCycle answers the greatest id of that cycle only; get is run-scoped', async () => {
      const r = await make()
      const { runId, cycleId } = await newRun2(r)
      const other = await newRun2(r)
      const second = await r.ibCycleRepo.open(newCycle(runId, 2))
      const a = (await r.ibSettledDayRepo.settle(runId, assumed(cycleId), [day('2027-01-05')], [])).settleId!
      const b = (await r.ibSettledDayRepo.settle(runId, assumed(cycleId), [day('2027-01-06')], [])).settleId!
      const c = (await r.ibSettledDayRepo.settle(runId, { cycleId: second, how: 'close', endedCycle: true }, [day('2027-01-07')], [])).settleId!
      expect(b).toBeGreaterThan(a)
      expect((await r.ibSettleRepo.latestForCycle(runId, cycleId))!.id).toBe(b)
      expect(await r.ibSettleRepo.latestForCycle(runId, second)).toMatchObject({ id: c, how: 'close', endedCycle: true })
      expect(await r.ibSettleRepo.latestForCycle(other.runId, cycleId)).toBeNull()
      expect(await r.ibSettleRepo.latestForCycle(runId, 999_999_999)).toBeNull()
      expect((await r.ibSettleRepo.get(runId, a))!.id).toBe(a)
      expect(await r.ibSettleRepo.get(other.runId, a)).toBeNull()
    })

    test('undo deletes exactly the fills and marks with the id, and the record; another run\'s undo deletes nothing (false)', async () => {
      const r = await make()
      const { runId, cycleId } = await newRun2(r)
      const other = await newRun2(r)
      const typed = await r.ibFillRepo.insert(fill(runId, '2027-01-04', 1, { source: 'manual' }))
      await r.ibSettledDayRepo.mark(runId, '2027-01-04', 'manual')
      const first = await r.ibSettledDayRepo.settle(runId, assumed(cycleId), [day('2027-01-05')], [fill(runId, '2027-01-05', 2)])
      const second = await r.ibSettledDayRepo.settle(runId, assumed(cycleId), [day('2027-01-06'), day('2027-01-07')], [fill(runId, '2027-01-06', 3), fill(runId, '2027-01-07', 4)])
      expect(await r.ibSettleRepo.undo(other.runId, second.settleId!)).toBe(false)
      expect((await r.ibFillRepo.listForRun(runId)).map((f) => f.id)).toEqual([typed, ...first.fillIds, ...second.fillIds])
      expect(await r.ibSettleRepo.undo(runId, second.settleId!)).toBe(true)
      expect((await r.ibFillRepo.listForRun(runId)).map((f) => f.id)).toEqual([typed, ...first.fillIds])
      expect(shown(await r.ibSettledDayRepo.listForRun(runId))).toEqual([['2027-01-04', null], ['2027-01-05', first.settleId]])
      expect(await r.ibSettleRepo.get(runId, second.settleId!)).toBeNull()
      expect((await r.ibSettleRepo.latestForCycle(runId, cycleId))!.id).toBe(first.settleId!)
      expect(await r.ibSettleRepo.undo(runId, second.settleId!)).toBe(false)
    })

    test('a fill of the settle edited or deleted before the undo: the undo removes what is left', async () => {
      const r = await make()
      const { runId, cycleId } = await newRun2(r)
      const typed = await r.ibFillRepo.insert(fill(runId, '2027-01-04', 1, { source: 'manual' }))
      const { settleId, fillIds } = await r.ibSettledDayRepo.settle(
        runId, assumed(cycleId), [day('2027-01-05')], [fill(runId, '2027-01-05', 2), fill(runId, '2027-01-05', 3), fill(runId, '2027-01-05', 4)],
      )
      await r.ibFillRepo.update(runId, fillIds[0]!, { side: 'buy', shares: 9, price: 510_000n, fee: 4, filledOn: '2027-01-05', orderKind: 'main' })
      await r.ibFillRepo.deleteById(runId, fillIds[1]!)
      const row = await r.ibSettleRepo.get(runId, settleId!)
      expect(row).toMatchObject({ fillCount: 2, fillIds: [fillIds[0], fillIds[2]], fillHighId: fillIds[2] })
      expect(await r.ibSettleRepo.undo(runId, settleId!)).toBe(true)
      expect((await r.ibFillRepo.listForRun(runId)).map((f) => f.id)).toEqual([typed])
      expect(await r.ibSettledDayRepo.listForRun(runId)).toEqual([])
    })

    test('settle with deleteIds deletes in the same transaction and rolls back when one is gone', async () => {
      const r = await make()
      const { runId, cycleId } = await newRun2(r)
      const other = await newRun2(r)
      const a = await r.ibFillRepo.insert(fill(runId, '2027-01-05', 1, { source: 'manual' }))
      const b = await r.ibFillRepo.insert(fill(runId, '2027-01-05', 2, { source: 'manual' }))
      const kept = await r.ibFillRepo.insert(fill(runId, '2027-01-04', 3, { source: 'manual' }))
      const foreign = await r.ibFillRepo.insert(fill(other.runId, '2027-01-05', 4, { source: 'manual' }))
      const manual = { cycleId, how: 'manual' as const, endedCycle: false }
      const ids = async () => (await r.ibFillRepo.listForRun(runId)).map((f) => f.id)
      // A gone id, the run's fill next to it, or another run's fill: the settle throws, and the deletes before it are rolled back.
      for (const deleteIds of [[a, 999_999_999], [999_999_999, a], [a, foreign]]) {
        await expect(r.ibSettledDayRepo.settle(runId, manual, [day('2027-01-05', 'manual')], [fill(runId, '2027-01-05', 9)], deleteIds)).rejects.toBeInstanceOf(IbDayChangedError)
        expect(await ids()).toEqual([kept, a, b])
        expect(await r.ibSettledDayRepo.listForRun(runId)).toEqual([])
        expect(await r.ibSettleRepo.latestForCycle(runId, cycleId)).toBeNull()
      }
      expect(await r.ibFillRepo.get(other.runId, foreign)).not.toBeNull()
      // The ids that are there: deleted with the settle, the record's high ids read after the deletes, a repeated id counted once.
      const done = await r.ibSettledDayRepo.settle(runId, manual, [day('2027-01-05', 'manual')], [fill(runId, '2027-01-05', 9, { source: 'manual' })], [a, b, a])
      expect(done.fillIds).toHaveLength(1)
      expect(await ids()).toEqual([kept, ...done.fillIds])
      expect(await r.ibSettleRepo.latestForCycle(runId, cycleId)).toMatchObject({ id: done.settleId, fillCount: 1, fillIds: done.fillIds, fillHighId: done.fillIds[0] })
      // Deletes alone are a write: the record is written though no fill or day came with them.
      const only = await r.ibSettledDayRepo.settle(runId, manual, [], [], [kept])
      expect(only).toEqual({ settleId: expect.any(Number), fillIds: [] })
      expect(await ids()).toEqual(done.fillIds)
    })

    test('a fill of another run throws before anything is written: no record', async () => {
      const r = await make()
      const { runId, cycleId } = await newRun2(r)
      const other = await newRun2(r)
      await expect(r.ibSettledDayRepo.settle(runId, assumed(cycleId), [day('2027-01-05')], [fill(runId, '2027-01-05', 5), fill(other.runId, '2027-01-05', 6)]))
        .rejects.toThrow(`run ${other.runId}`)
      expect(await r.ibFillRepo.listForRun(runId)).toEqual([])
      expect(await r.ibFillRepo.listForRun(other.runId)).toEqual([])
      expect(await r.ibSettledDayRepo.listForRun(runId)).toEqual([])
      expect(await r.ibSettleRepo.latestForCycle(runId, cycleId)).toBeNull()
    })
  })
}
