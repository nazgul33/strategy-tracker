import { describe, test, expect } from 'bun:test'
import { activeRun } from './wire-capture-fakes'
import { fill, routing, TQ, visionOf, WAIT1 } from './capture-route-ib-fixture'

describe('routing scoped to ib', () => {
  test('a ticker with one active IB run is taken in for it', async () => {
    const r = routing({ fetchImpl: visionOf([TQ()]) })
    const ibId = await r.ibRun()
    await r.run('ib')
    expect(r.events).toEqual([{ type: 'ib-outcome', runId: ibId, ticker: 'TQQQ', outcome: WAIT1 }])
    expect(r.ib.pending.map((p) => p.runId)).toEqual([ibId])
    expect(r.captures.map((c) => c.runId)).toEqual([ibId])
  })

  test('an ib screenshot creates no mean-reversion and no VR row when those strategies have active runs on the ticker', async () => {
    const r = routing({ runs: [activeRun(1, 'TQQQ')], fetchImpl: visionOf([TQ()]) })
    await r.vrRun()
    const ibId = await r.ibRun()
    await r.run('ib')
    expect(r.events.map((e) => e.type)).toEqual(['ib-outcome'])
    expect(r.pending).toEqual([])
    expect(r.vr.pending).toEqual([])
    expect(r.ib.pending).toHaveLength(1)
    expect(r.captures.map((c) => c.runId)).toEqual([ibId])
    expect(r.choices).toEqual([])
  })

  test('scoped to mr or vr, an IB run on the ticker gets no row', async () => {
    const mr = routing({ runs: [activeRun(1, 'TQQQ')], fetchImpl: visionOf([TQ()]) })
    await mr.ibRun()
    await mr.run('mr')
    expect(mr.events.map((e) => e.type)).toEqual(['outcome'])
    expect(mr.ib.pending).toEqual([])
    expect(mr.captures.map((c) => c.runId)).toEqual([1])

    const vr = routing({ fetchImpl: visionOf([TQ()]) })
    await vr.ibRun()
    const vrId = await vr.vrRun()
    await vr.run('vr')
    expect(vr.events).toEqual([{ type: 'vr-outcome', runId: vrId, ticker: 'TQQQ', outcome: { waiting: 1, dropped: 0, possibleDuplicates: 0 } }])
    expect(vr.ib.pending).toEqual([])
    expect(vr.captures.map((c) => c.runId)).toEqual([vrId])
  })

  test('no active IB run: no-run with strategy ib, whichever other strategies trade the ticker', async () => {
    const plain = routing({ fetchImpl: visionOf([TQ()]) })
    await plain.run('ib')
    expect(plain.events).toEqual([{ type: 'no-run', ticker: 'TQQQ', strategy: 'ib' }])
    plain.nothingTakenIn()

    const others = routing({ runs: [activeRun(1, 'TQQQ')], fetchImpl: visionOf([TQ()]) })
    await others.vrRun()
    await others.ibRun('SOXL')
    await others.run('ib')
    expect(others.events).toEqual([{ type: 'no-run', ticker: 'TQQQ', strategy: 'ib' }])
    others.nothingTakenIn()
  })

  test('two active IB runs on the ticker: ambiguous with strategy ib', async () => {
    const r = routing({ runs: [activeRun(1, 'TQQQ')], fetchImpl: visionOf([TQ()]) })
    await r.ibRun()
    await r.ibRun()
    await r.run('ib')
    expect(r.events).toEqual([{ type: 'ambiguous', ticker: 'TQQQ', strategy: 'ib' }])
    r.nothingTakenIn()
  })

  test('a paused or closed IB run is no candidate for a scoped screenshot', async () => {
    for (const status of ['paused', 'closed'] as const) {
      const alone = routing({ fetchImpl: visionOf([TQ()]) })
      const id = await alone.ibRun()
      await alone.repos.ibRunRepo.updateStatus(id, status, null)
      await alone.run('ib')
      expect(alone.events).toEqual([{ type: 'no-run', ticker: 'TQQQ', strategy: 'ib' }])
      alone.nothingTakenIn()

      const withActive = routing({ fetchImpl: visionOf([TQ()]) })
      const other = await withActive.ibRun()
      await withActive.repos.ibRunRepo.updateStatus(other, status, null)
      const activeId = await withActive.ibRun()
      await withActive.run('ib')
      expect(withActive.events).toEqual([{ type: 'ib-outcome', runId: activeId, ticker: 'TQQQ', outcome: WAIT1 }])
    }
  })

  test('three tickers in one screenshot: a group without an IB run does not stop the next, in fill order', async () => {
    const r = routing({ runs: [activeRun(1, 'NVDA')], fetchImpl: visionOf([TQ(), fill('NVDA'), fill('SOXL')]) })
    const soxl = await r.ibRun('SOXL')
    const tqqq = await r.ibRun('TQQQ')
    await r.run('ib')
    expect(r.events.map((e) => [e.type, 'ticker' in e ? e.ticker : null])).toEqual([['ib-outcome', 'TQQQ'], ['no-run', 'NVDA'], ['ib-outcome', 'SOXL']])
    expect(r.pending).toEqual([])
    expect(r.ib.pending.map((p) => p.runId).sort((a, b) => a - b)).toEqual([soxl, tqqq].sort((a, b) => a - b))
  })

  test('the same screenshot twice: the second is a duplicate and adds nothing', async () => {
    const r = routing({ fetchImpl: visionOf([TQ()]) })
    const ibId = await r.ibRun()
    await r.run('ib')
    await r.run('ib')
    expect(r.events).toEqual([
      { type: 'ib-outcome', runId: ibId, ticker: 'TQQQ', outcome: WAIT1 },
      { type: 'ib-outcome', runId: ibId, ticker: 'TQQQ', outcome: 'duplicate' },
    ])
    expect(r.ib.pending).toHaveLength(1)
  })
})
