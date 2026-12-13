import { describe, test, expect } from 'bun:test'
import { promptVersion } from '@st/ingest'
import { activeRun, PNG_B64, staticVision, visionFetch } from './wire-capture-fakes'
import { fill, routing, TQ, visionOf } from './capture-route-ib-fixture'
import { makeCaptureRouting } from '../src/wire/capture-route'
import { makeCaptureFakes } from './wire-capture-fakes'
import { spyOn } from 'bun:test'

const sayRaw = (content: string) =>
  (async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content } }] }) })) as unknown as typeof fetch
const hangs = ((_url: unknown, init?: RequestInit) => new Promise((_, reject) => {
  init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
})) as unknown as typeof fetch

describe('the record of a vision call', () => {
  test('a failed read is a call with its outcome and strategy, and no capture', async () => {
    const cases: [string, typeof fetch, string, string | null][] = [
      ['timeout', hangs, 'timeout', 'vision timed out'],
      ['empty', visionOf([]), 'empty', 'no valid fills'],
      ['unparseable', sayRaw('I cannot read this'), 'unparseable', 'no json'],
      ['http', (async () => ({ ok: false, status: 500 })) as unknown as typeof fetch, 'http', 'http 500'],
      ['incompatible', (async () => ({ ok: true, status: 200, json: async () => ({ nothing: 1 }) })) as unknown as typeof fetch, 'incompatible', 'no content'],
    ]
    for (const [name, fetchImpl, outcome, detail] of cases) {
      const r = routing({ runs: [activeRun(1, 'NVDA')], fetchImpl })
      const route = makeCaptureRouting({ maskScreenshots: false, repos: r.repos, getVision: staticVision({ model: 'vm-1', timeoutMs: name === 'timeout' ? 20 : 60_000 }), today: () => '2026-11-10', fetchImpl })
      await route({ image: { base64: PNG_B64, mime: 'image/png' }, pinnedRunId: null, strategy: 'ib' }, async () => {})
      expect(r.records.calls).toHaveLength(1)
      expect(r.records.calls[0]).toMatchObject({ outcome, detail, strategy: 'ib', runId: null, purpose: 'read', source: 'telegram', model: 'vm-1', promptVersion: promptVersion(), fills: 0 })
      expect(r.records.calls[0]!.imageHash).toMatch(/^[0-9a-f]{64}$/)
      expect(r.records.reads).toEqual([])
      expect(r.captures).toEqual([])
    }
  })

  test('a pinned read that fails records the pinned run', async () => {
    const r = routing({ runs: [activeRun(7, 'NVDA')], fetchImpl: visionOf([]) })
    await r.run(7)
    expect(r.records.calls).toMatchObject([{ outcome: 'empty', strategy: 'mr', runId: 7 }])
  })

  test('vision not configured is a call with that outcome', async () => {
    const fakes = makeCaptureFakes({ runs: [activeRun(1, 'NVDA')] })
    const route = makeCaptureRouting({ maskScreenshots: false, repos: fakes.repos, getVision: staticVision({ baseUrl: null, baseUrlSource: 'none', model: null, modelSource: 'none' }), today: () => '2026-11-10' })
    await route({ image: { base64: PNG_B64, mime: 'image/png' }, pinnedRunId: null, strategy: 'mr', source: 'web' }, async () => {})
    expect(fakes.records.calls).toMatchObject([{ outcome: 'not-configured', strategy: 'mr', source: 'web', ms: 0, fills: 0 }])
  })

  test('a successful read is one call; the capture points at it and its fills are reads in the answer\'s order', async () => {
    const r = routing({ runs: [activeRun(1, 'NVDA')], fetchImpl: visionFetch })
    await r.run('mr')
    expect(r.records.calls).toMatchObject([{ outcome: 'ok', detail: null, strategy: 'mr', runId: null, fills: 1, model: 'vision-model' }])
    expect(r.records.calls[0]!.ms).toBeGreaterThanOrEqual(0)
    expect(r.captures[0]!.visionCallId).toBe(1)
    expect(r.records.reads).toMatchObject([{ visionCallId: 1, captureId: 1, position: 0, ticker: 'NVDA', disposition: 'row', pendingStrategy: 'mr', pendingId: 1 }])
  })

  test('a pinned screenshot\'s other-ticker fill is a read with no capture', async () => {
    const r = routing({ runs: [activeRun(1, 'NVDA')], fetchImpl: visionOf([fill('AAPL', { shares: 5 }), fill('NVDA'), fill('MSFT')]) })
    await r.run(1)
    expect(r.records.calls).toMatchObject([{ outcome: 'ok', fills: 3, strategy: 'mr', runId: 1 }])
    const reads = [...r.records.reads].sort((a, b) => a.position - b.position).map((x) => ({ t: x.ticker, pos: x.position, d: x.disposition, c: x.captureId, p: x.pendingId }))
    expect(reads).toEqual([
      { t: 'AAPL', pos: 0, d: 'other-ticker', c: null, p: null },
      { t: 'NVDA', pos: 1, d: 'row', c: 1, p: 1 },
      { t: 'MSFT', pos: 2, d: 'other-ticker', c: null, p: null },
    ])
  })

  test('a pinned screenshot with none of its ticker records every fill as other-ticker', async () => {
    const r = routing({ runs: [activeRun(1, 'NVDA')], fetchImpl: visionOf([fill('AAPL')]) })
    await r.run(1)
    expect(r.records.reads).toMatchObject([{ ticker: 'AAPL', disposition: 'other-ticker', captureId: null }])
    expect(r.captures).toEqual([])
  })

  test('a scoped screenshot: a ticker with no run and one with two runs are other-ticker reads; the one with a run is a row', async () => {
    const r = routing({ runs: [activeRun(1, 'NVDA'), activeRun(2, 'AAPL'), activeRun(3, 'AAPL')], fetchImpl: visionOf([fill('TSLA'), fill('AAPL'), fill('NVDA')]) })
    await r.run('mr')
    expect(r.records.calls).toHaveLength(1)
    expect([...r.records.reads].sort((a, b) => a.position - b.position).map((x) => [x.ticker, x.position, x.disposition, x.captureId === null])).toEqual([
      ['TSLA', 0, 'other-ticker', true],
      ['AAPL', 1, 'other-ticker', true],
      ['NVDA', 2, 'row', false],
    ])
  })

  test('two runs\' captures of one screenshot share its call', async () => {
    const r = routing({ runs: [activeRun(1, 'NVDA'), activeRun(2, 'AAPL')], fetchImpl: visionOf([fill('NVDA'), fill('AAPL', { shares: 5 })]) })
    await r.run('mr')
    expect(r.records.calls).toHaveLength(1)
    expect(r.captures.map((c) => c.visionCallId)).toEqual([1, 1])
    expect(r.records.reads.map((x) => [x.captureId, x.position])).toEqual([[1, 0], [2, 1]])
  })

  test('the same screenshot sent again writes a call and no reads', async () => {
    const r = routing({ runs: [activeRun(1, 'NVDA')], fetchImpl: visionFetch })
    await r.run('mr')
    await r.run('mr')
    expect(r.events[1]).toMatchObject({ type: 'outcome', outcome: 'duplicate' })
    expect(r.records.calls.map((c) => c.id)).toEqual([1, 2])
    expect(r.records.reads).toHaveLength(1)
    expect(r.captures[0]!.visionCallId).toBe(1)
  })

  test('a read of an IB screenshot records its call, capture link and one read per fill', async () => {
    const r = routing({ fetchImpl: visionOf([TQ(), TQ({ side: 'sell', shares: 1, price: '46.00' })]) })
    await r.ibRun()
    await r.run('ib')
    expect(r.records.calls).toMatchObject([{ outcome: 'ok', strategy: 'ib', fills: 2 }])
    expect(r.captures[0]!.visionCallId).toBe(1)
    expect(r.records.reads.map((x) => [x.position, x.disposition, x.pendingStrategy])).toEqual([[0, 'row', 'ib'], [1, 'row', 'ib']])
  })

  test('a VR screenshot is taken in: its call is recorded, its capture linked and its fill read as a row', async () => {
    const r = routing({ fetchImpl: visionOf([TQ()]) })
    await r.vrRun()
    await r.run('vr')
    expect(r.events[0]).toMatchObject({ type: 'vr-outcome', outcome: { waiting: 1 } })
    expect(r.records.calls).toMatchObject([{ outcome: 'ok', strategy: 'vr', fills: 1 }])
    expect(r.captures[0]!.visionCallId).toBe(1)
    expect(r.records.reads).toMatchObject([{ visionCallId: 1, disposition: 'row', pendingStrategy: 'vr', ticker: 'TQQQ' }])
  })
})

describe('rows refused by validation', () => {
  const rows = (...r: object[]) => visionOf(r)
  test('the call counts the rows the model returned and validation dropped; fills stays the valid count', async () => {
    const r = routing({ runs: [activeRun(1, 'NVDA')], fetchImpl: rows(fill('NVDA'), { ...fill('NVDA'), price: '0' }, { side: 'hold' }) })
    await r.run('mr')
    expect(r.records.calls).toMatchObject([{ outcome: 'ok', fills: 1, invalid: 2 }])
  })

  test('an empty read whose rows were all refused records them', async () => {
    const r = routing({ runs: [activeRun(1, 'NVDA')], fetchImpl: rows({ ...fill('NVDA'), price: '0' }) })
    await r.run('mr')
    expect(r.records.calls).toMatchObject([{ outcome: 'empty', fills: 0, invalid: 1 }])
  })

  test('a failed read and a read with nothing refused record 0', async () => {
    const a = routing({ runs: [activeRun(1, 'NVDA')], fetchImpl: (async () => ({ ok: false, status: 500 })) as unknown as typeof fetch })
    await a.run('mr')
    const b = routing({ runs: [activeRun(1, 'NVDA')], fetchImpl: visionFetch })
    await b.run('mr')
    expect([a.records.calls[0]!.invalid, b.records.calls[0]!.invalid]).toEqual([0, 0])
  })
})

describe('robustness of the record', () => {
  test('a model name longer than the column is cut to 128 characters', async () => {
    const fakes = makeCaptureFakes({ runs: [activeRun(1, 'NVDA')] })
    const route = makeCaptureRouting({ maskScreenshots: false, repos: fakes.repos, getVision: staticVision({ model: 'm'.repeat(300) }), today: () => '2026-11-10', fetchImpl: visionFetch })
    await route({ image: { base64: PNG_B64, mime: 'image/png' }, pinnedRunId: null, strategy: 'mr' }, async () => {})
    expect(fakes.records.calls[0]!.model).toHaveLength(128)
  })

  test('a failing call write on a failed read is logged and the owner still gets the specific event', async () => {
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const fakes = makeCaptureFakes({ runs: [activeRun(1, 'NVDA')] })
      const events: unknown[] = []
      const route = makeCaptureRouting({ maskScreenshots: false,
        repos: fakes.repos, getVision: staticVision({}), today: () => '2026-11-10', fetchImpl: visionOf([]),
        recordCall: async () => { throw new Error('db down') },
      })
      await route({ image: { base64: PNG_B64, mime: 'image/png' }, pinnedRunId: null, strategy: 'mr' }, async (e) => { events.push(e) })
      expect(events).toMatchObject([{ type: 'bad-extract', reason: 'empty' }])
      expect(errors).toHaveBeenCalled()
      expect(String(errors.mock.calls[0]![0])).toContain('recording the vision call failed')
    } finally { errors.mockRestore() }
  })

  test('a failing call write with vision not configured is logged and the event still comes', async () => {
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const fakes = makeCaptureFakes({ runs: [activeRun(1, 'NVDA')] })
      const events: unknown[] = []
      const route = makeCaptureRouting({ maskScreenshots: false,
        repos: fakes.repos, getVision: staticVision({ baseUrl: null, baseUrlSource: 'none', model: null, modelSource: 'none' }), today: () => '2026-11-10',
        recordCall: async () => { throw new Error('db down') },
      })
      await route({ image: { base64: PNG_B64, mime: 'image/png' }, pinnedRunId: null, strategy: 'mr' }, async (e) => { events.push(e) })
      expect(events).toEqual([{ type: 'vision-not-configured' }])
    } finally { errors.mockRestore() }
  })

  test('a failing call write on a good read stops before any intake: nothing could link to it', async () => {
    const fakes = makeCaptureFakes({ runs: [activeRun(1, 'NVDA')] })
    const route = makeCaptureRouting({ maskScreenshots: false,
      repos: fakes.repos, getVision: staticVision({}), today: () => '2026-11-10', fetchImpl: visionFetch,
      recordCall: async () => { throw new Error('db down') },
    })
    await expect(route({ image: { base64: PNG_B64, mime: 'image/png' }, pinnedRunId: null, strategy: 'mr' }, async () => {})).rejects.toThrow('db down')
    expect(fakes.captures).toEqual([])
    expect(fakes.pending).toEqual([])
  })
})

describe('a resent screenshot writes no reads', () => {
  test('a pinned screenshot sent again does not write its other-ticker reads again', async () => {
    const r = routing({ runs: [activeRun(1, 'NVDA')], fetchImpl: visionOf([fill('NVDA'), fill('AAPL', { shares: 5 })]) })
    await r.run(1)
    expect(r.records.reads.map((x) => x.ticker).sort()).toEqual(['AAPL', 'NVDA'])
    await r.run(1)
    expect(r.records.calls).toHaveLength(2)
    expect(r.records.reads).toHaveLength(2)
  })

  test('a scoped screenshot sent again does not write the other-ticker reads of its groups again', async () => {
    const r = routing({ runs: [activeRun(1, 'NVDA')], fetchImpl: visionOf([fill('NVDA'), fill('TSLA')]) })
    await r.run('mr')
    await r.run('mr')
    expect(r.records.calls).toHaveLength(2)
    expect(r.records.reads.map((x) => x.ticker).sort()).toEqual(['NVDA', 'TSLA'])
  })

  test('known limit: a scoped screenshot none of whose groups has a run has no claim to tell, so its reads are written again', async () => {
    const r = routing({ runs: [activeRun(1, 'NVDA')], fetchImpl: visionOf([fill('TSLA')]) })
    await r.run('mr')
    await r.run('mr')
    expect(r.records.reads).toHaveLength(2)
  })
})
