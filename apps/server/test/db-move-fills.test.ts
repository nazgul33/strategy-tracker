import { describe, test, expect, beforeAll } from 'bun:test'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'

const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip

describeIf('db integration: fillRepo.moveToBucket', () => {
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    const db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  const newRun = (tag: string) => repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'MV' + Date.now() + tag, name: 'move-' + Date.now() + tag, poolCents: 1000, costPpm: 10 })
  const buy = (runId: number, bucketIdx: number, shares: number) =>
    repos.fillRepo.insert({ runId, bucketIdx, side: 'buy', ticker: 'F', shares, price: 1000000n, fee: 5, filledOn: '2026-01-05', source: 'manual' })

  test('moves only the given ids of the given run and leaves another run’s fills alone', async () => {
    const runId = await newRun('a')
    const otherId = await newRun('b')
    await buy(runId, 0, 10)
    await buy(runId, 0, 20)
    await buy(runId, 1, 30)
    await buy(otherId, 0, 40)
    const [first, second, third] = await repos.fillRepo.listForRun(runId)
    const foreign = (await repos.fillRepo.listForRun(otherId))[0]!

    await repos.fillRepo.moveToBucket(runId, [first!.id, foreign.id], 3)

    expect((await repos.fillRepo.listForRun(runId)).map((f) => [f.id, f.bucketIdx])).toEqual([[first!.id, 3], [second!.id, 0], [third!.id, 1]])
    expect((await repos.fillRepo.listForRun(otherId)).map((f) => [f.id, f.bucketIdx])).toEqual([[foreign.id, 0]])

    await repos.fillRepo.moveToBucket(runId, [], 2)
    expect((await repos.fillRepo.listForRun(runId)).map((f) => f.bucketIdx)).toEqual([3, 0, 1])
  })
})
