import { test, expect } from 'bun:test'
import type { AccountRun } from '../src/domain/broker/repo-types'
import { answerRoute, candidatesFor } from '../src/domain/broker/routing'
import { fakeBrokerFillRepo, fakeBrokerOrderRepo, fakePendingRepos, fakeRunBrokerRepo, mrFills, newOrder, T } from './broker-domain-fakes'

const run = (runId: number, ticker: string, over: Partial<AccountRun> = {}): AccountRun & { accountId: number } => ({
  runId, name: `${ticker} ${runId}`, ticker, strategyKey: 'mean-reversion', status: 'active', level: 'manual', createdAt: T('2026-12-01T15:00:00Z'), accountId: 1, ...over,
})

function setup(runs: (AccountRun & { accountId: number })[]) {
  const runBrokerRepo = fakeRunBrokerRepo(runs)
  const brokerOrderRepo = fakeBrokerOrderRepo()
  const brokerFillRepo = fakeBrokerFillRepo()
  const pending = fakePendingRepos()
  const logs: string[] = []
  const deps = { repos: { runBrokerRepo, brokerOrderRepo, brokerFillRepo, pendingRepo: pending.pendingRepo, vrPendingRepo: pending.vrPendingRepo, ibPendingRepo: pending.ibPendingRepo }, log: (l: string) => logs.push(l) }
  return { runBrokerRepo, brokerOrderRepo, brokerFillRepo, pending, deps, logs }
}

test('an owner order is routed by its candidate runs: one, two or none', async () => {
  const one = setup([run(1, 'TQQQ'), run(5, 'SOXL')])
  expect((await candidatesFor(one.deps.repos, 1, 'TQQQ', '2026-12-18')).map((r) => r.runId)).toEqual([1])
  const two = setup([run(1, 'TQQQ'), run(2, 'TQQQ')])
  expect((await candidatesFor(two.deps.repos, 1, 'TQQQ', '2026-12-18')).map((r) => r.runId)).toEqual([1, 2])
  // the mPOP run TQQQ M has no run_brokers row, so it is not on the account at all
  const none = setup([run(5, 'SOXL')])
  expect(await candidatesFor(none.deps.repos, 1, 'TQQQ', '2026-12-18')).toEqual([])
  expect(await candidatesFor(two.deps.repos, 2, 'TQQQ', '2026-12-18')).toEqual([])
})

test('a closed run is not a candidate', async () => {
  const s = setup([run(1, 'TQQQ', { status: 'closed' }), run(2, 'TQQQ', { status: 'paused' })])
  expect((await candidatesFor(s.deps.repos, 1, 'TQQQ', '2026-12-18')).map((r) => r.runId)).toEqual([2])
})

test('an order from a day before the run was created is not routed to it', async () => {
  const s = setup([run(1, 'TQQQ', { createdAt: T('2026-12-18T15:00:00Z') })])
  expect(await candidatesFor(s.deps.repos, 1, 'TQQQ', '2026-12-17')).toEqual([])
  expect((await candidatesFor(s.deps.repos, 1, 'TQQQ', '2026-12-18')).map((r) => r.runId)).toEqual([1])
  // 2026-12-19T03:00Z is still New York 2026-12-18
  const late = setup([run(1, 'TQQQ', { createdAt: T('2026-12-19T03:00:00Z') })])
  expect((await candidatesFor(late.deps.repos, 1, 'TQQQ', '2026-12-18')).map((r) => r.runId)).toEqual([1])
})

async function asked(s: ReturnType<typeof setup>) {
  const id = await s.brokerOrderRepo.insert(newOrder({ route: 'asked', status: 'filled' }))
  await s.brokerOrderRepo.update(id, { final: true })
  await s.brokerFillRepo.putMany(id, mrFills())
  return id
}

test('the first answer wins and a second is told the stored route', async () => {
  const s = setup([run(1, 'TQQQ'), run(2, 'TQQQ')])
  const id = await asked(s)
  expect(await answerRoute(s.deps, id, { route: 'run', runId: 2 })).toEqual({ kind: 'now', route: 'run', runId: 2, written: 2 })
  expect(await answerRoute(s.deps, id, { route: 'run', runId: 1 })).toEqual({ kind: 'before', route: 'run', runId: 2 })
  expect(await answerRoute(s.deps, id, { route: 'personal' })).toEqual({ kind: 'before', route: 'run', runId: 2 })
  expect(s.pending.mr.map((r) => r.runId)).toEqual([2, 2])
  const row = (await s.brokerOrderRepo.get(id))!
  expect(row).toMatchObject({ route: 'run', runId: 2 })
  expect(row.takenAt).not.toBeNull()
  expect(row.answeredAt).not.toBeNull()
})

test('an answer for a run that is no longer a candidate is stale and writes nothing', async () => {
  const s = setup([run(1, 'TQQQ'), run(2, 'TQQQ')])
  const id = await asked(s)
  s.runBrokerRepo.close(1)
  expect(await answerRoute(s.deps, id, { route: 'run', runId: 1 })).toEqual({ kind: 'stale' })
  expect(await answerRoute(s.deps, id, { route: 'run', runId: 99 })).toEqual({ kind: 'stale' })
  expect(s.pending.mr).toEqual([])
  expect((await s.brokerOrderRepo.get(id))).toMatchObject({ route: 'asked', takenAt: null })
})

test('Personal writes no row and keeps no run', async () => {
  const s = setup([run(1, 'TQQQ'), run(2, 'TQQQ')])
  const id = await asked(s)
  expect(await answerRoute(s.deps, id, { route: 'personal' })).toEqual({ kind: 'now', route: 'personal' })
  expect(s.pending.mr).toEqual([])
  expect(await s.brokerOrderRepo.get(id)).toMatchObject({ route: 'personal', runId: null })
  expect((await s.brokerOrderRepo.get(id))!.takenAt).not.toBeNull()
  expect(await answerRoute(s.deps, id, { route: 'personal' })).toEqual({ kind: 'before', route: 'personal', runId: null })
})

test('an answer for an order that was never asked is no-ask', async () => {
  const s = setup([run(1, 'TQQQ')])
  const id = await s.brokerOrderRepo.insert(newOrder({ route: 'wait' }))
  expect(await answerRoute(s.deps, id, { route: 'run', runId: 1 })).toEqual({ kind: 'no-ask' })
  expect(await answerRoute(s.deps, 999, { route: 'personal' })).toEqual({ kind: 'no-ask' })
})
