// An account row dated after today (an order placed from 20:00 New York on) is greyed until 00:00 New York on its day, in all three views.
import { describe, expect, test } from 'bun:test'
import { vrViewGroups } from '../src/domain/vr/pending-view'
import { ibViewGroups } from '../src/domain/ib/pending-view'
import type { NyNow } from '../src/domain/ib/order-day'
import { mrRunGroups } from '../src/domain/mr/pending-view'
import { etTime, todayEt } from '../src/domain/ny-time'
import { createApp } from '../src/http/app'
import { createRun, loginAs, makeDeps, makeFakes } from './http-fakes'
import { confirmSetup, WED } from './ib-pending-confirm-fixture'
import { setup as vrSetup } from './vr-pending-fixture'

const DAY = '2026-12-09'
const EVE = new Date('2026-12-09T04:59:59Z') // 2026-12-08 23:59:59 New York
const MIDNIGHT = new Date('2026-12-09T05:00:00Z') // 2026-12-09 00:00:00 New York
const nowAt = (at: Date): NyNow => ({ today: todayEt(at), time: etTime(at), at: at.getTime() / 1000 })

const waits = { source: 'broker', filledOn: DAY, disabled: 'after-today' }
const open = { source: 'broker', filledOn: DAY, disabled: null }

describe('a broker row dated after today is confirmable from 00:00 New York on its day, not at 23:59:59 before', () => {
  test('mean reversion', async () => {
    const f = makeFakes()
    const app = createApp(makeDeps(f))
    const runId = await createRun(app, await loginAs(app), { name: 'r1', ticker: 'AAPL', costPpm: 0, poolCents: 100000 })
    await f.repos.pendingRepo.insert({ runId, captureId: null, brokerFillId: 1, bucketIdx: null, side: 'buy', ticker: 'AAPL', shares: 10, price: 965000n, fee: null, filledOn: DAY, status: 'pending' })
    const left = async (at: Date) => (await mrRunGroups((await f.repos.runRepo.get(runId))!, { repos: f.repos, today: todayEt(at), defaultCostPpm: 700 } as Parameters<typeof mrRunGroups>[1]))[0]!.lines[0]!.left
    expect(await left(EVE)).toMatchObject(waits)
    expect(await left(MIDNIGHT)).toMatchObject(open)
  })

  test('Value Rebalancing', async () => {
    const t = await vrSetup()
    await t.s.f.repos.vrPendingRepo.insertMany([{ runId: t.id, captureId: null, brokerFillId: 1, side: 'buy', shares: 10, price: 451_500n, fee: null, filledOn: DAY, dateRead: true, dupPrice: null, orderPrice: null }])
    const left = async (at: Date) => (await vrViewGroups(t.run, { ...t.deps, today: todayEt(at) }))[0]!.lines[0]!.left
    expect(await left(EVE)).toMatchObject(waits)
    expect(await left(MIDNIGHT)).toMatchObject(open)
  })

  test('Infinite Buying', async () => {
    const t = await confirmSetup()
    await t.f.repos.ibPendingRepo.insertMany([{ runId: t.runId, captureId: null, brokerFillId: 1, side: 'buy', shares: 10, price: 310_200n, fee: null, filledOn: DAY, dateRead: true, dupPrice: null, orderPrice: null }])
    const left = async (at: Date) => (await ibViewGroups(t.run, { ...t.deps, now: nowAt(at) }, await t.partsAt(WED), [DAY]))[0]!.lines[0]!.left
    expect(await left(EVE)).toMatchObject(waits)
    expect(await left(MIDNIGHT)).toMatchObject(open)
  })
})
