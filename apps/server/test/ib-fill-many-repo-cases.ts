import { describe, test, expect } from 'bun:test'
import type { IbRepos, NewIbFill } from '../src/domain/ib/repo-types'
import { newRun } from './ib-repo-case-rows'

export type FillManyRepos = Pick<IbRepos, 'ibRunRepo' | 'ibCycleRepo' | 'ibFillRepo' | 'ibSettleRepo' | 'ibSettledDayRepo'>

const fill = (runId: number, side: 'buy' | 'sell', shares: number, over: Partial<NewIbFill> = {}): NewIbFill =>
  ({ runId, side, shares, price: 500_000n, fee: 3, filledOn: '2027-01-05', source: 'manual', orderKind: 'main', orderPrice: null, ...over })

/** `ibFillRepo.insertMany`, written once for the in-memory fake and the real repositories. `make` is called once a test. */
export function fillManyRepoCases(name: string, make: () => Promise<FillManyRepos>): void {
  describe(name, () => {
    test('stores the fills in the order given, with rising ids and each one\'s own place', async () => {
      const r = await make()
      const runId = await r.ibRunRepo.create(newRun())
      const ids = await r.ibFillRepo.insertMany(runId, [fill(runId, 'sell', 4, { dayPart: 'after-close' }), fill(runId, 'buy', 2), fill(runId, 'buy', 1, { orderKind: null })])
      expect(ids).toHaveLength(3)
      expect([...ids].sort((a, b) => a - b)).toEqual(ids)
      const stored = await r.ibFillRepo.listForRun(runId)
      expect(stored.map((f) => [f.id, f.side, f.shares, f.dayPart, f.orderKind])).toEqual([[ids[0], 'sell', 4, 'after-close', 'main'], [ids[1], 'buy', 2, 'close', 'main'], [ids[2], 'buy', 1, 'close', null]])
    })

    test('with a closing, the record is written with the fills; none of either stays when a fill fails', async () => {
      const r = await make()
      const runId = await r.ibRunRepo.create(newRun())
      const other = await r.ibRunRepo.create(newRun())
      const cycle = (await r.ibCycleRepo.latest(runId))!
      const closing = { cycleId: cycle.id, days: ['2027-01-04'], fills: [fill(runId, 'buy', 1, { filledOn: '2027-01-04', source: 'assumed' as const })] }
      await expect(r.ibFillRepo.insertMany(runId, [fill(runId, 'sell', 4), fill(other, 'buy', 1)], closing)).rejects.toThrow()
      expect(await r.ibFillRepo.listForRun(runId)).toEqual([])
      expect(await r.ibSettleRepo.latestForCycle(runId, cycle.id)).toBeNull()
      expect(await r.ibSettledDayRepo.listForRun(runId)).toEqual([])
      const ids = await r.ibFillRepo.insertMany(runId, [fill(runId, 'sell', 4), fill(runId, 'buy', 1)], closing)
      expect(ids).toHaveLength(2)
      expect(await r.ibSettleRepo.latestForCycle(runId, cycle.id)).toMatchObject({ how: 'close', endedCycle: true })
      expect((await r.ibSettledDayRepo.listForRun(runId)).map((d) => d.tradeDate)).toEqual(['2027-01-04'])
      expect((await r.ibFillRepo.listForRun(runId)).filter((f) => f.source === 'assumed')).toHaveLength(1)
    })
  })
}
