import { describe, expect, test } from 'bun:test'
import { addTradingDays, near } from '../apps/server/src/domain/split-calendar'
import { nextTradingDay, prevTradingDay } from '../packages/calendar/src/index'
import { closeOn, emptyState, tickerState, type MarketState } from './staging-market-model'
import {
  checkMarketUrl, checkStagingUrl, comesBackOn, fillFor, freeRunName, listedRunLeftOut, marketSteps, parseSeedArgs, readPassword, RUNS, rehearsalDays, runName, SeedRefusal,
} from './staging-seed-plan'
import { seed, type Call, type SeedDeps } from './staging-seed'

interface Recorded { method: string; path: string; body: unknown }
type Handler = (body: unknown, call: Recorded) => Response
const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

function recorder(handlers: Record<string, Handler>): { call: Call; calls: Recorded[] } {
  const calls: Recorded[] = []
  const call: Call = async (method, path, body) => {
    const rec = { method, path, body }
    calls.push(rec)
    const key = `${method} ${path.split('?')[0]}`
    const handler = handlers[key] ?? Object.entries(handlers).find(([k]) => k.endsWith('*') && key.startsWith(k.slice(0, -1)))?.[1]
    if (!handler) throw new Error(`no stub for ${key}`)
    return handler(body, rec)
  }
  return { call, calls }
}

const MONDAY = new Date('2026-12-21T22:00:00Z')
const SATURDAY = new Date('2026-12-19T15:00:00Z')

const RUN_LIST = [
  { id: 7, name: 'Rehearsal 2026-12-15 #1 jump after the orders', ticker: 'STGA', status: 'active' },
  { id: 8, name: 'Mine', ticker: 'STGA', status: 'active' },
  { id: 9, name: 'Rehearsal 2026-12-15 #3 listed split', ticker: 'STGB', status: 'closed' },
]

function stub(now: Date, opts: { probe?: Response; seenAt?: number | null; runs?: unknown[]; state?: MarketState } = {}) {
  let nextId = 100
  const created: number[] = []
  const staging = recorder({
    'POST /api/login': () => json({ token: 'tok' }),
    'POST /api/ib/sims/daily-prices': (body: any) => (String(body.ticker).startsWith('STGP') && opts.probe ? opts.probe : json({ ok: true, count: 9 })),
    'GET /api/ib/runs': () => json(opts.runs ?? RUN_LIST),
    'PATCH /api/ib/runs/*': () => json({ ok: true }),
    'POST /api/ib/runs': () => {
      const id = nextId++
      created.push(id)
      return json({ id }, 201)
    },
    'POST /api/ib/runs/*': () => json({ id: 1 }, 201),
    'GET /api/settings': () => json({ barTickers: ['SOXL', 'STGD'], digestLang: '' }),
    'PUT /api/settings': () => json({ ok: true }),
  })
  const market = recorder({
    'GET /control/status': () => json({ today: '2026-12-21', state: opts.state ?? emptyState(), seen: {}, text: 'ok' }),
    'GET /control/seen': () => json({ at: opts.seenAt === undefined ? now.getTime() + 5 : opts.seenAt }),
    'POST /control': () => json({ ok: true, text: 'done' }),
  })
  const logs: string[] = []
  const deps: SeedDeps = { now: () => now, staging: staging.call, market: market.call, log: (l) => logs.push(l), probeTicker: () => 'STGPABC123' }
  return { deps, staging: staging.calls, market: market.calls, logs, created }
}

const OPTS = { closeOnly: false, password: 'pw' }
const brief = (calls: Recorded[]) => calls.map((c) => `${c.method} ${c.path.split('?')[0]}`)

describe('the seed plan', () => {
  test('checkStagingUrl refuses production and foreign hosts', () => {
    expect(checkStagingUrl('http://127.0.0.1:8009').port).toBe('8009')
    expect(checkStagingUrl('http://localhost:8009').hostname).toBe('localhost')
    for (const bad of ['http://127.0.0.1:8008', 'http://192.168.1.5:8009', 'https://127.0.0.1:8009', 'http://127.0.0.1', 'http://example.com:8009']) {
      expect(() => checkStagingUrl(bad)).toThrow(SeedRefusal)
    }
    expect(() => checkMarketUrl('http://127.0.0.1:8008')).toThrow(SeedRefusal)
    expect(checkMarketUrl('http://[::1]:8790').port).toBe('8790')
    expect(checkMarketUrl('http://127.0.0.1').hostname).toBe('127.0.0.1')
  })

  test('readPassword reads the key with or without quotes', () => {
    expect(readPassword('# c\nAPP_PASSWORD="a b"\n')).toBe('a b')
    expect(readPassword('APP_PASSWORD=x')).toBe('x')
    expect(readPassword('OTHER=1')).toBeNull()
  })

  test('parseSeedArgs has defaults and flags', () => {
    expect(parseSeedArgs([])).toEqual({ url: 'http://127.0.0.1:8009', market: 'http://127.0.0.1:8790', envFile: '.env.staging', closeOnly: false })
    expect(parseSeedArgs(['--url', 'http://localhost:9', '--close-only', '--env-file', 'x', '--market', 'http://localhost:1'])).toEqual({
      url: 'http://localhost:9', market: 'http://localhost:1', envFile: 'x', closeOnly: true,
    })
    expect(() => parseSeedArgs(['--nope'])).toThrow(SeedRefusal)
    expect(() => parseSeedArgs(['--url'])).toThrow(SeedRefusal)
  })

  test('freeRunName keeps the plain name unless it is taken', () => {
    const plain = 'Rehearsal 2026-12-22 #1 jump after the orders'
    expect(freeRunName('2026-12-22', '1 jump after the orders', [])).toBe(plain)
    expect(freeRunName('2026-12-22', '1 jump after the orders', [plain])).toBe(`${plain} (2)`)
    expect(freeRunName('2026-12-22', '1 jump after the orders', [plain, `${plain} (2)`])).toBe(`${plain} (3)`)
    expect(freeRunName('2026-12-22', '1 jump after the orders', ['Mine'])).toBe(plain)
  })

  test('rehearsalDays on Monday 2026-12-21', () => {
    expect(rehearsalDays('2026-12-21')).toEqual({ today: '2026-12-21', morning: '2026-12-22', notSeenOn: '2026-12-14', pricesTo: '2026-12-18', pricesFrom: '2026-10-19' })
  })

  test('marketSteps lists the seven steps in order', () => {
    expect(marketSteps(rehearsalDays('2026-12-21'))).toEqual([
      { cmd: 'quiet', ticker: 'STGA', on: '2026-12-22' },
      { cmd: 'jump', ticker: 'STGC', ratio: '2:1', on: '2026-12-22' },
      { cmd: 'jump', ticker: 'STGB', ratio: '2:1', on: '2026-12-22' },
      { cmd: 'list', ticker: 'STGB', on: '2026-12-22', ratio: '2:1' },
      { cmd: 'list', ticker: 'STGE', on: '2026-12-22', ratio: '2:1' },
      { cmd: 'list', ticker: 'STGF', on: '2026-12-22', ratio: '2:1' },
      { cmd: 'list', ticker: 'STGG', on: '2026-12-14', ratio: '2:1' },
    ])
  })

  test('marketSteps without the listed run leaves out the STGB jump and listing only', () => {
    const all = marketSteps(rehearsalDays('2026-12-21'))
    const left = marketSteps(rehearsalDays('2026-12-21'), { withoutListed: true })
    expect(left).toEqual(all.filter((s) => s.ticker !== 'STGB'))
    expect(left).toHaveLength(5)
    expect(marketSteps(rehearsalDays('2026-12-21'), { withoutListed: false })).toEqual(all)
  })

  test('listedRunLeftOut names a reported STGB split within three trading days of the morning, either way', () => {
    const stateWith = (...splits: [string, boolean][]): MarketState => ({
      ...emptyState(),
      tickers: { STGB: { quiet: [], drift: 1, splits: splits.map(([on, reported]) => ({ on, numerator: 2, denominator: 1, reported })) } },
    })
    expect(listedRunLeftOut(emptyState(), '2026-12-23')).toBeNull()
    expect(listedRunLeftOut(stateWith(['2026-12-22', true]), '2026-12-23')).toBe('2026-12-22')
    expect(listedRunLeftOut(stateWith(['2026-12-22', false]), '2026-12-23')).toBeNull()
    expect(listedRunLeftOut(stateWith(['2026-12-14', true]), '2026-12-23')).toBeNull()
    expect(listedRunLeftOut(stateWith(['2026-12-28', true]), '2026-12-23')).toBe('2026-12-28')
    expect(listedRunLeftOut(stateWith(['2026-12-14', true], ['2026-12-24', true]), '2026-12-23')).toBe('2026-12-24')
  })

  test('comesBackOn is the first seed day whose morning is more than three trading days from every reported STGB split', () => {
    const state: MarketState = { ...emptyState(), tickers: { STGB: { quiet: [], drift: 1, splits: [{ on: '2026-12-22', numerator: 2, denominator: 1, reported: true }] } } }
    const back = comesBackOn(state, '2026-12-22')
    expect(near(nextTradingDay(back), '2026-12-22')).toBe(false)
    expect(near(nextTradingDay(prevTradingDay(back)), '2026-12-22')).toBe(true)
    expect(comesBackOn(emptyState(), '2026-12-22')).toBe('2026-12-22')
  })

  test("fillFor buys about one turn at the model's close", () => {
    const fill = fillFor('STGA', emptyState(), '2026-12-21')
    const price = closeOn('STGA', tickerState(emptyState(), 'STGA'), '2026-12-21').toFixed(2)
    expect(fill).toEqual({ side: 'buy', shares: Math.floor(250 / Number(price)), price, filledOn: '2026-12-21' })
    expect(fill.shares).toBeGreaterThan(0)
  })
})

describe('seed', () => {
  test('a closed day is refused before any request', async () => {
    const s = stub(SATURDAY)
    await expect(seed(s.deps, OPTS)).rejects.toThrow(SeedRefusal)
    expect(s.staging).toEqual([])
    expect(s.market).toEqual([])
  })

  test('a market that does not answer is refused before any write', async () => {
    const s = stub(MONDAY)
    s.deps.market = async () => json({}, 500)
    await expect(seed(s.deps, OPTS)).rejects.toThrow(/fake market does not answer/)
    expect(s.staging).toEqual([])
  })

  test('a failed probe writes nothing', async () => {
    const s = stub(MONDAY, { probe: json({ error: 'market-data:upstream' }, 502) })
    await expect(seed(s.deps, OPTS)).rejects.toThrow(/does not read its prices from the fake market/)
    expect(brief(s.staging)).toEqual(['POST /api/login', 'POST /api/ib/sims/daily-prices'])
    expect(s.market.filter((c) => c.method === 'POST')).toEqual([])
  })

  test('a probe the fake did not see writes nothing', async () => {
    const s = stub(MONDAY, { seenAt: null })
    await expect(seed(s.deps, OPTS)).rejects.toThrow(/Nothing was written/)
    expect(brief(s.staging)).toEqual(['POST /api/login', 'POST /api/ib/sims/daily-prices'])
    expect(s.market.filter((c) => c.method === 'POST')).toEqual([])
  })

  test('a probe seen before it was sent counts as not seen', async () => {
    const s = stub(MONDAY, { seenAt: MONDAY.getTime() - 1 })
    await expect(seed(s.deps, OPTS)).rejects.toThrow(SeedRefusal)
    expect(brief(s.staging)).toEqual(['POST /api/login', 'POST /api/ib/sims/daily-prices'])
  })

  test('a probe that stores no days is refused', async () => {
    const s = stub(MONDAY, { probe: json({ ok: true, count: 0 }) })
    await expect(seed(s.deps, OPTS)).rejects.toThrow(SeedRefusal)
    expect(brief(s.staging)).toEqual(['POST /api/login', 'POST /api/ib/sims/daily-prices'])
  })

  test('the happy path in order', async () => {
    const s = stub(MONDAY)
    await seed(s.deps, OPTS)
    const run = (n: number) => ['POST /api/ib/runs', `POST /api/ib/runs/${n}/fills`]
    expect(brief(s.staging)).toEqual([
      'POST /api/login',
      'POST /api/ib/sims/daily-prices',
      'GET /api/ib/runs',
      'PATCH /api/ib/runs/7',
      ...Array(7).fill('POST /api/ib/sims/daily-prices'),
      ...run(100), ...run(101), ...run(102), ...run(103),
      'GET /api/settings',
      'PUT /api/settings',
    ])
    const days = rehearsalDays('2026-12-21')
    const priced = s.staging.filter((c) => c.path === '/api/ib/sims/daily-prices')
    expect(priced[0]!.body).toEqual({ ticker: 'STGPABC123', from: '2026-12-04', to: days.pricesTo })
    expect(priced.slice(1).map((c) => c.body)).toEqual(
      [...RUNS.map((r) => r.ticker), 'STGD', 'STGF', 'STGG'].map((ticker) => ({ ticker, from: days.pricesFrom, to: days.pricesTo })),
    )
    expect(s.staging.find((c) => c.path === '/api/ib/runs/7')!.body).toEqual({ status: 'closed' })
    const creates = s.staging.filter((c) => c.method === 'POST' && c.path === '/api/ib/runs')
    expect(creates.map((c) => c.body)).toEqual(RUNS.map((r) => ({ name: runName('2026-12-22', r.label), ticker: r.ticker, poolCents: 1_000_000 })))
    const fills = s.staging.filter((c) => c.path.endsWith('/fills'))
    expect(fills.map((c) => c.body)).toEqual(RUNS.map((r) => fillFor(r.ticker, emptyState(), '2026-12-21')))
    expect(s.staging.find((c) => c.method === 'PUT')!.body).toEqual({ barTickers: ['SOXL', 'STGD', 'STGF', 'STGG'] })
    expect(s.staging.every((c) => c.path.startsWith('/api/'))).toBe(true)
    expect(s.market.filter((c) => c.method === 'POST').map((c) => c.body)).toEqual(marketSteps(days))
    expect(s.market.filter((c) => c.method === 'POST').every((c) => c.path === '/control')).toBe(true)
    expect(s.logs.join('\n')).toContain('market report STGB')
  })

  test('the login password and the probe are sent as given', async () => {
    const s = stub(MONDAY)
    await seed(s.deps, OPTS)
    expect(s.staging[0]).toEqual({ method: 'POST', path: '/api/login', body: { password: 'pw' } })
  })

  test('a refused write stops the seed', async () => {
    const s = stub(MONDAY)
    const inner = s.deps.market
    s.deps.market = async (m, p, b) => (m === 'POST' ? json({ error: 'nope' }, 400) : inner(m, p, b))
    await expect(seed(s.deps, OPTS)).rejects.toThrow(SeedRefusal)
  })

  test('a same-day re-seed names its runs apart', async () => {
    const taken = { id: 5, name: 'Rehearsal 2026-12-22 #1 jump after the orders', ticker: 'STGA', status: 'closed' }
    const s = stub(MONDAY, { runs: [taken] })
    await seed(s.deps, OPTS)
    const names = s.staging.filter((c) => c.method === 'POST' && c.path === '/api/ib/runs').map((c) => (c.body as { name: string }).name)
    expect(names).toEqual([`${taken.name} (2)`, ...RUNS.slice(1).map((r) => runName('2026-12-22', r.label))])
  })

  test('a reported STGB split near the morning leaves rehearsal 3 out and says when it comes back', async () => {
    const split = { on: '2026-12-22', numerator: 2, denominator: 1, reported: true }
    const state: MarketState = { ...emptyState(), tickers: { STGB: { quiet: [], drift: 1, splits: [split] } } }
    const s = stub(new Date('2026-12-22T22:00:00Z'), { state })
    await seed(s.deps, OPTS)
    const created = s.staging.filter((c) => c.method === 'POST' && c.path === '/api/ib/runs').map((c) => (c.body as { ticker: string }).ticker)
    expect(created).toEqual(['STGA', 'STGC', 'STGE'])
    expect(s.staging.filter((c) => c.path.endsWith('/fills'))).toHaveLength(3)
    const steps = s.market.filter((c) => c.method === 'POST').map((c) => c.body as Record<string, unknown>)
    expect(steps).toEqual(marketSteps(rehearsalDays('2026-12-22'), { withoutListed: true }))
    expect(steps.some((c) => c.ticker === 'STGB')).toBe(false)
    expect(steps.filter((c) => c.cmd === 'list').map((c) => c.ticker)).toEqual(['STGE', 'STGF', 'STGG'])
    const back = prevTradingDay(addTradingDays('2026-12-22', 4))
    const line = s.logs.find((l) => l.includes('rehearsal 3'))!
    expect(line).toContain('left out')
    expect(line).toContain('2026-12-22')
    expect(line).toContain(back)
    expect(s.logs.join('\n')).not.toContain('market report STGB')
    expect(s.logs.join('\n')).toContain('seeded 3 runs')
  })

  test('a reported STGB split further back leaves nothing out', async () => {
    const split = { on: '2026-12-14', numerator: 2, denominator: 1, reported: true }
    const state: MarketState = { ...emptyState(), tickers: { STGB: { quiet: [], drift: 1, splits: [split] } } }
    const s = stub(new Date('2026-12-22T22:00:00Z'), { state })
    await seed(s.deps, OPTS)
    const created = s.staging.filter((c) => c.method === 'POST' && c.path === '/api/ib/runs').map((c) => (c.body as { ticker: string }).ticker)
    expect(created).toEqual(RUNS.map((r) => r.ticker))
    expect(s.market.filter((c) => c.method === 'POST').map((c) => c.body)).toEqual(marketSteps(rehearsalDays('2026-12-22')))
    expect(s.logs.some((l) => l.includes('left out'))).toBe(false)
  })

  test('close-only closes and stops, also on a closed day', async () => {
    const s = stub(SATURDAY, { seenAt: SATURDAY.getTime() + 5 })
    await seed(s.deps, { closeOnly: true, password: 'pw' })
    expect(brief(s.staging)).toEqual(['POST /api/login', 'POST /api/ib/sims/daily-prices', 'GET /api/ib/runs', 'PATCH /api/ib/runs/7'])
    expect(s.staging.some((c) => c.method === 'POST' && c.path === '/api/ib/runs')).toBe(false)
    expect(s.market.some((c) => c.method === 'POST')).toBe(false)
  })
})
