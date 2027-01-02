// `cancel` of GET /api/runs/:id/split: the orders a run page tells him to cancel at the broker.
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { createApp } from '../src/http/app'
import { openSplitEvents } from '../src/wire/split-events'
import { loginAs, makeDeps } from './http-fakes'
import { tellWorld, type TellWorld } from './split-tell-fixture'

let quiet: { mockRestore(): void }[] = []
beforeEach(() => { quiet = [spyOn(console, 'error').mockImplementation(() => {}), spyOn(console, 'log').mockImplementation(() => {})] })
afterEach(() => { for (const s of quiet) s.mockRestore() })

const limit = (side: 'buy' | 'sell', shares: number, price: string) => ({ side, type: 'limit', shares, price, then: null })
const loc = (side: 'buy' | 'sell', shares: number, price: string) => ({ side, type: 'loc', shares, price, then: null })
const MR = [loc('buy', 14, '612000'), loc('sell', 30, '660000')]
const VR = [limit('buy', 5, '660000'), limit('sell', 15, '700000')]

async function cancelOf(x: TellWorld, runId: number) {
  const app = createApp({ ...makeDeps(x.w.f), today: x.deps.today, now: x.deps.now })
  const auth = await loginAs(app)
  const res = await app.request(`/api/runs/${runId}/split`, { headers: auth })
  expect(res.status).toBe(200)
  return (await res.json() as { cancel: unknown }).cancel
}

async function stopped(kind: 'mr' | 'vr') {
  const x = tellWorld()
  const run = await x.run(kind)
  await x.orders(kind, run.id)
  x.w.recorded()
  await openSplitEvents(x.deps)
  return { x, run }
}

describe('GET /api/runs/:id/split: cancel', () => {
  test.each([['mr', MR], ['vr', VR]] as const)('a paused %s run: the orders out', async (kind, orders) => {
    const { x, run } = await stopped(kind)
    expect(await cancelOf(x, run.id)).toEqual({ orders, unreadable: false })
  })

  test('a run that holds no shares and was answered by itself: still listed, for the pause cause', async () => {
    const x = tellWorld()
    const run = await x.run('mr', 0)
    await x.orders('mr', run.id)
    x.w.recorded()
    await openSplitEvents(x.deps)
    expect(await cancelOf(x, run.id)).toEqual({ orders: MR, unreadable: false })
  })

  test('an active run: null', async () => {
    const x = tellWorld()
    const run = await x.run('mr')
    await x.orders('mr', run.id)
    expect(await cancelOf(x, run.id)).toBeNull()
  })

  test('a run he paused himself, with no open split: null', async () => {
    const x = tellWorld()
    const run = await x.run('vr')
    await x.orders('vr', run.id)
    await x.w.repos.vrRunRepo.updateStatus(run.id, 'paused')
    expect(await cancelOf(x, run.id)).toBeNull()
  })

  test('nothing out: null', async () => {
    const x = tellWorld()
    const run = await x.run('mr')
    x.w.recorded()
    await openSplitEvents(x.deps)
    expect(await cancelOf(x, run.id)).toBeNull()
  })
})
