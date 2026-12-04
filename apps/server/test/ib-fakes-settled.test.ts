import { describe, test, expect } from 'bun:test'
import type { NewIbFill } from '../src/domain/ib/repo-types'
import { makeIbFakes } from './ib-fakes'

const fill = (runId: number, filledOn: string, shares: number, over: Partial<NewIbFill> = {}): NewIbFill =>
  ({ runId, side: 'buy', shares, price: 500_000n, fee: 3, filledOn, source: 'assumed', orderKind: 'loc', orderPrice: 512_300n, ...over })

describe('fake ibFillRepo.update and the source of a fill', () => {
  test('an edit turns an assumed fill into a manual one and leaves a manual and a capture fill as they were', async () => {
    const f = makeIbFakes()
    const patch = { side: 'buy' as const, shares: 9, price: 510_000n, fee: 4, filledOn: '2026-11-03', orderKind: 'main' as const }
    const ids = [
      await f.repos.ibFillRepo.insert(fill(1, '2026-11-03', 5)),
      await f.repos.ibFillRepo.insert(fill(1, '2026-11-03', 5, { source: 'manual' })),
      await f.repos.ibFillRepo.insert(fill(1, '2026-11-03', 5, { source: 'capture' })),
    ]
    for (const id of ids) await f.repos.ibFillRepo.update(1, id, patch)
    const rows = await f.repos.ibFillRepo.listForRun(1)
    expect(rows.map((r) => [r.source, r.shares, r.price, r.orderKind, r.orderPrice])).toEqual([
      ['manual', 9, 510_000n, 'main', 512_300n], ['manual', 9, 510_000n, 'main', 512_300n], ['capture', 9, 510_000n, 'main', 512_300n],
    ])
  })
})

describe('fake ibSettledDayRepo', () => {
  test('mark keeps an earlier mark', async () => {
    const f = makeIbFakes()
    await f.repos.ibSettledDayRepo.mark(1, '2026-11-03', 'assumed')
    await f.repos.ibSettledDayRepo.mark(1, '2026-11-03', 'manual')
    await f.repos.ibSettledDayRepo.mark(2, '2026-11-03', 'manual')
    expect((await f.repos.ibSettledDayRepo.listForRun(1)).map((d) => [d.runId, d.tradeDate, d.how])).toEqual([[1, '2026-11-03', 'assumed']])
    expect((await f.repos.ibSettledDayRepo.listForRun(2)).map((d) => d.how)).toEqual(['manual'])
    expect(f.settled).toHaveLength(2)
  })

  test('settle writes the fills and the marks together and answers the ids in order', async () => {
    const f = makeIbFakes()
    await f.repos.ibSettledDayRepo.mark(1, '2026-11-04', 'manual')
    const earlier = await f.repos.ibFillRepo.insert(fill(1, '2026-11-02', 1, { source: 'manual', orderKind: null, orderPrice: null }))
    const ids = (await f.repos.ibSettledDayRepo.settle(
      1,
      { cycleId: 1, how: 'assumed', endedCycle: false },
      [{ tradeDate: '2026-11-05', how: 'assumed' }, { tradeDate: '2026-11-04', how: 'assumed' }, { tradeDate: '2026-11-03', how: 'assumed' }],
      [fill(1, '2026-11-05', 7), fill(1, '2026-11-03', 5, { side: 'sell', orderKind: 'limit', orderPrice: 600_000n }), fill(1, '2026-11-03', 6)],
    )).fillIds
    expect(ids).toHaveLength(3)
    expect(ids[0]).toBeGreaterThan(earlier)
    expect(ids[1]).toBeGreaterThan(ids[0]!)
    expect(ids[2]).toBeGreaterThan(ids[1]!)
    expect((await Promise.all(ids.map((id) => f.repos.ibFillRepo.get(1, id)))).map((x) => [x!.filledOn, x!.shares, x!.source, x!.orderPrice]))
      .toEqual([['2026-11-05', 7, 'assumed', 512_300n], ['2026-11-03', 5, 'assumed', 600_000n], ['2026-11-03', 6, 'assumed', 512_300n]])
    expect((await f.repos.ibFillRepo.listForRun(1)).map((x) => x.id)).toEqual([earlier, ids[1]!, ids[2]!, ids[0]!])
    expect((await f.repos.ibSettledDayRepo.listForRun(1)).map((d) => [d.tradeDate, d.how]))
      .toEqual([['2026-11-03', 'assumed'], ['2026-11-04', 'manual'], ['2026-11-05', 'assumed']])
  })

  test('settle with no fills writes only the marks', async () => {
    const f = makeIbFakes()
    expect(await f.repos.ibSettledDayRepo.settle(1, { cycleId: 1, how: 'manual', endedCycle: false }, [{ tradeDate: '2026-11-03', how: 'manual' }], []))
      .toMatchObject({ settleId: expect.any(Number), fillIds: [] })
    expect(await f.repos.ibSettledDayRepo.settle(1, { cycleId: 1, how: 'manual', endedCycle: false }, [], [])).toEqual({ settleId: null, fillIds: [] })
    expect(await f.repos.ibFillRepo.listForRun(1)).toEqual([])
    expect((await f.repos.ibSettledDayRepo.listForRun(1)).map((d) => [d.tradeDate, d.how])).toEqual([['2026-11-03', 'manual']])
  })

  test('settle refuses a fill of another run before it writes anything', async () => {
    const f = makeIbFakes()
    await expect(f.repos.ibSettledDayRepo.settle(1, { cycleId: 1, how: 'assumed', endedCycle: false }, [{ tradeDate: '2026-11-03', how: 'assumed' }], [fill(1, '2026-11-03', 5), fill(2, '2026-11-03', 6)]))
      .rejects.toThrow('run 2')
    expect(f.fills).toEqual([])
    expect(f.settled).toEqual([])
  })
})
