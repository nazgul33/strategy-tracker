import { describe, test, expect, beforeAll } from 'bun:test'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import type { NewIbFill } from '../src/domain/ib/repo-types'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('db integration: the place of an infinite buying fill in its day', () => {
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    const db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  let seq = 0
  const newRunId = () => {
    const u = `${Date.now()}${seq++}`
    return repos.ibRunRepo.create({
      ticker: 'P' + u.slice(-10), name: 'ib-place-' + u, costPpm: 25, startDate: '2026-11-02',
      splits: 40, poolCents: 2_000_000, volatilityPpm: 150_000, compounding: false, takeProfitPpm: 150_000, takeProfitType: 'normal',
      acceptancePpm: 300_000, firstBigPpm: 100_000, midBigPpm: 150_000, ladderCoverPpm: 300_000, ladderMaxRows: 30,
    })
  }
  const fill = (runId: number, over: Partial<NewIbFill> = {}): NewIbFill =>
    ({ runId, side: 'sell', shares: 5, price: 500_000n, fee: 3, filledOn: '2026-11-03', source: 'manual', orderKind: 'take-profit', orderPrice: null, ...over })
  const partOf = async (runId: number, id: number) => (await repos.ibFillRepo.get(runId, id))!.dayPart
  const patch = { side: 'sell' as const, shares: 5, price: 500_000n, fee: 3, filledOn: '2026-11-03', orderKind: 'take-profit' }

  test('a fill inserted without a place is at the close; with one it keeps it', async () => {
    const a = await newRunId()
    const plain = await repos.ibFillRepo.insert(fill(a))
    const early = await repos.ibFillRepo.insert(fill(a, { dayPart: 'before-close' }))
    const late = await repos.ibFillRepo.insert(fill(a, { dayPart: 'after-close' }))
    expect([await partOf(a, plain), await partOf(a, early), await partOf(a, late)]).toEqual(['close', 'before-close', 'after-close'])
    expect((await repos.ibFillRepo.listForRun(a)).map((f) => f.dayPart)).toEqual(['close', 'before-close', 'after-close'])
  })

  test('an update with a place changes it; one without leaves it', async () => {
    const a = await newRunId()
    const id = await repos.ibFillRepo.insert(fill(a, { dayPart: 'before-close' }))
    await repos.ibFillRepo.update(a, id, { ...patch, fee: 4 })
    expect(await partOf(a, id)).toBe('before-close')
    await repos.ibFillRepo.update(a, id, { ...patch, dayPart: 'after-close' })
    expect(await partOf(a, id)).toBe('after-close')
    await repos.ibFillRepo.update(a, id, { ...patch, dayPart: 'close' })
    expect(await partOf(a, id)).toBe('close')
  })

  test('a settle stores the place of each fill it books', async () => {
    const a = await newRunId()
    const { fillIds: ids } = await repos.ibSettledDayRepo.settle(a, { cycleId: 1, how: 'assumed', endedCycle: false }, [{ tradeDate: '2026-11-03', how: 'assumed' }], [
      fill(a, { source: 'assumed', dayPart: 'before-close' }), fill(a, { source: 'assumed', side: 'buy', orderKind: 'main' }),
    ])
    expect(await Promise.all(ids.map((id) => partOf(a, id)))).toEqual(['before-close', 'close'])
  })
})
