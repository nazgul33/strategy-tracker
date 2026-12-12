import { describe, test, expect } from 'bun:test'
import type { RawFill } from '@st/ingest'
import { DEFAULT_VR_SETTINGS } from '@st/strategies/value-rebalancing'
import { makeCaptureRouting, type CaptureEvent, type CaptureStrategy } from '../src/wire/capture-route'
import { activeRun, makeCaptureFakes, PNG_B64, type FakeOpts } from './wire-capture-fakes'

const visionOf = (fills: readonly object[]) =>
  (async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify({ fills }) } }] }) })) as unknown as typeof fetch

function routing(opts: FakeOpts & { fetchImpl: typeof fetch }) {
  const fakes = makeCaptureFakes(opts)
  let visionCalls = 0
  const fetchImpl = (async (...args: Parameters<typeof fetch>) => {
    visionCalls++
    return opts.fetchImpl(...args)
  }) as unknown as typeof fetch
  const route = makeCaptureRouting({
    repos: fakes.repos,
    vision: { baseUrl: 'https://vision.example/v1', baseUrlSource: 'env', model: 'vision-model', modelSource: 'settings' },
    getVisionApiKey: async () => ({ key: 'k', source: 'settings' }),
    today: () => '2026-11-10',
    fetchImpl,
  })
  const events: CaptureEvent[] = []
  // a run id pins the screenshot; a strategy name scopes it
  const run = (target: number | CaptureStrategy) =>
    route(
      typeof target === 'number'
        ? { image: { base64: PNG_B64, mime: 'image/png' }, pinnedRunId: target }
        : { image: { base64: PNG_B64, mime: 'image/png' }, pinnedRunId: null, strategy: target },
      async (e) => { events.push(e) },
    )
  const vrRun = (ticker = 'TQQQ') =>
    fakes.repos.vrRunRepo.create({ ...DEFAULT_VR_SETTINGS, ticker, name: `V${ticker}${fakes.vr.runs.length}`, costPpm: 0, initialVCents: 500_000, openingCashCents: 1_000_000, openedOn: '2026-11-01' })
  const nothingTakenIn = () => {
    expect(fakes.captures).toEqual([])
    expect(fakes.pending).toEqual([])
    expect(fakes.vr.pending).toEqual([])
    expect(fakes.choices).toEqual([])
  }
  return { ...fakes, events, run, vrRun, nothingTakenIn, visionCalls: () => visionCalls }
}

const fill = (ticker: string, extra: Partial<RawFill> = {}): RawFill => ({ side: 'buy', ticker, shares: 3, price: '45.15', date: '2026-11-10', ...extra })
const TQ = (extra: Partial<RawFill> = {}) => fill('TQQQ', extra)
const WAIT1 = { waiting: 1, dropped: 0, possibleDuplicates: 0 }

describe('routing across MR and VR: scoped to VR', () => {
  test('no candidate: a VR run on another ticker is no help', async () => {
    const r = routing({ fetchImpl: visionOf([TQ()]) })
    await r.vrRun('SOXL')
    await r.run('vr')
    expect(r.events).toEqual([{ type: 'no-run', ticker: 'TQQQ', strategy: 'vr' }])
    r.nothingTakenIn()
  })

  test('a ticker only VR trades goes to the VR run', async () => {
    const r = routing({ fetchImpl: visionOf([TQ()]) })
    const vrId = await r.vrRun()
    await r.run('vr')
    expect(r.events).toEqual([{ type: 'vr-outcome', runId: vrId, ticker: 'TQQQ', outcome: WAIT1 }])
    expect(vrId).toBe(100001)
    expect(r.vr.pending).toHaveLength(1)
    expect(r.pending).toEqual([])
    expect(r.captures.map((c) => c.runId)).toEqual([100001])
  })

  test('two VR runs on the ticker are ambiguous', async () => {
    const r = routing({ fetchImpl: visionOf([TQ()]) })
    await r.vrRun()
    await r.vrRun()
    await r.run('vr')
    expect(r.events).toEqual([{ type: 'ambiguous', ticker: 'TQQQ', strategy: 'vr' }])
    r.nothingTakenIn()
  })

  test('a paused VR run is not a candidate: one active and one paused VR run is a VR outcome for the active one', async () => {
    const r = routing({ fetchImpl: visionOf([TQ()]) })
    const pausedId = await r.vrRun()
    await r.repos.vrRunRepo.updateStatus(pausedId, 'paused')
    const activeId = await r.vrRun()
    await r.run('vr')
    expect(r.events).toEqual([{ type: 'vr-outcome', runId: activeId, ticker: 'TQQQ', outcome: WAIT1 }])
    expect(r.vr.pending.map((p) => p.runId)).toEqual([activeId])
  })

  test('a closed VR run alone is no run', async () => {
    const r = routing({ fetchImpl: visionOf([TQ()]) })
    const vrId = await r.vrRun()
    await r.repos.vrRunRepo.updateStatus(vrId, 'closed')
    await r.run('vr')
    expect(r.events).toEqual([{ type: 'no-run', ticker: 'TQQQ', strategy: 'vr' }])
  })

  test('the same screenshot twice to a VR-only ticker: the second is a duplicate', async () => {
    const r = routing({ fetchImpl: visionOf([TQ()]) })
    const vrId = await r.vrRun()
    await r.run('vr')
    await r.run('vr')
    expect(r.events).toEqual([
      { type: 'vr-outcome', runId: vrId, ticker: 'TQQQ', outcome: WAIT1 },
      { type: 'vr-outcome', runId: vrId, ticker: 'TQQQ', outcome: 'duplicate' },
    ])
    expect(r.vr.pending).toHaveLength(1)
  })

  test('three tickers in one screenshot: a group without a VR run does not stop the next, in fill order', async () => {
    const r = routing({ runs: [activeRun(1, 'NVDA')], fetchImpl: visionOf([TQ(), fill('NVDA'), fill('SOXL')]) })
    await r.vrRun('SOXL')
    await r.vrRun('TQQQ')
    await r.run('vr')
    expect(r.events.map((e) => [e.type, 'ticker' in e ? e.ticker : null])).toEqual([['vr-outcome', 'TQQQ'], ['no-run', 'NVDA'], ['vr-outcome', 'SOXL']])
    expect(r.pending).toEqual([])
    expect(r.vr.pending.map((p) => p.runId).sort()).toEqual([100001, 100002])
  })
})

describe('routing across MR and VR: pinned', () => {
  test('a pinned upload to a closed VR run is refused: run-closed, no vision call, nothing stored', async () => {
    const r = routing({ fetchImpl: visionOf([TQ()]) })
    const vrId = await r.vrRun()
    await r.repos.vrRunRepo.updateStatus(vrId, 'closed')
    await r.run(vrId)
    expect(r.events).toEqual([{ type: 'run-closed', runId: vrId, ticker: 'TQQQ' }])
    expect(r.visionCalls()).toBe(0)
    r.nothingTakenIn()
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

  for (const status of ['active', 'paused'] as const) {
    test(`a pinned ${status} VR run takes in its own ticker`, async () => {
      const r = routing({ fetchImpl: visionOf([TQ(), TQ({ shares: 5 })]) })
      const vrId = await r.vrRun()
      await r.repos.vrRunRepo.updateStatus(vrId, status)
      await r.run(vrId)
      expect(r.events).toEqual([{ type: 'vr-outcome', runId: vrId, ticker: 'TQQQ', outcome: { waiting: 2, dropped: 0, possibleDuplicates: 0 } }])
    })
  }

  test('a pin goes to the VR run only, even when an active MR run trades the ticker', async () => {
    const r = routing({ runs: [activeRun(1, 'TQQQ')], fetchImpl: visionOf([TQ()]) })
    const vrId = await r.vrRun()
    await r.run(vrId)
    expect(r.events.map((e) => e.type)).toEqual(['vr-outcome'])
    expect(r.pending).toEqual([])
    expect(r.vr.pending).toHaveLength(1)
    expect(r.captures.map((c) => c.runId)).toEqual([vrId])
  })

  test('pin-nomatch when the screenshot has no fill of the VR ticker', async () => {
    const r = routing({ fetchImpl: visionOf([fill('NVDA')]) })
    const vrId = await r.vrRun()
    await r.run(vrId)
    expect(r.events).toEqual([{ type: 'pin-nomatch', runId: vrId, ticker: 'TQQQ' }])
    r.nothingTakenIn()
  })

  test('pin-skipped names the other tickers before the outcome', async () => {
    const r = routing({ fetchImpl: visionOf([TQ(), fill('NVDA'), fill('AAPL')]) })
    const vrId = await r.vrRun()
    await r.run(vrId)
    expect(r.events.map((e) => e.type)).toEqual(['pin-skipped', 'vr-outcome'])
    expect(r.events[0]).toEqual({ type: 'pin-skipped', runId: vrId, tickers: ['NVDA', 'AAPL'] })
    expect(r.vr.pending).toHaveLength(1)
  })

  test('an unknown pin with VR runs present: unknown-run and no vision call', async () => {
    const r = routing({ runs: [activeRun(1, 'TQQQ')], fetchImpl: visionOf([TQ()]) })
    await r.vrRun()
    await r.run(99)
    expect(r.events).toEqual([{ type: 'unknown-run', id: 99 }])
    expect(r.visionCalls()).toBe(0)
    r.nothingTakenIn()
  })
})
