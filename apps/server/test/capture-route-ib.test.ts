import { describe, test, expect } from 'bun:test'
import { defaultIbSettings } from '@st/strategies/infinite-buying'
import { makeCaptureRouting, type CaptureEvent, type CaptureStrategy } from '../src/wire/capture-route'
import { activeRun, makeCaptureFakes, PNG_B64, visionFetch, type FakeOpts } from './wire-capture-fakes'

const tqqqVision = (async () => ({
  ok: true, status: 200,
  json: async () => ({ choices: [{ message: { content: JSON.stringify({ fills: [{ side: 'buy', ticker: 'TQQQ', shares: 3, price: '45.15', date: '2026-11-10' }] }) } }] }),
})) as unknown as typeof fetch

function routing(opts: FakeOpts & { fetchImpl?: typeof fetch }) {
  const fakes = makeCaptureFakes(opts)
  const route = makeCaptureRouting({
    repos: fakes.repos,
    vision: { baseUrl: 'https://vision.example/v1', baseUrlSource: 'env', model: 'vision-model', modelSource: 'settings' },
    getVisionApiKey: async () => ({ key: 'k', source: 'settings' }),
    today: () => '2026-11-10',
    fetchImpl: opts.fetchImpl ?? visionFetch,
  })
  const events: CaptureEvent[] = []
  const run = (strategy: CaptureStrategy) =>
    route({ image: { base64: PNG_B64, mime: 'image/png' }, pinnedRunId: null, strategy }, async (e) => { events.push(e) })
  const ibRun = (ticker = 'TQQQ') =>
    fakes.repos.ibRunRepo.create({ ...defaultIbSettings(ticker, 2_000_000), ticker, name: `I${ticker}${fakes.ib.runs.length}`, costPpm: 0, startDate: '2026-11-01' })
  return { ...fakes, events, run, ibRun }
}

describe('screenshot routing does not see Infinite Buying runs', () => {
  test('an active IB run alone gives the outcome of no run at all', async () => {
    for (const strategy of ['mr', 'vr'] as const) {
      const plain = routing({ fetchImpl: tqqqVision })
      await plain.run(strategy)
      expect(plain.events).toEqual([{ type: 'no-run', ticker: 'TQQQ', strategy }])

      const withIb = routing({ fetchImpl: tqqqVision })
      await withIb.ibRun()
      await withIb.run(strategy)
      expect(withIb.events).toEqual(plain.events)
      expect(withIb.captures).toEqual([])
      expect(withIb.pending).toEqual([])
      expect(withIb.vr.pending).toEqual([])
      expect(withIb.choices).toEqual([])
    }
  })

  test('an MR run and an IB run on one ticker give exactly the MR-only outcome', async () => {
    const mrOnly = routing({ runs: [activeRun(1, 'TQQQ')], fetchImpl: tqqqVision })
    await mrOnly.run('mr')
    expect(mrOnly.events.map((e) => e.type)).toEqual(['outcome'])

    const both = routing({ runs: [activeRun(1, 'TQQQ')], fetchImpl: tqqqVision })
    await both.ibRun()
    await both.run('mr')
    expect(both.events).toEqual(mrOnly.events)
    expect(both.pending).toEqual(mrOnly.pending)
    expect(both.captures).toEqual(mrOnly.captures)
    expect(both.choices).toEqual([])
  })
})
