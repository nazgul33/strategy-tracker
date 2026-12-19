/**
 * The staging rehearsal seed: run on a trading day, it checks it talks to staging through the fake market (the probe), closes its own earlier
 * runs, stores daily prices, creates four Infinite Buying runs with one buy fill each, adds three tickers to the owner's candle list and sets
 * the next trading morning's steps on the fake market. `bun --no-env-file scripts/staging-seed.ts [--url ...] [--close-only]`.
 */
import { readFileSync } from 'node:fs'
import { addDays, isTradingDay, type ISODate } from '../packages/calendar/src/index'
import { nyToday, type MarketState } from './staging-market-model'
import {
  checkMarketUrl, checkStagingUrl, comesBackOn, fillFor, freeRunName, LISTED_TICKER, listedRunLeftOut, marketSteps, NAME_PREFIX, parseSeedArgs, POOL_CENTS,
  readPassword, RUNS, rehearsalDays, SeedRefusal, WATCH_TICKERS,
} from './staging-seed-plan'

export type Call = (method: string, path: string, body?: unknown) => Promise<Response>
export interface SeedDeps { now: () => Date; staging: Call; market: Call; log: (line: string) => void; probeTicker: () => string }

const NOT_FAKE = 'this server does not read its prices from the fake market: is it staging, started with staging-rehearsal.compose.yml and MARKET_FAKE_URL? Nothing was written.'
const NO_MARKET = 'the fake market does not answer: start it with bun --no-env-file scripts/staging-market.ts serve'

async function bodyOf(res: Response): Promise<any> {
  return res.json().catch(() => ({}))
}

async function need(res: Response, status: number, what: string): Promise<any> {
  const body = await bodyOf(res)
  if (res.status !== status) throw new SeedRefusal(`${what} answered ${res.status}${typeof body?.error === 'string' ? `: ${body.error}` : ''}`)
  return body
}

async function probe(deps: SeedDeps, days: ReturnType<typeof rehearsalDays>): Promise<void> {
  const t0 = deps.now().getTime()
  const ticker = deps.probeTicker()
  const res = await deps.staging('POST', '/api/ib/sims/daily-prices', { ticker, from: addDays(days.pricesTo, -14), to: days.pricesTo })
  const body = res.status === 200 ? await bodyOf(res) : null
  if (body === null || !(body.count > 0)) throw new SeedRefusal(NOT_FAKE)
  const seen = await deps.market('GET', `/control/seen?ticker=${ticker}`)
  const at = seen.status === 200 ? (await bodyOf(seen)).at : null
  if (typeof at !== 'number' || at < t0) throw new SeedRefusal(NOT_FAKE)
}

async function closeEarlier(deps: SeedDeps): Promise<{ closed: number; names: string[] }> {
  const runs: { id: number; name: string; ticker: string; status: string }[] = await need(await deps.staging('GET', '/api/ib/runs'), 200, 'the runs list')
  const tickers = RUNS.map((r) => r.ticker)
  let closed = 0
  for (const run of runs) {
    if (!run.name.startsWith(NAME_PREFIX) || !tickers.includes(run.ticker) || run.status === 'closed') continue
    await need(await deps.staging('PATCH', `/api/ib/runs/${run.id}`, { status: 'closed' }), 200, `closing run ${run.id}`)
    deps.log(`closed run ${run.id}: ${run.name}`)
    closed++
  }
  return { closed, names: runs.map((r) => r.name) }
}

export async function seed(deps: SeedDeps, opts: { closeOnly: boolean; password: string }): Promise<void> {
  const today: ISODate = nyToday(deps.now())
  if (!opts.closeOnly && !isTradingDay(today)) throw new SeedRefusal('run the seed on a trading day: the rehearsal is the next trading day')
  const days = rehearsalDays(today)

  const status = await deps.market('GET', '/control/status')
  if (status.status !== 200) throw new SeedRefusal(NO_MARKET)
  const { state } = (await bodyOf(status)) as { state: MarketState }

  await need(await deps.staging('POST', '/api/login', { password: opts.password }), 200, 'the login')
  await probe(deps, days)

  const { closed, names: taken } = await closeEarlier(deps)
  if (opts.closeOnly) {
    deps.log(`closed ${closed} earlier rehearsal run${closed === 1 ? '' : 's'}`)
    return
  }

  for (const ticker of [...RUNS.map((r) => r.ticker), ...WATCH_TICKERS]) {
    await need(await deps.staging('POST', '/api/ib/sims/daily-prices', { ticker, from: days.pricesFrom, to: days.pricesTo }), 200, `the daily prices of ${ticker}`)
  }

  const blockedBy = listedRunLeftOut(state, days.morning)
  const created: { id: number; name: string; ticker: string }[] = []
  for (const { ticker, label } of RUNS.filter((r) => blockedBy === null || r.ticker !== LISTED_TICKER)) {
    const name = freeRunName(days.morning, label, taken)
    const { id } = await need(await deps.staging('POST', '/api/ib/runs', { name, ticker, poolCents: POOL_CENTS }), 201, `creating ${name}`)
    await need(await deps.staging('POST', `/api/ib/runs/${id}/fills`, fillFor(ticker, state, today)), 201, `the fill of ${name}`)
    created.push({ id, name, ticker })
  }

  const settings = await need(await deps.staging('GET', '/api/settings'), 200, 'the settings')
  const existing: string[] = Array.isArray(settings.barTickers) ? settings.barTickers : []
  const barTickers = [...existing, ...WATCH_TICKERS.filter((t) => !existing.includes(t))]
  await need(await deps.staging('PUT', '/api/settings', { barTickers }), 200, 'saving the settings')

  for (const step of marketSteps(days, { withoutListed: blockedBy !== null })) await need(await deps.market('POST', '/control', step), 200, `the market step ${JSON.stringify(step)}`)

  deps.log(`seeded ${created.length} runs for the morning of ${days.morning}:`)
  for (const run of created) deps.log(`  run ${run.id}: ${run.name} (${run.ticker})`)
  if (blockedBy !== null) {
    deps.log(
      `rehearsal 3 (${LISTED_TICKER}) was left out: ${LISTED_TICKER}'s split of ${blockedBy} is within three trading days of ${days.morning}, ` +
        `so the calendar would not block the run; a seed run on ${comesBackOn(state, today)} or later brings it back`,
    )
  }
  deps.log(`candle list: ${barTickers.join(', ')}`)
  deps.log(`on ${days.morning}, after the 04:30 New York orders, type:`)
  deps.log('  market jump STGA 2:1      (rehearsal 1: then market report STGA)')
  deps.log('  market report STGC        (rehearsal 2)')
  deps.log(blockedBy === null
    ? '  market report STGB        (rehearsal 3; STGE: press "The calendar is wrong: dismiss" on its run page)'
    : '  (rehearsal 3b, STGE: press "The calendar is wrong: dismiss" on its run page)')
  deps.log('the step-by-step guide is the README section "Rehearsing a split in staging"')
}

function httpCall(base: URL, headers: () => Record<string, string>, onLogin?: (token: string) => void): Call {
  return async (method, path, body) => {
    const url = new URL(path, base)
    let res: Response
    try {
      res = await fetch(url, {
        method,
        headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers() },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
    } catch {
      throw new SeedRefusal(`${url.origin} does not answer`)
    }
    if (onLogin && path === '/api/login' && res.status === 200) {
      const token = (await res.clone().json().catch(() => ({}))).token
      if (typeof token === 'string') onLogin(token)
    }
    return res
  }
}

export async function main(argv: string[]): Promise<number> {
  try {
    const args = parseSeedArgs(argv)
    const staging = checkStagingUrl(args.url)
    const market = checkMarketUrl(args.market)
    let text: string
    try {
      text = readFileSync(args.envFile, 'utf8')
    } catch {
      throw new SeedRefusal(`cannot read ${args.envFile}`)
    }
    const password = readPassword(text)
    if (password === null || password === '') throw new SeedRefusal(`${args.envFile} has no APP_PASSWORD`)
    let token = ''
    const deps: SeedDeps = {
      now: () => new Date(),
      staging: httpCall(staging, () => (token === '' ? {} as Record<string, string> : { authorization: `Bearer ${token}` }), (t) => { token = t }),
      market: httpCall(market, () => ({})),
      log: (line) => console.log(line),
      probeTicker: () => 'STGP' + Array.from({ length: 6 }, () => '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'[Math.floor(Math.random() * 36)]).join(''),
    }
    await seed(deps, { closeOnly: args.closeOnly, password })
    return 0
  } catch (error) {
    if (error instanceof SeedRefusal) {
      console.error(`refused: ${error.message}`)
      return 1
    }
    throw error
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
