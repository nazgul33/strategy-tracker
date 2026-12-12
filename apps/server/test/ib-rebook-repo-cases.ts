import { describe, test, expect } from 'bun:test'
import type { IbRepos, NewIbFill } from '../src/domain/ib/repo-types'
import { newCycle, newRun } from './ib-repo-case-rows'

export type RebookRepos = Pick<IbRepos, 'ibRunRepo' | 'ibCycleRepo' | 'ibFillRepo' | 'ibSettleRepo' | 'ibSettledDayRepo'>

const fill = (runId: number, side: 'buy' | 'sell', shares: number, filledOn: string, over: Partial<NewIbFill> = {}): NewIbFill =>
  ({ runId, side, shares, price: 500_000n, fee: 3, filledOn, source: 'manual', orderKind: 'main', orderPrice: null, ...over })

/** `ibFillRepo.rebook`, written once for the in-memory fake and the real repositories. `make` is called once a test. */
export function rebookRepoCases(name: string, make: () => Promise<RebookRepos>): void {
  describe(name, () => {
    async function seeded(r: RebookRepos) {
      const runId = await r.ibRunRepo.create(newRun())
      const cycle = (await r.ibCycleRepo.latest(runId))!
      const a = await r.ibFillRepo.insert(fill(runId, 'buy', 10, '2027-01-04'))
      const b = await r.ibFillRepo.insert(fill(runId, 'buy', 10, '2027-01-05'))
      const c = await r.ibFillRepo.insert(fill(runId, 'sell', 15, '2027-01-06'))
      const d = await r.ibFillRepo.insert(fill(runId, 'buy', 3, '2027-01-07', { dayPart: 'after-close', orderKind: 'ladder', orderPrice: 490_000n }))
      return { runId, cycle, a, b, c, d }
    }

    test('deletes, updates, writes the closing, opens the cycle after the greatest remaining id and books the moved fills after it', async () => {
      const r = await make()
      const { runId, cycle, b, c, d } = await seeded(r)
      const later = (await r.ibFillRepo.get(runId, d))!
      const out = await r.ibFillRepo.rebook(runId, {
        deleteIds: [d],
        update: { id: b, patch: { side: 'buy', shares: 5, price: 500_000n, fee: 3, filledOn: '2027-01-05', orderKind: 'main' } },
        closing: { cycleId: cycle.id, days: [], fills: [] },
        next: newCycle(runId, 2, { startDate: '2027-01-07', openFillId: 0 }),
        moved: [{ runId, side: later.side, shares: later.shares, price: later.price, fee: later.fee, filledOn: later.filledOn, source: later.source, orderKind: later.orderKind, orderPrice: later.orderPrice, dayPart: later.dayPart }],
      })
      expect(out.id).toBeNull()
      expect(out.movedIds).toHaveLength(1)
      const stored = await r.ibFillRepo.listForRun(runId)
      expect(stored.map((f) => f.id)).toEqual([...[stored[0]!.id, b, c], out.movedIds[0]!])
      expect(stored.find((f) => f.id === b)).toMatchObject({ shares: 5 })
      expect(stored.find((f) => f.id === out.movedIds[0])).toMatchObject({ side: 'buy', shares: 3, fee: 3, filledOn: '2027-01-07', orderKind: 'ladder', orderPrice: 490_000n, dayPart: 'after-close' })
      expect(await r.ibFillRepo.get(runId, d)).toBeNull()
      const cycles = await r.ibCycleRepo.listForRun(runId)
      expect(cycles.map((x) => [x.seq, x.startDate])).toEqual([[1, '2027-01-04'], [2, '2027-01-07']])
      expect(cycles[1]!.openFillId).toBe(c)
      expect(out.movedIds[0]!).toBeGreaterThan(c)
      expect(await r.ibSettleRepo.latestForCycle(runId, cycle.id)).toMatchObject({ how: 'close', endedCycle: true })
    })

    test('an add: the inserted fill is stored with the write and answered, and the closing fills sit in the cycle that ended', async () => {
      const r = await make()
      const { runId, cycle, d } = await seeded(r)
      const out = await r.ibFillRepo.rebook(runId, {
        deleteIds: [d], insert: fill(runId, 'sell', 2, '2027-01-06'),
        closing: { cycleId: cycle.id, days: ['2027-01-05'], fills: [fill(runId, 'buy', 1, '2027-01-05', { source: 'assumed' })] },
        next: newCycle(runId, 2, { startDate: '2027-01-07', openFillId: 0 }), moved: [fill(runId, 'buy', 3, '2027-01-07')],
      })
      expect(typeof out.id).toBe('number')
      const stored = await r.ibFillRepo.listForRun(runId)
      const inserted = stored.find((f) => f.id === out.id)!
      expect(inserted).toMatchObject({ side: 'sell', shares: 2 })
      const closing = stored.find((f) => f.source === 'assumed')!
      const cycles = await r.ibCycleRepo.listForRun(runId)
      expect(cycles[1]!.openFillId).toBe(Math.max(inserted.id, closing.id))
      expect(out.movedIds[0]!).toBeGreaterThan(cycles[1]!.openFillId)
      expect((await r.ibSettledDayRepo.listForRun(runId)).map((x) => x.tradeDate)).toEqual(['2027-01-05'])
    })

    test('a delete in the plan touches only the run\'s own fills', async () => {
      const r = await make()
      const one = await seeded(r)
      const two = await seeded(r)
      await r.ibFillRepo.rebook(one.runId, {
        deleteIds: [one.d, two.d], closing: { cycleId: one.cycle.id, days: [], fills: [] },
        next: newCycle(one.runId, 2, { startDate: '2027-01-07', openFillId: 0 }), moved: [],
      })
      expect(await r.ibFillRepo.get(one.runId, one.d)).toBeNull()
      expect(await r.ibFillRepo.get(two.runId, two.d)).not.toBeNull()
    })

    test('a moved fill the store refuses rolls everything back: fills, cycle and record', async () => {
      const r = await make()
      const { runId, cycle, b, d } = await seeded(r)
      const before = await r.ibFillRepo.listForRun(runId)
      const failing = r.ibFillRepo.rebook(runId, {
        deleteIds: [d],
        update: { id: b, patch: { side: 'buy', shares: 5, price: 500_000n, fee: 3, filledOn: '2027-01-05', orderKind: 'main' } },
        closing: { cycleId: cycle.id, days: ['2027-01-05'], fills: [fill(runId, 'buy', 1, '2027-01-05', { source: 'assumed' })] },
        next: newCycle(runId, 2, { startDate: '2027-01-07', openFillId: 0 }),
        moved: [fill(runId, 'buy', 3, '2027-01-07'), fill(runId, 'buy', 2 ** 31, '2027-01-07')],
      })
      await expect(failing).rejects.toThrow()
      expect(await r.ibFillRepo.listForRun(runId)).toEqual(before)
      expect((await r.ibCycleRepo.listForRun(runId)).map((x) => x.seq)).toEqual([1])
      expect(await r.ibSettleRepo.latestForCycle(runId, cycle.id)).toBeNull()
      expect(await r.ibSettledDayRepo.listForRun(runId)).toEqual([])
    })
  })
}
