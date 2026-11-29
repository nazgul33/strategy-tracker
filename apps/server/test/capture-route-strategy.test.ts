import { describe, test, expect } from 'bun:test'
import type { RawFill } from '@st/ingest'
import { defaultIbSettings } from '@st/strategies/infinite-buying'
import { DEFAULT_VR_SETTINGS } from '@st/strategies/value-rebalancing'
import { makeCaptureRouting, type CaptureEvent, type RouteCaptureRequest } from '../src/wire/capture-route'
import { activeRun, makeCaptureFakes, PNG_B64, type FakeOpts } from './wire-capture-fakes'

const visionOf = (fills: readonly object[]) =>
  (async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify({ fills }) } }] }) })) as unknown as typeof fetch

function routing(opts: FakeOpts & { fetchImpl: typeof fetch }) {
  const fakes = makeCaptureFakes(opts)
  const route = makeCaptureRouting({
    repos: fakes.repos,
    vision: { baseUrl: 'https://vision.example/v1', baseUrlSource: 'env', model: 'vision-model', modelSource: 'settings' },
    getVisionApiKey: async () => ({ key: 'k', source: 'settings' }),
    today: () => '2026-11-10',
    fetchImpl: opts.fetchImpl,
  })
  const events: CaptureEvent[] = []
  const run = (pinnedRunId: number | null, extra: Partial<RouteCaptureRequest> = {}) =>
    route({ image: { base64: PNG_B64, mime: 'image/png' }, pinnedRunId, ...extra }, async (e) => { events.push(e) })
  const vrRun = (ticker = 'TQQQ') =>
    fakes.repos.vrRunRepo.create({ ...DEFAULT_VR_SETTINGS, ticker, name: `V${ticker}${fakes.vr.runs.length}`, costPpm: 0, initialVCents: 500_000, openingCashCents: 1_000_000, openedOn: '2026-11-01' })
  const ibRun = (ticker = 'TQQQ') =>
    fakes.repos.ibRunRepo.create({ ...defaultIbSettings(ticker, 200_000), ticker, name: `I${ticker}${fakes.ib.runs.length}`, costPpm: 0, startDate: '2026-11-01' })
  const nothingTakenIn = () => {
    expect(fakes.captures).toEqual([])
    expect(fakes.pending).toEqual([])
    expect(fakes.vr.pending).toEqual([])
    expect(fakes.choices).toEqual([])
  }
  return { ...fakes, events, run, vrRun, ibRun, nothingTakenIn }
}

const fill = (ticker: string, extra: Partial<RawFill> = {}): RawFill => ({ side: 'buy', ticker, shares: 3, price: '45.15', date: '2026-11-10', ...extra })
const TQ = (extra: Partial<RawFill> = {}) => fill('TQQQ', extra)
const WAIT1 = { waiting: 1, dropped: 0, possibleDuplicates: 0 }

describe('routing scoped to one strategy: un-pinned', () => {
  test('mr: a ticker with one MR run and one VR run goes to the MR run only', async () => {
    const r = routing({ runs: [activeRun(1, 'TQQQ')], fetchImpl: visionOf([TQ()]) })
    await r.vrRun()
    await r.run(null, { strategy: 'mr' })
    expect(r.events).toEqual([{ type: 'outcome', runId: 1, ticker: 'TQQQ', outcome: expect.anything() }])
    expect(r.vr.pending).toEqual([])
    expect(r.pending).toHaveLength(1)
    expect(r.choices).toEqual([])
  })

  test('vr: the same ticker goes to the VR run only', async () => {
    const r = routing({ runs: [activeRun(1, 'TQQQ')], fetchImpl: visionOf([TQ()]) })
    const vrId = await r.vrRun()
    await r.run(null, { strategy: 'vr' })
    expect(r.events).toEqual([{ type: 'vr-outcome', runId: vrId, ticker: 'TQQQ', outcome: WAIT1 }])
    expect(r.pending).toEqual([])
    expect(r.vr.pending).toHaveLength(1)
  })

  test('mr: only a VR run trades the ticker -> no-run naming the strategy, nothing taken in', async () => {
    const r = routing({ fetchImpl: visionOf([TQ()]) })
    await r.vrRun()
    await r.run(null, { strategy: 'mr' })
    expect(r.events).toEqual([{ type: 'no-run', ticker: 'TQQQ', strategy: 'mr' }])
    r.nothingTakenIn()
  })

  test('vr: only an MR run trades the ticker -> no-run naming the strategy, nothing taken in', async () => {
    const r = routing({ runs: [activeRun(1, 'TQQQ')], fetchImpl: visionOf([TQ()]) })
    await r.run(null, { strategy: 'vr' })
    expect(r.events).toEqual([{ type: 'no-run', ticker: 'TQQQ', strategy: 'vr' }])
    r.nothingTakenIn()
  })

  test('vr: two VR runs (and one MR run) -> ambiguous naming the strategy', async () => {
    const r = routing({ runs: [activeRun(1, 'TQQQ')], fetchImpl: visionOf([TQ()]) })
    await r.vrRun()
    await r.vrRun()
    await r.run(null, { strategy: 'vr' })
    expect(r.events).toEqual([{ type: 'ambiguous', ticker: 'TQQQ', strategy: 'vr' }])
    r.nothingTakenIn()
  })

  test('mr: two MR runs -> ambiguous mr; a paused run of the strategy is not a candidate', async () => {
    const two = routing({ runs: [activeRun(1, 'TQQQ'), activeRun(2, 'TQQQ')], fetchImpl: visionOf([TQ()]) })
    await two.run(null, { strategy: 'mr' })
    expect(two.events).toEqual([{ type: 'ambiguous', ticker: 'TQQQ', strategy: 'mr' }])
    two.nothingTakenIn()

    const paused = routing({ runs: [activeRun(1, 'TQQQ'), { ...activeRun(2, 'TQQQ'), status: 'paused' }], fetchImpl: visionOf([TQ()]) })
    await paused.run(null, { strategy: 'mr' })
    expect(paused.events).toEqual([{ type: 'outcome', runId: 1, ticker: 'TQQQ', outcome: expect.anything() }])
  })

  test('a scoped request never emits choose', async () => {
    for (const strategy of ['mr', 'vr'] as const) {
      const r = routing({ runs: [activeRun(1, 'TQQQ')], fetchImpl: visionOf([TQ()]) })
      await r.vrRun()
      await r.run(null, { strategy })
      expect(r.events.map((e) => e.type)).not.toContain('choose')
      expect(r.choices).toEqual([])
    }
  })

  test('an IB run on the ticker is no candidate for either strategy', async () => {
    for (const strategy of ['mr', 'vr'] as const) {
      const r = routing({ fetchImpl: visionOf([TQ()]) })
      await r.ibRun()
      await r.run(null, { strategy })
      expect(r.events).toEqual([{ type: 'no-run', ticker: 'TQQQ', strategy }])
      r.nothingTakenIn()
    }
  })

  test('receivedOn dates a fill the screenshot gives no date for', async () => {
    const dateless: RawFill = { side: 'buy', ticker: 'TQQQ', shares: 3, price: '45.15' }
    const r = routing({ runs: [activeRun(1, 'TQQQ')], fetchImpl: visionOf([dateless]) })
    await r.run(null, { strategy: 'mr', receivedOn: '2026-11-07' })
    expect(r.pending[0]!.filledOn).toBe('2026-11-07')
  })

  test('receivedOn dates a dateless VR fill too', async () => {
    const dateless: RawFill = { side: 'buy', ticker: 'TQQQ', shares: 3, price: '45.15' }
    const r = routing({ fetchImpl: visionOf([dateless]) })
    await r.vrRun()
    await r.run(null, { strategy: 'vr', receivedOn: '2026-11-07' })
    expect(r.vr.pending[0]!.filledOn).toBe('2026-11-07')
  })
})

describe('routing scoped to one strategy: pinned', () => {
  test('a pinned request ignores strategy', async () => {
    const r = routing({ runs: [activeRun(1, 'TQQQ')], fetchImpl: visionOf([TQ()]) })
    await r.vrRun()
    await r.run(1, { strategy: 'vr' })
    expect(r.events).toEqual([{ type: 'outcome', runId: 1, ticker: 'TQQQ', outcome: expect.anything() }])
    expect(r.vr.pending).toEqual([])
  })
})

describe('routing without a strategy is unchanged', () => {
  test('one MR run and one VR run still ask', async () => {
    const r = routing({ runs: [activeRun(1, 'TQQQ')], fetchImpl: visionOf([TQ()]) })
    await r.vrRun()
    await r.run(null)
    expect(r.events.map((e) => e.type)).toEqual(['choose'])
    r.nothingTakenIn()
  })
})
