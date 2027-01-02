import { describe, test, expect } from 'bun:test'
import type { RawFill } from '@st/ingest'
import { makeCaptureRouting } from '../src/wire/capture-route'
import type { RunRow } from '../src/domain/repo-types'
import { activeRun, PNG_B64, staticVision } from './wire-capture-fakes'
import { fill, routing, TQ, visionOf, WAIT1 } from './capture-route-ib-fixture'

const SCOPES = ['mr', 'vr', 'ib'] as const
type Scope = (typeof SCOPES)[number]
type Status = 'active' | 'paused' | 'closed'

// The routing core with runs of any strategy added by name.
function world(fetchImpl: typeof fetch = visionOf([TQ()])) {
  const runs: RunRow[] = []
  const r = routing({ runs, fetchImpl })
  const add: Record<Scope, (ticker?: string, status?: Status) => Promise<number>> = {
    mr: async (ticker = 'TQQQ', status = 'active') => {
      const id = runs.length + 1
      runs.push({ ...activeRun(id, ticker), status })
      return id
    },
    vr: async (ticker, status = 'active') => {
      const id = await r.vrRun(ticker)
      if (status !== 'active') await r.repos.vrRunRepo.updateStatus(id, status)
      return id
    },
    ib: async (ticker, status = 'active') => {
      const id = await r.ibRun(ticker)
      if (status !== 'active') await r.repos.ibRunRepo.updateStatus(id, status)
      return id
    },
  }
  const rowRuns = () => ({ mr: r.pending.map((p) => p.runId), vr: r.vr.pending.map((p) => p.runId), ib: r.ib.pending.map((p) => p.runId) })
  return { ...r, add, rowRuns }
}

const outcomeOf = (scope: Scope, runId: number) => ({
  mr: { type: 'outcome' as const, runId, ticker: 'TQQQ', outcome: expect.anything() },
  vr: { type: 'vr-outcome' as const, runId, ticker: 'TQQQ', outcome: { waiting: 1, dropped: 0, possibleDuplicates: 0 } },
  ib: { type: 'ib-outcome' as const, runId, ticker: 'TQQQ', outcome: WAIT1 },
})[scope]

describe('routing scoped to one strategy', () => {
  test.each(SCOPES)('%s: with a run of every strategy on the ticker, only its own run gets the fill', async (scope) => {
    const r = world()
    const ids = { mr: await r.add.mr(), vr: await r.add.vr(), ib: await r.add.ib() }
    await r.run(scope)
    expect(r.events).toEqual([outcomeOf(scope, ids[scope])])
    expect(r.rowRuns()).toEqual({ mr: [], vr: [], ib: [], [scope]: [ids[scope]] })
    expect(r.captures.map((c) => c.runId)).toEqual([ids[scope]])
    expect(r.choices).toEqual([])
  })

  test.each(SCOPES)('%s: no run of its own on the ticker -> no-run naming the strategy, nothing taken in', async (scope) => {
    const r = world()
    for (const s of SCOPES) await r.add[s](s === scope ? 'SOXL' : 'TQQQ')
    await r.run(scope)
    expect(r.events).toEqual([{ type: 'no-run', ticker: 'TQQQ', strategy: scope }])
    r.nothingTakenIn()
  })

  test.each(SCOPES)('%s: two runs of its own on the ticker -> ambiguous naming the strategy', async (scope) => {
    const r = world()
    await r.add[scope]()
    await r.add[scope]()
    await r.add[scope === 'mr' ? 'vr' : 'mr']()
    await r.run(scope)
    expect(r.events).toEqual([{ type: 'ambiguous', ticker: 'TQQQ', strategy: scope }])
    r.nothingTakenIn()
  })

  test.each(SCOPES)('%s: a run he paused himself, or a closed one, is no candidate, alone or beside an active one', async (scope) => {
    for (const status of ['paused', 'closed'] as const) {
      const alone = world()
      await alone.add[scope]('TQQQ', status)
      await alone.run(scope)
      expect(alone.events, status).toEqual([{ type: 'no-run', ticker: 'TQQQ', strategy: scope }])
      alone.nothingTakenIn()

      const both = world()
      await both.add[scope]('TQQQ', status)
      const activeId = await both.add[scope]()
      await both.run(scope)
      expect(both.events, status).toEqual([outcomeOf(scope, activeId)])
      expect(both.rowRuns()[scope], status).toEqual([activeId])
    }
  })

  test('three tickers in one screenshot: a group without a run does not stop the next, in fill order', async () => {
    const r = world(visionOf([TQ(), fill('NVDA'), fill('SOXL')]))
    await r.add.mr('NVDA')
    const soxl = await r.add.ib('SOXL')
    const tqqq = await r.add.ib('TQQQ')
    await r.run('ib')
    expect(r.events.map((e) => [e.type, 'ticker' in e ? e.ticker : null])).toEqual([['ib-outcome', 'TQQQ'], ['no-run', 'NVDA'], ['ib-outcome', 'SOXL']])
    expect(r.pending).toEqual([])
    expect(r.ib.pending.map((p) => p.runId).sort((a, b) => a - b)).toEqual([soxl, tqqq].sort((a, b) => a - b))
  })

  test.each(['mr', 'vr'] as const)('%s: receivedOn dates a fill the screenshot gives no date for', async (scope) => {
    const dateless: RawFill = { side: 'buy', ticker: 'TQQQ', shares: 3, price: '45.15' }
    const r = world()
    await r.add[scope]()
    const route = makeCaptureRouting({ maskScreenshots: false, repos: r.repos, getVision: staticVision(), today: () => '2026-11-10', fetchImpl: visionOf([dateless]) })
    await route({ image: { base64: PNG_B64, mime: 'image/png' }, pinnedRunId: null, strategy: scope, receivedOn: '2026-11-07' }, async () => {})
    expect((scope === 'mr' ? r.pending : r.vr.pending).map((p) => p.filledOn)).toEqual(['2026-11-07'])
  })
})
