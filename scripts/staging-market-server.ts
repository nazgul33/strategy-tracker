/**
 * The staging fake market's HTTP handler: Yahoo chart answers for the fake tickers, the real Nasdaq split list plus the owner's
 * listings, everything else passed through to the real hosts, and the control API the CLI talks to.
 */
import { chartAnswer } from './staging-market-yahoo'
import { isFakeTicker, nyToday } from './staging-market-model'
import { applyCommand, CommandError, parseCommand, statusText, type StateStore } from './staging-market-state'

export interface MarketDeps {
  now: () => Date
  upstream: typeof fetch
  store: StateStore
  log?: (line: string) => void
}

const YAHOO = 'https://query1.finance.yahoo.com/'
const NASDAQ = 'https://api.nasdaq.com/'
const CHART = /^\/yahoo\/v8\/finance\/chart\/([^/]+)$/
const DROPPED_REQUEST_HEADERS = new Set(['host', 'connection', 'content-length', 'accept-encoding'])
const NO_BODY_STATUS = new Set([101, 204, 205, 304])

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const badGateway = (): Response => json(502, { error: 'upstream' })

function forwardedHeaders(req: Request): Record<string, string> {
  const headers: Record<string, string> = {}
  req.headers.forEach((value, name) => {
    if (!DROPPED_REQUEST_HEADERS.has(name.toLowerCase())) headers[name] = value
  })
  return headers
}

const nasdaqDay = (iso: string): string => {
  const [y, m, d] = iso.split('-')
  return `${Number(m)}/${Number(d)}/${y}`
}

export function makeMarketHandler(deps: MarketDeps): { handle(req: Request): Promise<Response>; seen: Map<string, number> } {
  const seen = new Map<string, number>()
  const log = deps.log ?? ((line: string) => console.log(line))
  const logRequest = (who: string, url: URL, pass: boolean): void =>
    log(`[staging-market] ${pass ? 'pass ' : ''}${who} ${url.searchParams.get('interval') ?? '-'} ${url.searchParams.get('range') ?? '-'}`)

  const upstreamFailed = (target: string, why: string): Response => {
    log(`[staging-market] upstream failed: ${target}: ${why}`)
    return badGateway()
  }

  async function passThrough(req: Request, target: string): Promise<Response> {
    try {
      const init: RequestInit = { method: req.method, headers: forwardedHeaders(req) }
      if (req.method !== 'GET' && req.method !== 'HEAD') init.body = await req.arrayBuffer()
      const res = await deps.upstream(target, init)
      const headers = new Headers()
      const type = res.headers.get('content-type')
      if (type) headers.set('content-type', type)
      return new Response(NO_BODY_STATUS.has(res.status) ? null : await res.arrayBuffer(), { status: res.status, headers })
    } catch (error) {
      return upstreamFailed(target, error instanceof Error ? error.message : String(error))
    }
  }

  async function splitList(req: Request, url: URL): Promise<Response> {
    const target = `${NASDAQ}api/calendar/splits${url.search}`
    try {
      const res = await deps.upstream(target, { headers: forwardedHeaders(req) })
      if (!res.ok) return upstreamFailed(target, `status ${res.status}`)
      const body: any = await res.json().catch(() => null)
      if (body?.status?.rCode !== 200) return upstreamFailed(target, 'the answer is not the split list')
      const data = typeof body.data === 'object' && body.data !== null ? body.data : (body.data = {})
      const rows: unknown[] = Array.isArray(data.rows) ? data.rows : []
      for (const l of deps.store.load().listed) {
        rows.push({ symbol: l.ticker, name: 'Staging rehearsal', ratio: `${l.numerator} : ${l.denominator}`, executionDate: nasdaqDay(l.on) })
      }
      data.rows = rows
      return json(200, body)
    } catch (error) {
      return upstreamFailed(target, error instanceof Error ? error.message : String(error))
    }
  }

  async function control(req: Request): Promise<Response> {
    const now = deps.now()
    const today = nyToday(now)
    try {
      const body: unknown = await req.json().catch(() => {
        throw new CommandError('the body is not JSON')
      })
      const next = applyCommand(deps.store.load(), parseCommand(body, today))
      deps.store.save(next)
      return json(200, { ok: true, text: statusText(next, seen, today) })
    } catch (error) {
      if (error instanceof CommandError) return json(400, { error: error.message })
      return json(500, { error: error instanceof Error ? error.message : String(error) })
    }
  }

  async function route(req: Request): Promise<Response> {
    const url = new URL(req.url)
    const path = url.pathname
    if (req.method === 'POST' && path === '/control') return control(req)
    if (req.method === 'GET' && path === '/control/status') {
      const today = nyToday(deps.now())
      const state = deps.store.load()
      return json(200, { today, state, seen: Object.fromEntries(seen), text: statusText(state, seen, today) })
    }
    if (req.method === 'GET' && path === '/control/seen') {
      return json(200, { at: seen.get((url.searchParams.get('ticker') ?? '').toUpperCase()) ?? null })
    }
    if (path.startsWith('/yahoo/')) {
      const chart = CHART.exec(path)
      const ticker = chart ? decodeURIComponent(chart[1]!).toUpperCase() : null
      if (ticker !== null && isFakeTicker(ticker)) {
        logRequest(ticker, url, false)
        seen.set(ticker, deps.now().getTime())
        const answer = chartAnswer(ticker, url, deps.store.load(), deps.now())
        return json(answer.status, answer.body)
      }
      logRequest(ticker ?? 'query1.finance.yahoo.com', url, true)
      return passThrough(req, `${YAHOO}${path.slice('/yahoo/'.length)}${url.search}`)
    }
    if (path === '/nasdaq/api/calendar/splits') {
      logRequest('api.nasdaq.com', url, false)
      return splitList(req, url)
    }
    if (path.startsWith('/nasdaq/')) {
      logRequest('api.nasdaq.com', url, true)
      return passThrough(req, `${NASDAQ}${path.slice('/nasdaq/'.length)}${url.search}`)
    }
    return json(404, { error: 'not found' })
  }

  return {
    seen,
    async handle(req) {
      try {
        return await route(req)
      } catch (error) {
        return json(500, { error: error instanceof Error ? error.message : String(error) })
      }
    },
  }
}
