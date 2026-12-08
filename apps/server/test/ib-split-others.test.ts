import { describe, it, expect } from 'bun:test'
import { loadIbParts } from '../src/domain/ib/load'
import { brokenBy } from '../src/domain/ib/split-others'
import { seedIbFill } from './ib-http-fixture'
import { addRun, DAY, position, THU_AM } from './ib-owner-split-fixture'

describe('brokenBy', () => {
  it('names the runs ascending whatever the order of the list it is given', async () => {
    const { s, id } = await position()
    const second = await addRun(s, 10, 'second')
    const third = await addRun(s, 10, 'third')
    s.setNow(THU_AM)
    for (const run of [id, second, third]) await seedIbFill(s, run, 'sell', 8, 900_000n, '2026-12-09')
    const parts = await Promise.all([third, id, second].map(async (runId) => loadIbParts((await s.f.repos.ibRunRepo.get(runId))!, s.f.repos, '2026-12-10')))
    const halve = (p: (typeof parts)[number]) => ({ ...p, priceSplits: [...p.priceSplits, { ticker: 'TQQQ', effectiveOn: DAY, numerator: 1, denominator: 2, source: 'owner' as const, recordedAt: '' }] })
    expect(parts.map((p) => p.run.id)).toEqual([third, id, second])
    expect(brokenBy(parts, halve, '2026-12-10', DAY)).toEqual([id, second, third])
  })
})
