import { expect } from 'bun:test'
import type { RawFill } from '@st/ingest'
import { defaultIbSettings } from '@st/strategies/infinite-buying'
import { DEFAULT_VR_SETTINGS } from '@st/strategies/value-rebalancing'
import { makeCaptureRouting, type CaptureEvent, type CaptureStrategy } from '../src/wire/capture-route'
import { makeCaptureFakes, PNG_B64, type FakeOpts } from './wire-capture-fakes'

export const visionOf = (fills: readonly object[]) =>
  (async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify({ fills }) } }] }) })) as unknown as typeof fetch

export function routing(opts: FakeOpts & { fetchImpl: typeof fetch }) {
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
  const ibRun = (ticker = 'TQQQ') =>
    fakes.repos.ibRunRepo.create({ ...defaultIbSettings(ticker, 2_000_000), ticker, name: `I${ticker}${fakes.ib.runs.length}`, costPpm: 0, startDate: '2026-11-01' })
  const vrRun = (ticker = 'TQQQ') =>
    fakes.repos.vrRunRepo.create({ ...DEFAULT_VR_SETTINGS, ticker, name: `V${ticker}${fakes.vr.runs.length}`, costPpm: 0, initialVCents: 500_000, openingCashCents: 1_000_000, openedOn: '2026-11-01' })
  const nothingTakenIn = () => {
    expect(fakes.captures).toEqual([])
    expect(fakes.pending).toEqual([])
    expect(fakes.vr.pending).toEqual([])
    expect(fakes.ib.pending).toEqual([])
    expect(fakes.choices).toEqual([])
  }
  return { ...fakes, events, run, ibRun, vrRun, nothingTakenIn, visionCalls: () => visionCalls }
}

export const fill = (ticker: string, extra: Partial<RawFill> = {}): RawFill => ({ side: 'buy', ticker, shares: 3, price: '45.15', date: '2026-11-10', ...extra })
export const TQ = (extra: Partial<RawFill> = {}) => fill('TQQQ', extra)
// Fakes carry no sent orders, so a fill is read against a day with no orders.
export const ZERO_LABELS = { 'as-expected': 0, differs: 0, 'already-booked': 0, 'not-expected': 0, 'no-orders': 0, 'not-checked': 0 }
export const NO_ORDERS = (n: number) => ({ ...ZERO_LABELS, 'no-orders': n })
export const WAIT1 = { waiting: 1, dropped: 0, possibleDuplicates: 0, labels: NO_ORDERS(1) }
