import { describe, test, expect } from 'bun:test'
import { splitEventRepoCases } from './split-events-repo-cases'
import { makeFakes } from './http-fakes'
import { fakeRepos } from './booking-fakes'
import { makeRepos } from './day-fakes'

describe('split events (fake repos)', () => {
  splitEventRepoCases(async () => makeFakes().repos)

  test('a failing open or put of a run writes nothing, once', async () => {
    const f = makeFakes()
    const runId = await f.repos.runRepo.create({ strategyKey: 'mean-reversion', ticker: 'TQQQ', name: 'Mr', poolCents: 1_000_000, costPpm: 0 })
    const write = { runId, effectiveOn: '2027-02-10', found: 'recorded', numerator: 2, denominator: 1, seen: null, was: 'active', hadFills: false, at: 1000 } as const
    f.splitEvents.failOpen(runId)
    await expect(f.repos.splitEventRepo.open(write)).rejects.toThrow('refused')
    expect(f.splitEvents.events).toEqual([])
    expect(f.runs[0]!.status).toBe('active')
    const row = await f.repos.splitEventRepo.open(write)
    f.splitEvents.failOpen(runId)
    await expect(f.repos.splitEventRepo.put({ ...row, effectiveOn: '2027-02-11' })).rejects.toThrow('refused')
    expect(f.splitEvents.events).toHaveLength(1)
  })

  test.each([
    ['http', () => makeFakes().repos], ['booking', () => fakeRepos().repos], ['day', () => makeRepos().repos],
  ] as const)('%s fakes: setStatus keeps an omitted reason, clears on null and replaces with a text', async (_name, make) => {
    const repos = make()
    await repos.orderRepo.insertMany([{ runId: 1, tradeDate: '2027-02-10', kind: 'sell_loc', bucketIdx: 0, limitPrice: 660_000n, shares: 30, status: 'open' }])
    const [order] = await repos.orderRepo.listForRun(1)
    const reason = async () => (await repos.orderRepo.get(order!.id))!.cancelReason
    await repos.orderRepo.setStatus(order!.id, 'cancelled', 'stale-price')
    await repos.orderRepo.setStatus(order!.id, 'open')
    expect(await reason()).toBe('stale-price')
    await repos.orderRepo.setStatus(order!.id, 'cancelled', 'split')
    expect(await reason()).toBe('split')
    await repos.orderRepo.setStatus(order!.id, 'open', null)
    expect(await reason()).toBeNull()
  })
})
