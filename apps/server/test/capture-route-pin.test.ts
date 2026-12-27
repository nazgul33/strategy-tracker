import { describe, test, expect } from 'bun:test'
import { activeRun } from './wire-capture-fakes'
import { fill, NO_ORDERS, routing, TQ, visionOf, WAIT1 } from './capture-route-ib-fixture'

const read = () => routing({ runs: [activeRun(1, 'TQQQ')], fetchImpl: visionOf([TQ()]) })

describe('routing pinned to a run', () => {
  test.each([
    ['vr', 'active'], ['vr', 'paused'], ['ib', 'active'], ['ib', 'paused'], ['ib', 'closed'],
  ] as const)('a pinned %s run, %s, takes in its own ticker and skips the others', async (kind, status) => {
    const r = routing({ fetchImpl: visionOf([TQ(), fill('NVDA'), TQ({ shares: 5 })]) })
    const id = kind === 'vr' ? await r.vrRun() : await r.ibRun()
    if (kind === 'vr') await r.repos.vrRunRepo.updateStatus(id, status)
    else await r.repos.ibRunRepo.updateStatus(id, status, null)
    await r.run(id)
    const outcome = { waiting: 2, dropped: 0, possibleDuplicates: 0 }
    expect(r.events).toEqual([
      { type: 'pin-skipped', runId: id, tickers: ['NVDA'] },
      kind === 'vr' ? { type: 'vr-outcome', runId: id, ticker: 'TQQQ', outcome } : { type: 'ib-outcome', runId: id, ticker: 'TQQQ', outcome: { ...outcome, labels: NO_ORDERS(2) } },
    ])
    expect((kind === 'vr' ? r.vr.pending : r.ib.pending).map((p) => [p.runId, p.shares])).toEqual([[id, 3], [id, 5]])
  })

  test('a pin goes to the pinned run only, whatever its strategy, with runs of all three on the ticker', async () => {
    for (const scope of ['mr', 'vr', 'ib'] as const) {
      const r = read()
      const ids = { mr: 1, vr: await r.vrRun(), ib: await r.ibRun() }
      await r.run(ids[scope])
      expect(r.events).toEqual([{
        mr: { type: 'outcome' as const, runId: ids.mr, ticker: 'TQQQ', outcome: expect.anything() },
        vr: { type: 'vr-outcome' as const, runId: ids.vr, ticker: 'TQQQ', outcome: { waiting: 1, dropped: 0, possibleDuplicates: 0 } },
        ib: { type: 'ib-outcome' as const, runId: ids.ib, ticker: 'TQQQ', outcome: WAIT1 },
      }[scope]])
      const rows = { mr: r.pending.map((p) => p.runId), vr: r.vr.pending.map((p) => p.runId), ib: r.ib.pending.map((p) => p.runId) }
      expect(rows).toEqual({ mr: [], vr: [], ib: [], [scope]: [ids[scope]] })
      expect(r.captures.map((c) => c.runId)).toEqual([ids[scope]])
    }
  })

  test('a pinned upload to a closed MR or VR run is refused: run-closed, no vision call, nothing stored', async () => {
    const mr = routing({ runs: [{ ...activeRun(1, 'TQQQ'), status: 'closed' }], fetchImpl: visionOf([TQ()]) })
    const vr = routing({ fetchImpl: visionOf([TQ()]) })
    const vrId = await vr.vrRun()
    await vr.repos.vrRunRepo.updateStatus(vrId, 'closed')
    for (const [r, id] of [[mr, 1], [vr, vrId]] as const) {
      await r.run(id)
      expect(r.events, `run ${id}`).toEqual([{ type: 'run-closed', runId: id, ticker: 'TQQQ' }])
      expect(r.visionCalls(), `run ${id}`).toBe(0)
      r.nothingTakenIn()
    }
  })

  test('a pinned VR run closed during the vision read is refused: run-closed, nothing stored', async () => {
    let close = async () => {}
    const vision = visionOf([TQ()])
    const r = routing({ fetchImpl: (async (...a: Parameters<typeof fetch>) => { await close(); return vision(...a) }) as unknown as typeof fetch })
    const vrId = await r.vrRun()
    close = () => r.repos.vrRunRepo.updateStatus(vrId, 'closed')
    await r.run(vrId)
    expect(r.events).toEqual([{ type: 'run-closed', runId: vrId, ticker: 'TQQQ' }])
    expect(r.visionCalls()).toBe(1)
    r.nothingTakenIn()
  })

  test('an unknown run id reads nothing', async () => {
    const r = read()
    await r.vrRun()
    await r.ibRun()
    await r.run(99)
    expect(r.events).toEqual([{ type: 'unknown-run', id: 99 }])
    expect(r.visionCalls()).toBe(0)
    r.nothingTakenIn()
  })
})
