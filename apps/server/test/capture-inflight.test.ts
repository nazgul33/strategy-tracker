import { describe, expect, test } from 'bun:test'
import { makeCaptureRouting } from '../src/wire/capture-route'
import { SHUTDOWN_WAIT_CAP_MS, drainReads, limitWithin, makeCaptureInflight } from '../src/wire/capture-inflight'
import { PNG_B64, activeRun, makeCaptureFakes, visionFetch } from './wire-capture-fakes'

// A sleep that moves a fake clock instead of waiting; `after` runs once the clock has moved.
function clock(after: (elapsed: number) => void = () => {}) {
  const slept: number[] = []
  let elapsed = 0
  return {
    slept,
    elapsed: () => elapsed,
    sleep: async (ms: number) => { slept.push(ms); elapsed += ms; after(elapsed) },
  }
}

describe('capture in flight', () => {
  test('begin raises the count and the returned end lowers it, once', () => {
    const inflight = makeCaptureInflight()
    const a = inflight.begin()
    const b = inflight.begin()
    expect(inflight.count()).toBe(2)
    a()
    a()
    expect(inflight.count()).toBe(1)
    b()
    expect(inflight.count()).toBe(0)
  })

  test('waitIdle returns true at once when nothing is in flight', async () => {
    const c = clock()
    expect(await makeCaptureInflight().waitIdle(60_000, c.sleep)).toBe(true)
    expect(c.slept).toEqual([])
  })

  test('waitIdle returns true once the count drops, false after the cap, never sleeping past it', async () => {
    const inflight = makeCaptureInflight()
    const end = inflight.begin()
    const dropping = clock((elapsed) => { if (elapsed >= 3000) end() })
    expect(await inflight.waitIdle(60_000, dropping.sleep)).toBe(true)
    expect(dropping.slept).toEqual([1000, 1000, 1000])

    inflight.begin()
    const stuck = clock()
    expect(await inflight.waitIdle(2500, stuck.sleep)).toBe(false)
    expect(stuck.slept).toEqual([1000, 1000, 500])
    expect(stuck.elapsed()).toBe(2500)
  })

  test('a zero cap does not sleep', async () => {
    const inflight = makeCaptureInflight()
    inflight.begin()
    const c = clock()
    expect(await inflight.waitIdle(0, c.sleep)).toBe(false)
    expect(c.slept).toEqual([])
  })
})

describe('the capture route counts a screenshot while it is read and taken in', () => {
  function routed(fetchImpl: typeof fetch) {
    const inflight = makeCaptureInflight()
    const fakes = makeCaptureFakes({ runs: [activeRun(1, 'NVDA')] })
    const route = makeCaptureRouting({
      repos: fakes.repos,
      vision: { baseUrl: 'https://vision.example/v1', baseUrlSource: 'env', model: 'vision-model', modelSource: 'settings' },
      getVisionApiKey: async () => ({ key: 'k', source: 'settings' }),
      today: () => '2026-11-10',
      fetchImpl,
      inflight,
    })
    const run = () => route({ image: { base64: PNG_B64, mime: 'image/png' }, pinnedRunId: null, strategy: 'mr' }, async () => {})
    return { inflight, run }
  }

  test('the count is 1 during the vision read and 0 after', async () => {
    const seen: number[] = []
    const r = routed((async (...args: Parameters<typeof fetch>) => { seen.push(r.inflight.count()); return visionFetch(...args) }) as unknown as typeof fetch)
    expect(r.inflight.count()).toBe(0)
    await r.run()
    expect(seen).toEqual([1])
    expect(r.inflight.count()).toBe(0)
  })

  test('a failure that makes the route reject still ends it', async () => {
    const inflight = makeCaptureInflight()
    const fakes = makeCaptureFakes({ runs: [activeRun(1, 'NVDA')] })
    const route = makeCaptureRouting({
      repos: fakes.repos,
      vision: { baseUrl: 'https://vision.example/v1', baseUrlSource: 'env', model: 'vision-model', modelSource: 'settings' },
      getVisionApiKey: async () => { throw new Error('settings down') },
      today: () => '2026-11-10',
      fetchImpl: visionFetch as unknown as typeof fetch,
      inflight,
    })
    await expect(route({ image: { base64: PNG_B64, mime: 'image/png' }, pinnedRunId: null, strategy: 'mr' }, async () => {})).rejects.toThrow('settings down')
    expect(inflight.count()).toBe(0)
  })
})

describe('drainReads (shutdown)', () => {
  test('shutdown waits for a read in flight up to the cap', async () => {
    const inflight = makeCaptureInflight()
    const end = inflight.begin()
    const releasing = clock((elapsed) => { if (elapsed === 3000) end() })
    expect(await drainReads(inflight, 60_000, releasing.sleep)).toBe(true)
    expect(releasing.slept).toEqual([1000, 1000, 1000])

    inflight.begin()
    const stuck = clock()
    expect(await drainReads(inflight, 60_000, stuck.sleep)).toBe(false)
    expect(stuck.elapsed()).toBe(SHUTDOWN_WAIT_CAP_MS)
    expect(SHUTDOWN_WAIT_CAP_MS).toBe(8000)

    const shortLimit = clock()
    expect(await drainReads(inflight, 3000, shortLimit.sleep)).toBe(false)
    expect(shortLimit.elapsed()).toBe(3000)
  })

  test('nothing in flight returns at once without sleeping', async () => {
    const c = clock()
    expect(await drainReads(makeCaptureInflight(), 60_000, c.sleep)).toBe(true)
    expect(c.slept).toEqual([])
  })
})

describe('limitWithin (shutdown)', () => {
  test('the limit read answers: its value; a read that never answers or throws: the 8 s cap', async () => {
    expect(await limitWithin(async () => 5000, 50)).toBe(5000)
    expect(await limitWithin(() => new Promise<number>(() => {}), 20)).toBe(SHUTDOWN_WAIT_CAP_MS)
    expect(await limitWithin(async () => { throw new Error('db down') }, 50)).toBe(SHUTDOWN_WAIT_CAP_MS)
  })

  test('the default wait is one second', async () => {
    const started = Date.now()
    expect(await limitWithin(() => new Promise<number>(() => {}))).toBe(SHUTDOWN_WAIT_CAP_MS)
    expect(Date.now() - started).toBeGreaterThanOrEqual(900)
    expect(Date.now() - started).toBeLessThan(3000)
  })
})
