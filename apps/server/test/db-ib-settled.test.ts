import { describe, test, expect, beforeAll } from 'bun:test'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import type { NewIbFill } from '../src/domain/ib/repo-types'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('db integration: infinite buying settled days', () => {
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
      ticker: 'S' + u.slice(-10), name: 'ib-settled-' + u, costPpm: 25, startDate: '2026-11-02',
      splits: 40, poolCents: 2_000_000, volatilityPpm: 150_000, compounding: false, takeProfitPpm: 150_000, takeProfitType: 'normal',
      acceptancePpm: 300_000, firstBigPpm: 100_000, midBigPpm: 150_000, ladderCoverPpm: 300_000, ladderMaxRows: 30,
    })
  }
  const fill = (runId: number, filledOn: string, shares: number, over: Partial<NewIbFill> = {}): NewIbFill =>
    ({ runId, side: 'buy', shares, price: 500_000n, fee: 3, filledOn, source: 'assumed', orderKind: 'loc', orderPrice: 512_300n, ...over })

  test('an edit turns an assumed fill into a manual one and leaves a manual and a capture fill as they were', async () => {
    const a = await newRunId()
    const patch = { side: 'buy' as const, shares: 9, price: 510_000n, fee: 4, filledOn: '2026-11-03', orderKind: 'main' as const }
    const ids = [
      await repos.ibFillRepo.insert(fill(a, '2026-11-03', 5)),
      await repos.ibFillRepo.insert(fill(a, '2026-11-03', 5, { source: 'manual' })),
      await repos.ibFillRepo.insert(fill(a, '2026-11-03', 5, { source: 'capture' })),
    ]
    for (const id of ids) await repos.ibFillRepo.update(a, id, patch)
    const rows = await repos.ibFillRepo.listForRun(a)
    expect(rows.map((r) => [r.source, r.shares, r.price, r.orderKind, r.orderPrice])).toEqual([
      ['manual', 9, 510_000n, 'main', 512_300n], ['manual', 9, 510_000n, 'main', 512_300n], ['capture', 9, 510_000n, 'main', 512_300n],
    ])
  })

  test('mark keeps an earlier mark', async () => {
    const a = await newRunId()
    const b = await newRunId()
    await repos.ibSettledDayRepo.mark(a, '2026-11-03', 'assumed')
    await repos.ibSettledDayRepo.mark(a, '2026-11-03', 'manual')
    await repos.ibSettledDayRepo.mark(b, '2026-11-03', 'manual')
    const rows = await repos.ibSettledDayRepo.listForRun(a)
    expect(rows.map((d) => [d.runId, d.tradeDate, d.how])).toEqual([[a, '2026-11-03', 'assumed']])
    expect(Object.keys(rows[0]!).sort()).toEqual(['createdAt', 'how', 'runId', 'settleId', 'tradeDate'])
    expect(typeof rows[0]!.createdAt).toBe('string')
    expect((await repos.ibSettledDayRepo.listForRun(b)).map((d) => d.how)).toEqual(['manual'])
  })

  test('a mark with a value the column does not know is refused, on a new day and on a marked one', async () => {
    const a = await newRunId()
    await repos.ibSettledDayRepo.mark(a, '2026-11-03', 'assumed')
    const unknown = 'later' as 'manual'
    await expect(repos.ibSettledDayRepo.mark(a, '2026-11-04', unknown)).rejects.toThrow()
    await expect(repos.ibSettledDayRepo.mark(a, '2026-11-03', unknown)).rejects.toThrow()
    expect((await repos.ibSettledDayRepo.listForRun(a)).map((d) => [d.tradeDate, d.how])).toEqual([['2026-11-03', 'assumed']])
  })

  test('settle writes the fills and the marks together and answers the ids in order', async () => {
    const a = await newRunId()
    await repos.ibSettledDayRepo.mark(a, '2026-11-04', 'manual')
    const earlier = await repos.ibFillRepo.insert(fill(a, '2026-11-02', 1, { source: 'manual', orderKind: null, orderPrice: null }))
    const ids = (await repos.ibSettledDayRepo.settle(
      a,
      { cycleId: 1, how: 'assumed', endedCycle: false },
      [{ tradeDate: '2026-11-05', how: 'assumed' }, { tradeDate: '2026-11-04', how: 'assumed' }, { tradeDate: '2026-11-03', how: 'assumed' }],
      [fill(a, '2026-11-05', 7), fill(a, '2026-11-03', 5, { side: 'sell', orderKind: 'limit', orderPrice: 600_000n }), fill(a, '2026-11-03', 6)],
    )).fillIds
    expect(ids).toHaveLength(3)
    expect(ids[0]).toBeGreaterThan(earlier)
    expect(ids[1]).toBeGreaterThan(ids[0]!)
    expect(ids[2]).toBeGreaterThan(ids[1]!)
    expect((await Promise.all(ids.map((id) => repos.ibFillRepo.get(a, id)))).map((x) => [x!.filledOn, x!.shares, x!.source, x!.orderPrice]))
      .toEqual([['2026-11-05', 7, 'assumed', 512_300n], ['2026-11-03', 5, 'assumed', 600_000n], ['2026-11-03', 6, 'assumed', 512_300n]])
    expect((await repos.ibFillRepo.listForRun(a)).map((x) => x.id)).toEqual([earlier, ids[1]!, ids[2]!, ids[0]!])
    expect((await repos.ibSettledDayRepo.listForRun(a)).map((d) => [d.tradeDate, d.how]))
      .toEqual([['2026-11-03', 'assumed'], ['2026-11-04', 'manual'], ['2026-11-05', 'assumed']])
  })

  test('settle with no fills writes only the marks', async () => {
    const a = await newRunId()
    expect(await repos.ibSettledDayRepo.settle(a, { cycleId: 1, how: 'manual', endedCycle: false }, [{ tradeDate: '2026-11-03', how: 'manual' }], []))
      .toMatchObject({ settleId: expect.any(Number), fillIds: [] })
    expect(await repos.ibSettledDayRepo.settle(a, { cycleId: 1, how: 'manual', endedCycle: false }, [], [])).toEqual({ settleId: null, fillIds: [] })
    expect(await repos.ibFillRepo.listForRun(a)).toEqual([])
    expect((await repos.ibSettledDayRepo.listForRun(a)).map((d) => [d.tradeDate, d.how])).toEqual([['2026-11-03', 'manual']])
  })

  test('a failing fill leaves no mark and no fill', async () => {
    const a = await newRunId()
    await repos.ibSettledDayRepo.mark(a, '2026-11-02', 'manual')
    const tooMany = 3_000_000_000
    await expect(repos.ibSettledDayRepo.settle(
      a,
      { cycleId: 1, how: 'assumed', endedCycle: false },
      [{ tradeDate: '2026-11-03', how: 'assumed' }],
      [fill(a, '2026-11-03', 5), fill(a, '2026-11-03', tooMany)],
    )).rejects.toThrow()
    expect(await repos.ibFillRepo.listForRun(a)).toEqual([])
    expect((await repos.ibSettledDayRepo.listForRun(a)).map((d) => [d.tradeDate, d.how])).toEqual([['2026-11-02', 'manual']])
  })

  test('a failing mark leaves no fill and no mark, though the fills are written first', async () => {
    const a = await newRunId()
    const unknown = 'later' as 'manual'
    await expect(repos.ibSettledDayRepo.settle(
      a,
      { cycleId: 1, how: 'assumed', endedCycle: false },
      [{ tradeDate: '2026-11-03', how: 'assumed' }, { tradeDate: '2026-11-04', how: unknown }],
      [fill(a, '2026-11-03', 5)],
    )).rejects.toThrow()
    expect(await repos.ibFillRepo.listForRun(a)).toEqual([])
    expect(await repos.ibSettledDayRepo.listForRun(a)).toEqual([])
  })

  test('all or nothing: when the second day\'s fill cannot be stored, the first day is not settled either', async () => {
    const a = await newRunId()
    const tooMany = 3_000_000_000
    await expect(repos.ibSettledDayRepo.settle(
      a,
      { cycleId: 1, how: 'assumed', endedCycle: false },
      [{ tradeDate: '2026-11-03', how: 'assumed' }, { tradeDate: '2026-11-04', how: 'assumed' }],
      [fill(a, '2026-11-03', 5), fill(a, '2026-11-04', tooMany)],
    )).rejects.toThrow()
    expect(await repos.ibFillRepo.listForRun(a)).toEqual([])
    expect(await repos.ibSettledDayRepo.listForRun(a)).toEqual([])
  })

  test('settle refuses a fill of another run before it writes anything', async () => {
    const a = await newRunId()
    const b = await newRunId()
    await expect(repos.ibSettledDayRepo.settle(a, { cycleId: 1, how: 'assumed', endedCycle: false }, [{ tradeDate: '2026-11-03', how: 'assumed' }], [fill(a, '2026-11-03', 5), fill(b, '2026-11-03', 6)]))
      .rejects.toThrow(`run ${b}`)
    expect(await repos.ibFillRepo.listForRun(a)).toEqual([])
    expect(await repos.ibFillRepo.listForRun(b)).toEqual([])
    expect(await repos.ibSettledDayRepo.listForRun(a)).toEqual([])
  })
})
