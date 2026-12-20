import { describe, test, expect } from 'bun:test'
import type { IbClosing, NewIbCorrection, NewIbFill, NewIbPending } from '../src/domain/ib/repo-types'
import { decide, writeOne } from './ib-review-fixture'
import { newRun } from './ib-repo-case-rows'
import type { SettleRepos } from './ib-settle-repo-cases'

const fill = (runId: number, filledOn: string, shares: number, over: Partial<NewIbFill> = {}): NewIbFill =>
  ({ runId, side: 'buy', shares, price: 500_000n, fee: 3, filledOn, source: 'assumed', orderKind: 'main', orderPrice: 512_300n, ...over })
const typed = (runId: number, filledOn: string, over: Partial<NewIbFill> = {}) => fill(runId, filledOn, 1, { source: 'manual', orderKind: null, orderPrice: null, ...over })
const cash = (runId: number): NewIbCorrection =>
  ({ runId, kind: 'cash', effectiveOn: '2027-01-04', ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: 100, note: null })
const waiting = (runId: number, over: Partial<NewIbPending> = {}): NewIbPending =>
  ({ runId, captureId: 7, side: 'buy', shares: 3, price: 451_500n, fee: null, filledOn: '2027-01-04', dateRead: true, dupPrice: null, orderPrice: null, ...over })
/** A closing of the two days with a fill each. */
const closing = (runId: number, cycleId: number, d1: string, d2: string): IbClosing =>
  ({ cycleId, days: [d1, d2], fills: [fill(runId, d1, 2), fill(runId, d2, 3, { side: 'sell', orderKind: 'quarter' })] })
const shown = (rows: { tradeDate: string; settleId: number | null }[]) => rows.map((d) => [d.tradeDate, d.settleId])

/** The cycle-end closing of a write (decision 16), written once for the in-memory fake and the real repositories. */
export function closingRepoCases(make: () => Promise<SettleRepos>): void {
  describe('a write with a closing', () => {
    async function newRun2(r: SettleRepos) {
      const runId = await r.ibRunRepo.create(newRun())
      return { runId, cycleId: (await r.ibCycleRepo.latest(runId))!.id }
    }
    const nothingWritten = async (r: SettleRepos, runId: number, cycleId: number) => {
      expect(await r.ibSettledDayRepo.listForRun(runId)).toEqual([])
      expect(await r.ibSettleRepo.latestForCycle(runId, cycleId)).toBeNull()
    }

    test('insert, update, delete and correction insert with a closing write the record (how close, endedCycle), the fills and marks with its id, in one transaction', async () => {
      const r = await make()
      const { runId, cycleId } = await newRun2(r)

      const own = await r.ibFillRepo.insert(typed(runId, '2027-01-04'), closing(runId, cycleId, '2027-01-05', '2027-01-06'))
      const first = (await r.ibSettleRepo.latestForCycle(runId, cycleId))!
      expect(first).toMatchObject({ how: 'close', endedCycle: true, fillCount: 2, correctionHighId: 0 })
      expect(first.fillIds).not.toContain(own)
      expect(first.fillHighId).toBe(first.fillIds[1]!)
      expect(shown(await r.ibSettledDayRepo.listForRun(runId))).toEqual([['2027-01-05', first.id], ['2027-01-06', first.id]])
      expect((await r.ibSettledDayRepo.listForRun(runId)).map((d) => d.how)).toEqual(['assumed', 'assumed'])
      expect(await r.ibFillRepo.get(runId, first.fillIds[0]!)).toMatchObject({ filledOn: '2027-01-05', source: 'assumed', orderKind: 'main', orderPrice: 512_300n })

      await r.ibFillRepo.update(runId, own, { side: 'buy', shares: 9, price: 510_000n, fee: 4, filledOn: '2027-01-04', orderKind: 'main' }, closing(runId, cycleId, '2027-01-07', '2027-01-08'))
      expect(await r.ibFillRepo.get(runId, own)).toMatchObject({ shares: 9, orderKind: 'main' })
      const second = (await r.ibSettleRepo.latestForCycle(runId, cycleId))!
      expect(second).toMatchObject({ how: 'close', endedCycle: true, fillCount: 2 })
      expect(second.id).toBeGreaterThan(first.id)

      await r.ibFillRepo.deleteById(runId, own, closing(runId, cycleId, '2027-01-11', '2027-01-12'))
      expect(await r.ibFillRepo.get(runId, own)).toBeNull()
      const third = (await r.ibSettleRepo.latestForCycle(runId, cycleId))!
      expect(third.id).toBeGreaterThan(second.id)

      const correction = await r.ibCorrectionRepo.insert(cash(runId), closing(runId, cycleId, '2027-01-13', '2027-01-14'))
      const fourth = (await r.ibSettleRepo.latestForCycle(runId, cycleId))!
      expect(fourth).toMatchObject({ how: 'close', endedCycle: true, fillCount: 2, correctionHighId: correction })
      expect((await r.ibCorrectionRepo.listForRun(runId)).map((c) => c.id)).toEqual([correction])
      expect((await r.ibSettledDayRepo.listForRun(runId)).map((d) => d.settleId)).toEqual([first.id, first.id, second.id, second.id, third.id, third.id, fourth.id, fourth.id])
    })

    test('a closing with no days and no fills still writes the record', async () => {
      const r = await make()
      const { runId, cycleId } = await newRun2(r)
      await r.ibFillRepo.insert(typed(runId, '2027-01-04'), { cycleId, days: [], fills: [] })
      expect(await r.ibSettleRepo.latestForCycle(runId, cycleId)).toMatchObject({ how: 'close', endedCycle: true, fillCount: 0, fillIds: [] })
      expect(await r.ibSettledDayRepo.listForRun(runId)).toEqual([])
    })

    test('a closing whose fill write fails leaves nothing: neither the write nor the record', async () => {
      const r = await make()
      const { runId, cycleId } = await newRun2(r)
      const other = await newRun2(r)
      const bad: IbClosing = { cycleId, days: ['2027-01-05'], fills: [fill(runId, '2027-01-05', 2), fill(other.runId, '2027-01-05', 6)] }
      await expect(r.ibFillRepo.insert(typed(runId, '2027-01-04'), bad)).rejects.toThrow(`run ${other.runId}`)
      expect(await r.ibFillRepo.listForRun(runId)).toEqual([])
      await nothingWritten(r, runId, cycleId)

      const own = await r.ibFillRepo.insert(typed(runId, '2027-01-04'))
      const patch = { side: 'buy' as const, shares: 9, price: 510_000n, fee: 4, filledOn: '2027-01-04', orderKind: 'main' }
      await expect(r.ibFillRepo.update(runId, own, patch, bad)).rejects.toThrow(`run ${other.runId}`)
      expect(await r.ibFillRepo.get(runId, own)).toMatchObject({ shares: 1, orderKind: null })
      await expect(r.ibFillRepo.deleteById(runId, own, bad)).rejects.toThrow(`run ${other.runId}`)
      expect(await r.ibFillRepo.get(runId, own)).toMatchObject({ shares: 1 })
      await expect(r.ibCorrectionRepo.insert(cash(runId), bad)).rejects.toThrow(`run ${other.runId}`)
      expect(await r.ibCorrectionRepo.listForRun(runId)).toEqual([])
      await nothingWritten(r, runId, cycleId)
    })

    test('writeDay with a closing, of one row and of two, writes it in the decision\'s transaction', async () => {
      const r = await make()
      const { runId, cycleId } = await newRun2(r)
      const [a, b, c] = await r.ibPendingRepo.insertMany([waiting(runId), waiting(runId), waiting(runId)]) as [number, number, number]

      const one = await writeOne(r.ibPendingRepo, runId, a, typed(runId, '2027-01-04', { source: 'capture' }), { ...decide(runId, a), closing: closing(runId, cycleId, '2027-01-05', '2027-01-06') })
      expect(one).not.toBeNull()
      const first = (await r.ibSettleRepo.latestForCycle(runId, cycleId))!
      expect(first).toMatchObject({ how: 'close', endedCycle: true, fillCount: 2 })
      expect(first.fillIds).not.toContain(one!)
      expect((await r.ibPendingRepo.get(runId, a))!.status).toBe('confirmed')

      const many = await r.ibPendingRepo.writeDay(runId, { deleteIds: [], confirm: [b, c].map((id) => ({ id, fill: typed(runId, '2027-01-04', { source: 'capture' }), record: decide(runId, id).record })), clear: [] }, closing(runId, cycleId, '2027-01-07', '2027-01-08'))
      expect(many).toHaveLength(2)
      const second = (await r.ibSettleRepo.latestForCycle(runId, cycleId))!
      expect(second).toMatchObject({ how: 'close', endedCycle: true, fillCount: 2 })
      expect(second.id).toBeGreaterThan(first.id)
      expect(second.fillIds.every((id) => !many!.includes(id))).toBe(true)
      expect(shown(await r.ibSettledDayRepo.listForRun(runId))).toEqual([['2027-01-05', first.id], ['2027-01-06', first.id], ['2027-01-07', second.id], ['2027-01-08', second.id]])
    })

    test('a decision whose closing fails stays pending, with no fill and no record', async () => {
      const r = await make()
      const { runId, cycleId } = await newRun2(r)
      const other = await newRun2(r)
      const [a, b] = await r.ibPendingRepo.insertMany([waiting(runId), waiting(runId)]) as [number, number]
      const bad: IbClosing = { cycleId, days: ['2027-01-05'], fills: [fill(other.runId, '2027-01-05', 6)] }
      await expect(writeOne(r.ibPendingRepo, runId, a, typed(runId, '2027-01-04', { source: 'capture' }), { ...decide(runId, a), closing: bad })).rejects.toThrow(`run ${other.runId}`)
      await expect(r.ibPendingRepo.writeDay(runId, { deleteIds: [], confirm: [a, b].map((id) => ({ id, fill: typed(runId, '2027-01-04'), record: decide(runId, id).record })), clear: [] }, bad)).rejects.toThrow(`run ${other.runId}`)
      expect((await r.ibPendingRepo.listForRun(runId)).map((p) => p.status)).toEqual(['pending', 'pending'])
      expect(await r.ibFillRepo.listForRun(runId)).toEqual([])
      await nothingWritten(r, runId, cycleId)
      // The rows are still waiting, so a day write without a closing goes through.
      expect(await writeOne(r.ibPendingRepo, runId, a, typed(runId, '2027-01-04', { source: 'capture' }), decide(runId, a))).not.toBeNull()
    })

    describe('the removal of an owner\'s split with a closing', () => {
      let seq = 0
      const day = '2027-01-04'
      const freshTicker = () => 'RS' + `${Date.now()}${seq++}`.slice(-10)
      const owner = (ticker: string) => ({ ticker, effectiveOn: day, numerator: 3, denominator: 2 })

      test('deletes the row and writes the closing in one transaction', async () => {
        const r = await make()
        const { runId, cycleId } = await newRun2(r)
        const ticker = freshTicker()
        expect(await r.priceSplitRepo.recordOwner(owner(ticker))).toEqual({ recorded: true, correctionId: null })

        expect(await r.priceSplitRepo.removeOwner(ticker, day, { runId, closing: closing(runId, cycleId, '2027-01-05', '2027-01-06') })).toBe(true)

        expect(await r.priceSplitRepo.listForTicker(ticker)).toEqual([])
        const record = (await r.ibSettleRepo.latestForCycle(runId, cycleId))!
        expect(record).toMatchObject({ how: 'close', endedCycle: true, fillCount: 2 })
        expect(shown(await r.ibSettledDayRepo.listForRun(runId))).toEqual([['2027-01-05', record.id], ['2027-01-06', record.id]])
      })

      test('writes no closing for a row that is not an owner\'s or is not there', async () => {
        const r = await make()
        const { runId, cycleId } = await newRun2(r)
        const ticker = freshTicker()
        await r.priceSplitRepo.record(owner(ticker), [])

        expect(await r.priceSplitRepo.removeOwner(ticker, day, { runId, closing: closing(runId, cycleId, '2027-01-05', '2027-01-06') })).toBe(false)
        expect(await r.priceSplitRepo.removeOwner(freshTicker(), day, { runId, closing: closing(runId, cycleId, '2027-01-05', '2027-01-06') })).toBe(false)

        expect(await r.priceSplitRepo.listForTicker(ticker)).toHaveLength(1)
        await nothingWritten(r, runId, cycleId)
      })

      test('a closing that cannot be written leaves the row where it was', async () => {
        const r = await make()
        const { runId, cycleId } = await newRun2(r)
        const other = await newRun2(r)
        const ticker = freshTicker()
        await r.priceSplitRepo.recordOwner(owner(ticker))
        const bad: IbClosing = { cycleId, days: ['2027-01-05'], fills: [fill(runId, '2027-01-05', 2), fill(other.runId, '2027-01-05', 6)] }

        await expect(r.priceSplitRepo.removeOwner(ticker, day, { runId, closing: bad })).rejects.toThrow(`run ${other.runId}`)

        expect(await r.priceSplitRepo.listForTicker(ticker)).toMatchObject([{ effectiveOn: day, source: 'owner' }])
        await nothingWritten(r, runId, cycleId)
      })
    })
  })
}
