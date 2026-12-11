import { describe, expect, test } from 'bun:test'
import { cycleAssumes } from '../src/domain/ib/split-cycles-rule'
import { cycleStartsOf } from '../src/wire/split-cycles'

const run = (id: number, ticker: string, status: string) => ({ id, ticker, status }) as never
const cycle = (runId: number, startDate: string) => ({ runId, startDate }) as never

describe('cycleStartsOf', () => {
  test('lists the latest cycle start of the active and paused IB runs on the ticker only', async () => {
    const latest = new Map([[1, '2026-11-02'], [2, '2026-10-05'], [3, '2026-09-01'], [4, '2026-08-03'], [5, '2026-07-01']])
    const asked: number[] = []
    const starts = cycleStartsOf({
      ibRunRepo: { list: async () => [run(1, 'TQQQ', 'active'), run(2, ' tqqq ', 'paused'), run(3, 'TQQQ', 'closed'), run(4, 'SOXL', 'active'), run(5, 'TQQQ', 'active')] },
      ibCycleRepo: { latest: async (id) => { asked.push(id); return id === 5 ? null : cycle(id, latest.get(id)!) } },
    })

    expect(await starts('TQQQ')).toEqual(['2026-11-02', '2026-10-05'])
    expect(await starts('tqqq ')).toEqual(['2026-11-02', '2026-10-05'])
    expect(await starts('SOXL')).toEqual(['2026-08-03'])
    expect(await starts('QQQ')).toEqual([])
    expect(asked).not.toContain(3)
  })
})

describe('cycleAssumes', () => {
  test('a cycle that began after the split day assumes nothing; one that began on or before it, or none, assumes it', () => {
    expect(cycleAssumes({ startDate: '2026-12-16' }, '2026-12-15')).toBe(false)
    expect(cycleAssumes({ startDate: '2026-12-15' }, '2026-12-15')).toBe(true)
    expect(cycleAssumes({ startDate: '2026-12-01' }, '2026-12-15')).toBe(true)
    expect(cycleAssumes(null, '2026-12-15')).toBe(true)
  })
})
