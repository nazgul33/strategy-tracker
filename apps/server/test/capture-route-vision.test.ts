import { describe, expect, test } from 'bun:test'
import { makeCaptureRouting, type CaptureEvent } from '../src/wire/capture-route'
import { makeLiveSettings } from '../src/wire/live-settings'
import { activeRun, fakeSettingsRepo as fakeSettings, makeCaptureFakes, PNG_B64, visionFetch } from './wire-capture-fakes'

// Every request the fake vision service gets, with the URL, model and key it came with.
function recordingFetch(inner: typeof fetch = visionFetch, gate?: Promise<void>) {
  let reached!: () => void
  const firstCall = new Promise<void>((resolve) => { reached = resolve })
  const seen: { url: string; model: string; auth: string }[] = []
  const fetchImpl = (async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
    seen.push({ url: String(url), model: JSON.parse(String(init?.body)).model, auth: String((init?.headers as Record<string, string>).Authorization) })
    reached()
    if (gate) await gate
    return inner(url, init)
  }) as unknown as typeof fetch
  return { fetchImpl, seen, firstCall }
}

function setup(rows: Record<string, string>, env: { visionBaseUrl?: string; visionModel?: string; visionApiKey?: string } = {}, fetchImpl?: typeof fetch) {
  const settings = fakeSettings(rows)
  const live = makeLiveSettings({ settingsRepo: settings, env: { ...env, digestLang: 'en' } })
  const fakes = makeCaptureFakes({ runs: [activeRun(1, 'NVDA')] })
  const route = makeCaptureRouting({ maskScreenshots: false, repos: fakes.repos, getVision: live.vision, today: () => '2026-11-10', fetchImpl })
  const events: CaptureEvent[] = []
  const run = (pinned?: number) => route({ image: { base64: PNG_B64, mime: 'image/png' }, ...(pinned === undefined ? { pinnedRunId: null, strategy: 'mr' as const } : { pinnedRunId: pinned }) }, async (e) => { events.push(e) })
  return { settings, live, run, events, fakes }
}

const bad500 = (async () => ({ ok: false, status: 500 })) as unknown as typeof fetch

describe('the vision values are read for each screenshot', () => {
  test('a save is used by the next read: URL, model and key', async () => {
    const f = recordingFetch()
    const s = setup({ visionBaseUrl: 'http://old/v1', visionModel: 'old-model', visionApiKey: 'old-key' }, {}, f.fetchImpl)
    await s.run()
    s.settings.rows.visionBaseUrl = 'http://new/v1'
    s.settings.rows.visionModel = 'new-model'
    s.settings.rows.visionApiKey = 'new-key'
    await s.run()
    expect(f.seen.map((r) => [r.url, r.model, r.auth])).toEqual([
      ['http://old/v1/chat/completions', 'old-model', 'Bearer old-key'],
      ['http://new/v1/chat/completions', 'new-model', 'Bearer new-key'],
    ])
  })

  test('the "In use" values and their sources come from the read itself', async () => {
    const s = setup({ visionBaseUrl: 'http://old/v1' }, { visionBaseUrl: 'http://env/v1', visionModel: 'env-model' }, bad500)
    await s.run()
    s.settings.rows.visionModel = 'saved-model'
    s.settings.rows.visionBaseUrl = ''
    await s.run()
    expect(s.events).toEqual([
      { type: 'bad-extract', reason: 'http', detail: 'http 500', vision: { model: 'env-model', modelSource: 'env', baseUrl: 'http://old/v1', baseUrlSource: 'settings', keySource: 'none' } },
      { type: 'bad-extract', reason: 'http', detail: 'http 500', vision: { model: 'saved-model', modelSource: 'settings', baseUrl: 'http://env/v1', baseUrlSource: 'env', keySource: 'none' } },
    ] as unknown as CaptureEvent[])
  })

  test('a read in flight keeps the values it started with, and the next read gets the saved ones', async () => {
    let open!: () => void
    const gate = new Promise<void>((resolve) => { open = resolve })
    const f = recordingFetch(bad500, gate)
    const s = setup({ visionBaseUrl: 'http://old/v1', visionModel: 'old-model' }, {}, f.fetchImpl)
    const first = s.run()
    await f.firstCall
    expect(f.seen).toHaveLength(1)
    s.settings.rows.visionBaseUrl = 'http://new/v1'
    s.settings.rows.visionModel = 'new-model'
    await s.live.refresh()
    open()
    await first
    expect(s.events[0]).toMatchObject({ type: 'bad-extract', vision: { baseUrl: 'http://old/v1', model: 'old-model' } })
    await s.run()
    expect(f.seen[1]).toMatchObject({ url: 'http://new/v1/chat/completions', model: 'new-model' })
    expect(s.events[1]).toMatchObject({ type: 'bad-extract', vision: { baseUrl: 'http://new/v1', model: 'new-model' } })
  })

  test('one settings read per screenshot: scoped, pinned, failed and refused reads alike', async () => {
    const rows = { visionBaseUrl: 'http://old/v1', visionModel: 'm' }
    const ok = setup(rows, {}, visionFetch)
    const failing = setup(rows, {}, bad500)
    const refused = setup({}, {}, visionFetch)
    for (const s of [ok, failing, refused]) {
      for (const pinned of [undefined, 1]) {
        const before = s.settings.reads
        await s.run(pinned)
        expect(s.settings.reads).toBe(before + 1)
      }
    }
  })

  test('the time limit is the one of the read', async () => {
    const hang = ((_url: unknown, init?: RequestInit) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
    })) as unknown as typeof fetch
    const s = setup({ visionBaseUrl: 'http://old/v1', visionModel: 'm', visionTimeoutSec: '5' }, {}, hang)
    const timers: number[] = []
    const real = globalThis.setTimeout
    globalThis.setTimeout = ((fn: () => void, ms?: number, ...rest: unknown[]) => { if (ms !== undefined) timers.push(ms); return real(fn, ms === 5000 ? 20 : ms, ...rest) }) as typeof setTimeout
    try {
      await s.run()
    } finally {
      globalThis.setTimeout = real
    }
    expect(timers).toContain(5000)
    expect(s.events).toEqual([{ type: 'bad-extract', reason: 'http', detail: 'vision timed out', vision: { model: 'm', modelSource: 'settings', baseUrl: 'http://old/v1', baseUrlSource: 'settings', keySource: 'none' } }] as unknown as CaptureEvent[])
  })
})

describe('vision-not-configured', () => {
  test('no URL or no model: one event, no vision call, nothing stored', async () => {
    for (const rows of [{ visionModel: 'm' }, { visionBaseUrl: 'http://x/v1' }, {}] as Record<string, string>[]) {
      const f = recordingFetch()
      const s = setup(rows, {}, f.fetchImpl)
      await s.run()
      expect(s.events).toEqual([{ type: 'vision-not-configured' }])
      expect(f.seen).toHaveLength(0)
      expect(s.fakes.captures).toEqual([])
      expect(s.fakes.pending).toEqual([])
    }
  })

  test('a pinned unknown run is still unknown-run first', async () => {
    const settings = fakeSettings()
    const live = makeLiveSettings({ settingsRepo: settings, env: { digestLang: 'en' } })
    const route = makeCaptureRouting({ maskScreenshots: false, repos: makeCaptureFakes().repos, getVision: live.vision, today: () => '2026-11-10' })
    const events: CaptureEvent[] = []
    await route({ image: { base64: PNG_B64, mime: 'image/png' }, pinnedRunId: 9 }, async (e) => { events.push(e) })
    expect(events).toEqual([{ type: 'unknown-run', id: 9 }])
  })

  test('the next read after a save works', async () => {
    const f = recordingFetch()
    const s = setup({}, {}, f.fetchImpl)
    await s.run()
    s.settings.rows.visionBaseUrl = 'http://x/v1'
    s.settings.rows.visionModel = 'm'
    await s.run()
    expect(s.events[0]).toEqual({ type: 'vision-not-configured' })
    expect(s.events[1]).toMatchObject({ type: 'outcome', runId: 1 })
    expect(f.seen).toHaveLength(1)
  })
})
