import { expect, test } from 'bun:test'
import { takeIn } from '../src/domain/broker/intake'
import { withRunLock } from '../src/domain/run-lock'
import { deferred, tick } from './deferred'
import { fakeBrokerFillRepo, fakeBrokerOrderRepo, fakePendingRepos, fakeRunBrokerRepo, newOrder, T } from './broker-domain-fakes'

const fill = (execNo: string, shares: number) => ({ execNo, shares, price: 600_000n, fee: null, filledAt: T('2026-12-18T21:00:00Z') })

async function setup() {
  const brokerOrderRepo = fakeBrokerOrderRepo()
  const brokerFillRepo = fakeBrokerFillRepo()
  const pending = fakePendingRepos()
  const runBrokerRepo = fakeRunBrokerRepo([{
    runId: 1, name: 'TQQQ A', ticker: 'TQQQ', strategyKey: 'mean-reversion', status: 'active', level: 'manual', createdAt: T('2026-12-01T15:00:00Z'), accountId: 1,
  }])
  const logs: string[] = []
  const deps = {
    repos: { brokerOrderRepo, brokerFillRepo, runBrokerRepo, pendingRepo: pending.pendingRepo, vrPendingRepo: pending.vrPendingRepo, ibPendingRepo: pending.ibPendingRepo },
    log: (l: string) => logs.push(l),
  }
  const id = await brokerOrderRepo.insert(newOrder({ runId: 1, route: 'run', status: 'partly', filledShares: 3, fee: null, feeShares: null }))
  await brokerOrderRepo.update(id, { final: true })
  await brokerFillRepo.putMany(id, [fill('1', 2), fill('2', 1)])
  /** `takeIn` of the snapshot read now, while `change` runs after it took its first reads and before it got the run lock. */
  const takeWhile = async (change: () => Promise<void>) => {
    const snapshot = (await brokerOrderRepo.get(id))!
    const gate = deferred()
    const holder = withRunLock(1, () => gate.promise)
    const taking = takeIn(deps, snapshot, 1)
    await tick(20)
    await change()
    gate.release()
    await holder
    return taking
  }
  return { id, brokerOrderRepo, brokerFillRepo, pending, logs, takeWhile }
}

test('a count that rises between the snapshot and the run lock is booked in full', async () => {
  const s = await setup()
  const written = await s.takeWhile(async () => {
    await s.brokerFillRepo.putMany(s.id, [fill('3', 2)])
    await s.brokerOrderRepo.update(s.id, { filledShares: 5, status: 'partly' })
  })
  expect(written).toBe(1)
  expect(s.pending.mr.reduce((n, r) => n + r.shares, 0)).toBe(5)
  expect((await s.brokerOrderRepo.get(s.id))!.takenAt).not.toBeNull()
  expect(s.logs).toEqual(["broker order TQQQ 2026-12-18 #1741400: fee not known, the rows carry the run's cost rate"])
})

test('a count that rises with its executions not stored yet leaves the order untaken and logs the short line', async () => {
  const s = await setup()
  const written = await s.takeWhile(async () => {
    await s.brokerOrderRepo.update(s.id, { filledShares: 5, status: 'partly' })
  })
  expect(written).toBe(0)
  expect(s.pending.mr).toEqual([])
  expect((await s.brokerOrderRepo.get(s.id))!.takenAt).toBeNull()
  expect(s.logs).toEqual(['broker order TQQQ 2026-12-18 #1741400: stored fills 3 of 5 shares, left for the next sync'])
})
