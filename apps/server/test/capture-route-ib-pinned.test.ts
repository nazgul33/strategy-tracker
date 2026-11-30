import { describe, test, expect } from 'bun:test'
import { activeRun } from './wire-capture-fakes'
import { fill, NO_ORDERS, routing, TQ, visionOf, WAIT1 } from './capture-route-ib-fixture'

describe('routing pinned to an IB run', () => {
  for (const status of ['active', 'paused', 'closed'] as const) {
    test(`a pinned ${status} IB run takes in its own ticker and skips the others`, async () => {
      const r = routing({ fetchImpl: visionOf([TQ(), fill('NVDA'), TQ({ shares: 5 })]) })
      const ibId = await r.ibRun()
      await r.repos.ibRunRepo.updateStatus(ibId, status, null)
      await r.run(ibId)
      expect(r.events).toEqual([
        { type: 'pin-skipped', runId: ibId, tickers: ['NVDA'] },
        { type: 'ib-outcome', runId: ibId, ticker: 'TQQQ', outcome: { waiting: 2, dropped: 0, possibleDuplicates: 0, labels: NO_ORDERS(2) } },
      ])
      expect(r.ib.pending.map((p) => [p.runId, p.shares])).toEqual([[ibId, 3], [ibId, 5]])
    })
  }

  test('a pin goes to the IB run only, even when active MR and VR runs trade the ticker', async () => {
    const r = routing({ runs: [activeRun(1, 'TQQQ')], fetchImpl: visionOf([TQ()]) })
    await r.vrRun()
    const ibId = await r.ibRun()
    await r.run(ibId)
    expect(r.events).toEqual([{ type: 'ib-outcome', runId: ibId, ticker: 'TQQQ', outcome: WAIT1 }])
    expect(r.pending).toEqual([])
    expect(r.vr.pending).toEqual([])
    expect(r.captures.map((c) => c.runId)).toEqual([ibId])
  })

  test('a pinned MR or VR run is still found first, with an IB run on the ticker', async () => {
    const r = routing({ runs: [activeRun(1, 'TQQQ')], fetchImpl: visionOf([TQ()]) })
    const vrId = await r.vrRun()
    await r.ibRun()
    await r.run(1)
    await r.run(vrId)
    expect(r.events.map((e) => e.type)).toEqual(['outcome', 'vr-outcome'])
    expect(r.ib.pending).toEqual([])
  })

  test('pin-nomatch when the screenshot has no fill of the IB ticker', async () => {
    const r = routing({ fetchImpl: visionOf([fill('NVDA')]) })
    const ibId = await r.ibRun()
    await r.run(ibId)
    expect(r.events).toEqual([{ type: 'pin-nomatch', runId: ibId, ticker: 'TQQQ' }])
    r.nothingTakenIn()
  })

  test('an unknown run id reads nothing', async () => {
    const r = routing({ runs: [activeRun(1, 'TQQQ')], fetchImpl: visionOf([TQ()]) })
    await r.vrRun()
    await r.ibRun()
    await r.run(99)
    expect(r.events).toEqual([{ type: 'unknown-run', id: 99 }])
    expect(r.visionCalls()).toBe(0)
    r.nothingTakenIn()
  })
})
