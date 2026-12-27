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
})
