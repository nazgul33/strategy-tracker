import { describe, expect, it } from 'bun:test'
import { settledByFills } from '../src/domain/ib/assumed-views'
import { A_DAY, A_NEXT, assumedSetup, latestCycle, order } from './ib-assumed-fixture'
import { assumedHttp } from './ib-assumed-http-fixture'

const BUY = order('buy', 'loc', 'main', 314_000n, 12)
const THU = '2026-12-03'
const FRI = '2026-12-04'

async function read(s: Awaited<ReturnType<typeof assumedSetup>>, orderDay: string, today: string) {
  const p = await s.partsAt(orderDay)
  return settledByFills(p, latestCycle(p), today)
}

describe('settledByFills', () => {
  it('one non-take-profit fill, two fills, a take-profit fill only (none), a marked day (none), another cycle (none)', async () => {
    const s = await assumedSetup()
    await s.fill('buy', 20, 315_000n, '2026-12-01')
    // One typed fill settles Thursday; two fills settle Friday; a take-profit fill alone leaves Monday out; a mark leaves Tuesday out.
    await s.sent(THU, [BUY])
    const one = await s.fill('buy', 5, 310_000n, THU, 'main')
    await s.sent(FRI, [BUY])
    const two = await s.fill('buy', 5, 310_000n, FRI, 'main')
    const three = await s.fill('buy', 1, 311_000n, FRI)
    await s.sent(A_DAY, [BUY])
    await s.fill('sell', 5, 362_000n, A_DAY, 'take-profit')
    await s.sent(A_NEXT, [BUY])
    await s.mark(A_NEXT)
    await s.fill('buy', 1, 311_000n, A_NEXT)
    expect(await read(s, '2026-12-09', '2026-12-09')).toEqual([
      { date: THU, fillIds: [one] }, { date: FRI, fillIds: [two, three] },
    ])
    // A day with no sent orders is not listed, nor is a day after today.
    await s.fill('buy', 1, 311_000n, '2026-12-02')
    expect((await read(s, '2026-12-09', '2026-12-09')).map((d) => d.date)).toEqual([THU, FRI])
    expect((await read(s, FRI, THU)).map((d) => d.date)).toEqual([THU])
    // A run that assumes nothing, or only from a later day.
    s.f.ib.runs[0]!.assumeFrom = FRI
    expect((await read(s, '2026-12-09', '2026-12-09')).map((d) => d.date)).toEqual([FRI])
    s.f.ib.runs[0]!.assumeFrom = null
    expect(await read(s, '2026-12-09', '2026-12-09')).toEqual([])
  })

  it('another cycle has none', async () => {
    const s = await assumedSetup()
    const first = (await s.f.repos.ibCycleRepo.latest(s.runId))!
    await s.f.repos.ibCycleRepo.open({ ...first, seq: 2, startDate: A_DAY })
    await s.sent(A_DAY, [BUY], { cycleSeq: 2 })
    await s.fill('buy', 5, 310_000n, A_DAY, 'main')
    const p = await s.partsAt(A_NEXT)
    expect(settledByFills(p, p.cycles[0]!, A_NEXT)).toEqual([])
    expect(settledByFills(p, p.cycles[1]!, A_NEXT).map((d) => d.date)).toEqual([A_DAY])
  })

  it('the run detail carries the days with the ids of their fills', async () => {
    const s = await assumedHttp()
    await s.sent(A_DAY, [BUY])
    await s.close(A_DAY, 310_200n)
    expect((await s.detail()).settledByFills).toEqual([])
    const id = await s.fill('buy', 5, 310_000n, A_DAY, 'main')
    expect((await s.detail()).settledByFills).toEqual([{ date: A_DAY, fillIds: [id] }])
  })
})
