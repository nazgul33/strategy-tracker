import { describe, it, expect } from 'bun:test'
import { books, DAY, enteredAndTakenBack, position, refused, remove } from './ib-owner-split-fixture'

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
