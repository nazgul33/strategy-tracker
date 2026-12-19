import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { marketFakeFetch } from '../apps/server/src/wire/market-fake'
import { MarketDataError, toMyriadths } from '../packages/market-data/src/provider'
import { fetchSplitCalendar, parseSplitCalendar } from '../packages/market-data/src/split-calendar'
import { fetchLastClose, fetchPreMarketPrice } from '../packages/market-data/src/yahoo'
import { baseCloseCents } from './staging-market-model'
import { parseCliArgs } from './staging-market'
import { makeMarketHandler } from './staging-market-server'
import { CommandError, DEFAULT_STATE_FILE, memoryStore } from './staging-market-state'

const BASE = 'http://fake'
const NOW = new Date('2026-12-22T10:10:00Z')
const FIXTURE_PATH = new URL('../packages/market-data/test/fixtures/split-calendar-nasdaq.json', import.meta.url).pathname
const fixture = () => JSON.parse(readFileSync(FIXTURE_PATH, 'utf8'))

interface Upstream { fetch: typeof fetch; calls: { url: string; init: RequestInit | undefined }[] }

function fakeUpstream(answer: (url: string) => Response): Upstream {
  const calls: Upstream['calls'] = []
  const f = (async (input: unknown, init?: RequestInit) => {
    calls.push({ url: String(input), init })
    return answer(String(input))
  }) as typeof fetch
  return { fetch: f, calls }
}

const jsonResponse = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

function setup(upstream: Upstream = fakeUpstream(() => jsonResponse({}, 500))) {
  const lines: string[] = []
  const handler = makeMarketHandler({ now: () => NOW, upstream: upstream.fetch, store: memoryStore(), log: (l) => lines.push(l) })
  const via = ((input: Parameters<typeof fetch>[0], init?: RequestInit) => handler.handle(new Request(input, init))) as typeof fetch
  return { handler, lines, f: marketFakeFetch(BASE, via), via, upstream }
}

const post = (via: typeof fetch, body: unknown) =>
  via(`${BASE}/control`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

describe('the staging market server', () => {
  test('the redirect and the handler serve the real parsers', async () => {
    const { f } = setup()
    expect(await fetchPreMarketPrice('STGA', '2026-12-22', f)).toBe(toMyriadths(baseCloseCents('STGA', '2026-12-21') / 100))
  })

  test('a control jump changes the next answer', async () => {
    const { f, via } = setup()
    const before = (await fetchPreMarketPrice('STGA', '2026-12-22', f))!
    const res = await post(via, { cmd: 'jump', ticker: 'STGA', ratio: '2:1' })
    expect(res.status).toBe(200)
    expect(((await res.json()) as { text: string }).text).toContain('STGA')
    expect(await fetchPreMarketPrice('STGA', '2026-12-22', f)).toBe(before / 2n)

    const bad = await post(via, { cmd: 'jump', ticker: 'AAPL', ratio: '2:1' })
    expect(bad.status).toBe(400)
    expect(((await bad.json()) as { error: string }).error).toContain('AAPL')
    expect((await post(via, 'not an object')).status).toBe(400)
    expect((await via(`${BASE}/control`, { method: 'POST', body: '{' })).status).toBe(400)
  })

  test('the split list is the real one plus the listings', async () => {
    const upstream = fakeUpstream(() => jsonResponse(fixture()))
    const { f, via } = setup(upstream)
    const control = await post(via, { cmd: 'list', ticker: 'STGB', on: '2026-12-22', ratio: '2:1' })
    expect(control.status).toBe(200)

    const rows = await fetchSplitCalendar('2026-11-17', f)
    const real = parseSplitCalendar(fixture())!.filter((s) => s.effectiveOn >= '2026-11-17')
    expect(rows).toEqual([...real, { symbol: 'STGB', effectiveOn: '2026-12-22', numerator: 2, denominator: 1, ratioText: '2 : 1' }])

    expect(upstream.calls).toHaveLength(1)
    expect(upstream.calls[0]!.url).toBe('https://api.nasdaq.com/api/calendar/splits?date=2026-11-17')
    const headers = new Headers(upstream.calls[0]!.init?.headers)
    expect(headers.get('sec-fetch-mode')).toBe('cors')
    expect(headers.get('origin')).toBe('https://www.nasdaq.com')
    expect(headers.get('host')).toBeNull()
    expect(headers.get('accept-encoding')).toBeNull()
  })

  test('a listing row has no leading zeros in its date', async () => {
    const upstream = fakeUpstream(() => jsonResponse({ status: { rCode: 200 }, data: {} }))
    const { via } = setup(upstream)
    await post(via, { cmd: 'list', ticker: 'STGB', on: '2026-12-02', ratio: '3:2' })
    const body: any = await (await via(`${BASE}/nasdaq/api/calendar/splits?date=2026-12-01`)).json()
    expect(body.data.rows).toEqual([{ symbol: 'STGB', name: 'Staging rehearsal', ratio: '3 : 2', executionDate: '12/2/2026' }])
  })

  test('a failing split list upstream is a 502 and the read throws', async () => {
    const { f, via, lines } = setup(fakeUpstream(() => jsonResponse({}, 500)))
    expect((await via(`${BASE}/nasdaq/api/calendar/splits?date=2026-11-17`)).status).toBe(502)
    expect(lines).toContain('[staging-market] upstream failed: https://api.nasdaq.com/api/calendar/splits?date=2026-11-17: status 500')
    await expect(fetchSplitCalendar('2026-11-17', f)).rejects.toBeInstanceOf(MarketDataError)
  })

  test('a split list answer that is not the list, or an upstream that throws, is a 502', async () => {
    for (const answer of [() => new Response('<html>', { status: 200 }), () => jsonResponse({ status: { rCode: 400 } }), () => { throw new Error('down') }]) {
      const { via, lines } = setup(fakeUpstream(answer))
      const res = await via(`${BASE}/nasdaq/api/calendar/splits?date=2026-11-17`)
      expect(res.status).toBe(502)
      expect(await res.json()).toEqual({ error: 'upstream' })
      expect(lines.filter((l) => l.startsWith('[staging-market] upstream failed: https://api.nasdaq.com/api/calendar/splits?date=2026-11-17: '))).toHaveLength(1)
    }
  })

  test('other tickers pass through to Yahoo', async () => {
    const t = Date.parse('2026-12-21T14:30:00Z') / 1000
    const body = { chart: { result: [{ meta: { symbol: 'AAPL' }, timestamp: [t], indicators: { quote: [{ open: [1], high: [2], low: [1], close: [1.5], volume: [1] }] } }], error: null } }
    const upstream = fakeUpstream(() => jsonResponse(body))
    const { f, lines } = setup(upstream)
    const last = await fetchLastClose('AAPL', f)
    expect(upstream.calls.map((c) => c.url)).toEqual(['https://query1.finance.yahoo.com/v8/finance/chart/AAPL?range=10d&interval=1d&events=splits'])
    expect(last.close).toBe(toMyriadths(1.5))
    expect(lines).toEqual(['[staging-market] pass AAPL 1d 10d'])
  })

  test('a pass-through keeps the method and headers, drops the hop headers and answers the status and content type', async () => {
    const upstream = fakeUpstream(() => new Response('nope', { status: 404, headers: { 'content-type': 'text/plain', 'set-cookie': 'a=b', 'x-other': '1' } }))
    const { via } = setup(upstream)
    const res = await via(`${BASE}/nasdaq/api/other?x=1`, { method: 'POST', headers: { 'x-keep': 'yes', 'accept-encoding': 'gzip' }, body: 'payload' })
    expect(res.status).toBe(404)
    expect(await res.text()).toBe('nope')
    expect(res.headers.get('content-type')).toBe('text/plain')
    expect(res.headers.get('set-cookie')).toBeNull()
    expect(res.headers.get('x-other')).toBeNull()
    const call = upstream.calls[0]!
    expect(call.url).toBe('https://api.nasdaq.com/api/other?x=1')
    expect(call.init?.method).toBe('POST')
    const headers = new Headers(call.init?.headers)
    expect(headers.get('x-keep')).toBe('yes')
    expect(headers.get('accept-encoding')).toBeNull()
    expect(new TextDecoder().decode(call.init?.body as ArrayBuffer)).toBe('payload')
  })

  test('a pass-through whose upstream throws is a 502', async () => {
    const { via, lines } = setup(fakeUpstream(() => { throw new Error('down') }))
    const res = await via(`${BASE}/yahoo/v7/finance/quote?symbols=AAPL`)
    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({ error: 'upstream' })
    expect(lines).toContain('[staging-market] upstream failed: https://query1.finance.yahoo.com/v7/finance/quote?symbols=AAPL: down')
  })

  test('the seen log records the app\'s requests', async () => {
    const { f, via, lines } = setup()
    expect(await (await via(`${BASE}/control/seen?ticker=STGA`)).json()).toEqual({ at: null })
    await fetchLastClose('STGA', f)
    expect(await (await via(`${BASE}/control/seen?ticker=STGA`)).json()).toEqual({ at: NOW.getTime() })
    expect(await (await via(`${BASE}/control/seen?ticker=stga`)).json()).toEqual({ at: NOW.getTime() })
    expect(await (await via(`${BASE}/control/seen?ticker=STGB`)).json()).toEqual({ at: null })
    expect(lines).toEqual(['[staging-market] STGA 1d 10d'])
  })

  test('status shows the state, the seen log and the text', async () => {
    const { f, via } = setup()
    await post(via, { cmd: 'jump', ticker: 'STGA', ratio: '2:1' })
    await fetchLastClose('STGA', f)
    const status: any = await (await via(`${BASE}/control/status`)).json()
    expect(status.today).toBe('2026-12-22')
    expect(status.state.tickers.STGA.splits).toEqual([{ on: '2026-12-22', numerator: 2, denominator: 1, reported: false }])
    expect(status.seen).toEqual({ STGA: NOW.getTime() })
    expect(status.text).toContain('2026-12-22 2:1 jump only')
  })

  test('anything else is a 404', async () => {
    const { via } = setup()
    expect((await via(`${BASE}/nothing`)).status).toBe(404)
    expect((await via(`${BASE}/control`)).status).toBe(404)
  })

  test('a damaged store is a 500 with its message, not a crash', async () => {
    const store = { load: () => { throw new Error('the state file x is damaged; move it away to start empty') }, save: () => {} }
    const handler = makeMarketHandler({ now: () => NOW, upstream: fakeUpstream(() => jsonResponse({})).fetch, store, log: () => {} })
    const res = await handler.handle(new Request(`${BASE}/yahoo/v8/finance/chart/STGA?range=10d&interval=1d`))
    expect(res.status).toBe(500)
  })
})

describe('the staging market command line', () => {
  test('parseCliArgs maps the commands', () => {
    expect(parseCliArgs(['jump', 'STGA', '2:1', '--on', '2026-12-22'])).toEqual({
      kind: 'send', port: 8790, body: { cmd: 'jump', ticker: 'STGA', ratio: '2:1', on: '2026-12-22' },
    })
    expect(parseCliArgs(['list', 'STGB', '2026-12-22', '2:1'])).toEqual({
      kind: 'send', port: 8790, body: { cmd: 'list', ticker: 'STGB', on: '2026-12-22', ratio: '2:1' },
    })
    expect(parseCliArgs(['unlist', 'STGB', '2026-12-22', '--port', '8791'])).toEqual({
      kind: 'send', port: 8791, body: { cmd: 'unlist', ticker: 'STGB', on: '2026-12-22' },
    })
    expect(parseCliArgs(['report', 'STGA'])).toEqual({ kind: 'send', port: 8790, body: { cmd: 'report', ticker: 'STGA' } })
    expect(parseCliArgs(['report', 'STGA', '3:2'])).toEqual({ kind: 'send', port: 8790, body: { cmd: 'report', ticker: 'STGA', ratio: '3:2' } })
    expect(parseCliArgs(['drift', 'STGA', '1.05'])).toEqual({ kind: 'send', port: 8790, body: { cmd: 'drift', ticker: 'STGA', factor: '1.05' } })
    expect(parseCliArgs(['quiet', 'STGA'])).toEqual({ kind: 'send', port: 8790, body: { cmd: 'quiet', ticker: 'STGA' } })
    expect(parseCliArgs(['status', '--port', '9000'])).toEqual({ kind: 'status', port: 9000 })
    expect(() => parseCliArgs(['reset'])).toThrow(CommandError)
    expect(parseCliArgs(['reset', '--yes'])).toEqual({ kind: 'send', port: 8790, body: { cmd: 'reset' } })
    expect(parseCliArgs(['serve'])).toEqual({ kind: 'serve', port: 8790, host: '127.0.0.1', statePath: DEFAULT_STATE_FILE })
    expect(parseCliArgs(['serve', '--port', '8791', '--host', '0.0.0.0', '--state', '/x/s.json'])).toEqual({
      kind: 'serve', port: 8791, host: '0.0.0.0', statePath: '/x/s.json',
    })
  })

  test('parseCliArgs refuses what it cannot map and explains with the usage', () => {
    for (const argv of [[], ['fly'], ['jump', 'STGA'], ['jump', 'STGA', '2:1', '--on'], ['list', 'STGB', '2026-12-22', '2:1', '--on', '2026-12-22'], ['status', '--yes'], ['drift', 'STGD', '1.5', '--on', '2026-12-22'], ['status', '--on', '2026-12-22'], ['reset', '--yes', '--on', '2026-12-22'], ['quiet', 'STGA', '--port', 'x'], ['quiet', 'STGA', '--nope', '1']]) {
      expect(() => parseCliArgs(argv)).toThrow(/usage:/)
    }
  })
})
