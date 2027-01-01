import { beforeAll, expect, test } from 'bun:test'
import { describeIf } from './db-gate'
import { getDb, applyMigrations } from '../src/db/client'
import { getRepos } from '../src/db/repos'
import type { OrderRepo } from '../src/domain/repo-types'
import { makeFakes } from './http-fakes'

const DAY = '2027-02-10'

/** What `reopen` owes, of the fake and of the database alike. */
async function reopensOnlyTheIds(orderRepo: OrderRepo, runId: number) {
  await orderRepo.insertMany([0, 1, 2].map((bucketIdx) => (
    { runId, tradeDate: DAY, kind: 'sell_loc' as const, bucketIdx, limitPrice: 660_000n, shares: 30, status: 'open' as const }
  )))
  const rows = async () => (await orderRepo.listForRun(runId, DAY)).sort((a, b) => a.bucketIdx - b.bucketIdx)
  const states = async () => (await rows()).map((o) => [o.status, o.cancelReason])
  const ids = (await rows()).map((o) => o.id)
  await orderRepo.setStatus(ids[0]!, 'cancelled', 'split')
  await orderRepo.setStatus(ids[1]!, 'cancelled', 'split')
  await orderRepo.setStatus(ids[2]!, 'cancelled', 'owner')
  await orderRepo.reopen([])
  expect(await states()).toEqual([['cancelled', 'split'], ['cancelled', 'split'], ['cancelled', 'owner']])
  await orderRepo.reopen([ids[0]!, ids[1]!])
  expect(await states()).toEqual([['open', null], ['open', null], ['cancelled', 'owner']])
}

test('the fake order repository reopens the listed ids and clears their cancel reason', async () => {
  await reopensOnlyTheIds(makeFakes().repos.orderRepo, 1)
})

describeIf('reopening orders (db)', () => {
  let repos: ReturnType<typeof getRepos>
  beforeAll(async () => {
    const db = await getDb(process.env.TEST_DATABASE_URL!)
    await applyMigrations(db)
    repos = getRepos(db)
  })

  test('the listed ids are open again with no cancel reason, and no other row changes', async () => {
    const stamp = Date.now()
    const runId = await repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: `R${stamp}`, name: `reopen-${stamp}`, poolCents: 1000, costPpm: 0 })
    await reopensOnlyTheIds(repos.orderRepo, runId)
  })
})
